// Browser tabs for the ServiceNow environments: several per env, each env in its own session, with
// groups, pinning, history, session restore, a right-click menu, downloads and find.
import fs from 'fs';
import path from 'path';
import { BrowserWindow, WebContentsView, Menu, MenuItemConstructorOptions, clipboard, session, shell, app } from 'electron';
import type { Config, Env } from './config';
import type { Bitwarden, BwItem } from './bitwarden';
import type { Session, TabGroup, SavedTab, HistoryItem } from './store';
import { loginScript, PROD_GUARD } from './inject';
import { rpIdAllowed } from './passkey';
import { newId } from './store';
import { GROUP_COLORS } from './address';
import type { ElectronChromeExtensions } from 'electron-chrome-extensions';

// Tabs SN Utils opens itself (Manage, Pro sign-in) may also visit SN Utils' site and the sign-in providers it can use.
const EXT_TAB_HOSTS = /^((www|api|app)\.)?snutils\.com$|^accounts\.google\.com$|^github\.com$|^login\.(microsoftonline|live)\.com$|^appleid\.apple\.com$/i;

export interface Tab {
  id: string;
  env: string;
  view: WebContentsView | null; // null = unloaded to save memory; recreated on select
  title: string;
  url: string;
  lastUsed: number;
  groupId?: string;
  pinned?: boolean;
  zoom: number; // Chromium zoom level, 0 = 100%
  loading: boolean;
}

export interface Download { id: string; file: string; path: string; state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'; received: number; total: number; at: string }

/** Actions the tab views can ask the app to run (see settings.SHORTCUT_ACTIONS), plus Ctrl+1..9. */
export type Shortcut = string;

interface Deps {
  win: BrowserWindow;
  cfg: Config;
  bw: Bitwarden;
  push: (message?: string) => void;
  onShortcut: (s: Shortcut) => void;
  openExternal: (url: string) => void;
  onHistory: (h: HistoryItem) => void;
  onSessionChange: () => void;
  bookmark: (envId: string, url: string, title: string) => void;
  /** Show this env's browser (an extension opened or picked one of its tabs). */
  reveal: (envId: string) => Promise<void>;
  /** Where the page area is now, so a new view starts the right size (not 0×0). */
  pageBounds: () => Electron.Rectangle;
  /** Is this view on screen right now? */
  isShown: (view: WebContentsView) => boolean;
  /** Lay the views out again (after a redraw nudge, or a split change). */
  relayout: () => void;
  openInEnv: (envId: string, url: string) => void;
  matchShortcut: (input: Electron.Input) => string | null;
  onMouseDown: (wc: Electron.WebContents) => void;
  /** Pages out of sight mustn't take the keyboard (see main.ts). */
  guardFocus: (wc: Electron.WebContents) => void;
}

/** The instance's own login page. Single sign-on can't work from a personal PC, so every sign-in goes here. */
export function loginUrl(envUrl: string): string {
  return envUrl.replace(/\/+$/, '') + '/login.do';
}

/** An identity provider's sign-in (Microsoft/Azure AD, ADFS, Okta, OneLogin, Ping, Auth0) or a SAML/OAuth hand-off. */
export function looksLikeSso(url: string): boolean {
  return /SAMLRequest|SAMLResponse|[?&]wa=wsignin|oauth2\/(v2\.0\/)?authorize|\/adfs\/|\/\/login\.(microsoftonline|microsoft|windows)\.(com|net)\/|\/\/[^/]*\.(okta|oktapreview|onelogin|pingone|auth0)\.com\//i.test(url);
}

// ServiceNow's MFA page, as seen on the real instances: it may start on an email code, with "Try another way to verify"
// leading to a choice of methods ("Use Biometric authentication or FIDO2 Security key"), then a button that asks for the
// passkey ("Log in using Biometric authentication or FIDO2 Security key"). Matched by visible text.
const VISIBLE = `(e) => e.offsetParent !== null`;
const PASSKEY_BUTTON = `[...document.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button]')].find((e) => /passkey|security key|biometric/i.test(e.innerText || e.value || e.getAttribute('aria-label') || '') && (${VISIBLE})(e))`;
const PASSKEY_METHOD = `[...document.querySelectorAll('input[type=radio]')].find((r) => /passkey|security key|biometric|fido/i.test((r.labels && r.labels[0] && r.labels[0].innerText) || (r.closest('label') || r.parentElement || {}).innerText || ''))`;
const TRY_ANOTHER = `[...document.querySelectorAll('a, button, [role=button]')].find((e) => /try another way|another (way|method)|use a different/i.test(e.innerText || '') && (${VISIBLE})(e))`;
const DETECT_LOGIN = `({ password: !!document.getElementById('user_password'), passkey: !!${PASSKEY_BUTTON}, method: !!${PASSKEY_METHOD}, other: !!${TRY_ANOTHER} })`;
const PRESS_PASSKEY_BUTTON = `(() => { const b = ${PASSKEY_BUTTON}; if (b) b.click(); return !!b; })()`;
const CHOOSE_PASSKEY_METHOD = `(() => { const r = ${PASSKEY_METHOD}; if (!r) return false; r.click(); const c = [...document.querySelectorAll('button, input[type=submit], input[type=button]')].find((b) => /continue|next|submit/i.test(b.innerText || b.value || '') && (${VISIBLE})(b)); if (c) c.click(); return !!c; })()`;
const PRESS_TRY_ANOTHER = `(() => { const b = ${TRY_ANOTHER}; if (b) b.click(); return !!b; })()`;
const LOGIN_PATH = /login|multifactor|mfa|auth|verify/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isLoginPage = (url: string) => /\/(login\.do|login_redirect\.do|login_with_sso\.do|logout\.do|login-submit)\b/i.test(url);
/** "SCTASK0104821 | Catalog Task | ServiceNow" → "SCTASK0104821 | Catalog Task". */
export function cleanTitle(t: string) {
  return t.replace(/\s*[|\-–]\s*ServiceNow\s*$/i, '').trim();
}
// Any step of signing in (MFA included): not somewhere to remember, and not a sign that you're signed in yet.
const signingIn = (url: string) => { try { return isLoginPage(url) || LOGIN_PATH.test(new URL(url).pathname) || /session_timeout/i.test(url); } catch { return false; } };

export class EnvTabs {
  tabs: Tab[] = [];
  groups: TabGroup[] = [];
  active = new Map<string, string>(); // env id -> tab id
  extStatus = new Map<string, string>();
  downloads: Download[] = [];
  /** Envs where auto-login stopped after a failed attempt; cleared by Retry or unlocking again. */
  autofillPaused = new Set<string>();
  private closed: SavedTab[] = [];
  private loginAttempt = new Map<string, number>(); // tab id -> time we submitted the login form
  private passkeyAttempt = new Map<string, number>(); // tab id -> when auto-login last pressed the passkey button
  private mfaStep = new Map<string, number>(); // "<tab id>:<step>" -> when auto-login last took that MFA step
  private ssoBounce = new Map<string, number>(); // tab id -> when we last turned a single sign-on redirect into login.do
  private wanted = new Map<string, string>(); // tab id -> the page it was opening when it was sent to sign in
  private sessionsReady = new Set<string>();
  /** Chrome tab/window APIs for SN Utils, per env session (Electron only has the basics). */
  private exts = new Map<string, ElectronChromeExtensions>();
  /** SN Utils' extension id per env, for its own chrome-extension:// pages. */
  extIds = new Map<string, string>();
  /** Tabs opened by SN Utils (or from its pages). */
  private extTabs = new Set<string>();
  /** Split view per env: [left, right] tab ids. */
  private split = new Map<string, [string, string]>();
  /** How many times a page was nudged to redraw (for the tests). */
  repaints = 0;

