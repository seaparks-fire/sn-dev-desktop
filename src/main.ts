import path from 'path';
import fs from 'fs';
import {
  app, BrowserWindow, WebContentsView, ipcMain, session, shell, clipboard, Notification, powerMonitor, globalShortcut,
  dialog, Menu, Tray, nativeImage, nativeTheme, screen, net, desktopCapturer,
} from 'electron';
import { loadConfig, saveConfig, configPath, Config, Env } from './config';
import { SCHEMA, DEFAULTS, SettingKey, validate, validateEnvs, parseAccelerator, matches, toElectronAccelerator, ShortcutAction, SHORTCUT_ACTIONS } from './settings';
import { Bitwarden } from './bitwarden';
import { SnClient, AuthError, dv, rv } from './servicenow';
import { fetchJobs, fetchQueue, fetchJobDetails, diffJobs, Job } from './work';
import { Store, newId, WebAppName } from './store';
import { plainChromeUA } from './ua';
import { choosePasskey, makeAssertion, rpIdAllowed } from './passkey';
import { dueStatus, dayKey, weekText, wrapText, standupText } from './today';
import { searchCode, Hit } from './codesearch';
import { buildPrompt, PromptMode } from './claudeprompt';
import { shouldKeepActive } from './presence';
import { FOCUS_COMPOSER } from './inject';
import {
  myChanges, tailLogs, slowTransactions, myUpdateSets, preflight, releaseNotesPrompt, runAtfSuite, fetchForCompare, diffLines,
  COMPARE_FIELDS, findSysId, selfTest, Check,
} from './devtools';
import { EnvTabs, Shortcut, partitionFor } from './tabs';
import { resolveAddress } from './address';
import { exportData, importData } from './backup';
import { startUpdater, UpdateState } from './updater';
import { inspectCatalogItem, catalogMarkdown, executionMap, widgetUsage, runQuery, recordHistory, aclView, updateSetStatus, emailTrace, findProperties, compareProperties, reviewPrompt } from './devtools2';
import { explainText, toGlideRecord, fromGlideRecord } from './query';
import { msStepScript } from './inject';
import { Meeting, Mail, meetingsFromLabels, meetingsFromIcs, parseMailItems, nextMeeting, currentMeeting, READ_CALENDAR, READ_INBOX, READ_UNREAD, READ_JOIN_LINK, openEventScript, openItemScript } from './calendar';

// Heights shared with the renderer (it draws these strips; web views sit below them).
const L = { sidebar: 200, slim: 56, minMain: 720, toast: 340, header: 44, tabstrip: 34, toolbar: 38, bookmarks: 30, banner: 30, panelHead: 40, handle: 6 };
const APP_ID = 'au.personal.sn-dev-desktop';

type Section = 'today' | 'work' | 'browser' | 'code' | 'tools' | 'notes' | 'outlook' | 'teams' | 'claude' | 'settings' | 'history';
const WEB_APPS: Record<WebAppName, { partition: string; popupHosts: RegExp }> = {
  outlook: { partition: 'persist:m365', popupHosts: /(^|\.)(microsoft|microsoftonline|office|office365|live|sharepoint|skype|cloud\.microsoft|microsoft365)(\.com)?$/ },
  teams: { partition: 'persist:m365', popupHosts: /(^|\.)(microsoft|microsoftonline|office|office365|live|sharepoint|skype|cloud\.microsoft|microsoft365)(\.com)?$/ },
  claude: { partition: 'persist:claude', popupHosts: /(^|\.)(claude\.ai|anthropic\.com|google\.com)$/ },
};
const isWebApp = (s: string): s is WebAppName => s in WEB_APPS;

let win: BrowserWindow;
let cfg: Config;
let bw: Bitwarden;
let store: Store;
let tabs: EnvTabs;
let tray: Tray | null = null;
let quitting = false;
let syncTimer: NodeJS.Timeout | null = null;
let updater = { check: () => undefined as void, install: () => undefined as void };
let updateState: UpdateState = { status: 'off' };
const appViews = new Map<WebAppName, WebContentsView>();
const appLastUsed = new Map<WebAppName, number>();
const unread: Record<WebAppName, number> = { outlook: 0, teams: 0, claude: 0 };
const titleCounts = new Set<WebAppName>(); // apps whose page title carries an unread count
const authBlocked = new Map<string, string>(); // env id -> why REST calls are paused
const logSeen = new Map<string, Set<string>>();
const liveNotifications = new Set<Notification>(); // kept referenced so click handlers survive GC
const smoke = { external: [] as string[], notifications: [] as { kind: string; title: string; body: string; silent: boolean }[], sounds: [] as string[], lastMenu: null as Electron.Menu | null };

const state = {
  section: 'today' as Section,
  env: '',
  overlay: false,
  dragging: false,
  jobs: [] as Job[],
  queue: [] as Job[],
  queueError: null as string | null,
  lastSync: null as string | null,
  syncing: false,
  syncError: null as string | null,
  presence: true,
  screenLocked: false,
  message: null as string | null,
  atf: null as null | { env: string; suite: string; pct: number; status: string; result?: unknown; error?: string },
  selfTest: null as null | { running: boolean; results: { env: string; checks: Check[] }[] },
  focusSession: null as null | { until: string; minutes: number; jobNumber?: string },
  meetings: [] as Meeting[],
  calendar: { source: null as null | 'outlook' | 'ics', status: '', updated: null as string | null, signIn: false },
  /** Microsoft 365 sign-in problem to show on Today, if any. */
  m365Status: '',
  /** Per non-PROD env: the update set and application scope you're in. */
  envInfo: {} as Record<string, { updateSet: string; updateSetId: string; isDefault: boolean; scope: string; checked: string } | { error: string }>,
  /** Last completed clone per env (ISO), read from PROD's clone history. */
  cloned: {} as Record<string, string>,
  cloneStatus: '',
  inbox: [] as Mail[],
  inboxStatus: '',
  feed: [] as { id: string; app: WebAppName; title: string; body: string; at: string }[],
  pausedForMeeting: null as null | { jobSysId: string; jobNumber: string; meetingId: string; title: string },
  /** The timer kept running while you were away: asks keep or remove when you're back. */
  away: null as null | { jobSysId: string; jobNumber: string; since: string; minutes: number },
  /** Past your finishing time on a day you worked: Today shows the wrap-up card. */
  wrapUp: false,
};

// ---------- helpers ----------

const envById = (id: string) => cfg.envs.find((e) => e.id === id);
const jobsFile = () => path.join(app.getPath('userData'), 'jobs.json');
const allJobs = () => [...state.jobs, ...state.queue];
const isSmoke = () => !!process.env.SNDD_SMOKE;

function openExternal(url: string) {
  if (isSmoke()) smoke.external.push(url);
  else if (/^https?:/i.test(url)) void shell.openExternal(url);
}

// Many things call push() in a burst (tab events, sync); send one update per tick.
let pushQueued = false;
function push(message?: string | null) {
  if (message !== undefined) state.message = message;
  if (pushQueued || !win || win.isDestroyed()) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    if (win.isDestroyed()) return;
    const { history: _h, session: _s, ...rest } = store.data;
    // Only the last fortnight of time entries is needed on screen (weekly text is built here).
    const since = new Date(Date.now() - 14 * 86400_000).toISOString();
    const storeLite = { ...rest, time: rest.time.filter((t) => !t.end || t.start >= since) };
    win.webContents.send('state', {
      ...state,
      prod: !!envById(state.env)?.prod,
      ext: tabs.extStatus.get(state.env) ?? '',
      extId: tabs.extIds.get(state.env) ?? '',
      browser: tabs.summary(state.env),
      tabCounts: Object.fromEntries(cfg.envs.map((e) => [e.id, tabs.forEnv(e.id).length])),
      bw: { unlocked: bw.unlocked, hasApiKey: bw.hasApiKey() },
      configPath: configPath(),
      store: storeLite,
      cfg,
      unread,
      authBlocked: Object.fromEntries(authBlocked),
      autofillPaused: [...tabs.autofillPaused],
      downloads: tabs.downloads.filter((d) => d.state === 'progressing').length,
      update: updateState,
      muted: muted(),
      panelWidth: panelWidth(),
      panelFloat: panelFloats(),
      layout: L,
    });
    state.message = null; // a message is shown once, not on every later update
  });
}

let saveTimer: NodeJS.Timeout | null = null;
/** Debounced save of tabs/history/window (these change constantly). */
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    store.data.session = tabs.toSession();
    store.save();
  }, 1000);
}

// ---------- REST with lockout protection ----------

/**
 * Runs a REST call for an env with its Bitwarden login. On a 401 it re-reads the vault once (the password may have
 * changed) and only retries if the password is different; otherwise REST for that env pauses until you retry,
 * so the app can't lock your account by repeating a bad password every few minutes.
 */
async function withSn<T>(envId: string, fn: (sn: SnClient, me: string, env: Env) => Promise<T>, opts: { force?: boolean } = {}): Promise<T> {
  const env = envById(envId);
  if (!env) throw new Error(`Unknown environment ${envId}`);
  if (authBlocked.has(env.id) && !opts.force) {
    throw new Error(`${env.id}: paused after a failed login so your account isn't locked. Fix the Bitwarden item, then use Options › Self-test (or unlock again).`);
  }
  const c = await bw.item(env.bitwardenItem, env.url);
  try {
    const out = await fn(new SnClient(env.url, c), c.username, env);
    if (authBlocked.delete(env.id)) push();
    return out;
  } catch (e) {
    if (!(e instanceof AuthError)) throw e;
    const fresh = await bw.refresh(env.bitwardenItem, env.url).catch(() => c);
    if (fresh.password !== c.password || fresh.username !== c.username) {
      try {
        const out = await fn(new SnClient(env.url, fresh), fresh.username, env);
        authBlocked.delete(env.id);
        return out;
      } catch (e2) {
        if (!(e2 instanceof AuthError)) throw e2;
        e = e2;
      }
    }
    authBlocked.set(env.id, (e as Error).message);
    push(`${env.id}: login refused, so background requests are paused to avoid locking your account. Check the Bitwarden item, then run Options › Self-test.`);
    throw e;
  }
}

// ---------- Outlook / Teams / Claude ----------