  constructor(private d: Deps) {}

  private env(id: string): Env {
    return this.d.cfg.envs.find((e) => e.id === id)!;
  }

  /**
   * An MFA page that asks for the passkey as it loads gets no click to vouch for it, so it's answered once if the app
   * filled this tab's password in the last 90 seconds (then not again for 30 seconds, so a failing page can't loop).
   */
  claimAutoPasskey(wc: Electron.WebContents): boolean {
    const t = this.tabs.find((x) => x.view?.webContents === wc);
    if (!t || !this.d.cfg.autoLogin || Date.now() - (this.loginAttempt.get(t.id) ?? 0) > 90_000) return false;
    if (Date.now() - (this.passkeyAttempt.get(t.id) ?? 0) < 30_000) return false;
    this.passkeyAttempt.set(t.id, Date.now());
    return true;
  }

  /** The instance a ServiceNow tab belongs to (not popups or other windows). */
  envOfWebContents(wc: Electron.WebContents): Env | undefined {
    const t = this.tabs.find((x) => x.view?.webContents === wc);
    return t ? this.env(t.env) : undefined;
  }

  allowedHost(env: Env, url: string, tab?: Tab): boolean {
    try {
      const u = new URL(url);
      if (u.protocol === 'about:' || u.protocol === 'data:' || u.protocol === 'blob:') return true;
      if (u.protocol === 'chrome-extension:') return !!u.host && u.host === this.extIds.get(env.id);
      if (tab && this.extTabs.has(tab.id) && u.protocol === 'https:' && EXT_TAB_HOSTS.test(u.host)) return true;
      return u.host === new URL(env.url).host || (env.allowHosts ?? []).includes(u.host);
    } catch {
      return false;
    }
  }

  // ---------- queries ----------

  /** Tabs of one env in display order: pinned first, then the rest. */
  forEnv(envId: string) {
    const ts = this.tabs.filter((t) => t.env === envId);
    return [...ts.filter((t) => t.pinned), ...ts.filter((t) => !t.pinned)];
  }

  activeTab(envId: string): Tab | undefined {
    return this.tabs.find((t) => t.id === this.active.get(envId));
  }

  activeView(envId: string): WebContentsView | undefined {
    return this.activeTab(envId)?.view ?? undefined;
  }

  /** The two views side by side, if the env's active tab is in its split pair (both loaded). */
  splitViews(envId: string): [WebContentsView, WebContentsView] | null {
    const pair = this.split.get(envId);
    if (!pair || !pair.includes(this.active.get(envId) ?? '')) return null;
    const [a, b] = pair.map((id) => this.byId(id)?.view);
    return a && b ? [a, b] : null;
  }

  isSplit(envId: string) {
    return !!this.split.get(envId);
  }

  /** Split: the active tab beside another (the given one, else the last one you used, else a new tab). Again: back to one. */
  async toggleSplit(envId: string, withTabId?: string) {
    if (this.split.has(envId) && !withTabId) { this.split.delete(envId); this.d.relayout(); return; }
    const cur = this.activeTab(envId);
    if (!cur) return;
    let other = withTabId ? this.byId(withTabId) : this.forEnv(envId).filter((t) => t.id !== cur.id).sort((a, b) => b.lastUsed - a.lastUsed)[0];
    if (!other || other.id === cur.id) other = await this.newTab(envId, undefined, { after: cur.id, background: true });
    this.split.set(envId, [cur.id, other.id]);
    await this.load(other);
    await this.load(cur);
    this.d.relayout();
  }

  views(): WebContentsView[] {
    return this.tabs.map((t) => t.view).filter((v): v is WebContentsView => !!v);
  }

  byId(id: string) {
    return this.tabs.find((t) => t.id === id);
  }

  summary(envId: string) {
    const tab = this.activeTab(envId);
    const wc = tab?.view?.webContents;
    return {
      tabs: this.forEnv(envId).map((t) => ({ id: t.id, title: t.title, url: t.url, active: tab?.id === t.id, unloaded: !t.view, groupId: t.groupId ?? null, pinned: !!t.pinned, loading: t.loading })),
      groups: this.groups.filter((g) => g.env === envId).map((g) => ({ ...g, hex: GROUP_COLORS[g.color] ?? g.color })),
      split: this.isSplit(envId),
      /** The active tab is on a sign-in or MFA page (the MFA code button only shows then). */
      signingIn: !!wc && signingIn(wc.getURL()),
      url: tab?.url ?? '',
      canBack: !!wc?.navigationHistory.canGoBack(),
      canForward: !!wc?.navigationHistory.canGoForward(),
      zoom: tab ? Math.round(Math.pow(1.2, tab.zoom) * 100) : 100,
      closedCount: this.closed.filter((c) => c.env === envId).length,
    };
  }

  // ---------- lifecycle ----------

  /** The env's active tab, created (or reloaded) if needed. */
  async ensure(envId: string): Promise<Tab> {
    const t = this.activeTab(envId);
    if (t) {
      await this.load(t);
      return t;
    }
    return this.newTab(envId);
  }

  async newTab(envId: string, url?: string, opts: { after?: string; background?: boolean; groupId?: string; ext?: boolean } = {}): Promise<Tab> {
    const env = this.env(envId);
    const zoom = Math.log(this.d.cfg.defaultZoom / 100) / Math.log(1.2); // Chromium zoom levels are powers of 1.2
    const tab: Tab = { id: newId(), env: env.id, view: null, title: env.id, url: url ?? env.url, lastUsed: Date.now(), zoom: Math.round(zoom * 100) / 100, loading: true, groupId: opts.groupId };
    const i = opts.after ? this.tabs.findIndex((t) => t.id === opts.after) : -1;
    if (i >= 0) {
      tab.groupId ??= this.tabs[i].groupId;
      this.tabs.splice(i + 1, 0, tab);
    } else this.tabs.push(tab);
    if (opts.ext) this.extTabs.add(tab.id);
    if (!opts.background || !this.active.get(env.id)) this.active.set(env.id, tab.id);
    if (!opts.background) await this.load(tab);
    this.d.onSessionChange();
    return tab;
  }

  async select(tabId: string) {
    const t = this.byId(tabId);
    if (!t) return;
    this.active.set(t.env, t.id);
    t.lastUsed = Date.now();
    await this.load(t);
    if (t.view) this.exts.get(t.env)?.selectTab(t.view.webContents);
    this.d.onSessionChange();
  }

  /** Ctrl+Tab / Ctrl+1..9 within the current env. */
  cycle(envId: string, dir: 1 | -1) {
    const ts = this.forEnv(envId).filter((t) => !this.collapsed(t));
    if (!ts.length) return;
    const i = ts.findIndex((t) => t.id === this.active.get(envId));
    return this.select(ts[(i + dir + ts.length) % ts.length].id);
  }

  selectIndex(envId: string, n: number) {
    const ts = this.forEnv(envId);
    const t = n === 9 ? ts[ts.length - 1] : ts[n - 1];
    if (t) return this.select(t.id);
  }

  private collapsed(t: Tab) {
    return !!t.groupId && !!this.groups.find((g) => g.id === t.groupId)?.collapsed && this.active.get(t.env) !== t.id;
  }

  close(tabId: string) {
    const t = this.byId(tabId);
    if (!t) return;
    const order = this.forEnv(t.env);
    const pos = order.indexOf(t);
    this.closed.push(this.save(t));
    this.closed = this.closed.slice(-25);
    this.destroyView(t);
    this.extTabs.delete(t.id);
    if (this.split.get(t.env)?.includes(t.id)) this.split.delete(t.env);
    this.tabs = this.tabs.filter((x) => x !== t);
    if (this.active.get(t.env) === t.id) {
      const rest = this.forEnv(t.env);
      if (rest.length) this.active.set(t.env, rest[Math.min(pos, rest.length - 1)].id);
      else this.active.delete(t.env);
    }
    this.dropEmptyGroups();
    this.d.onSessionChange();
  }

  closeOthers(tabId: string) {
    const t = this.byId(tabId);
    if (t) for (const x of this.forEnv(t.env)) if (x !== t && !x.pinned) this.close(x.id);
  }

  closeRight(tabId: string) {
    const t = this.byId(tabId);
    if (!t) return;
    const order = this.forEnv(t.env);
    for (const x of order.slice(order.indexOf(t) + 1)) if (!x.pinned) this.close(x.id);
  }

  async reopenClosed(envId?: string) {
    const i = envId ? this.closed.map((c) => c.env).lastIndexOf(envId) : this.closed.length - 1;
    if (i < 0) return;
    const [s] = this.closed.splice(i, 1);
    const t = await this.newTab(s.env, s.url, { groupId: this.groups.some((g) => g.id === s.groupId) ? s.groupId : undefined });
    t.pinned = s.pinned;
    t.zoom = s.zoom ?? 0;
    t.view?.webContents.setZoomLevel(t.zoom);
    return t;
  }

  duplicate(tabId: string) {
    const t = this.byId(tabId);
    if (t) return this.newTab(t.env, t.view?.webContents.getURL() || t.url, { after: t.id });
  }

  pin(tabId: string, on: boolean) {
    const t = this.byId(tabId);
    if (!t) return;
    t.pinned = on;
    if (on) t.groupId = undefined;
    this.dropEmptyGroups();
    this.d.onSessionChange();
  }