const preparedAppSessions = new Set<string>();
function prepareAppSession(partition: string) {
  if (preparedAppSessions.has(partition)) return;
  preparedAppSessions.add(partition);
  const ses = session.fromPartition(partition);
  // Teams treats a browser that says "Electron" as its own desktop app and shows a blank page, so present as plain Chrome.
  ses.setUserAgent(plainChromeUA(app.userAgentFallback, app.getName()));
  // Notifications go through our shim; calls need mic/camera; copying needs clipboard writes.
  // Camera, mic and screen sharing only for Teams' own pages (calls and meetings).
  const allowed = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  const teamsPage = (url: string) => { try { return isTeamsHost(new URL(url).hostname) || (isSmoke() && /\/(teams|l\/meetup-join)/.test(new URL(url).pathname)); } catch { return false; } };
  const ok = (perm: string, url: string) => allowed.has(perm) || ((perm === 'media' || perm === 'display-capture') && teamsPage(url));
  ses.setPermissionRequestHandler((wc, perm, cb, details) => cb(ok(perm, details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, perm, origin, details) => ok(perm, details?.requestingUrl || wc?.getURL() || origin || ''));
  // Electron has no screen picker of its own: offer screens and windows in a menu.
  ses.setDisplayMediaRequestHandler((req, cb) => {
    if (!teamsPage(req.frame?.url ?? '')) return cb({});
    void desktopCapturer.getSources({ types: ['screen', 'window'] }).then((sources) => {
      let chosen = false;
      Menu.buildFromTemplate(sources.map((s) => ({ label: s.name, click: () => { chosen = true; cb({ video: s }); } })))
        .popup({ window: BrowserWindow.getFocusedWindow() ?? win, callback: () => { setTimeout(() => { if (!chosen) cb({}); }, 0); } });
    }).catch(() => cb({}));
  });
  ses.setSpellCheckerLanguages([cfg.spellcheckLanguage]);
}

/** Teams and Outlook wrap links in Safe Links; the real address is in its "url" parameter. */
function unwrapLink(url: string): string {
  try {
    const u = new URL(url);
    if (/(^|\.)safelinks\.protection\.outlook\.com$/i.test(u.hostname) || /atp-safelinks/i.test(u.pathname)) return u.searchParams.get('url') || url;
  } catch { /* bad URL */ }
  return url;
}

/** The environment whose instance a link points at, if any. */
function envForUrl(url: string): Env | undefined {
  try {
    const u = new URL(url);
    return cfg.envs.find((e) => {
      try {
        const base = new URL(e.url);
        const prefix = base.pathname.replace(/\/+$/, '');
        return base.hostname.toLowerCase() === u.hostname.toLowerCase() && (!prefix || u.pathname === prefix || u.pathname.startsWith(prefix + '/'));
      } catch { return false; }
    });
  } catch { return undefined; }
}

/** A ServiceNow link from Teams or Outlook opens in its environment's tabs, not your normal browser. */
function openLink(url: string) {
  const real = unwrapLink(url);
  const env = envForUrl(real);
  if (env) void openEnvUrl(env.id, real);
  else if (isMeetingLink(real)) openMeetingWindow(real);
  else openExternal(url); // not ours: keep the Safe Links check
}

function isTeamsHost(host: string) {
  return /^teams\.(microsoft|live)\.com$|^teams\.cloud\.microsoft$/i.test(host);
}
/** A Teams meeting join link (from Outlook, a Teams chat, or a calendar event). */
function isMeetingLink(url: string) {
  try {
    const u = new URL(url);
    return ((u.protocol === 'https:' && isTeamsHost(u.hostname)) || isSmoke()) && /\/l\/meetup-join\/|\/meet\//i.test(u.pathname);
  } catch { return false; }
}

// ---------- meetings: their own window ----------

let meetingWin: BrowserWindow | null = null;
/** Joins in a separate window (same Microsoft sign-in), so the side panel stays free for chat during the call. */
function openMeetingWindow(url: string) {
  if (meetingWin && !meetingWin.isDestroyed()) { void meetingWin.loadURL(url); meetingWin.show(); meetingWin.focus(); return; }
  prepareAppSession(WEB_APPS.teams.partition);
  const b = store.data.meetingBounds;
  meetingWin = new BrowserWindow({
    ...(b ?? { width: 1100, height: 760 }), minWidth: 480, minHeight: 360, title: 'Meeting', autoHideMenuBar: true, backgroundColor: '#111318',
    webPreferences: { partition: WEB_APPS.teams.partition, contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  const mw = meetingWin;
  mw.webContents.setWindowOpenHandler(({ url: u }) => { openLink(u); return { action: 'deny' }; });
  mw.on('close', () => { store.data.meetingBounds = mw.getBounds(); saveSoon(); });
  mw.on('closed', () => { if (meetingWin === mw) meetingWin = null; });
  void mw.loadURL(url);
}

/** Opens a meeting's details in the Outlook panel (with Outlook's own Join button). Falls back to today's calendar. */
async function openMeeting(id: string) {
  const m = state.meetings.find((x) => x.id === id);
  const wc = await readyApp('outlook');
  if (!wc) return false;
  await wc.loadURL(new URL('/calendar/view/day', cfg.outlookUrl).toString()).catch(() => undefined);
  if (!m) return false;
  for (let i = 0; i < 30; i++) {
    if (await wc.executeJavaScript(openEventScript(m.label ?? '', m.title)).catch(() => false)) return true;
    await pause(500);
  }
  push(`Couldn't find "${m.title}" in Outlook's calendar, so it's showing today instead.`);
  return false;
}

/** Joins straight from the event's Teams link (read from Outlook, hidden); else opens the event so you can press Join. */
async function joinMeeting(id: string) {
  const m = state.meetings.find((x) => x.id === id);
  if (!m) return false;
  const link = await withReader(async (wc) => {
    await wc.loadURL(new URL('/calendar/view/day', cfg.outlookUrl).toString()).catch(() => undefined);
    for (let i = 0; i < 30; i++) {
      if (await wc.executeJavaScript(openEventScript(m.label ?? '', m.title)).catch(() => false)) break;
      await pause(500);
    }
    for (let i = 0; i < 20; i++) {
      const href = await wc.executeJavaScript(READ_JOIN_LINK).catch(() => null);
      if (href) return String(href);
      await pause(500);
    }
    return null;
  });
  if (link && isMeetingLink(link)) { openMeetingWindow(link); return true; }
  await openMeeting(id);
  push('No Teams link found on that event: press Join in Outlook.');
  return false;
}

async function openEnvUrl(envId: string, url: string) {
  await show('browser', envId);
  await tabs.newTab(envId, url);
  layout();
  push();
}

// ---------- Microsoft 365 sign-in (Outlook and Teams share one session) ----------

const MS_LOGIN = /^login\.(microsoftonline|microsoft|live)\.com$/i;
function isMsLogin(url: string) {
  try {
    const u = new URL(url);
    const extra = cfg.m365SignInHosts.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    return (u.protocol === 'https:' && (MS_LOGIN.test(u.hostname) || extra.includes(u.hostname.toLowerCase()))) || (isSmoke() && /^\/(ms-login|adfs\/ls)/.test(u.pathname));
  } catch { return false; }
}
const msBusy = new WeakSet<Electron.WebContents>();
/** Which step each sign-in reached (never passwords): Options › Self-test shows it, and it's the first thing to check when it fails. */
function msLog(event: string) {
  try {
    const f = path.join(app.getPath('userData'), 'm365-signin.log');
    const lines = (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []).slice(-199);
    lines.push(`${new Date().toISOString()} ${event}`);
    fs.writeFileSync(f, lines.join('\n') + '\n');
  } catch { /* logging must never break sign-in */ }
}
function msLogTail(n = 5) {
  try { return fs.readFileSync(path.join(app.getPath('userData'), 'm365-signin.log'), 'utf8').trim().split('\n').slice(-n); } catch { return []; }
}
const MS_ITEM_SITES = ['https://login.microsoftonline.com/', 'https://outlook.office.com/', 'https://login.microsoft.com/', 'https://www.office.com/', 'https://www.microsoft.com/'];
/** The Bitwarden login for Microsoft 365: the named item, else the first saved for a Microsoft sign-in, Outlook or Office address. */
async function msItem() {
  if (cfg.m365BitwardenItem) return bw.item(cfg.m365BitwardenItem, MS_ITEM_SITES[0]);
  for (const site of MS_ITEM_SITES) {
    try { return await bw.item(undefined, site); } catch (e) {
      if (/logins match/.test((e as Error).message)) throw new Error(`${(e as Error).message.replace(/ Put the name.*$/, '')} Put its name in Options › Outlook & Teams`);
    }
  }
  throw new Error('no Bitwarden login saved for login.microsoftonline.com, outlook.office.com, office.com or microsoft.com. Add one of those as a website on your Microsoft item, or put its name in Options › Outlook & Teams');
}
let msPaused = false;
let msPasswordAt = 0;

/** Fills Microsoft's sign-in page from Bitwarden: once per attempt, and paused after a failure so the account can't lock. */
async function msSignIn(wc: Electron.WebContents) {
  if (!cfg.m365AutoSignIn || msPaused || msBusy.has(wc) || wc.isDestroyed() || !isMsLogin(wc.getURL())) return;
  if (!bw.unlocked) { state.m365Status = 'Unlock Bitwarden and Microsoft 365 will sign in for you.'; return push(); }
  msBusy.add(wc);
  try {
    let item;
    msLog(`sign-in page ${new URL(wc.getURL()).hostname}`);
    try { item = await msItem(); } catch (e) {
      msLog(`no Bitwarden item: ${(e as Error).message}`);
      state.m365Status = `Microsoft 365: ${(e as Error).message}.`;
      return push();
    }
    msLog(`using Bitwarden item "${item.name}"`);
    let last = '';
    // Microsoft swaps steps (email, password, account picker, Authenticator) without loading a new page: follow along for up to ~30 s.
    for (let i = 0; i < 45 && !wc.isDestroyed() && isMsLogin(wc.getURL()); i++) {
      const host = new URL(wc.getURL()).hostname;
      const step = await wc.executeJavaScript(msStepScript(host, item.username, item.password, Date.now() - msPasswordAt > 60_000)).catch(() => 'other');
      if (step !== last && step !== 'other') { msLog(`step: ${step}`); last = step; }
      if (step === 'error' || step === 'password-again') {
        msPaused = true;
        msLog('paused after a failed attempt');
        state.m365Status = 'Microsoft sign-in didn\'t work, so auto sign-in is paused (so your account isn\'t locked). Check the Bitwarden item, then press Sign in to Microsoft 365.';
        return push();
      }
      if (step === 'password') { msPasswordAt = Date.now(); state.m365Status = ''; push(); }
      await pause(700);
    }
  } finally { msBusy.delete(wc); }
}

/** Signed in (left Microsoft's sign-in page): bring the other app and Today's meetings and email up to date. */
function onM365SignedIn(from: Electron.WebContents) {
  msLog('signed in');
  state.m365Status = '';
  msPasswordAt = 0; // it worked: a later sign-in may type the password again
  for (const n of ['outlook', 'teams'] as const) {
    const other = appViews.get(n)?.webContents;
    if (other && other !== from && !other.isDestroyed() && isMsLogin(other.getURL())) other.loadURL(appUrl(n));
  }
  void refreshCalendar();
  scheduleInboxRead();
  push('Signed in to Microsoft 365');
}

/** Today's one button: open Outlook's sign-in (once) and let Bitwarden fill it. */
async function m365SignIn() {
  msPaused = false;
  msPasswordAt = 0;
  state.m365Status = '';
  const wc = await readyApp('outlook');
  if (!wc) return;
  if (isMsLogin(wc.getURL())) void msSignIn(wc);
  else { void refreshCalendar(); push('Already signed in to Microsoft 365'); }
}

function appUrl(name: WebAppName) {
  return name === 'outlook' ? cfg.outlookUrl : name === 'teams' ? cfg.teamsUrl : cfg.claudeProjectUrl;
}

function appView(name: WebAppName): WebContentsView {
  const existing = appViews.get(name);
  if (existing) return existing;
  const spec = WEB_APPS[name];
  prepareAppSession(spec.partition);
  const view = new WebContentsView({
    webPreferences: {
      partition: spec.partition,
      preload: path.join(__dirname, 'webapp-preload.js'),
      // Mail and chat keep running in the background so notifications arrive on time.
      backgroundThrottling: name === 'claude',
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: cfg.spellcheck,
    },
  });
  const wc = view.webContents;
  guardFocus(wc);
  if (name !== 'claude') {
    let onLogin = false;
    const check = () => {
      const now = isMsLogin(wc.getURL());
      if (now) void msSignIn(wc);
      else if (onLogin) onM365SignedIn(wc);
      onLogin = now;
    };
    wc.on('did-finish-load', check);
    wc.on('did-navigate-in-page', check);
  }
  // Sign-in popups stay in the app (same session); other links go to your normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    try {
      if (!envForUrl(unwrapLink(url)) && spec.popupHosts.test(new URL(url).hostname)) return { action: 'allow' };
    } catch { /* bad URL */ }
    openLink(url);
    return { action: 'deny' };
  });
  wc.on('page-title-updated', (_e, title) => {
    const m = title.match(/^\((\d+)\)/);
    // Outlook's count comes from the hidden reader (its title often has none): a plain title just prompts a re-read.
    if (name === 'outlook' && !m) { scheduleInboxRead(); return; }
    if (m) titleCounts.add(name);
    if (titleCounts.has(name)) {
      unread[name] = m ? Number(m[1]) : 0;
      if (name === 'outlook') scheduleInboxRead();
      push();
    }
  });
  wc.on('before-input-event', (e, input) => {
    const s = matchShortcut({ ctrl: input.control || input.meta, shift: input.shift, alt: input.alt, code: input.code, key: input.key, type: input.type });
    if (!s) return;
    e.preventDefault();
    if (s === 'devtools') wc.openDevTools({ mode: 'detach' });
    else void runShortcut(s, wc);
  });
  wc.on('before-mouse-event', (_e, i) => { if (i.type === 'mouseDown') pageMouseDown(wc); });
  wc.on('context-menu', (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (p.misspelledWord) {
      for (const sug of p.dictionarySuggestions.slice(0, 5)) items.push({ label: sug, click: () => wc.replaceMisspelling(sug) });
      items.push({ type: 'separator' });
    }
    const linkEnv = p.linkURL ? envForUrl(unwrapLink(p.linkURL)) : undefined;
    if (linkEnv) items.push({ label: `Open in ${linkEnv.id}`, click: () => void openEnvUrl(linkEnv.id, unwrapLink(p.linkURL)) });
    if (p.linkURL) items.push({ label: 'Open link in your browser', click: () => openExternal(p.linkURL) }, { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { type: 'separator' });
    else if (p.selectionText) items.push({ role: 'copy' }, { type: 'separator' });
    items.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: 'Reload', click: () => wc.reload() }, { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  void wc.loadURL(appUrl(name)).catch(() => undefined);
  appViews.set(name, view);
  win.contentView.addChildView(view);
  view.setVisible(false);
  return view;
}

function appVisible(name: WebAppName) {
  if (!win.isFocused() || win.isMinimized() || !win.isVisible()) return false;
  if (state.section === name) return true;
  return store.data.panel.open && store.data.panel.app === name && state.section !== name;
}

// ---------- notifications ----------

function manuallyMuted() {
  const m = store.data.notify.muteUntil;
  return !!m && Date.now() < new Date(m).getTime();
}

function muted() {
  const m = store.data.notify.muteUntil;
  if (m && Date.now() < new Date(m).getTime()) return true;
  if (state.focusSession && cfg.focusSilences) return true;
  if (cfg.quietOutsideHours) {
    const now = new Date();
    const weekend = now.getDay() === 0 || now.getDay() === 6;
    if ((cfg.quietWeekends && weekend) || now.getHours() < cfg.workStartHour || now.getHours() >= cfg.workEndHour) return true;
  }
  return false;
}

// ---------- focus sessions ----------

let focusTimer: NodeJS.Timeout | null = null;
function startFocus(minutes: number, sysId?: string) {
  const job = sysId ? allJobs().find((j) => j.sysId === sysId) : undefined;
  if (job && cfg.timeTracking) { stopTimer(); store.data.time.push({ jobSysId: job.sysId, jobNumber: job.number, start: new Date().toISOString() }); store.save(); }
  const next = nextMeeting(state.meetings, new Date());
  const minsToMeeting = next ? (new Date(next.start).getTime() - Date.now()) / 60000 : Infinity;
  if (next && minsToMeeting > 0 && minsToMeeting < minutes && cfg.endFocusBeforeMeetings) minutes = Math.max(1, Math.floor(minsToMeeting - 2));
  state.focusSession = { until: new Date(Date.now() + minutes * 60_000).toISOString(), minutes, jobNumber: job?.number };
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = setTimeout(() => endFocus(true), minutes * 60_000);
  push(`Focus for ${minutes} min${job ? ` on ${job.number}` : ''}.${cfg.focusSilences ? ' Alerts are silenced until it ends.' : ''}`);
}
const heldDuringFocus: { kind: NotifyKind; title: string }[] = [];
/** "While you focused: 3 Teams messages, 1 email" (one line, then cleared). */
function heldSummary() {
  if (!heldDuringFocus.length) return '';
  const names: Record<NotifyKind, [string, string]> = { teams: ['Teams message', 'Teams messages'], outlook: ['email', 'emails'], claude: ['Claude reply', 'Claude replies'], jobs: ['job update', 'job updates'], meetings: ['meeting reminder', 'meeting reminders'] };
  const counts = new Map<NotifyKind, number>();
  for (const x of heldDuringFocus) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1);
  heldDuringFocus.length = 0;
  return 'While you focused: ' + [...counts].map(([k, n]) => `${n} ${names[k][n === 1 ? 0 : 1]}`).join(', ') + '.';
}
function endFocus(finished: boolean) {
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = null;
  const s = state.focusSession;
  state.focusSession = null;
  const held = heldSummary();
  if (finished && s) notify('jobs', 'Focus session done', `${s.minutes} min${s.jobNumber ? ` on ${s.jobNumber}` : ''}. ${held || 'Take a break, then pick the next thing.'}`, () => void show('today'), true);
  else if (held) notify('jobs', 'Focus ended', held, () => void show('today'), true);
  push();
}

type NotifyKind = 'outlook' | 'teams' | 'claude' | 'jobs' | 'meetings';
const NOTIFY_KEYS: Record<NotifyKind, ['notifyOutlook' | 'notifyTeams' | 'notifyClaude' | 'notifyJobs' | 'notifyMeetings', 'soundOutlook' | 'soundTeams' | 'soundClaude' | 'soundJobs' | 'soundMeetings']> = {
  outlook: ['notifyOutlook', 'soundOutlook'], teams: ['notifyTeams', 'soundTeams'], claude: ['notifyClaude', 'soundClaude'], jobs: ['notifyJobs', 'soundJobs'], meetings: ['notifyMeetings', 'soundMeetings'],
};

/** One place for every desktop alert: respects mute, per-kind on/off and the chosen sound. */
function notify(kind: NotifyKind, title: string, body: string, onClick?: () => void, force = false): boolean {
  const [onKey, soundKey] = NOTIFY_KEYS[kind];
  // "force" gets through focus sessions and quiet hours, but never past the on/off switch or a manual mute.
  if (!cfg[onKey] || manuallyMuted()) return false;
  if (!force && muted()) {
    // Held during a focus session: you get one summary when it ends.
    if (state.focusSession && cfg.focusSilences) heldDuringFocus.push({ kind, title });
    return false;
  }
  const sound = cfg[soundKey];
  const silent = sound !== 'system';
  if (isSmoke()) smoke.notifications.push({ kind, title, body, silent });
  if (Notification.isSupported()) {
    const n = new Notification({ title, body: body.slice(0, 250), silent });
    liveNotifications.add(n);
    n.on('click', () => { focusWindow(); onClick?.(); });
    n.on('close', () => liveNotifications.delete(n));
    n.show();
    setTimeout(() => liveNotifications.delete(n), 10 * 60_000);
  }
  if (sound !== 'system' && sound !== 'none') {
    if (isSmoke()) smoke.sounds.push(sound);
    win.webContents.send('sound', { name: sound, volume: cfg.soundVolume / 100 });
  }
  return true;
}

function focusWindow() {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

const recentNotes = new Map<WebAppName, number[]>();
function onWebAppNotification(name: WebAppName, n: { title: string; body: string }) {
  const id = newId();
  // A page can't flood you: at most 8 alerts a minute per app (badges still count).
  const times = (recentNotes.get(name) ?? []).filter((t) => Date.now() - t < 60_000);
  recentNotes.set(name, [...times, Date.now()]);
  if (times.length >= 8) { if (!titleCounts.has(name)) unread[name]++; push(); return id; }
  if (!titleCounts.has(name) && !appVisible(name)) { unread[name]++; push(); }
  // Every message alert is kept on Today, so a toast you missed isn't lost (memory only, not saved to disk).
  state.feed.unshift({ id, app: name, title: n.title, body: n.body, at: new Date().toISOString() });
  state.feed = state.feed.slice(0, 50);
  push();
  if (name === 'outlook') scheduleInboxRead();
  if (cfg.quietWhenVisible && appVisible(name)) return id;
  notify(name, n.title || (name === 'teams' ? 'Teams' : name === 'outlook' ? 'Outlook' : 'Claude'), n.body, () => void openFeedItem(id));
  return id;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Open the app and wait until its page has loaded. */
async function readyApp(name: WebAppName) {
  await openWebApp(name);
  const wc = appViews.get(name)?.webContents;
  for (let i = 0; wc && wc.isLoading() && i < 40; i++) await pause(250);
  return wc;
}

/** A notification or Today "Messages" row: go to that chat or email. */
async function openFeedItem(id: string) {
  const f = state.feed.find((x) => x.id === id);
  if (!f) return;
  const wc = await readyApp(f.app);
  if (!wc || f.app === 'claude') return;
  // The page's own click handler knows exactly where the alert goes; if it doesn't go anywhere, find it in the list.
  const before = wc.getURL();
  wc.send('webapp:click', id);
  await pause(1200);
  if (wc.isDestroyed() || wc.getURL() !== before) return;
  const keys = f.app === 'outlook' ? [f.body.split('\n')[0], f.title] : [f.title, f.body.slice(0, 40)];
  for (const text of keys) {
    if (text && (await wc.executeJavaScript(openItemScript(f.app, { text })).catch(() => false))) return;
  }
}

/** A Today email row: open that email in Outlook. */
async function openMail(id: string, subject: string) {
  const wc = await readyApp('outlook');
  if (!wc) return false;
  const find = () => wc.executeJavaScript(openItemScript('outlook', { id, text: subject })).catch(() => false);
  if (await find()) return true;
  // An email (or the calendar) is open instead of the list: go back to the inbox, then find it.
  await wc.loadURL(new URL('/mail/inbox', cfg.outlookUrl).toString()).catch(() => undefined);
  for (let i = 0; i < 20; i++) {
    if (await find()) return true;
    await pause(500);
  }
  return false;
}

/** Bring an app forward wherever it lives: the panel if it's allowed there, otherwise full view. */
async function openWebApp(name: WebAppName) {
  if (state.section === name) return;
  if (cfg.panelApps.includes(name)) await setPanel({ open: true, app: name });
  else await show(name);
}

// ---------- meetings and email (read from what Outlook shows you) ----------

let calView: WebContentsView | null = null; // hidden: never shown; reads Outlook's calendar and inbox, whatever you do in the panel
let readerQueue: Promise<unknown> = Promise.resolve();
/** One job at a time on the hidden Outlook page (calendar, inbox, a meeting's join link). */
function withReader<T>(fn: (wc: Electron.WebContents) => Promise<T>): Promise<T> {
  if (!calView) {
    prepareAppSession(WEB_APPS.outlook.partition);
    calView = new WebContentsView({ webPreferences: { partition: WEB_APPS.outlook.partition, backgroundThrottling: false } });
    guardFocus(calView.webContents);
    calView.webContents.setAudioMuted(true);
    calView.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }
  const wc = calView.webContents;
  const run = readerQueue.then(() => fn(wc), () => fn(wc));
  readerQueue = run.catch(() => undefined);
  return run;
}

async function refreshCalendar() {
  const today = new Date();
  try {
    if (cfg.calendarIcsUrl) {
      const res = await net.fetch(cfg.calendarIcsUrl);
      if (!res.ok) throw new Error(`calendar link returned ${res.status}`);
      state.meetings = meetingsFromIcs(await res.text(), today);
      state.calendar = { source: 'ics', signIn: false, status: `${state.meetings.length} today from your published calendar`, updated: new Date().toISOString() };
    } else if (cfg.readCalendar) {
      const url = new URL('/calendar/view/day', cfg.outlookUrl).toString();
      const { labels, finalUrl } = await withReader(async (wc) => {
        await wc.loadURL(url).catch(() => undefined);
        // Outlook draws the calendar after loading; give it up to 20 s.
        let found: string[] = [];
        for (let i = 0; i < 40 && !found.length; i++) {
          found = await wc.executeJavaScript(READ_CALENDAR).catch(() => []);
          if (!found.length) await pause(500);
        }
        return { labels: found, finalUrl: wc.getURL() };
      });
      // Outlook may move to a new address (outlook.cloud.microsoft); only a sign-in page means signed out.
      const host = new URL(finalUrl || url).host;
      if (/(^|\.)(login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com)$/.test(host) || (!labels.length && !/outlook|cloud\.microsoft|office/.test(host))) {
        state.calendar = { source: null, status: 'Sign in to Microsoft 365, then your meetings will appear here.', updated: null, signIn: true };
      } else {
        state.meetings = meetingsFromLabels(labels, today);
        state.calendar = { source: 'outlook', signIn: false, status: labels.length ? `${state.meetings.length} today, read from Outlook` : 'No meetings found in Outlook\'s calendar today (or its layout changed).', updated: new Date().toISOString() };
      }
    } else {
      state.meetings = [];
      state.calendar = { source: null, status: '', updated: null, signIn: false };
    }
  } catch (e) {
    state.calendar = { ...state.calendar, status: `Couldn't read meetings: ${(e as Error).message}` };
  }
  push();
  if (cfg.readInbox && !state.calendar.signIn) scheduleInboxRead();
}

let inboxTimer: NodeJS.Timeout | null = null;
function scheduleInboxRead() {
  if (inboxTimer) return;
  inboxTimer = setTimeout(() => { inboxTimer = null; void readInbox(); }, 3000);
}
/** Reads the inbox and its unread count on the hidden Outlook page, so an email open in the panel doesn't get in the way. */
async function readInbox() {
  if (!cfg.readInbox) { state.inbox = []; state.inboxStatus = ''; return; }
  const r = await withReader(async (wc) => {
    await wc.loadURL(new URL('/mail/inbox', cfg.outlookUrl).toString()).catch(() => undefined);
    if (isMsLogin(wc.getURL())) return null;
    let items: unknown[] | null = null;
    for (let i = 0; i < 40 && !items; i++) {
      items = await wc.executeJavaScript(READ_INBOX).catch(() => null);
      if (!items) await pause(500);
    }
    const count = await wc.executeJavaScript(READ_UNREAD).catch(() => null);
    return { items, count: typeof count === 'number' ? count : null };
  });
  if (!r) return; // signed out: Today shows the sign-in button
  if (r.count !== null) { unread.outlook = r.count; titleCounts.add('outlook'); }
  if (!r.items) { state.inboxStatus = 'Couldn\'t find Outlook\'s message list (its layout may have changed).'; return push(); }
  const mail = parseMailItems(r.items as Parameters<typeof parseMailItems>[0]);
  state.inbox = mail.slice(0, 20);
  state.inboxStatus = r.items.length && !mail.length ? 'Couldn\'t read Outlook\'s message list (its layout may have changed).' : '';
  push();
}

// Meeting reminders, pausing the timer during meetings, ending focus before them. Runs every 20 s.
const reminded = new Set<string>();
function meetingTick(now = new Date()) {
  if (state.section === 'browser') void readEnvInfo(state.env); // keeps the update set / scope chip current (at most once a minute)
  const ms = state.meetings;
  const next = nextMeeting(ms, now);
  if (next && cfg.meetingReminderMinutes > 0) {
    const mins = (new Date(next.start).getTime() - now.getTime()) / 60000;
    if (mins > 0 && mins <= cfg.meetingReminderMinutes && !reminded.has(next.id)) {
      reminded.add(next.id);
      const at = new Date(next.start).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
      notify('meetings', `${next.title} at ${at}`, `Starts in ${Math.max(1, Math.round(mins))} min${next.online ? ' · online meeting' : ''}`, () => void openWebApp(next.online ? 'teams' : 'outlook'), true);
    }
  }
  if (state.focusSession && cfg.endFocusBeforeMeetings && next) {
    const mins = (new Date(next.start).getTime() - now.getTime()) / 60000;
    if (mins <= 2 && mins > -1) { endFocus(false); push(`Focus ended: ${next.title} is about to start.`); }
  }
  const cur = currentMeeting(ms, now);
  const running = store.data.time.find((e) => !e.end);
  if (cur && running && cfg.pauseTimerInMeetings && state.pausedForMeeting?.meetingId !== cur.id) {
    stopTimer();
    store.save();
    state.pausedForMeeting = { jobSysId: running.jobSysId, jobNumber: running.jobNumber, meetingId: cur.id, title: cur.title };
    push(`${cur.title} started, so your timer on ${running.jobNumber} is paused.`);
  }
  const p = state.pausedForMeeting;
  if (p && !ms.some((m) => m.id === p.meetingId && new Date(m.end) > now)) {
    state.pausedForMeeting = null;
    notify('meetings', `${p.title} is over`, `Resume ${p.jobNumber}?`, () => {
      const j = allJobs().find((x) => x.sysId === p.jobSysId);
      if (j) { stopTimer(); store.data.time.push({ jobSysId: j.sysId, jobNumber: j.number, start: new Date().toISOString() }); store.save(); }
      void show('today');
    }, true);
    push();
  }
  for (const id of reminded) if (!ms.some((m) => m.id === id)) reminded.delete(id);
}

// ---------- side panel ----------

let panelAnim: number | null = null; // current width while sliding

function panelWidth() {
  const [w] = win ? win.getContentSize() : [1440];
  const max = Math.max(320, w - sidebarW() - 420);
  return Math.round(Math.min(max, Math.max(320, store.data.panel.width || cfg.panelWidth)));
}

function togglePin() {
  store.data.panel.pinned = !store.data.panel.pinned;
  saveSoon();
  layout();
  push(store.data.panel.pinned ? 'Panel pinned: it stays beside the page' : 'Panel unpinned');
}

async function setPanel(patch: Partial<typeof store.data.panel>) {
  const p = store.data.panel;
  const wasOpen = p.open;
  const next = { ...p, ...patch };
  if (next.open && !cfg.panelApps.includes(next.app)) next.app = cfg.panelApps[0] ?? next.app;
  if (next.open && !cfg.panelApps.length) next.open = false;
  // The same app can't be in the panel and full view at once: the panel wins, full view goes back to Today.
  if (next.open && state.section === next.app) state.section = 'today';
  if (next.open) { appView(next.app); appLastUsed.set(next.app, Date.now()); unread[next.app] = titleCounts.has(next.app) ? unread[next.app] : 0; }
  const animate = cfg.panelAnimate && wasOpen !== next.open && !isSmoke();
  if (!next.open && animate) {
    await slide(panelWidth(), 0);
    store.data.panel = next;
  } else {
    store.data.panel = next;
    if (next.open && animate) await slide(0, panelWidth());
  }
  saveSoon();
  layout();
  push();
}

function slide(from: number, to: number) {
  return new Promise<void>((resolve) => {
    const start = Date.now();
    const step = () => {
      const t = Math.min(1, (Date.now() - start) / 160);
      const e = 1 - Math.pow(1 - t, 3);
      panelAnim = from + (to - from) * e;
      layout();
      win.webContents.send('panel-width', Math.round(panelAnim));
      if (t < 1) setTimeout(step, 12);
      else { panelAnim = null; resolve(); }
    };
    step();
  });
}

// ---------- layout ----------

function browserTop() {
  return L.header + L.tabstrip + L.toolbar + (store.data.bookmarksBar ? L.bookmarks : 0) + (envById(state.env)?.prod && cfg.prodBanner ? L.banner : 0);
}

function visibleMainView(): WebContentsView | undefined {
  if (state.section === 'browser') return tabs.activeView(state.env);
  if (isWebApp(state.section)) return appViews.get(state.section);
  return undefined;
}

/** Strip sizes in window pixels: the app UI is zoomed by "Interface size", so its strips are too. */
function px(n: number) {
  return Math.round(n * (cfg.uiScale / 100));
}

function sidebarW() {
  return px(store.data.sidebarCollapsed ? L.slim : L.sidebar);
}

/** On a narrow window the panel floats over the page (and closes when you click the page) instead of squashing it, unless it's pinned. */
function panelFloats() {
  if (!win || win.isDestroyed() || !store.data.panel.open || store.data.panel.pinned) return false;
  const [w] = win.getContentSize();
  return w - sidebarW() - panelWidth() < px(L.minMain);
}

let lastFloat = false;
let pageBounds: Electron.Rectangle = { x: 0, y: 0, width: 800, height: 600 };
const shownViews = new Set<WebContentsView>();
const visible = new WeakMap<WebContentsView, boolean>();
/** Only tell a view to show or hide when that actually changes. */
function setVis(v: WebContentsView, on: boolean) {
  if (visible.get(v) === on) return;
  visible.set(v, on);
  v.setVisible(on);
}

function layout() {
  if (!win || win.isDestroyed()) return;
  const [w, h] = win.getContentSize();
  const p = store.data.panel;
  const hide = state.overlay || state.dragging;
  const pw = panelAnim ?? (p.open ? panelWidth() : 0);
  const panelOn = pw > 0 && !hide;
  const float = panelFloats();
  if (float !== lastFloat) { lastFloat = float; push(); }
  const side = sidebarW();
  const mainX = side + (p.side === 'left' && !float ? pw : 0);
  const mainW = Math.max(0, w - side - (float ? 0 : pw));

  const main = hide ? undefined : visibleMainView();
  const panelView = panelOn && p.app !== state.section ? appViews.get(p.app) : undefined;
  const split = !hide && state.section === 'browser' ? tabs.splitViews(state.env) : null;
  shownViews.clear();
  for (const v of [main, panelView, ...(split ?? [])]) if (v) shownViews.add(v);
  for (const v of [...tabs.views(), ...appViews.values()]) setVis(v, shownViews.has(v));
  const top = px(state.section === 'browser' ? browserTop() : L.header);
  // PROD: a red frame around the page (the app draws it behind; the page sits just inside).
  const inset = state.section === 'browser' && envById(state.env)?.prod && cfg.prodFrame ? px(3) : 0;
  const area = { x: mainX + inset, y: top, width: Math.max(0, mainW - 2 * inset), height: Math.max(0, h - top - inset) };
  pageBounds = area;
  if (split) {
    const gap = px(4);
    const lw = Math.floor((area.width - gap) / 2);
    split[0].setBounds({ ...area, width: lw });
    split[1].setBounds({ ...area, x: area.x + lw + gap, width: area.width - lw - gap });
  } else if (main) main.setBounds(area);
  if (panelView) {
    const x = p.side === 'right' ? w - pw + px(L.handle) : side;
    panelView.setBounds({ x, y: px(L.panelHead), width: Math.max(0, pw - px(L.handle)), height: Math.max(0, h - px(L.panelHead)) });
  }
  // Views stack in the order they were added: a floating panel, then the toast, go on top.
  const onTop = [float ? panelView : undefined, toastShown ? toastView : undefined].filter((v): v is WebContentsView => !!v);
  const tail = win.contentView.children.slice(-onTop.length);
  if (onTop.some((v, i) => tail[i] !== v)) for (const v of onTop) win.contentView.addChildView(v);
  placeToast();
  tabs.touch(main);
  for (const [n, v] of appViews) if (v === main || v === panelView) appLastUsed.set(n, Date.now());
}

// ---------- keyboard focus ----------
// Pages load out of sight (Outlook, Teams, ServiceNow logins) and some put their cursor in a box as they do, which
// takes the keyboard from whatever you're typing in. A page you can't see never keeps it, and an open dialog
// (the master password box) keeps it until it closes.

let typingIn: Electron.WebContents | null = null;

function shownNow(wc: Electron.WebContents): boolean {
  if (state.overlay || state.dragging) return false;
  const p = store.data.panel;
  const panelView = p.open && p.app !== state.section ? appViews.get(p.app) : undefined;
  return visibleMainView()?.webContents === wc || panelView?.webContents === wc;
}

function guardFocus(wc: Electron.WebContents) {
  wc.on('focus', () => {
    if (shownNow(wc)) { typingIn = wc; return; }
    // After the focus change has finished, or it simply wins again.
    setTimeout(() => {
      if (wc.isDestroyed() || shownNow(wc) || !wc.isFocused()) return;
      const back = !state.overlay && typingIn && !typingIn.isDestroyed() && shownNow(typingIn) ? typingIn : win.webContents;
      if (back !== wc) back.focus();
    }, 0);
  });
}

/** A click on the page closes a floating panel, like any drawer. */
function pageMouseDown(wc: Electron.WebContents) {
  if (!store.data.panel.open || !panelFloats()) return;
  if (appViews.get(store.data.panel.app)?.webContents === wc && state.section !== store.data.panel.app) return;
  void setPanel({ open: false });
}

// ---------- toasts ----------
// Web pages draw over the app's own window, so toasts get a small view of their own that sits on top of everything.

let toastView: WebContentsView | null = null;
let toastShown = false;
let toastHeight = 0; // CSS pixels
let toastTimer: NodeJS.Timeout | null = null;
let toastAction: (() => void) | null = null;
const toastNow = { text: '', kind: '' };

/** A toast can carry one action (Undo): clicking that button runs it, clicking anywhere else just dismisses. */
async function showToast(text: string, kind: 'info' | 'error', action?: { label: string; run: () => void }) {
  if (!toastView) {
    toastView = new WebContentsView({ webPreferences: { sandbox: true } });
    guardFocus(toastView.webContents);
    toastView.setBackgroundColor('#00000000');
    toastView.webContents.on('before-mouse-event', (_e, i) => {
      if (i.type !== 'mouseDown') return;
      const wc = toastView!.webContents;
      const z = wc.getZoomFactor();
      void wc.executeJavaScript(`document.elementFromPoint(${i.x / z}, ${i.y / z})?.closest('#act') ? 'act' : ''`).catch(() => '').then((hit) => {
        const run = hit === 'act' ? toastAction : null;
        hideToast();
        run?.();
      });
    });
    toastView.setVisible(false);
    win.contentView.addChildView(toastView);
    await toastView.webContents.loadFile(path.join(__dirname, 'renderer', 'toast.html'));
  }
  const wc = toastView.webContents;
  wc.setZoomFactor(cfg.uiScale / 100);
  toastView.setBounds({ ...toastView.getBounds(), width: px(L.toast), height: px(240) }); // the width the text wraps at
  const dark = cfg.theme === 'dark' || (cfg.theme === 'system' && nativeTheme.shouldUseDarkColors);
  toastAction = action?.run ?? null;
  toastHeight = Number(await wc.executeJavaScript(`show(${JSON.stringify({ text, kind, dark, action: action?.label ?? '' })})`)) || 60;
  Object.assign(toastNow, { text, kind });
  toastShown = true;
  toastView.setVisible(true);
  layout();
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, kind === 'error' ? 15000 : action ? 10000 : 7000);
}

function hideToast() {
  toastShown = false;
  toastAction = null;
  toastView?.setVisible(false);
  if (toastTimer) clearTimeout(toastTimer);
}

/** Bottom right of the page, never over a right-hand panel, docked or floating (Teams' message box lives down there). */
function placeToast() {
  if (!toastView || !toastShown) return;
  const [w, h] = win.getContentSize();
  const p = store.data.panel;
  const right = p.open && p.side === 'right' ? w - panelWidth() : w;
  const tw = px(L.toast);
  const th = Math.ceil(toastHeight * (cfg.uiScale / 100));
  toastView.setBounds({ x: Math.max(0, right - tw), y: Math.max(0, h - th), width: tw, height: th });
}

function localDay(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------- update set, scope and clones ----------

const envInfoAt = new Map<string, number>();
/** Your current update set and application scope on a non-PROD env (from your user preferences). At most once a minute. */
async function readEnvInfo(envId: string, force = false) {
  const env = envById(envId);
  if (!env || env.prod || !bw.unlocked || authBlocked.has(env.id)) return;
  if (!force && Date.now() - (envInfoAt.get(env.id) ?? 0) < 60_000) return;
  envInfoAt.set(env.id, Date.now());
  try {
    state.envInfo[env.id] = await withSn(env.id, async (sn, me) => {
      const prefs = await sn.table('sys_user_preference', `user.user_name=${me}^nameINsys_update_set,apps.current_app`, ['name', 'value'], 10, 'false');
      const pref = (n: string) => { const p = prefs.find((x) => rv(x, 'name') === n); return p ? rv(p, 'value') : ''; };
      const usId = pref('sys_update_set');
      const scId = pref('apps.current_app');
      const [us] = usId ? await sn.table('sys_update_set', `sys_id=${usId}`, ['name', 'state'], 1) : [];
      const [sc] = scId ? await sn.table('sys_scope', `sys_id=${scId}`, ['name', 'scope'], 1) : [];
      const updateSet = us ? dv(us, 'name') : 'Default';
      return { updateSet, updateSetId: usId, isDefault: /^default\b/i.test(updateSet), scope: sc ? dv(sc, 'name') : 'Global', checked: new Date().toISOString() };
    });
  } catch (e) {
    state.envInfo[env.id] = { error: (e as Error).message };
  }
  push();
}

let clonesAt = 0;
/** Recent clones onto each env, from PROD's clone history (needs clone_admin or admin there). Every 6 h. */
async function readClones(force = false) {
  const prod = cfg.envs.find((e) => e.prod);
  if (!prod || !bw.unlocked || (!force && Date.now() - clonesAt < 6 * 3600_000)) return;
  clonesAt = Date.now();
  try {
    const rows = await withSn(prod.id, (sn) => sn.table('clone_instance', 'ORDERBYDESCsys_updated_on', ['target_instance.instance_name', 'target_instance.instance_url', 'state', 'sys_updated_on'], 50));
    const found: Record<string, string> = {};
    for (const r of rows) {
      if (!/complete/i.test(dv(r, 'state'))) continue;
      const name = rv(r, 'target_instance.instance_name').toLowerCase();
      let host = '';
      try { host = new URL(rv(r, 'target_instance.instance_url')).hostname.toLowerCase(); } catch { /* none */ }
      for (const e of cfg.envs) {
        if (e.prod || found[e.id]) continue;
        const eh = new URL(e.url).hostname.toLowerCase();
        if ((host && host === eh && !isSmoke()) || (name && (name === eh.split('.')[0] || name === e.id.toLowerCase()))) found[e.id] = new Date(rv(r, 'sys_updated_on').replace(' ', 'T') + 'Z').toISOString();
      }
    }
    state.cloned = found;
    state.cloneStatus = '';
  } catch (e) {
    state.cloneStatus = `Couldn't read clone history on ${prod.id} (${(e as Error).message}). It needs the clone_admin or admin role there; the dates you enter below still work.`;
  }
  push();
}

async function show(section: Section, envId?: string) {
  if (envId && envById(envId)) state.env = envId;
  if (isWebApp(section) && store.data.panel.open && store.data.panel.app === section) {
    store.data.panel = { ...store.data.panel, open: false };
  }
  state.section = section;
  if (section === 'browser') { await tabs.ensure(state.env); void readEnvInfo(state.env); }
  if (isWebApp(section)) { appView(section); if (!titleCounts.has(section)) unread[section] = 0; }
  layout();
  push();
}

function currentWc(): Electron.WebContents | undefined {
  return visibleMainView()?.webContents;
}

// ---------- shortcuts ----------

let accels: [ShortcutAction, ReturnType<typeof parseAccelerator>][] = [];
function compileShortcuts() {
  accels = (Object.keys(SHORTCUT_ACTIONS) as ShortcutAction[]).map((k) => [k, parseAccelerator(cfg.shortcuts[k] || '')]);
}

type KeyEvent = { ctrl: boolean; shift: boolean; alt: boolean; code: string; key: string; type?: string };
function matchShortcut(e: KeyEvent): ShortcutAction | Shortcut | 'devtools' | null {
  if (e.type && e.type !== 'keyDown') return null;
  if (e.key === 'F12') return 'devtools';
  if (e.key === 'F5') return 'reload';
  for (const [action, a] of accels) if (a && matches(a, e)) return action;
  if (e.ctrl && !e.shift && !e.alt && /^Digit[1-9]$/.test(e.code)) return `tab${e.code.slice(-1)}` as Shortcut;
  return null;
}

async function runShortcut(s: ShortcutAction | Shortcut, source?: Electron.WebContents) {
  const wc = source && source !== win.webContents ? source : currentWc();
  const inBrowser = state.section === 'browser';
  switch (s) {
    case 'palette': case 'find': case 'focusAddress':
      win.webContents.focus();
      win.webContents.send('shortcut', s);
      return;
    case 'newTab': if (inBrowser) { await tabs.newTab(state.env, newTabUrl(state.env)); layout(); push(); } return;
    case 'closeTab': if (inBrowser) { const t = tabs.activeTab(state.env); if (t) tabs.close(t.id); await tabs.ensureIfAny(state.env); layout(); push(); } return;
    case 'reopenTab': await tabs.reopenClosed(inBrowser ? state.env : undefined); if (!inBrowser) state.section = 'browser'; layout(); push(); return;
    case 'nextTab': case 'prevTab': if (inBrowser) { await tabs.cycle(state.env, s === 'nextTab' ? 1 : -1); layout(); push(); } return;
    case 'back': if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); return;
    case 'forward': if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward(); return;
    case 'reload': wc?.reload(); return;
    case 'zoomIn': case 'zoomOut': case 'zoomReset':
      if (inBrowser) tabs.zoom(state.env, s === 'zoomIn' ? 'in' : s === 'zoomOut' ? 'out' : 'reset');
      else if (wc) wc.setZoomLevel(s === 'zoomReset' ? 0 : wc.getZoomLevel() + (s === 'zoomIn' ? 0.5 : -0.5));
      push();
      return;
    case 'print': wc?.print(); return;
    case 'bookmark': if (inBrowser) { const t = tabs.activeTab(state.env); if (t) addBookmark(state.env, t.view?.webContents.getURL() || t.url, t.title); } return;
    case 'bookmarksBar': store.data.bookmarksBar = !store.data.bookmarksBar; store.save(); layout(); push(); return;
    case 'sidebar': return void ipcInvoke('sidebar:toggle');
    case 'panelOutlook': case 'panelTeams': case 'panelClaude': {
      const name = s === 'panelOutlook' ? 'outlook' : s === 'panelTeams' ? 'teams' : 'claude';
      const p = store.data.panel;
      await setPanel(p.open && p.app === name ? { open: false } : { open: true, app: name });
      return;
    }
    case 'panelClose': await setPanel({ open: false }); return;
    case 'goToday': await show('today'); return;
    case 'goWork': await show('work'); return;
    case 'goBrowser': await show('browser'); return;
    case 'goHistory': await show('history'); return;
    case 'splitView': await show('browser'); await tabs.toggleSplit(state.env); layout(); push(); return;
    case 'sync': void sync(); return;
    default:
      if (s.startsWith('tab') && inBrowser) { await tabs.selectIndex(state.env, Number(s.slice(3))); layout(); push(); }
  }
}

function newTabUrl(envId: string) {
  const env = envById(envId)!;
  const p = cfg.newTabPath || '/';
  return env.url.replace(/\/$/, '') + (p.startsWith('/') ? p : '/' + p);
}

// ---------- bookmarks / open in another env ----------

function pathOf(url: string) {
  try { const u = new URL(url); return u.pathname + u.search + u.hash; } catch { return url; }
}

function addBookmark(envId: string, url: string, title: string) {
  const p = pathOf(url);
  if (store.data.bookmarks.some((b) => b.path === p && (b.env === '*' || b.env === envId))) return push('Already bookmarked');
  store.data.bookmarks.push({ id: newId(), title: (title || p).replace(/\s*\|\s*ServiceNow\s*$/i, '').slice(0, 80), path: p, env: '*', folder: '' });
  store.save();
  push('Bookmarked. Right-click it in the bookmarks bar to rename or file it.');
}

async function openInEnv(envId: string, url: string) {
  const env = envById(envId);
  if (!env) return;
  await show('browser', env.id);
  await tabs.newTab(env.id, env.url.replace(/\/$/, '') + pathOf(url));
  layout();
  push();
}

// ---------- My work sync ----------

async function sync() {
  if (state.syncing) return;
  if (!bw.unlocked) { state.syncError = 'Unlock Bitwarden to sync'; return push(); }
  state.syncing = true;
  push();
  void readClones();
  try {
    await withSn(cfg.workEnv, async (sn, me, env) => {
      const next = await fetchJobs(sn, state.jobs, cfg.notesPerJob);
      for (const ch of diffJobs(state.jobs, next, me)) {
        if ((ch.kind === 'new' && !cfg.notifyNewJobs) || (ch.kind === 'priority' && !cfg.notifyPriority) || (ch.kind === 'updated' && !cfg.notifyUpdated)) continue;
        const what = ch.kind === 'new' ? 'New' : ch.kind === 'priority' ? `Priority now ${ch.job.priority}` : 'Updated';
        notify('jobs', `${what}: ${ch.job.number}`, ch.job.shortDescription, () => openJob(ch.job.sysId));
      }
      recordClosed(state.jobs, next);
      state.jobs = next;
      state.lastSync = new Date().toISOString();
      if (cfg.notifyDue) dueAlerts(next);
      if (cfg.showGroupQueue) {
        try {
          // Keep details already loaded for queue jobs that haven't changed since.
          const before = new Map(state.queue.map((j) => [j.sysId, j]));
          state.queue = (await fetchQueue(sn)).map((j) => {
            const p = before.get(j.sysId);
            return p?.detailsLoaded && p.updatedOn === j.updatedOn ? { ...j, vars: p.vars, mrvs: p.mrvs, notes: p.notes, attachments: p.attachments, slas: p.slas, detailsLoaded: true } : j;
          });
          state.queueError = null;
        } catch (e) {
          if (e instanceof AuthError) throw e;
          state.queueError = (e as Error).message;
        }
      } else state.queue = [];
      void env;
    });
    state.syncError = null;
    fs.writeFileSync(jobsFile(), JSON.stringify({ lastSync: state.lastSync, jobs: state.jobs }));
  } catch (e) {
    state.syncError = (e as Error).message;
  } finally {
    state.syncing = false;
    push();
  }
}

function openJob(sysId: string) {
  state.section = 'work';
  win.webContents.send('select-job', sysId);
  layout();
  push();
}

// Jobs that dropped out of "my active jobs" since last sync: log them, finish linked to-dos, stop their timer.
function recordClosed(prev: Job[], next: Job[]) {
  if (!prev.length) return;
  const nextIds = new Set(next.map((j) => j.sysId));
  const now = new Date().toISOString();
  for (const j of prev.filter((p) => !nextIds.has(p.sysId))) {
    store.data.closed.push({ sysId: j.sysId, number: j.number, title: j.shortDescription, at: now });
    for (const t of store.data.todos) if (t.jobSysId === j.sysId && !t.done) { t.done = true; t.doneAt = now; }
    for (const e of store.data.time) if (e.jobSysId === j.sysId && !e.end) e.end = now;
    store.data.focus = store.data.focus.filter((f) => f !== `job:${j.sysId}`);
  }
  store.data.closed = store.data.closed.slice(-500);
  store.save();
}

// One notification per job per kind per day.
function dueAlerts(jobs: Job[]) {
  const now = new Date();
  for (const j of jobs) {
    const st = dueStatus(j, now, cfg.dueSoonHours);
    if (!st) continue;
    const key = `${j.sysId}:${st}:${dayKey(now)}`;
    if (store.data.alerted[key]) continue;
    store.data.alerted[key] = true;
    const label = st === 'overdue' ? 'Overdue' : st === 'today' ? 'Due today' : `Due within ${cfg.dueSoonHours} h`;
    notify('jobs', `${label}: ${j.number}`, j.shortDescription, () => openJob(j.sysId));
  }
  // SLAs: one heads-up before a breach, one when it breaches.
  for (const j of jobs) {
    const s = (j.slas ?? []).find((x) => !x.paused);
    if (!s || !s.due) continue;
    const left = (new Date(s.due.replace(' ', 'T') + 'Z').getTime() - now.getTime()) / 60000;
    const kind = s.breached || left <= 0 ? 'slabreach' : left <= cfg.slaWarnMinutes ? 'slasoon' : null;
    if (!kind) continue;
    const key = `${j.sysId}-${kind}:x:${dayKey(now)}`;
    if (store.data.alerted[key]) continue;
    store.data.alerted[key] = true;
    notify('jobs', kind === 'slabreach' ? `SLA breached: ${j.number}` : `SLA due in ${Math.max(1, Math.round(left))} min: ${j.number}`, `${s.name} · ${j.shortDescription}`, () => openJob(j.sysId));
  }
  const cutoff = dayKey(new Date(Date.now() - 7 * 86400_000));
  for (const k of Object.keys(store.data.alerted)) if (k.split(':')[2] < cutoff) delete store.data.alerted[k];
  store.save();
}

function stopTimer() {
  const now = new Date().toISOString();
  for (const e of store.data.time) if (!e.end) e.end = now;
}

// ---------- Claude ----------

async function pasteToClaude(text: string, what: string): Promise<'pasted' | 'copied'> {
  clipboard.writeText(text);
  if (cfg.claudeOpenIn === 'panel' && cfg.panelApps.includes('claude')) await setPanel({ open: true, app: 'claude' });
  else await show('claude');
  if (!cfg.claudeAutoPaste) {
    push(`${what} copied. Click the Claude message box and press Ctrl+V.`);
    return 'copied';
  }
  const wc = appView('claude').webContents;
  await wc.loadURL(cfg.claudeProjectUrl).catch(() => undefined); // fresh chat in the project
  const claudeHost = new URL(cfg.claudeProjectUrl).host;
  for (let i = 0; i < 30; i++) {
    let host = '';
    try { host = new URL(wc.getURL()).host; } catch { /* not loaded */ }
    // Only ever paste into Claude itself, never a sign-in page or anything it redirected to.
    if (host && host !== claudeHost && !wc.isLoading()) break;
    if (host === claudeHost && await wc.executeJavaScript(FOCUS_COMPOSER).catch(() => false)) {
      wc.focus();
      wc.paste();
      push(`${what} pasted into Claude. Check it, then press Send.`);
      return 'pasted';
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  push(`${what} copied. Sign in to Claude if needed, then click the message box and press Ctrl+V.`);
  return 'copied';
}

function analyse(sysId: string, mode: PromptMode = 'analyse') {
  const job = allJobs().find((j) => j.sysId === sysId);
  if (!job) throw new Error('Job not found; try syncing');
  const label = { analyse: 'Ticket', tests: 'Test-steps request', worknote: 'Work note request' }[mode];
  return pasteToClaude(buildPrompt(job, mode, { names: cfg.redactNames, emails: cfg.redactEmails, phones: cfg.redactPhones, attachments: cfg.includeAttachmentNames }), label);
}

// ---------- self-test ----------

async function runSelfTest() {
  state.selfTest = { running: true, results: [] };
  push();
  const bwCheck: Check[] = [];
  try { bwCheck.push({ name: 'Bitwarden CLI', ok: true, detail: `Version ${await bw.version()}` }); } catch (e) { bwCheck.push({ name: 'Bitwarden CLI', ok: false, detail: (e as Error).message }); }
  bwCheck.push({ name: 'Vault', ok: bw.unlocked, detail: bw.unlocked ? 'Unlocked' : 'Locked: unlock to test the environments' });
  bwCheck.push({ name: 'API key', ok: bw.hasApiKey() ? true : null, detail: bw.hasApiKey() ? 'Saved' : 'Not saved (only needed if the CLI is logged out)' });
  state.selfTest.results.push({ env: 'Bitwarden', checks: bwCheck });
  push();
  // Microsoft 365: which login it would use, and how the last sign-in went.
  const m365: Check[] = [];
  if (bw.unlocked) {
    try { const it = await msItem(); m365.push({ name: 'Bitwarden login', ok: true, detail: `From "${it.name}" (${it.username})` }); } catch (e) { m365.push({ name: 'Bitwarden login', ok: false, detail: (e as Error).message }); }
  }
  const tail = msLogTail(3);
  m365.push({ name: 'Last sign-in', ok: null, detail: tail.length ? tail.join(' · ') : 'No auto sign-in tried yet' });
  state.selfTest.results.push({ env: 'Microsoft 365', checks: m365 });
  push();
  for (const env of cfg.envs) {
    const checks: Check[] = [];
    if (bw.unlocked) {
      try {
        const site = new URL(env.url).hostname;
        const pks = (await bw.passkeys(env.bitwardenItem, env.url).catch(() => [])).filter((p) => rpIdAllowed(p.rpId, site));
        checks.push({ name: 'Passkey', ok: pks.length ? true : null, detail: pks.length ? `For ${pks[0].rpId}, from "${pks[0].itemName}"` : 'None saved for this address (only needed if the instance asks for one)' });
        const found = await bw.refresh(env.bitwardenItem, env.url);
        // A named item that's gone (renamed or deleted) quietly falls back to "saved for this address", which may be another login.
        const stale = !!env.bitwardenItem && found.name !== env.bitwardenItem;
        checks.push({ name: 'Password', ok: stale ? null : true, detail: found.name === env.bitwardenItem ? `From "${found.name}"` : stale ? `No Bitwarden item called "${env.bitwardenItem}", so it used "${found.name}" (saved for this address). If that's the wrong login, fix the name in Options › Environments.` : `From "${found.name}" (saved for this address)` });
        authBlocked.delete(env.id);
        tabs.retryLogin(env.id);
        checks.push(...await withSn(env.id, (sn, me) => selfTest(sn, me, { isWorkEnv: env.id === cfg.workEnv, prod: !!env.prod }), { force: true }));
      } catch (e) {
        checks.push({ name: e instanceof AuthError ? 'REST login' : 'Password', ok: false, detail: (e as Error).message });
      }
    }
    const ext = tabs.extStatus.get(env.id);
    checks.push({ name: 'SN Utils', ok: ext ? /loaded/.test(ext) : null, detail: ext ?? 'Open this environment in the Browser to load it' });
    state.selfTest.results.push({ env: env.id, checks });
    push();
  }
  state.selfTest.running = false;
  push();
}

// ---------- backup ----------

function exportBackup(file: string) {
  fs.writeFileSync(file, exportData(store.data));
}
function importBackup(file: string) {
  const { data, added } = importData(store.data, fs.readFileSync(file, 'utf8'));
  store.data = data;
  store.save();
  push(`Imported ${added} item${added === 1 ? '' : 's'}. Nothing already here was changed.`);
  return added;
}

// ---------- settings ----------

function applySetting(key: SettingKey) {
  switch (key) {
    case 'syncMinutes': restartSync(); break;
    case 'launchAtLogin': if (!isSmoke()) app.setLoginItemSettings({ openAtLogin: cfg.launchAtLogin, args: cfg.startMinimised ? ['--minimised'] : [] }); break;
    case 'startMinimised': if (!isSmoke() && cfg.launchAtLogin) app.setLoginItemSettings({ openAtLogin: true, args: cfg.startMinimised ? ['--minimised'] : [] }); break;
    case 'closeToTray': setupTray(); break;
    case 'shortcuts': compileShortcuts(); break;
    case 'quickAddShortcut': registerQuickAdd(); break;
    case 'theme': nativeTheme.themeSource = cfg.theme; break;
    case 'uiScale': win.webContents.setZoomFactor(cfg.uiScale / 100); layout(); break;
    case 'spellcheck': case 'spellcheckLanguage':
      for (const v of [...tabs.views(), ...appViews.values()]) {
        v.webContents.session.setSpellCheckerEnabled(cfg.spellcheck);
        v.webContents.session.setSpellCheckerLanguages([cfg.spellcheckLanguage]);
      }
      break;
    case 'panelApps': if (!cfg.panelApps.includes(store.data.panel.app)) void setPanel({ open: false }); break;
    case 'prodBanner': case 'panelSide': layout(); break;
    case 'readCalendar': case 'calendarIcsUrl': void refreshCalendar(); break;
    case 'readInbox': void readInbox(); break;
  }
  if (key === 'panelSide') store.data.panel.side = cfg.panelSide;
  if (key === 'panelWidth') store.data.panel.width = cfg.panelWidth;
}

function restartSync() {
  if (syncTimer) clearInterval(syncTimer);
  syncTimer = setInterval(() => void sync(), cfg.syncMinutes * 60_000);
}

function registerQuickAdd() {
  globalShortcut.unregisterAll();
  const acc = toElectronAccelerator(cfg.quickAddShortcut);
  if (!acc) return;
  try {
    const ok = globalShortcut.register(acc, async () => {
      focusWindow();
      await show('today');
      win.webContents.focus();
      win.webContents.send('quickadd');
    });
    if (!ok) push(`${cfg.quickAddShortcut} is already used by another app. Pick another in Options › Keyboard shortcuts.`);
  } catch { /* invalid accelerator: validated already */ }
}

function trayIcon() {
  const p = path.join(__dirname, 'renderer', 'icon.png');
  return fs.existsSync(p) ? nativeImage.createFromPath(p).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
}

function setupTray() {
  if (!cfg.closeToTray) { tray?.destroy(); tray = null; return; }
  if (tray) return;
  tray = new Tray(trayIcon());
  tray.setToolTip('SN Dev Desktop');
  tray.on('click', focusWindow);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open', click: focusWindow },
    { label: 'Quick-add to-do', click: () => { focusWindow(); void show('today').then(() => win.webContents.send('quickadd')); } },
    { label: 'Sync now', click: () => void sync() },
    { label: 'Mute notifications for 1 hour', click: () => { store.data.notify.muteUntil = new Date(Date.now() + 3600_000).toISOString(); store.save(); push(); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ---------- away check ----------

let awaySince: number | null = null;

/** Run every 15 s with the PC's idle seconds. If the timer kept running while you were away, ask about that time once you're back. */
function checkAway(idleSec: number) {
  const running = store.data.time.find((e) => !e.end);
  if (!cfg.awayMinutes || !running) { awaySince = null; return; }
  if (idleSec >= cfg.awayMinutes * 60) {
    if (awaySince === null) awaySince = Date.now() - idleSec * 1000;
    return;
  }
  if (awaySince === null || idleSec >= 30 || state.away) return;
  const since = Math.max(awaySince, new Date(running.start).getTime());
  awaySince = null;
  const minutes = Math.round((Date.now() - since) / 60000);
  if (minutes < cfg.awayMinutes) return;
  state.away = { jobSysId: running.jobSysId, jobNumber: running.jobNumber, since: new Date(since).toISOString(), minutes };
  if (!win.isFocused()) notify('jobs', `Timer still running on ${running.jobNumber}`, `You were away ${minutes} min. Keep that time?`, () => focusWindow());
  push();
}

function resolveAway(choice: 'keep' | 'remove' | 'stop') {
  const a = state.away;
  state.away = null;
  const e = a && store.data.time.find((x) => !x.end && x.jobSysId === a.jobSysId);
  if (a && e && choice !== 'keep') {
    e.end = a.since;
    if (new Date(e.end) <= new Date(e.start)) store.data.time.splice(store.data.time.indexOf(e), 1);
    if (choice === 'remove') store.data.time.push({ jobSysId: a.jobSysId, jobNumber: a.jobNumber, start: new Date().toISOString() });
    else if (state.focusSession) endFocus(false);
  }
  store.save();
  push(a && choice !== 'keep' ? `Removed ${a.minutes} min from ${a.jobNumber}${choice === 'stop' ? ' and stopped the timer' : ''}` : undefined);
}

// ---------- wrap up ----------

/** Once a day, at your finishing time on a day you logged time: a nudge to stop the timer and grab the summary. */
function wrapTick(now = new Date()) {
  if (!cfg.wrapUpPrompt || now.getHours() < cfg.workEndHour) return;
  if (cfg.quietWeekends && (now.getDay() === 0 || now.getDay() === 6)) return;
  const key = `wrap:day:${dayKey(now)}`;
  if (store.data.alerted[key]) return;
  const today = dayKey(now);
  if (!store.data.time.some((e) => dayKey(new Date(e.start)) === today)) return; // a day off, or no timing today
  store.data.alerted[key] = true;
  store.save();
  state.wrapUp = true;
  const running = store.data.time.find((e) => !e.end);
  notify('jobs', 'Time to wrap up?', running ? `Your timer is still running on ${running.jobNumber}.` : 'Your summary for today is ready.', () => void show('today'), true);
  push();
}

// ---------- background timers ----------

function startTimers() {
  restartSync();
  setInterval(() => meetingTick(), 20_000);
  setInterval(() => void refreshCalendar(), Math.max(2, cfg.calendarRefreshMinutes) * 60_000);
  setInterval(() => void readInbox(), 2 * 60_000);
  // A new day: re-read meetings just after midnight.
  let day = new Date().getDate();
  setInterval(() => {
    if (new Date().getDate() !== day) { day = new Date().getDate(); state.wrapUp = false; void refreshCalendar(); }
    wrapTick();
  }, 60_000);
  setInterval(() => checkAway(powerMonitor.getSystemIdleTime()), 15_000);
  // Sleep doesn't count as idle time, so treat it as being away.
  powerMonitor.on('suspend', () => { if (store.data.time.some((e) => !e.end) && awaySince === null) awaySince = Date.now(); });

  powerMonitor.on('lock-screen', () => {
    state.screenLocked = true;
    if (cfg.lockOnScreenLock) void bw.lock().then(() => push());
  });
  powerMonitor.on('unlock-screen', () => { state.screenLocked = false; });

  setInterval(() => {
    const idle = powerMonitor.getSystemIdleTime();
    if (bw.unlocked && idle >= cfg.autoLockMinutes * 60) void bw.lock().then(() => push('Bitwarden locked after inactivity'));

    const teams = appViews.get('teams');
    if (teams && cfg.presenceKeepAlive && state.presence && shouldKeepActive(idle, cfg.presenceIdleMinutes, state.screenLocked)) {
      // You're active somewhere on the PC, so let Teams know. Stops as soon as you're idle.
      teams.webContents.sendInputEvent({ type: 'mouseMove', x: 5 + Math.floor(Math.random() * 20), y: 5 + Math.floor(Math.random() * 20) });
    }
    unloadIdle();
    pruneHistory();
  }, 60_000);
}

function unloadIdle() {
  const visible = visibleMainView();
  if (tabs.unloadIdle(cfg.idleUnloadMinutes, visible)) push();
  if (!cfg.idleUnloadMinutes) return;
  // Apps with notifications on stay loaded, otherwise their alerts would stop.
  for (const [name, view] of appViews) {
    const keep = (name === 'outlook' && cfg.notifyOutlook) || (name === 'teams' && (cfg.notifyTeams || cfg.presenceKeepAlive)) || (name === 'claude' && cfg.notifyClaude);
    const shown = view === visible || (store.data.panel.open && store.data.panel.app === name);
    if (keep || shown || Date.now() - (appLastUsed.get(name) ?? 0) < cfg.idleUnloadMinutes * 60_000) continue;
    win.contentView.removeChildView(view);
    view.webContents.close();
    appViews.delete(name);
  }
}

function pruneHistory() {
  const cutoff = new Date(Date.now() - cfg.historyDays * 86400_000).toISOString();
  const before = store.data.history.length;
  store.data.history = store.data.history.filter((h) => h.at >= cutoff).slice(-5000);
  if (store.data.history.length !== before) saveSoon();
}

// ---------- IPC ----------

const handlers = new Map<string, (...args: any[]) => unknown>();
function handle(channel: string, fn: (...args: any[]) => unknown) {
  handlers.set(channel, fn);
  ipcMain.handle(channel, (_e, ...args) => fn(...args));
}

// ---------- undo ----------

/** Removes matching items in place and returns them with where they were, for putBack. */
function removeWhere<T>(list: T[], pred: (x: T) => boolean): [number, T][] {
  const gone: [number, T][] = [];
  list.forEach((x, i) => { if (pred(x)) gone.push([i, x]); });
  for (const [i] of [...gone].reverse()) list.splice(i, 1);
  return gone;
}

function putBack<T>(list: T[], gone: [number, T][]) {
  for (const [i, x] of gone) list.splice(Math.min(i, list.length), 0, x);
}

/** Deletes happen straight away; the toast's Undo puts things back. */
function offerUndo(what: string, restore: () => void) {
  void showToast(what, 'info', { label: 'Undo', run: () => { restore(); store.save(); push(); } });
}

// ---------- start my day ----------

/** One click in the morning: sync, and sign in to every environment in the background so they're ready when you need them. */
async function startDay() {
  if (!bw.unlocked) throw new Error('Unlock Bitwarden first.');
  store.data.dayStarted = dayKey(new Date());
  store.save();
  push();
  await Promise.all(cfg.envs.map((e) => tabs.ensure(e.id).catch(() => undefined)));
  layout();
  for (const name of cfg.panelApps) if (name !== 'claude') appView(name);
  void refreshCalendar();
  await sync();
  const n = state.jobs.length;
  push(`Morning${cfg.userName ? ', ' + cfg.userName : ''}. ${n} job${n === 1 ? '' : 's'} synced; signing in to ${cfg.envs.map((e) => e.id).join(', ')}.`);
}

/** Native menus can't be clicked by the smoke test, so it gets the menu instead of a popup. */
function popupMenu(items: Electron.MenuItemConstructorOptions[]) {
  const m = Menu.buildFromTemplate(items);
  if (isSmoke()) smoke.lastMenu = m;
  else m.popup({ window: win });
}

// ---------- passkeys ----------

/**
 * A ServiceNow tab asks for a passkey. Answered only after a click or key press on the page (the preload reports that;
 * page scripts can't fake it) or right after the app's own password auto-login on that tab, only for a configured instance, signing for that page's own origin, with a passkey
 * Bitwarden holds for that site. Returns null when there's nothing to offer, so the page falls back to the usual prompt.
 */
async function passkeyRequest(e: Electron.IpcMainInvokeEvent, req: { challenge?: unknown; rpId?: unknown; allow?: unknown; userVerification?: unknown }, activated: boolean) {
  if (!cfg.passkeys) return null;
  // A click or key press on the page, or an MFA page asking straight after the app signed in with your password.
  if (activated !== true && !tabs.claimAutoPasskey(e.sender)) return null;
  const env = tabs.envOfWebContents(e.sender);
  const origin = e.senderFrame?.origin ?? '';
  if (!env || !origin || e.senderFrame !== e.sender.mainFrame) return null;
  const page = new URL(origin);
  if (page.host !== new URL(env.url).host) return null;
  const rpId = typeof req?.rpId === 'string' && req.rpId ? req.rpId : page.hostname;
  if (!rpIdAllowed(rpId, page.hostname) || typeof req?.challenge !== 'string') return null;
  if (!bw.unlocked) { push(`${env.id}: unlock Bitwarden to sign in with your passkey`); return null; }
  const allow = Array.isArray(req.allow) ? req.allow.filter((x): x is string => typeof x === 'string') : [];
  const pk = choosePasskey(await bw.passkeys(env.bitwardenItem, env.url), rpId, allow);
  if (!pk) { push(`${env.id}: Bitwarden has no passkey for ${rpId}${allow.length ? ' that this page accepts' : ''}`); return null; }
  return makeAssertion(pk, { challenge: req.challenge, rpId, origin, allow, userVerified: true });
}

function registerIpc() {
  ipcMain.handle('passkey:get', (e, req, activated) => passkeyRequest(e, req, activated === true).catch((err) => { push(`Passkey: ${(err as Error).message}`); return null; }));
  handle('init', () => ({ envs: cfg.envs, schema: SCHEMA, defaults: DEFAULTS, shortcutNames: SHORTCUT_ACTIONS }));
  handle('show', (section: Section, envId?: string) => show(section, envId));
  handle('overlay', (on: boolean) => { state.overlay = on; layout(); });
  handle('toast', (text: string, kind: string) => (text ? showToast(String(text).slice(0, 400), kind === 'error' ? 'error' : 'info') : hideToast()));
  handle('away:resolve', (choice: 'keep' | 'remove' | 'stop') => resolveAway(choice));
  handle('wrap:done', () => { stopTimer(); if (state.focusSession) endFocus(false); state.wrapUp = false; store.save(); push('Timer stopped. Enjoy your evening.'); });
  handle('wrap:dismiss', () => { state.wrapUp = false; push(); });
  handle('day:start', () => startDay());
  handle('sidebar:toggle', () => { store.data.sidebarCollapsed = !store.data.sidebarCollapsed; store.save(); layout(); push(); });
  handle('job:menu', (kind: 'claude' | 'focus', sysId: string) => {
    const run = (ch: string, ...args: unknown[]) => () => void ipcInvoke(ch, ...args);
    popupMenu(kind === 'claude' ? [
      { label: 'Analyse requirements', click: run('work:analyse', sysId, 'analyse') },
      { label: 'Draft test steps', click: run('work:analyse', sysId, 'tests') },
      { label: 'Draft a work note update', click: run('work:analyse', sysId, 'worknote') },
    ] : [
      { label: `Focus for ${cfg.focusMinutes} min`, click: run('focus:start', cfg.focusMinutes, sysId) },
      { label: `Focus for ${cfg.focusLongMinutes} min`, click: run('focus:start', cfg.focusLongMinutes, sysId) },
    ]);
  });
  handle('key', (e: KeyEvent) => {
    const s = matchShortcut(e);
    if (!s || s === 'devtools') return false;
    void runShortcut(s);
    return true;
  });

  // Bitwarden
  handle('bw:unlock', async (pw: string) => {
    await bw.unlock(pw);
    authBlocked.clear();
    tabs.resumeAll();
    for (const n of ['outlook', 'teams'] as const) { const w = appViews.get(n)?.webContents; if (w) void msSignIn(w); }
    push('Bitwarden unlocked');
    void sync();
  });
  handle('bw:lock', async () => { await bw.lock(); push('Bitwarden locked'); });
  handle('bw:saveKey', async (id: string, secret: string) => {
    const clientId = String(id ?? '').trim();
    const clientSecret = String(secret ?? '').trim();
    if (!clientId || !clientSecret) throw new Error('Enter both the client_id and the client_secret.');
    if (!/^(user|organization)\./.test(clientId)) throw new Error('That client_id doesn\'t look right: it starts with "user." and comes from Settings › Security › Keys › View API key in the Bitwarden web vault.');
    bw.saveApiKey(clientId, clientSecret);
    push();
    // Check the CLI straight away, so a missing install shows up here rather than at unlock.
    try {
      const v = await bw.version();
      return { saved: true, text: `✓ API key saved. Bitwarden CLI ${v} found, so you're ready to unlock.` };
    } catch (e) {
      return { saved: true, error: true, text: `API key saved, but ${(e as Error).message}` };
    }
  });
  handle('bw:totp', async () => {
    const env = envById(state.env);
    if (!env) throw new Error('No environment selected');
    clipboard.writeText(await bw.totp(env.bitwardenItem, env.url));
    push(`${env.id} MFA code copied`);
  });

  // Browser tabs
  handle('tab:new', async (envId?: string, url?: string) => { const e = envId ?? state.env; await show('browser', e); await tabs.newTab(e, url ?? newTabUrl(e)); layout(); push(); });
  handle('tab:select', async (id: string) => { await tabs.select(id); layout(); push(); });
  handle('tab:close', async (id: string) => { tabs.close(id); await tabs.ensureIfAny(state.env); layout(); push(); });
  handle('tab:menu', (id: string) => tabs.tabMenu(id));
  handle('tab:move', (id: string, beforeId: string | null) => { tabs.move(id, beforeId); push(); });
  handle('tab:reopen', async () => { await tabs.reopenClosed(state.env); layout(); push(); });
  handle('group:menu', (id: string) => tabs.groupMenu(id, () => win.webContents.send('group-rename', id)));
  handle('group:update', (id: string, patch: { name?: string; color?: string; collapsed?: boolean }) => { tabs.updateGroup(id, patch); layout(); push(); });
  handle('nav', (what: 'back' | 'forward' | 'reload' | 'stop') => {
    const wc = currentWc();
    if (!wc) return;
    if (what === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (what === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (what === 'reload') wc.reload();
    else if (what === 'stop') wc.stop();
  });
  handle('address', async (text: string) => {
    const env = envById(state.env)!;
    const a = resolveAddress(env.url, text);
    if (!a) return;
    if ('url' in a) {
      if (!tabs.allowedHost(env, a.url)) { openExternal(a.url); return push(`Opened ${new URL(a.url).host} in your browser: ${env.id} tabs stay on ${env.id}.`); }
      return tabs.go(env.id, a.url);
    }
    const hit = await withSn(env.id, (sn) => findSysId(sn, a.sysId));
    if (!hit) throw new Error(`No record with sys_id ${a.sysId} on ${env.id}`);
    return tabs.go(env.id, `${env.url}/${hit.table}.do?sys_id=${a.sysId}`);
  });
  handle('zoom', (how: 'in' | 'out' | 'reset') => { tabs.zoom(state.env, how); push(); });
  handle('print', () => currentWc()?.print());
  handle('find', (text: string, forward = true, next = false) => {
    const wc = currentWc();
    if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); return; }
    wc.findInPage(text, { forward, findNext: next });
  });
  handle('find:stop', () => currentWc()?.stopFindInPage('clearSelection'));
  handle('downloads:menu', () => tabs.downloadsMenu());
  // SN Utils' own popup and pages (Electron has no extension toolbar of its own).
  handle('snutils:menu', (r: { x: number; y: number; width: number; height: number }) => {
    const env = state.env;
    const anchor = { x: px(r.x), y: px(r.y), width: px(r.width), height: px(r.height) };
    Menu.buildFromTemplate([
      { label: 'SN Utils popup', click: () => void tabs.extPopup(env, anchor) },
      { label: 'Manage SN Utils (settings, Pro sign-in)', click: () => void tabs.openExtPage(env, 'manage.html').then(() => { layout(); push(); }) },
    ]).popup({ window: win });
  });
  handle('openIn', (envId: string) => { const t = tabs.activeTab(state.env); if (t) return openInEnv(envId, t.view?.webContents.getURL() || t.url); });
  handle('retryLogin', (envId: string) => { authBlocked.delete(envId); tabs.retryLogin(envId); push(); });
  handle('copyUrl', () => { const t = tabs.activeTab(state.env); if (t) { clipboard.writeText(t.view?.webContents.getURL() || t.url); push('Address copied'); } });

  // Bookmarks & history
  handle('bm:add', () => runShortcut('bookmark'));
  handle('bm:update', (b: { id: string; title: string; path: string; env: string; folder: string }) => {
    const i = store.data.bookmarks.findIndex((x) => x.id === b.id);
    if (i < 0) return;
    if (!b.path.startsWith('/')) throw new Error('A bookmark path starts with /, e.g. /incident_list.do');
    store.data.bookmarks[i] = { ...b, title: b.title.trim() || b.path, folder: b.folder.trim() };
    store.save();
    push();
  });
  handle('bm:open', async (id: string, newTab = false) => {
    const b = store.data.bookmarks.find((x) => x.id === id);
    if (!b) return;
    const envId = b.env === '*' ? state.env : b.env;
    const env = envById(envId);
    if (!env) return;
    await show('browser', env.id);
    const url = env.url.replace(/\/$/, '') + b.path;
    if (newTab) await tabs.newTab(env.id, url); else await tabs.go(env.id, url);
    layout();
    push();
  });
  handle('bm:menu', (id: string) => {
    const b = store.data.bookmarks.find((x) => x.id === id);
    if (!b) return;
    Menu.buildFromTemplate([
      { label: 'Open in new tab', click: () => void ipcInvoke('bm:open', id, true) },
      { label: 'Open in', submenu: cfg.envs.map((e) => ({ label: e.id, click: () => void openInEnv(e.id, e.url + b.path) })) },
      { type: 'separator' },
      { label: 'Edit…', click: () => win.webContents.send('bm-edit', id) },
      { label: 'Delete', click: () => { store.data.bookmarks = store.data.bookmarks.filter((x) => x.id !== id); store.save(); push(); } },
    ]).popup({ window: win });
  });
  handle('bm:folder', (folder: string) => {
    const items = store.data.bookmarks.filter((b) => b.folder === folder && (b.env === '*' || b.env === state.env));
    Menu.buildFromTemplate(items.map((b) => ({ label: b.title, click: () => void ipcInvoke('bm:open', b.id, false) }))).popup({ window: win });
  });
  handle('history', (q: string) => {
    const s = q.toLowerCase();
    const seen = new Set<string>();
    const out = [];
    for (let i = store.data.history.length - 1; i >= 0 && out.length < 30; i--) {
      const h = store.data.history[i];
      const key = h.env + h.url;
      if (seen.has(key) || !(`${h.title} ${h.url}`.toLowerCase().includes(s))) continue;
      seen.add(key);
      out.push(h);
    }
    return out;
  });
  handle('history:open', (envId: string, url: string) => openInEnv(envId, url));
  // The History page: newest first, every visit, filtered by text and env.
  handle('history:list', (q: string, envId: string, limit = 500) => {
    const s = String(q ?? '').toLowerCase();
    const out = [];
    for (let i = store.data.history.length - 1; i >= 0 && out.length < limit; i--) {
      const h = store.data.history[i];
      if ((envId && h.env !== envId) || (s && !`${h.title} ${h.url}`.toLowerCase().includes(s))) continue;
      out.push(h);
    }
    return out;
  });
  handle('history:clear', () => { store.data.history = []; saveSoon(); push('History cleared'); });

  // Side panel
  handle('panel:toggle', (name: WebAppName) => {
    const p = store.data.panel;
    return setPanel(p.open && p.app === name ? { open: false } : { open: true, app: name });
  });
  handle('panel:close', () => setPanel({ open: false }));
  handle('panel:full', async () => { const name = store.data.panel.app; await setPanel({ open: false }); await show(name); });
  handle('panel:drag', (on: boolean) => { state.dragging = on; layout(); if (!on) { saveSoon(); push(); } });
  handle('panel:resize', (w: number) => { store.data.panel.width = Math.round(w); if (!state.dragging) layout(); });
  handle('panel:pin', () => togglePin());
  handle('m365:signin', () => m365SignIn());
  handle('meeting:open', (id: string) => openMeeting(String(id)));
  handle('meeting:join', (id: string) => joinMeeting(String(id)));
  // Dev tools pinned to the sidebar.
  const pins = () => (store.data.pinnedTools ??= []);
  const setPins = (list: string[]) => { store.data.pinnedTools = [...new Set(list)].slice(0, 20); saveSoon(); push(); };
  handle('tools:pin', (id: string) => { const p = pins(); setPins(p.includes(id) ? p.filter((x) => x !== id) : [...p, String(id)]); });
  handle('tools:pinMove', (from: string, to: string) => {
    const p = pins().filter((x) => x !== from);
    const at = p.indexOf(to);
    setPins(at < 0 ? [...p, from] : [...p.slice(0, at), from, ...p.slice(at)]);
  });
  handle('tools:pinMenu', (id: string) => {
    const p = pins();
    const i = p.indexOf(id);
    const move = (d: number) => { const q = [...p]; [q[i], q[i + d]] = [q[i + d], q[i]]; setPins(q); };
    Menu.buildFromTemplate([
      { label: 'Move up', enabled: i > 0, click: () => move(-1) },
      { label: 'Move down', enabled: i >= 0 && i < p.length - 1, click: () => move(1) },
      { type: 'separator' },
      { label: 'Unpin from sidebar', click: () => setPins(p.filter((x) => x !== id)) },
    ]).popup({ window: win });
  });
  handle('feed:open', (id: string) => openFeedItem(String(id)));
  handle('mail:open', (id: string, subject: string) => openMail(String(id ?? ''), String(subject ?? '')));
  handle('panel:menu', () => {
    const p = store.data.panel;
    Menu.buildFromTemplate([
      { label: 'Narrow', type: 'radio', checked: p.width <= 400, click: () => { store.data.panel.width = 380; layout(); push(); } },
      { label: 'Medium', type: 'radio', checked: p.width > 400 && p.width <= 600, click: () => { store.data.panel.width = 520; layout(); push(); } },
      { label: 'Wide', type: 'radio', checked: p.width > 600, click: () => { store.data.panel.width = 760; layout(); push(); } },
      { type: 'separator' },
      { label: 'Dock left', type: 'radio', checked: p.side === 'left', click: () => { store.data.panel.side = 'left'; layout(); push(); } },
      { label: 'Dock right', type: 'radio', checked: p.side === 'right', click: () => { store.data.panel.side = 'right'; layout(); push(); } },
      { type: 'separator' },
      { label: 'Pin beside the page', type: 'checkbox', checked: p.pinned, click: () => togglePin() },
      { label: 'Open full width', click: () => void ipcInvoke('panel:full') },
      { label: 'Reload', click: () => appViews.get(p.app)?.webContents.reload() },
      { label: 'Close panel', click: () => void setPanel({ open: false }) },
    ]).popup({ window: win });
  });
  handle('app:nav', (name: WebAppName, what: 'back' | 'reload') => {
    const wc = appViews.get(name)?.webContents;
    if (what === 'back' && wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    if (what === 'reload') wc?.reload();
  });

  // Notifications
  handle('notify:mute', (until: 'hour' | 'tomorrow' | null) => {
    if (!until) store.data.notify.muteUntil = null;
    else if (until === 'hour') store.data.notify.muteUntil = new Date(Date.now() + 3600_000).toISOString();
    else { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(8, 0, 0, 0); store.data.notify.muteUntil = d.toISOString(); }
    store.save();
    push(until ? `Notifications muted until ${new Date(store.data.notify.muteUntil!).toLocaleString('en-AU', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Notifications on');
  });
  handle('notify:menu', () => {
    const until = (w: 'hour' | 'tomorrow' | null) => () => void ipcInvoke('notify:mute', w);
    Menu.buildFromTemplate([
      ...(state.focusSession ? [{ label: 'End focus session', click: () => endFocus(false) }] : [
        { label: `Focus for ${cfg.focusMinutes} min`, click: () => startFocus(cfg.focusMinutes) },
        { label: `Focus for ${cfg.focusLongMinutes} min`, click: () => startFocus(cfg.focusLongMinutes) },
      ]),
      { type: 'separator' as const },
      ...(muted() ? [{ label: 'Turn notifications back on', click: until(null) }, { type: 'separator' as const }] : []),
      { label: 'Mute for 1 hour', click: until('hour') },
      { label: 'Mute until tomorrow 8 am', click: until('tomorrow') },
      { type: 'separator' },
      { label: 'Notification options…', click: () => { win.webContents.send('shortcut', 'options:notify'); void show('settings'); } },
    ]).popup({ window: win });
  });
  handle('cal:refresh', () => refreshCalendar());
  handle('inbox:refresh', () => readInbox());
  handle('feed:clear', () => { state.feed = []; push(); });
  handle('resume:paused', () => {
    const p = state.pausedForMeeting;
    const j = p && allJobs().find((x) => x.sysId === p.jobSysId);
    state.pausedForMeeting = null;
    if (j) { stopTimer(); store.data.time.push({ jobSysId: j.sysId, jobNumber: j.number, start: new Date().toISOString() }); store.save(); }
    push();
  });
  handle('focus:start', (minutes: number, sysId?: string) => startFocus(Math.max(1, Math.min(240, Number(minutes) || cfg.focusMinutes)), sysId));
  handle('focus:end', () => endFocus(false));
  handle('notify:test', (kind: NotifyKind) => notify(kind, 'Test notification', `This is how ${kind === 'jobs' ? 'job' : kind} alerts will look and sound.`) || push('That notification type is off (or muted)'));
  ipcMain.handle('webapp:notify', (e, n: { title: string; body: string; tag: string }) => {
    const name = [...appViews].find(([, v]) => v.webContents === e.sender)?.[0];
    return name ? onWebAppNotification(name, { title: String(n?.title ?? '').slice(0, 200), body: String(n?.body ?? '').slice(0, 500) }) : null;
  });

  // My work
  handle('work:sync', () => sync());
  handle('env:info', (envId: string) => readEnvInfo(String(envId), true));
  handle('tabs:split', (envId?: string) => tabs.toggleSplit(envId || state.env).then(() => { layout(); push(); }));
  // History: delete one entry, a day, or everything.
  handle('history:delete', (at: string) => { store.data.history = store.data.history.filter((x) => x.at !== at); saveSoon(); push(); });
  handle('history:clearDay', (day: string) => { store.data.history = store.data.history.filter((x) => localDay(x.at) !== day); saveSoon(); push(); });
  handle('clone:dismiss', (envId: string, date: string) => { (store.data.cloneDismissed ??= {})[envId] = date; saveSoon(); push(); });
  handle('clones:read', () => readClones(true));
  // A group queue job's details, loaded when you open it.
  handle('work:details', async (sysId: string) => {
    const j = state.queue.find((x) => x.sysId === sysId);
    if (!j || j.detailsLoaded) return;
    await withSn(cfg.workEnv, (sn) => fetchJobDetails(sn, j, cfg.notesPerJob));
    push();
  });
  handle('work:open', async (sysId: string, envId: string) => {
    const job = allJobs().find((j) => j.sysId === sysId);
    const env = envById(envId);
    if (!job || !env) return;
    await show('browser', env.id);
    await tabs.newTab(env.id, `${env.url}/${job.table}.do?sys_id=${job.sysId}`);
    layout();
    push();
  });
  handle('work:analyse', (sysId: string, mode: PromptMode) => analyse(sysId, mode));

  // Code search
  // One environment, or "ALL" (each env in turn; hits say where they're from). Remembers the last single env picked.
  handle('code:search', async (term: string, includeInactive?: boolean, envId?: string) => {
    const one = (id: string) => withSn(id, (sn) => searchCode(sn, term, includeInactive ?? cfg.codeSearchIncludeInactive, cfg.codeSearchUseIndex))
      .then((r) => ({ ...r, hits: r.hits.map((h) => ({ ...h, env: id })) }));
    if (envId === 'ALL') {
      const all = await Promise.all(cfg.envs.map((e) => one(e.id).catch((err) => ({ hits: [] as Hit[], errors: [`${e.id}: ${(err as Error).message}`], method: 'scan' as const }))));
      return { hits: all.flatMap((r) => r.hits), errors: all.flatMap((r) => r.errors), method: all.every((r) => r.method === 'api') ? 'api' : 'scan', all: true };
    }
    const id = envById(envId ?? '') ? envId! : cfg.codeSearchEnv;
    if (id !== cfg.codeSearchEnv) { cfg.codeSearchEnv = id; saveConfig(cfg); }
    return one(id);
  });
  handle('code:open', async (hit: Hit) => {
    const env = envById(hit.env ?? cfg.codeSearchEnv) ?? envById(cfg.codeSearchEnv)!;
    await show('browser', env.id);
    await tabs.newTab(env.id, `${env.url}/${hit.table}.do?sys_id=${hit.sysId}`);
    layout();
    push();
  });

  // Today, to-dos, notes, timer
  const save = () => { store.save(); push(); };
  const jobOf = (sysId: string) => allJobs().find((j) => j.sysId === sysId);
  handle('todo:add', (text: string, jobSysId?: string) => {
    if (!text.trim()) return;
    const j = jobSysId ? jobOf(jobSysId) : undefined;
    store.data.todos.push({ id: newId(), text: text.trim(), jobSysId: j?.sysId, jobNumber: j?.number, done: false, created: new Date().toISOString() });
    save();
  });
  handle('todo:toggle', (id: string) => {
    const t = store.data.todos.find((x) => x.id === id);
    if (t) { t.done = !t.done; t.doneAt = t.done ? new Date().toISOString() : undefined; }
    if (t?.done) store.data.focus = store.data.focus.filter((f) => f !== `todo:${id}`);
    save();
  });
  handle('todo:edit', (id: string, text: string) => {
    const t = store.data.todos.find((x) => x.id === id);
    if (t && text.trim()) { t.text = text.trim(); save(); }
  });
  handle('todo:move', (id: string, beforeId: string | null) => {
    const list = store.data.todos;
    const t = list.find((x) => x.id === id);
    if (!t) return;
    list.splice(list.indexOf(t), 1);
    const i = beforeId ? list.findIndex((x) => x.id === beforeId) : -1;
    if (i >= 0) list.splice(i, 0, t); else list.push(t);
    save();
  });
  handle('todo:delete', (id: string) => {
    const focusAt = store.data.focus.indexOf(`todo:${id}`);
    const gone = removeWhere(store.data.todos, (x) => x.id === id);
    if (focusAt >= 0) store.data.focus.splice(focusAt, 1);
    save();
    offerUndo('To-do deleted', () => {
      putBack(store.data.todos, gone);
      if (focusAt >= 0 && store.data.focus.length < cfg.focusLimit) store.data.focus.splice(focusAt, 0, `todo:${id}`);
    });
  });
  handle('todo:clearDone', () => {
    const gone = removeWhere(store.data.todos, (t) => t.done);
    save();
    offerUndo(`${gone.length} finished to-do${gone.length === 1 ? '' : 's'} cleared`, () => putBack(store.data.todos, gone));
  });
  handle('focus:toggle', (key: string) => {
    const f = store.data.focus;
    if (f.includes(key)) store.data.focus = f.filter((x) => x !== key);
    else if (f.length < cfg.focusLimit) f.push(key);
    else throw new Error(`Focus is limited to ${cfg.focusLimit} items (change it in Options › Today). Unstar one first.`);
    save();
  });
  handle('timer:start', (sysId: string) => {
    const j = jobOf(sysId);
    if (!j) return;
    stopTimer();
    store.data.time.push({ jobSysId: j.sysId, jobNumber: j.number, start: new Date().toISOString() });
    save();
  });
  handle('timer:stop', () => { stopTimer(); save(); });
  handle('note:set', (sysId: string, text: string, html?: string) => {
    const j = jobOf(sysId);
    const prev = store.data.notes[sysId];
    if (!text.trim()) delete store.data.notes[sysId];
    else store.data.notes[sysId] = { number: j?.number ?? prev?.number ?? '', title: j?.shortDescription ?? prev?.title ?? '', text, html: html ?? prev?.html, updated: new Date().toISOString(), archived: prev?.archived };
    store.save(); // no push: the renderer already has the text, and a re-render would interrupt typing
  });
  // Notes not tied to a job, and archiving (any note). "job:<sys_id>" names a job's note.
  const free = () => (store.data.freeNotes ??= []);
  handle('note:new', (title?: string) => {
    const now = new Date().toISOString();
    const n = { id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: String(title ?? ''), html: '', text: '', created: now, updated: now };
    free().unshift(n);
    store.save();
    push();
    return n.id;
  });
  handle('note:save', (id: string, patch: { title?: string; html?: string; text?: string; job?: { sysId: string; number: string } | null }) => {
    const n = free().find((x) => x.id === id);
    if (!n) return;
    if (patch.title !== undefined) n.title = String(patch.title).slice(0, 200);
    if (patch.html !== undefined) { n.html = String(patch.html); n.text = String(patch.text ?? ''); }
    if (patch.job !== undefined) n.job = patch.job ?? undefined;
    n.updated = new Date().toISOString();
    store.save(); // no push while typing
  });
  handle('note:archive', (key: string, on: boolean) => {
    if (key.startsWith('job:')) { const n = store.data.notes[key.slice(4)]; if (n) n.archived = !!on; } else { const n = free().find((x) => x.id === key); if (n) n.archived = !!on; }
    store.save();
    push(on ? 'Note archived' : 'Note restored');
  });
  handle('note:delete', (key: string) => {
    if (key.startsWith('job:')) delete store.data.notes[key.slice(4)]; else store.data.freeNotes = free().filter((x) => x.id !== key);
    store.save();
    push('Note deleted');
  });
  handle('notes:archiveClosed', () => {
    const active = new Set(allJobs().map((j) => j.sysId));
    let n = 0;
    for (const [sysId, note] of Object.entries(store.data.notes)) if (!active.has(sysId) && !note.archived) { note.archived = true; n++; }
    store.save();
    push(n ? `Archived ${n} note${n === 1 ? '' : 's'} for closed jobs` : 'No notes for closed jobs to archive');
    return n;
  });
  handle('openExternal', (url: string) => openExternal(String(url)));
  handle('text', (kind: 'week' | 'wrap' | 'standup') => {
    const now = new Date();
    return kind === 'week' ? weekText(store.data, now, cfg.weekStartsOn) : kind === 'wrap' ? wrapText(store.data, state.jobs, now) : standupText(store.data, state.jobs, now, cfg.standupSkipWeekend);
  });
  handle('copy', (text: string) => { clipboard.writeText(text); push('Copied'); });

  // Dev tools
  handle('tools:changes', (envId: string, days: number) => withSn(envId, (sn, me) => myChanges(sn, me, days)));
  handle('tools:logs', (envId: string, reset: boolean, filter: string) => withSn(envId, async (sn) => {
    const key = `${envId}|${filter}`;
    if (reset || !logSeen.has(key)) logSeen.set(key, new Set());
    // First poll looks back further; later polls overlap a little and duplicates are dropped by sys_id.
    const minutes = reset ? cfg.logMinutesBack : Math.max(2, Math.ceil((cfg.logPollSeconds * 3) / 60));
    return { rows: await tailLogs(sn, minutes, filter, logSeen.get(key)!) };
  }));
  handle('tools:sets', (envId: string) => withSn(envId, (sn, me) => myUpdateSets(sn, me)));
  handle('tools:preflight', (envId: string, setId: string) => withSn(envId, (sn, me) => preflight(sn, setId, me)));
  handle('tools:releaseNotes', async (envId: string, setId: string, setName: string) =>
    pasteToClaude(await withSn(envId, (sn) => releaseNotesPrompt(sn, setId, setName)), 'Release notes request'));
  handle('tools:rest', (envId: string, method: string, reqPath: string, body: string) => withSn(envId, async (sn, _me, env) => {
    if (env.prod && method !== 'GET') throw new Error('PROD is read-only here: GET requests only');
    if (!reqPath.startsWith('/')) throw new Error('Path must start with /, e.g. /api/now/table/incident?sysparm_limit=1');
    const r = await sn.request(method, reqPath, body);
    if (r.status === 401) throw new AuthError(`401 from ${env.id}`);
    let pretty = r.text;
    try { pretty = JSON.stringify(JSON.parse(r.text), null, 2); } catch { /* not JSON */ }
    return { status: r.status, ms: r.ms, body: pretty.length > 200_000 ? pretty.slice(0, 200_000) + '\n… (truncated)' : pretty };
  }));
  handle('tools:a11y', async () => {
    const wc = tabs.activeWc(state.env);
    if (!wc) throw new Error('Open an environment in the Browser first');
    // Classic UI renders the page in the gsft_main iframe; the portal and workspaces use the main frame.
    const frame = wc.mainFrame.framesInSubtree.find((f) => f.name === 'gsft_main') ?? wc.mainFrame;
    const axe = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    const result = await frame.executeJavaScript(`${axe};
      axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
        .then((r) => ({ url: location.href, passes: r.passes.length, violations: r.violations.map((v) => ({
          id: v.id, impact: v.impact, help: v.help, helpUrl: v.helpUrl, count: v.nodes.length,
          targets: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) })) }))`);
    return { env: state.env, ...(result as object) };
  });
  handle('tools:atf', async (envId: string, suite: string) => {
    const env = envById(envId);
    if (!env) throw new Error('Unknown environment');
    if (env.prod) throw new Error('ATF runs are blocked on PROD');
    if (state.atf && !state.atf.result && !state.atf.error) throw new Error('An ATF run is already in progress');
    if (!suite.trim()) throw new Error('Enter a test suite name or sys_id');
    state.atf = { env: env.id, suite, pct: 0, status: 'Starting' };
    push();
    withSn(env.id, (sn) => runAtfSuite(sn, suite.trim(), (pct, status) => { state.atf = { ...state.atf!, pct, status }; push(); }, cfg.atfPollSeconds * 1000))
      .then((result) => {
        state.atf = { ...state.atf!, pct: 100, status: result.status, result: { ...result, url: result.url && env.url + result.url } };
        notify('jobs', `ATF ${result.status}: ${suite}`, `${result.passed} passed, ${result.failed} failed, ${result.skipped} skipped`, () => { void show('tools'); });
      })
      .catch((e) => { state.atf = { ...state.atf!, error: (e as Error).message }; })
      .finally(() => push());
  });
  // ----- more dev tools (read-only) -----
  handle('tools:catalog', (envId: string, key: string) => withSn(envId, async (sn) => {
    const r = await inspectCatalogItem(sn, key);
    if (!r) throw new Error(`No catalog item called "${key}" on ${envId}`);
    return { ...r, markdown: catalogMarkdown(r) };
  }));
  handle('tools:catalogAtf', async (envId: string, key: string) => {
    const r = await withSn(envId, (sn) => inspectCatalogItem(sn, key));
    if (!r) throw new Error('Catalog item not found');
    return pasteToClaude(`Task: draft ATF tests for this catalog item instead of the usual analysis. One test per meaningful path (each UI policy and client script behaviour, mandatory fields, MRVS rows), using standard catalog ATF steps (Open a Catalog Item, Set Variable Values, Validate Variable Values, Variable State Validation, Submit a Catalog Item, Validate Record).\n\n${catalogMarkdown(r)}`, 'Catalog item');
  });
  handle('tools:execMap', (envId: string, table: string) => withSn(envId, (sn) => executionMap(sn, table)));
  handle('tools:widget', (envId: string, key: string) => withSn(envId, async (sn) => {
    const r = await widgetUsage(sn, key);
    if (!r) throw new Error(`No widget "${key}" on ${envId}`);
    return r;
  }));
  handle('tools:query', (envId: string, table: string, query: string) => withSn(envId, async (sn) => ({
    ...(await runQuery(sn, table, query)), explain: explainText(query), glide: toGlideRecord(table, query),
  })));
  handle('tools:fromGlide', (code: string) => {
    const r = fromGlideRecord(code);
    return { ...r, explain: r.query ? explainText(r.query) : '' };
  });
  handle('tools:history', async (envIds: string[], table: string, key: string) => {
    const out: Record<string, unknown> = {};
    for (const id of envIds) {
      try { out[id] = (await withSn(id, (sn) => recordHistory(sn, table, key))) ?? { error: 'Record not found' }; } catch (e) { out[id] = { error: (e as Error).message }; }
    }
    return out;
  });
  handle('tools:acl', (envId: string, table: string, field: string, user: string) => withSn(envId, (sn) => aclView(sn, table, field, user)));
  handle('tools:usStatus', async (name: string) => {
    const out: Record<string, unknown> = {};
    await Promise.all(cfg.envs.map(async (e) => {
      try { out[e.id] = await withSn(e.id, (sn) => updateSetStatus(sn, name)); } catch (err) { out[e.id] = { status: 'error', error: (err as Error).message }; }
    }));
    return out;
  });
  handle('tools:usFillRelease', (name: string, applied: string[]) => {
    let r = store.data.releases.find((x) => x.updateSet === name);
    if (!r) { r = { id: newId(), updateSet: name, envs: {}, checks: {}, created: new Date().toISOString() }; store.data.releases.push(r); }
    for (const id of applied) r.envs[id] = true;
    store.save();
    push(`Release checklist updated for ${name}`);
  });
  handle('tools:usBackup', async (envId: string) => {
    const env = envById(envId);
    if (!env) throw new Error('Unknown environment');
    const sets = await withSn(envId, (sn, me) => myUpdateSets(sn, me));
    if (!sets.length) return 0;
    // Downloads through the environment's own signed-in tab, exactly like using the list's XML export yourself.
    const t = await tabs.ensure(env.id);
    for (const s of sets) t.view!.webContents.downloadURL(`${env.url}/sys_update_xml_list.do?XML&sysparm_query=${encodeURIComponent(`update_set=${s.sysId}`)}`);
    push(`Backing up ${sets.length} update set${sets.length === 1 ? '' : 's'} to your Downloads folder. Each file holds every change in the set; restore with Import XML.`);
    return sets.length;
  });
  handle('tools:email', (envId: string, table: string, key: string) => withSn(envId, async (sn) => {
    const r = await emailTrace(sn, table, key);
    if (!r) throw new Error('Record not found');
    return r;
  }));
  handle('tools:props', async (envA: string, envB: string, term: string) => {
    const [a, b] = await Promise.all([withSn(envA, (sn) => findProperties(sn, term)), withSn(envB, (sn) => findProperties(sn, term))]);
    return compareProperties(a, b);
  });
  handle('tools:review', async (envId: string, table: string, sysId: string) =>
    pasteToClaude(await withSn(envId, (sn) => reviewPrompt(sn, table, sysId)), 'Script'));
  handle('tools:slow', (envId: string) => withSn(envId, (sn, me) => slowTransactions(sn, me, cfg.slowHours, cfg.slowThresholdMs)));
  handle('env:open', async (envId: string, p: string) => {
    const env = envById(envId);
    if (!env || !p.startsWith('/')) return;
    await show('browser', env.id);
    await tabs.newTab(env.id, env.url.replace(/\/$/, '') + p);
    layout();
    push();
  });
  handle('palette:sysid', async (envId: string, sysId: string) => {
    const hit = await withSn(envId, (sn) => findSysId(sn, sysId));
    if (!hit) throw new Error(`No record with that sys_id on ${envId}`);
    const env = envById(envId)!;
    await show('browser', env.id);
    await tabs.newTab(env.id, `${env.url}/${hit.table}.do?sys_id=${sysId}`);
    layout();
    push();
    return hit;
  });
  handle('palette:number', async (envId: string, number: string) => {
    const env = envById(envId)!;
    await show('browser', env.id);
    await tabs.newTab(env.id, `${env.url}/text_search_exact_match.do?sysparm_search=${encodeURIComponent(number)}`);
    layout();
    push();
  });
  handle('tools:compare', async (table: string, name: string, envA: string, envB: string) => {
    if (!COMPARE_FIELDS[table]) throw new Error(`Compare doesn't support ${table}`);
    const [ra, rb] = await Promise.all([withSn(envA, (sn) => fetchForCompare(sn, table, name.trim())), withSn(envB, (sn) => fetchForCompare(sn, table, name.trim()))]);
    const fields = COMPARE_FIELDS[table].map((f) => {
      const av = ra?.fields[f] ?? '', bv = rb?.fields[f] ?? '';
      return { field: f, same: av === bv, rows: av === bv ? [] : diffLines(av, bv) };
    });
    return { a: ra && { sysId: ra.sysId, updatedOn: ra.updatedOn, updatedBy: ra.updatedBy }, b: rb && { sysId: rb.sysId, updatedOn: rb.updatedOn, updatedBy: rb.updatedBy }, fields };
  });
  const upsert = <T extends { id: string }>(list: T[], item: T) => {
    const i = item.id ? list.findIndex((x) => x.id === item.id) : -1;
    if (i >= 0) list[i] = item; else list.push({ ...item, id: newId() });
  };
  handle('snip:save', (sn: { id: string; name: string; code: string }) => { upsert(store.data.snippets, sn); save(); });
  handle('snip:delete', (id: string) => { const gone = removeWhere(store.data.snippets, (x) => x.id === id); save(); offerUndo('Snippet deleted', () => putBack(store.data.snippets, gone)); });
  handle('req:save', (r: any) => { upsert(store.data.requests, r); save(); });
  handle('req:delete', (id: string) => { const gone = removeWhere(store.data.requests, (x) => x.id === id); save(); offerUndo('Saved request deleted', () => putBack(store.data.requests, gone)); });
  handle('rel:save', (r: any) => { upsert(store.data.releases, { created: new Date().toISOString(), ...r }); save(); });
  handle('rel:delete', (id: string) => { const gone = removeWhere(store.data.releases, (x) => x.id === id); save(); offerUndo('Release checklist deleted', () => putBack(store.data.releases, gone)); });
  handle('clone:set', (envId: string, next: string, last: string) => { store.data.clones[envId] = { next: next || undefined, last: last || undefined }; save(); });

  // Options
  handle('settings:set', (key: SettingKey, value: unknown) => {
    (cfg as Record<string, unknown>)[key] = validate(key, value, cfg.envs.map((e) => e.id));
    saveConfig(cfg);
    applySetting(key);
    const def = SCHEMA.flatMap((s) => s.items).find((d) => d.key === key);
    push(def?.restart ? 'Saved. Restart the app for this to take effect.' : undefined);
  });
  handle('settings:reset', (keys: SettingKey[]) => {
    for (const k of keys) { (cfg as Record<string, unknown>)[k] = structuredClone(DEFAULTS[k]); applySetting(k); }
    saveConfig(cfg);
    push('Reset to default');
  });
  handle('envs:save', (envs: Env[]) => {
    cfg.envs = validateEnvs(envs);
    const ids = cfg.envs.map((e) => e.id);
    if (!ids.includes(cfg.workEnv)) cfg.workEnv = cfg.envs.find((e) => e.prod)?.id ?? ids[0];
    if (!ids.includes(cfg.codeSearchEnv)) cfg.codeSearchEnv = cfg.envs.find((e) => !e.prod)?.id ?? ids[0];
    if (!ids.includes(state.env)) state.env = ids[0];
    saveConfig(cfg);
    push('Environments saved. Restart the app so open tabs pick up the changes.');
    win.webContents.send('envs', cfg.envs);
  });
  handle('selftest', () => runSelfTest());
  handle('backup:export', async () => {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), `sn-dev-desktop-backup-${dayKey(new Date())}.json`), filters: [{ name: 'Backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return;
    exportBackup(r.filePath);
    push(`Backup saved to ${r.filePath}`);
  });
  handle('backup:import', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Backup', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return;
    importBackup(r.filePaths[0]);
  });
  handle('update:install', () => updater.install());
  handle('update:check', () => updater.check());
  handle('presence:set', (on: boolean) => { state.presence = on; push(); });
  handle('open-config', () => shell.openPath(configPath()));
  handle('pick-path', async (kind: 'folder' | 'file') => {
    const r = await dialog.showOpenDialog(win, { properties: [kind === 'folder' ? 'openDirectory' : 'openFile'] });
    return r.canceled ? null : r.filePaths[0];
  });
}

/** Run one of our own IPC handlers from the main process (used by native menus). */
function ipcInvoke(channel: string, ...args: unknown[]) {
  return Promise.resolve(handlers.get(channel)?.(...args)).catch((e) => push(String((e as Error).message)));
}

// ---------- start ----------

if (!app.requestSingleInstanceLock() && !isSmoke()) app.quit();
app.on('second-instance', () => focusWindow());
app.setAppUserModelId(APP_ID); // Windows only shows toasts for apps with an id

app.whenReady().then(async () => {
  try {
    cfg = loadConfig();
  } catch (e) {
    dialog.showErrorBox('SN Dev Desktop: config problem', `${(e as Error).message}\n\nFix it in:\n${configPath()}\n\nThe app will open the file for you, then close.`);
    if (!isSmoke()) await shell.openPath(configPath());
    app.exit(1);
    return;
  }
  bw = new Bitwarden(cfg.bwPath);
  store = new Store(path.join(app.getPath('userData'), 'local.json'));
  if (!store.data.panel.width) store.data.panel.width = cfg.panelWidth;
  compileShortcuts();
  nativeTheme.themeSource = cfg.theme;
  state.env = (cfg.defaultEnv && envById(cfg.defaultEnv) ? cfg.defaultEnv : cfg.envs[0].id);
  state.section = cfg.startSection;
  try {
    const saved = JSON.parse(fs.readFileSync(jobsFile(), 'utf8'));
    state.jobs = saved.jobs;
    state.lastSync = saved.lastSync;
  } catch { /* first run */ }

  // A remembered position on a monitor that's no longer plugged in would open the window off-screen.
  let wb = store.data.window;
  if (wb && wb.x !== undefined && wb.y !== undefined) {
    const area = screen.getDisplayMatching({ x: wb.x, y: wb.y, width: wb.width, height: wb.height }).workArea;
    const visible = wb.x < area.x + area.width - 100 && wb.x + wb.width > area.x + 100 && wb.y < area.y + area.height - 100 && wb.y > area.y - 20;
    if (!visible) wb = { ...wb, x: undefined, y: undefined };
  }
  win = new BrowserWindow({
    width: wb?.width ?? 1440,
    height: wb?.height ?? 900,
    x: wb?.x,
    y: wb?.y,
    minWidth: 960,
    minHeight: 600,
    title: 'SN Dev Desktop',
    backgroundColor: '#0f1115',
    show: false,
    icon: path.join(__dirname, 'renderer', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), spellcheck: cfg.spellcheck },
  });
  win.webContents.on('focus', () => { typingIn = win.webContents; });
  Menu.setApplicationMenu(null); // our own shortcuts; the default menu's Ctrl+R would reload the app UI
  win.webContents.on('will-navigate', (e) => e.preventDefault()); // the app UI never navigates away
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  if (wb?.maximized) win.maximize();
  const rememberWindow = () => {
    if (win.isMinimized()) return;
    const b = win.getNormalBounds();
    store.data.window = { width: b.width, height: b.height, x: b.x, y: b.y, maximized: win.isMaximized() };
    saveSoon();
  };
  win.on('resize', () => { layout(); rememberWindow(); });
  win.on('move', rememberWindow);
  win.on('focus', () => push());
  win.on('close', (e) => {
    if (cfg.closeToTray && !quitting && tray) { e.preventDefault(); win.hide(); }
  });

  tabs = new EnvTabs({
    win, cfg, bw, push,
    onShortcut: (s) => void runShortcut(s),
    openExternal,
    onHistory: (h) => {
      if (!cfg.recordHistory) return;
      const last = store.data.history[store.data.history.length - 1];
      if (last && last.url === h.url && last.env === h.env) last.title = h.title;
      else store.data.history.push(h);
      pruneHistory();
      saveSoon();
    },
    onSessionChange: saveSoon,
    bookmark: addBookmark,
    openInEnv: (envId, url) => void openInEnv(envId, url),
    reveal: (envId) => show('browser', envId),
    pageBounds: () => pageBounds,
    isShown: (v) => shownViews.has(v),
    relayout: () => layout(),
    matchShortcut: (input) => matchShortcut({ ctrl: input.control || input.meta, shift: input.shift, alt: input.alt, code: input.code, key: input.key, type: input.type }),
    onMouseDown: pageMouseDown,
    guardFocus,
  });
  if (cfg.restoreTabs) tabs.restore(store.data.session);

  registerIpc();
  await win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setZoomFactor(cfg.uiScale / 100);
  const minimised = process.argv.includes('--minimised') || cfg.startMinimised;
  if (!minimised || !cfg.closeToTray) { if (minimised) win.showInactive(); else win.show(); }
  if (minimised && !cfg.closeToTray) win.minimize();
  setupTray();
  if (state.section === 'browser') await tabs.ensure(state.env);
  layout();
  push();
  startTimers();
  registerQuickAdd();
  updater = startUpdater(cfg.updateRepo, (s) => { updateState = s; push(); });

  // Mail and chat need to be loaded for their notifications to arrive.
  if (cfg.loadAppsInBackground && !isSmoke()) {
    setTimeout(() => {
      if (cfg.notifyOutlook || cfg.readInbox) appView('outlook');
      if (cfg.notifyTeams || cfg.presenceKeepAlive) appView('teams');
      layout();
      void refreshCalendar();
      setTimeout(() => void readInbox(), 15_000);
    }, 3000);
  }

  if (isSmoke()) {
    require('./smoke-hook').run({
      win, cfg, bw, state, store, tabs, appViews, smoke, unread, authBlocked,
      toast: () => ({ shown: toastShown, ...toastNow, bounds: toastView?.getBounds() }), toastView: () => toastView, panelFloats, checkAway, wrapTick, push,
      show, sync, analyse, pasteToClaude, setPanel, appView, runSelfTest, exportBackup, importBackup, layout,
      refreshCalendar, readInbox, meetingTick,
    });
  }
});

app.on('before-quit', () => { quitting = true; if (store && tabs) { store.data.session = tabs.toSession(); store.save(); } });
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());

void partitionFor;