  /** Drag-and-drop: put tabId before beforeId (or at the end of its env when beforeId is null). */
  move(tabId: string, beforeId: string | null) {
    const t = this.byId(tabId);
    if (!t || t.id === beforeId) return;
    this.tabs = this.tabs.filter((x) => x !== t);
    const before = beforeId ? this.byId(beforeId) : undefined;
    if (before && before.env === t.env) {
      this.tabs.splice(this.tabs.indexOf(before), 0, t);
      t.pinned = before.pinned;
      // Dropping inside a group joins it; dropping elsewhere leaves it.
      t.groupId = before.groupId;
    } else this.tabs.push(t);
    this.dropEmptyGroups();
    this.d.onSessionChange();
  }

  // ---------- groups ----------

  newGroup(tabId: string, name = '', color?: string) {
    const t = this.byId(tabId);
    if (!t) return;
    const used = new Set(this.groups.filter((g) => g.env === t.env).map((g) => g.color));
    const g: TabGroup = { id: newId(), env: t.env, name, color: color ?? Object.keys(GROUP_COLORS).find((c) => !used.has(c)) ?? 'grey', collapsed: false };
    this.groups.push(g);
    t.groupId = g.id;
    t.pinned = false;
    this.d.onSessionChange();
    return g;
  }

  setGroup(tabId: string, groupId: string | null) {
    const t = this.byId(tabId);
    if (!t) return;
    t.groupId = groupId ?? undefined;
    if (groupId) {
      t.pinned = false;
      // Keep a group's tabs together: move the tab after the group's last tab.
      const members = this.forEnv(t.env).filter((x) => x.groupId === groupId && x !== t);
      if (members.length) {
        this.tabs = this.tabs.filter((x) => x !== t);
        this.tabs.splice(this.tabs.indexOf(members[members.length - 1]) + 1, 0, t);
      }
    }
    this.dropEmptyGroups();
    this.d.onSessionChange();
  }

  updateGroup(groupId: string, patch: Partial<Pick<TabGroup, 'name' | 'color' | 'collapsed'>>) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return;
    Object.assign(g, patch);
    // Collapsing the group that holds the active tab moves you to the next visible tab.
    if (patch.collapsed) {
      const act = this.activeTab(g.env);
      if (act?.groupId === g.id) {
        const next = this.forEnv(g.env).find((t) => t.groupId !== g.id);
        if (next) void this.select(next.id);
      }
    }
    this.d.onSessionChange();
  }

  ungroup(groupId: string) {
    for (const t of this.tabs) if (t.groupId === groupId) t.groupId = undefined;
    this.groups = this.groups.filter((g) => g.id !== groupId);
    this.d.onSessionChange();
  }

  closeGroup(groupId: string) {
    for (const t of this.tabs.filter((x) => x.groupId === groupId)) this.close(t.id);
    this.groups = this.groups.filter((g) => g.id !== groupId);
    this.d.onSessionChange();
  }

  private dropEmptyGroups() {
    this.groups = this.groups.filter((g) => this.tabs.some((t) => t.groupId === g.id));
  }

  // ---------- navigation ----------

  /** After closing a tab: load whichever tab is now active, if any are left. */
  async ensureIfAny(envId: string) {
    const t = this.activeTab(envId);
    if (t) await this.load(t);
  }

  activeWc(envId: string) {
    return this.activeTab(envId)?.view?.webContents;
  }

  async go(envId: string, url: string) {
    const t = await this.ensure(envId);
    await t.view!.webContents.loadURL(url).catch(() => undefined);
  }

  zoom(envId: string, how: 'in' | 'out' | 'reset') {
    const t = this.activeTab(envId);
    if (!t?.view) return;
    t.zoom = how === 'reset' ? Math.log(this.d.cfg.defaultZoom / 100) / Math.log(1.2) : Math.max(-3, Math.min(5, t.zoom + (how === 'in' ? 0.5 : -0.5)));
    t.view.webContents.setZoomLevel(t.zoom);
    this.d.onSessionChange();
  }

  // ---------- memory ----------

  /** Unload tabs not used for a while. They keep their place and reopen (still logged in) when selected. */
  unloadIdle(minutes: number, visible: WebContentsView | undefined) {
    if (!minutes) return 0;
    let n = 0;
    for (const t of this.tabs) {
      if (t.view && t.view !== visible && Date.now() - t.lastUsed > minutes * 60_000) {
        this.destroyView(t);
        n++;
      }
    }
    return n;
  }

  touch(view: WebContentsView | undefined) {
    const t = this.tabs.find((x) => x.view && x.view === view);
    if (t) t.lastUsed = Date.now();
  }

  private destroyView(t: Tab) {
    if (!t.view) return;
    t.url = t.view.webContents.getURL() || t.url;
    this.d.win.contentView.removeChildView(t.view);
    t.view.webContents.close();
    t.view = null;
  }

  // ---------- session save / restore ----------

  private save(t: Tab): SavedTab {
    return { id: t.id, env: t.env, url: t.view?.webContents.getURL() || t.url, title: t.title, groupId: t.groupId, pinned: t.pinned, zoom: t.zoom };
  }

  toSession(): Session {
    return { tabs: this.tabs.map((t) => this.save(t)), groups: this.groups, active: Object.fromEntries(this.active) };
  }

  /** Bring back last session's tabs, unloaded until you open them. */
  restore(s: Session) {
    const envs = new Set(this.d.cfg.envs.map((e) => e.id));
    this.tabs = s.tabs.filter((t) => envs.has(t.env)).map((t) => ({ ...t, view: null, lastUsed: Date.now(), zoom: t.zoom ?? 0, loading: false }));
    this.groups = s.groups.filter((g) => this.tabs.some((t) => t.groupId === g.id));
    for (const [env, id] of Object.entries(s.active)) if (this.byId(id)) this.active.set(env, id);
  }

  // ---------- one web view ----------

  /** Things set up once per env session: SN Utils, downloads, spell check. */
  private async prepareSession(env: Env) {
    if (this.sessionsReady.has(env.id)) return;
    this.sessionsReady.add(env.id);
    const ses = session.fromPartition(partitionFor(env));
    ses.setSpellCheckerEnabled(this.d.cfg.spellcheck);
    ses.setSpellCheckerLanguages([this.d.cfg.spellcheckLanguage]);
    ses.on('will-download', (_e, item) => {
      const dl: Download = { id: newId(), file: item.getFilename(), path: '', state: 'progressing', received: 0, total: item.getTotalBytes(), at: new Date().toISOString() };
      item.setSavePath(uniquePath(path.join(app.getPath('downloads'), item.getFilename())));
      dl.path = item.getSavePath();
      this.downloads.unshift(dl);
      this.downloads = this.downloads.slice(0, 30);
      item.on('updated', (_ev, st) => { dl.state = st; dl.received = item.getReceivedBytes(); this.d.push(); });
      item.once('done', (_ev, st) => {
        dl.state = st;
        dl.received = item.getReceivedBytes();
        this.d.push(st === 'completed' ? `Downloaded ${dl.file}` : `Download ${st}: ${dl.file}`);
      });
      this.d.push();
    });
    const cfg = this.d.cfg;
    let status: string;
    if (!cfg.snUtilsPath) status = 'SN Utils: not configured';
    else if (!fs.existsSync(path.join(cfg.snUtilsPath, 'manifest.json'))) status = `SN Utils: no manifest.json in ${cfg.snUtilsPath}`;
    else {
      try {
        // Before loading SN Utils, so its background script gets chrome.tabs.create and friends.
        if (!this.exts.has(env.id)) this.exts.set(env.id, this.chromeApis(env, ses));
        const ext = await ses.extensions.loadExtension(cfg.snUtilsPath, { allowFileAccess: false });
        this.extIds.set(env.id, ext.id);
        status = `SN Utils ${ext.version} loaded`;
      } catch (e) {
        status = `SN Utils failed: ${(e as Error).message}`;
      }
    }
    this.extStatus.set(env.id, status);
  }

  private byWc(wc: Electron.WebContents) {
    return this.tabs.find((t) => t.view?.webContents === wc);
  }

  /** How SN Utils' tab and window requests map onto this app's tabs. */
  private chromeApis(env: Env, ses: Electron.Session) {
    const open = async (url: string | undefined, active: boolean) => {
      const t = await this.newTab(env.id, url, { after: this.active.get(env.id), background: true, ext: true });
      if (active) { await this.select(t.id); await this.d.reveal(env.id); } else await this.load(t);
      this.d.push();
      return t;
    };
    // Loaded here, not at the top: it needs Electron running (the unit tests load this file in plain Node).
    const { ElectronChromeExtensions: Exts } = require('electron-chrome-extensions') as typeof import('electron-chrome-extensions');
    return new Exts({
      session: ses,
      createTab: async (details) => {
        const t = await open(typeof details.url === 'string' ? details.url : undefined, details.active !== false);
        return [t.view!.webContents, this.d.win];
      },
      selectTab: (wc) => {
        const t = this.byWc(wc);
        if (t) void this.select(t.id).then(() => this.d.reveal(t.env));
      },
      // Also called when a page is destroyed, e.g. an idle tab unloaded to save memory: only close on a real request.
      removeTab: (wc) => {
        if (wc.isDestroyed()) return;
        const t = this.byWc(wc);
        if (t) { this.close(t.id); this.d.push(); }
      },
      // No real windows here: each URL becomes a tab.
      createWindow: async (details) => {
        const urls = details.url === undefined ? [undefined] : Array.isArray(details.url) ? details.url : [details.url];
        for (const [i, u] of urls.entries()) await open(u, i === 0 && details.focused !== false);
        return this.d.win;
      },
    });
  }

  /** Opens one of SN Utils' own pages (e.g. manage.html) in this env. */
  async openExtPage(envId: string, page: string) {
    const id = this.extIds.get(envId);
    if (!id) return false;
    await this.newTab(envId, `chrome-extension://${id}/${page.replace(/^\/+/, '')}`, { ext: true });
    return true;
  }

  /** Shows SN Utils' popup for the env's current tab, below the given point of the window. */
  async extPopup(envId: string, anchor: { x: number; y: number; width: number; height: number }) {
    const exts = this.exts.get(envId);
    const id = this.extIds.get(envId);
    const wc = this.activeWc(envId);
    if (!exts || !id || !wc) return false;
    (exts as any).api.browserAction.activateClick({ extensionId: id, tabId: wc.id, anchorRect: anchor, alignment: 'bottom left' });
    return true;
  }

  private async load(tab: Tab) {
    if (tab.view) return;
    const env = this.env(tab.env);
    await this.prepareSession(env);
    const view = new WebContentsView({ webPreferences: { partition: partitionFor(env), spellcheck: this.d.cfg.spellcheck, preload: path.join(__dirname, 'env-preload.js') } });
    const wc = view.webContents;
    this.d.guardFocus(wc);
    this.exts.get(env.id)?.addTab(wc, this.d.win);
    tab.view = view;
    tab.loading = true;

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!this.allowedHost(env, url, tab)) {
        this.d.openExternal(url);
        return { action: 'deny' };
      }
      // Real popups (reference lookups, slushbuckets) need their opener, so they stay as child windows.
      if (disposition === 'new-window') {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 1000, height: 720, autoHideMenuBar: true } };
      }
      void this.newTab(env.id, url, { after: tab.id, background: disposition === 'background-tab', ext: this.extTabs.has(tab.id) }).then(() => this.d.push());
      return { action: 'deny' };
    });
    // Keep each tab on its own instance: other sites open in your normal browser.
    // A hand-off to single sign-on comes back to the instance's own login.do instead, where auto-login works.
    const lock = (e: Electron.Event, url: string, popup = false) => {
      if (this.allowedHost(env, url, tab)) return;
      e.preventDefault();
      if (!popup && looksLikeSso(url)) this.toLocalLogin(tab, env);
      else this.d.openExternal(url);
    };
    wc.on('will-navigate', (e) => lock(e, e.url));
    wc.on('will-redirect', (e) => { if (e.isMainFrame) lock(e, e.url); });
    // Remember what the tab was opening, so it can go there once you're signed in.
    wc.on('did-start-navigation', (e) => {
      // Mid sign-in (after a detour to login.do), keep the page you first asked for, not the redirects along the way.
      if (e.isMainFrame && !e.isSameDocument && !(this.ssoBounce.has(tab.id) && this.wanted.has(tab.id)) && this.allowedHost(env, e.url) && !signingIn(e.url) && !/^\/?$/.test(new URL(e.url).pathname)) this.wanted.set(tab.id, e.url);
    });
    // Popups (reference lookups) keep their opener but get the same rules: no other sites, no further popups.
    wc.on('did-create-window', (child) => {
      child.webContents.on('will-navigate', (e) => lock(e, e.url, true));
      child.webContents.setWindowOpenHandler(({ url }) => { if (!this.allowedHost(env, url, tab)) this.d.openExternal(url); return { action: 'deny' }; });
    });
    wc.on('before-input-event', (e, input) => {
      const s = this.d.matchShortcut(input);
      if (!s) return;
      e.preventDefault();
      if (s === 'devtools') wc.openDevTools({ mode: 'detach' });
      else this.d.onShortcut(s);
    });
    wc.on('before-mouse-event', (_e, i) => { if (i.type === 'mouseDown') this.d.onMouseDown(wc); });
    wc.on('page-title-updated', (_e, title) => {
      tab.title = cleanTitle(title) || env.id;
      if (!signingIn(wc.getURL())) this.d.onHistory({ env: env.id, url: wc.getURL(), title: tab.title, at: new Date().toISOString() });
      this.d.push();
    });
    wc.on('did-start-loading', () => { tab.loading = true; this.d.push(); });
    wc.on('did-stop-loading', () => { tab.loading = false; this.d.push(); });
    wc.on('did-navigate', (_e, url) => {
      tab.url = url;
      // Signed in after a detour to login.do: carry on to the page you were opening.
      const wanted = this.wanted.get(tab.id);
      if (wanted && this.ssoBounce.has(tab.id) && this.loginAttempt.has(tab.id) && this.allowedHost(env, url) && !signingIn(url)) {
        this.wanted.delete(tab.id);
        this.ssoBounce.delete(tab.id);
        if (url !== wanted) void wc.loadURL(wanted).catch(() => undefined);
      }
      this.d.onSessionChange();
      this.d.push();
    });
    wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) { tab.url = url; this.d.push(); } });
    wc.on('did-finish-load', () => void this.autofill(tab));
    wc.on('found-in-page', (_e, r) => this.d.win.webContents.send('found', { active: r.activeMatchOrdinal, total: r.matches }));
    wc.on('context-menu', (_e, p) => this.contextMenu(tab, env, p));
    if (env.prod) {
      // Covers the classic UI and forms inside the Next Experience iframe. Checked per load, so the option applies live.
      wc.on('did-frame-finish-load', () => {
        if (!this.d.cfg.prodGuard) return;
        for (const f of wc.mainFrame.framesInSubtree) f.executeJavaScript(PROD_GUARD).catch(() => undefined);
      });
    }
    // A whole new page (e.g. native UI → portal) can be handed a fresh frame that Electron doesn't draw until the
    // view is hidden and shown again. When the visible tab finishes a full load: redraw, and nudge its size.
    // Native UI → portal (or workspace) can leave the old page on screen until the view is hidden and shown again,
    // which is what switching tabs does. So when a link takes you to a different kind of page, do just that.
    const kindOf = (url: string) => {
      try {
        const p = new URL(url).pathname.toLowerCase();
        if (p.startsWith('/now/')) return 'workspace';
        if (/\.do$/.test(p) || p === '/') return 'native';
        return 'portal:' + p.split('/')[1];
      } catch { return ''; }
    };
    let lastKind = kindOf(tab.url);
    let flipPending = false;
    const flip = () => {
      const v = tab.view;
      if (!v || wc.isDestroyed() || !this.d.isShown(v)) return;
      v.setVisible(false);
      setTimeout(() => { if (!wc.isDestroyed() && this.d.isShown(v)) v.setVisible(true); wc.invalidate(); this.d.relayout(); }, 30);
      this.repaints++;
    };
    wc.on('did-navigate', (_e, url) => {
      const k = kindOf(url);
      if (k !== lastKind) { lastKind = k; flipPending = true; }
      if (!wc.isDestroyed()) wc.invalidate();
    });
    wc.on('dom-ready', () => { if (flipPending) flip(); });
    wc.on('did-finish-load', () => { if (flipPending) { flipPending = false; flip(); } });
    wc.on('focus', () => {
      // In split view, the pane you click becomes the active tab (address bar, shortcuts).
      if (this.split.get(env.id)?.includes(tab.id) && this.active.get(env.id) !== tab.id) { this.active.set(env.id, tab.id); this.d.push(); }
    });
    view.setBounds(this.d.pageBounds()); // the right size from the start, not 0×0
    this.d.win.contentView.addChildView(view);
    view.setVisible(false);
    if (tab.zoom) wc.setZoomLevel(tab.zoom);
    void wc.loadURL(tab.url).catch(() => undefined);
  }

  private contextMenu(tab: Tab, env: Env, p: Electron.ContextMenuParams) {
    const wc = tab.view!.webContents;
    const items: MenuItemConstructorOptions[] = [];
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
      items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    }
    if (p.linkURL) {
      const inEnv = this.allowedHost(env, p.linkURL);
      items.push(
        inEnv ? { label: 'Open link in new tab', click: () => void this.newTab(env.id, p.linkURL, { after: tab.id, background: true }).then(() => this.d.push()) }
          : { label: 'Open link in your browser', click: () => this.d.openExternal(p.linkURL) },
        { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' },
      );
    }
    if (p.isEditable) items.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
    else if (p.selectionText) items.push({ role: 'copy' }, { type: 'separator' });
    const url = wc.getURL();
    items.push(
      { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Copy page address', click: () => clipboard.writeText(url) },
      { label: 'Bookmark this page', click: () => this.d.bookmark(env.id, url, tab.title) },
      {
        label: 'Open this page in',
        submenu: this.d.cfg.envs.filter((e) => e.id !== env.id).map((e) => ({ label: e.id, click: () => this.d.openInEnv(e.id, url) })),
      },
      { label: 'Print…', click: () => wc.print() },
      { type: 'separator' },
      { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) },
    );
    Menu.buildFromTemplate(items).popup({ window: this.d.win });
  }

  /** Right-click menu for a tab in the tab strip. */
  tabMenu(tabId: string) {
    const t = this.byId(tabId);
    if (!t) return;
    const groups = this.groups.filter((g) => g.env === t.env);
    const items: MenuItemConstructorOptions[] = [
      { label: 'New tab to the right', click: () => void this.newTab(t.env, undefined, { after: t.id }).then(() => this.d.push()) },
      { label: 'Duplicate', click: () => void this.duplicate(t.id)?.then(() => this.d.push()) },
      { label: 'Split view with this tab', enabled: this.active.get(t.env) !== t.id, click: () => void this.toggleSplit(t.env, t.id).then(() => this.d.push()) },
      { label: 'Reload', enabled: !!t.view, click: () => t.view?.webContents.reload() },
      { type: 'separator' },
      { label: t.pinned ? 'Unpin' : 'Pin', click: () => { this.pin(t.id, !t.pinned); this.d.push(); } },
      { label: 'Add to new group', click: () => { this.newGroup(t.id); this.d.push(); } },
      ...(groups.length ? [{ label: 'Add to group', submenu: groups.map((g) => ({ label: g.name || `(${g.color})`, type: 'radio' as const, checked: t.groupId === g.id, click: () => { this.setGroup(t.id, g.id); this.d.push(); } })) }] : []),
      ...(t.groupId ? [{ label: 'Remove from group', click: () => { this.setGroup(t.id, null); this.d.push(); } }] : []),
      { type: 'separator' },
      { label: 'Open in', submenu: this.d.cfg.envs.filter((e) => e.id !== t.env).map((e) => ({ label: e.id, click: () => this.d.openInEnv(e.id, t.view?.webContents.getURL() || t.url) })) },
      { label: 'Copy address', click: () => clipboard.writeText(t.view?.webContents.getURL() || t.url) },
      { label: 'Bookmark', click: () => this.d.bookmark(t.env, t.view?.webContents.getURL() || t.url, t.title) },
      { type: 'separator' },
      { label: 'Close', accelerator: 'CmdOrCtrl+W', click: () => { this.close(t.id); this.d.push(); } },
      { label: 'Close other tabs', click: () => { this.closeOthers(t.id); this.d.push(); } },
      { label: 'Close tabs to the right', click: () => { this.closeRight(t.id); this.d.push(); } },
    ];
    Menu.buildFromTemplate(items).popup({ window: this.d.win });
  }

  /** Right-click menu for a group label. Renaming is done in the app (needs a text box). */
  groupMenu(groupId: string, rename: () => void) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return;
    Menu.buildFromTemplate([
      { label: 'Rename…', click: rename },
      { label: 'Colour', submenu: Object.keys(GROUP_COLORS).map((c) => ({ label: c[0].toUpperCase() + c.slice(1), type: 'radio' as const, checked: g.color === c, click: () => { this.updateGroup(g.id, { color: c }); this.d.push(); } })) },
      { label: g.collapsed ? 'Expand' : 'Collapse', click: () => { this.updateGroup(g.id, { collapsed: !g.collapsed }); this.d.push(); } },
      { label: 'New tab in group', click: () => void this.newTab(g.env, undefined, { groupId: g.id, after: this.forEnv(g.env).filter((t) => t.groupId === g.id).pop()?.id }).then(() => this.d.push()) },
      { type: 'separator' },
      { label: 'Ungroup', click: () => { this.ungroup(g.id); this.d.push(); } },
      { label: 'Close group', click: () => { this.closeGroup(g.id); this.d.push(); } },
    ]).popup({ window: this.d.win });
  }

  downloadsMenu() {
    const items: MenuItemConstructorOptions[] = this.downloads.length
      ? this.downloads.map((dl) => ({
        label: `${dl.file}${dl.state === 'progressing' ? ` (${dl.total ? Math.round((dl.received / dl.total) * 100) + '%' : '…'})` : dl.state === 'completed' ? '' : ` (${dl.state})`}`,
        submenu: [
          { label: 'Open', enabled: dl.state === 'completed', click: () => void shell.openPath(dl.path) },
          { label: 'Show in folder', enabled: dl.state === 'completed', click: () => shell.showItemInFolder(dl.path) },
        ],
      }))
      : [{ label: 'No downloads yet', enabled: false }];
    items.push({ type: 'separator' }, { label: 'Open Downloads folder', click: () => void shell.openPath(app.getPath('downloads')) });
    Menu.buildFromTemplate(items).popup({ window: this.d.win });
  }

  // ---------- auto-login ----------

  /** ServiceNow sent the tab to single sign-on: go to the instance's login.do instead (once; if that redirects too, stop). */
  private toLocalLogin(tab: Tab, env: Env) {
    const wc = tab.view?.webContents;
    if (!wc) return;
    if (Date.now() - (this.ssoBounce.get(tab.id) ?? 0) < 15_000) {
      this.autofillPaused.add(env.id);
      this.d.push(`${env.id}: login.do also sends you to single sign-on, so the app can't sign you in there.`);
      return;
    }
    this.ssoBounce.set(tab.id, Date.now());
    void wc.loadURL(loginUrl(env.url)).catch(() => undefined);
  }

  /** Fill and submit the instance's own login form, once. A second login page straight after means it failed: stop. */
  async autofill(tab: Tab) {
    const env = this.env(tab.env);
    const wc = tab.view?.webContents;
    if (!wc || !this.d.bw.unlocked || this.autofillPaused.has(env.id)) return;
    if (!this.d.cfg.autoLogin || env.autoLogin === false) return;
    let host = '';
    try { host = new URL(wc.getURL()).host; } catch { return; }
    if (host !== new URL(env.url).host) return; // never fill another site's form
    // ServiceNow draws its login and MFA pages after loading, so on those pages look a few times before giving up.
    const url = wc.getURL();
    const tries = LOGIN_PATH.test(new URL(url).pathname) ? 8 : 1;
    for (let i = 0; i < tries; i++) {
      if (i) await sleep(600);
      if (tab.view?.webContents !== wc || wc.isDestroyed() || wc.getURL() !== url) return;
      const page = await wc.executeJavaScript(DETECT_LOGIN).catch(() => null) as { password: boolean; passkey: boolean; method: boolean; other: boolean } | null;
      if (!page) return;
      if (page.password) return this.fillPassword(tab, env, wc);
      if (page.passkey || page.method || page.other) return this.passkeyStep(tab, env, wc, page);
    }
  }

  /** A password form: fill it from Bitwarden and submit. A second login page within 30 seconds means it failed: stop. */
  private async fillPassword(tab: Tab, env: Env, wc: Electron.WebContents) {
    let c: BwItem;
    try {
      c = await this.d.bw.item(env.bitwardenItem, env.url);
    } catch (e) {
      this.d.push(`${env.id}: ${(e as Error).message}`);
      return;
    }
    const last = this.loginAttempt.get(tab.id) ?? 0;
    if (Date.now() - last < 30_000) {
      this.autofillPaused.add(env.id);
      this.d.push(`${env.id}: login failed, so auto-login is paused to avoid locking your account. Check the Bitwarden item, then click Retry login.`);
      return;
    }
    const filled = await wc.executeJavaScript(loginScript(c.username, c.password)).catch(() => false);
    if (filled) this.loginAttempt.set(tab.id, Date.now());
  }

  /**
   * The MFA page, when Bitwarden has a passkey for this site: press the passkey button, or pick the passkey method and
   * continue, or take "Try another way" from the email code. Each step at most once per 30 seconds per tab, so a page
   * that doesn't move on can't loop; if it stalls, the buttons are still there for you.
   */
  private async passkeyStep(tab: Tab, env: Env, wc: Electron.WebContents, page: { passkey: boolean; method: boolean; other: boolean }) {
    if (!this.d.cfg.passkeys) return;
    const site = new URL(env.url).hostname;
    const pks = await this.d.bw.passkeys(env.bitwardenItem, env.url).catch(() => []);
    if (!pks.some((p) => rpIdAllowed(p.rpId, site))) return;
    const step = page.passkey ? 'press' : page.method ? 'choose' : 'other';
    const key = `${tab.id}:${step}`;
    if (Date.now() - (this.mfaStep.get(key) ?? 0) < 30_000) return;
    this.mfaStep.set(key, Date.now());
    if (step === 'press') this.passkeyAttempt.set(tab.id, Date.now());
    // As a user gesture, so the page's passkey request counts as coming from a click.
    await wc.executeJavaScript(step === 'press' ? PRESS_PASSKEY_BUTTON : step === 'choose' ? CHOOSE_PASSKEY_METHOD : PRESS_TRY_ANOTHER, true).catch(() => undefined);
    // "Try another way" and the method list can change the page without loading a new one: look again shortly.
    if (step !== 'press') setTimeout(() => void this.autofill(tab), 1200);
  }

  retryLogin(envId: string) {
    this.autofillPaused.delete(envId);
    for (const t of this.forEnv(envId)) { this.loginAttempt.delete(t.id); this.passkeyAttempt.delete(t.id); for (const k of this.mfaStep.keys()) if (k.startsWith(t.id + ':')) this.mfaStep.delete(k); }
    const t = this.activeTab(envId);
    if (t) void this.autofill(t);
  }

  resumeAll() {
    this.autofillPaused.clear();
    this.loginAttempt.clear();
    this.passkeyAttempt.clear();
    this.mfaStep.clear();
    for (const t of this.tabs) void this.autofill(t);
  }
}

export const partitionFor = (env: Env) => `persist:env-${env.id.toLowerCase()}`;

function uniquePath(p: string) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; ; i++) {
    const c = path.join(dir, `${name} (${i})${ext}`);
    if (!fs.existsSync(c)) return c;
  }
}
