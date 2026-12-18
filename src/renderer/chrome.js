// Window chrome: sidebar, browser strips (env tabs, page tabs, toolbar, bookmarks), side panel, dialogs.
'use strict';

const SECTION_NAMES = { history: 'History', today: 'Today', work: 'My work', browser: 'Browser', code: 'Code search', tools: 'Dev tools', notes: 'Notes', outlook: 'Outlook', teams: 'Teams', claude: 'Claude', settings: 'Options' };
const WEB_APP = { outlook: 'Outlook', teams: 'Teams', claude: 'Claude' };
let findOpen = false;
let findText = '';
let found = null;

function renderChrome(force) {
  region($('nav'), sidebar, force);
  const browser = S.section === 'browser';
  $('tabstrip').hidden = !browser;
  $('toolbar').hidden = !browser;
  $('bookmarks').hidden = !browser || !S.store.bookmarksBar;
  $('banner').hidden = !(browser && S.prod && S.cfg.prodBanner);
  region($('header'), header, force);
  if (browser) {
    region($('tabstrip'), tabstrip, force);
    region($('toolbar'), toolbar, force);
    if (S.store.bookmarksBar) region($('bookmarks'), bookmarksBar, force);
  }
  renderPanel(force);
  awayPrompt();
  if (S.message) { toast(S.message, /fail|refused|error|can't|couldn't|not found|invalid/i.test(S.message) ? 'error' : 'info'); S.message = null; }
}

// ---------- sidebar ----------

function badgeFor(id) {
  if (id === 'work') return S.jobs.length || '';
  if (WEB_APP[id] && S.cfg.showBadges) return S.unread[id] || '';
  return '';
}

function sidebar() {
  const slim = !!S.store.sidebarCollapsed;
  document.body.classList.toggle('side-slim', slim);
  document.body.classList.toggle('no-time', !S.cfg.timeTracking);
  const envNow = S.cfg.envs.find((e) => e.id === S.env);
  document.body.classList.toggle('on-prod', S.section === 'browser' && !!envNow && !!envNow.prod && S.cfg.prodFrame);
  const hidden = new Set(S.cfg.sidebarHidden);
  const items = S.cfg.sidebarItems.filter((id) => !hidden.has(id) || id === 'settings');
  const panel = S.store.panel;
  const toggleKey = S.cfg.shortcuts.sidebar ? ` (${S.cfg.shortcuts.sidebar})` : '';
  const out = [h('div', { class: 'brandrow' },
    slim ? null : h('div', { class: 'brand' }, 'SN Dev Desktop'),
    h('button', { class: 'icon', 'aria-label': slim ? 'Expand sidebar' : 'Collapse sidebar', title: (slim ? 'Expand sidebar' : 'Collapse sidebar') + toggleKey, onclick: () => api.call('sidebar:toggle') },
      h('span', { class: 'ico ico-' + (slim ? 'expand' : 'collapse') })))];
  for (const id of items) {
    // Browser: the environments below open it. Code search lives in Dev tools. Apps sit in the header (unless also wanted here).
    if (id === 'browser' || id === 'code' || (WEB_APP[id] && !S.cfg.sidebarApps)) continue;
    const isApp = !!WEB_APP[id];
    const inPanel = isApp && panel.open && panel.app === id;
    const current = S.section === id || (id === 'tools' && S.section === 'code'); // one current page; an app open in the panel just gets an accent bar
    const badge = badgeFor(id);
    out.push(h('button', {
      class: 'navbtn' + (inPanel ? ' in-panel' : ''), 'aria-current': current ? 'page' : null,
      'aria-label': slim ? SECTION_NAMES[id] + (badge ? ` (${badge})` : '') : null,
      title: isApp && S.cfg.panelApps.includes(id) ? `${WEB_APP[id]}: opens in the side panel (right-click for full width)` : SECTION_NAMES[id],
      onclick: () => (isApp && S.cfg.panelApps.includes(id) ? api.call('panel:toggle', id) : api.call('show', id)),
      oncontextmenu: isApp ? (e) => { e.preventDefault(); api.call('show', id); } : null,
    }, h('span', { class: 'navlabel' }, h('span', { class: 'ico ico-' + id, 'aria-hidden': 'true' }), h('span', { class: 'navtext' }, SECTION_NAMES[id])),
    badge ? h('span', { class: 'badge' + (isApp ? ' hot' : '') }, badge) : null));
  }
  // Tools you pinned from Dev tools: one click straight into the tool. Drag to reorder; right-click for more.
  for (const id of S.store.pinnedTools || []) {
    const t = TOOL_LIST.find(([k]) => k === id);
    if (!t) continue;
    const current = (S.section === 'tools' || S.section === 'code') && TOOLS_UI.tool === id;
    out.push(h('button', {
      class: 'navbtn pinned', 'aria-current': current ? 'page' : null, draggable: 'true', title: t[1],
      'aria-label': slim ? t[1] : null,
      onclick: () => { TOOLS_UI.tool = id; api.call('show', 'tools'); render(true); },
      oncontextmenu: (e) => { e.preventDefault(); api.call('tools:pinMenu', id); },
      ondragstart: (e) => { e.dataTransfer.setData('text/sndd-tool', id); },
      ondragover: (e) => { if (e.dataTransfer.types.includes('text/sndd-tool')) e.preventDefault(); },
      ondrop: (e) => { e.preventDefault(); const from = e.dataTransfer.getData('text/sndd-tool'); if (from && from !== id) api.call('tools:pinMove', from, id); },
    }, h('span', { class: 'navlabel' }, h('span', { class: 'ico ico-' + (id === 'code' ? 'code' : 'tools'), 'aria-hidden': 'true' }), h('span', { class: 'navtext' }, t[1]))));
  }
  if (S.cfg.showEnvsInSidebar) {
    out.push(h('div', { class: 'label' }, 'Environments'));
    for (const e of S.cfg.envs) {
      out.push(h('button', { class: 'navbtn envbtn', onclick: () => api.call('show', 'browser', e.id), title: `${e.id} · ${e.url}` },
        h('span', { class: slim ? 'envinner' : 'navlabel' }, h('span', { class: 'dot', style: `background:${e.color}` }), h('span', { class: 'envid' }, e.id)),
        !slim && S.tabCounts[e.id] ? h('span', { class: 'badge' }, S.tabCounts[e.id]) : null));
    }
  }
  out.push(h('div', { class: 'grow' }));
  const nm = S.meetings.find((m) => !m.allDay && new Date(m.end) > new Date());
  const live = nm && new Date(nm.start) <= new Date();
  const mins = nm ? Math.round((new Date(nm.start) - new Date()) / 60000) : 0;
  // While a meeting is on, also show the one after it (today only).
  const after = live ? S.meetings.find((m) => !m.allDay && m.id !== nm.id && new Date(m.start) > new Date()) : null;
  const afterMins = after ? Math.round((new Date(after.start) - new Date()) / 60000) : 0;
  const hm = (iso) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
  const until = (n) => (n >= 60 ? `${Math.floor(n / 60)}h` : `${n}m`);
  const muteText = S.muted ? `Muted until ${new Date(S.store.notify.muteUntil).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}` : 'Notifications on';
  const run = S.focusSession || !S.cfg.timeTracking ? null : S.store.time.find((e) => !e.end); // a focus session shows its own countdown
  if (slim) {
    // Same status, as icons: timer, next meeting, focus, notifications, Bitwarden.
    out.push(h('div', { class: 'slimstat' },
      run ? h('button', { class: 'icon on timerslim', onclick: () => goJob(run.jobSysId), title: `Timer on ${run.jobNumber}: click to open the job`, 'aria-label': `Timer running on ${run.jobNumber}` },
        h('span', { class: 'ico ico-timer' }), h('span', { class: 'tiny', 'data-since': run.start }, shortDur(Date.now() - new Date(run.start)))) : null,
      nm ? h('button', { class: 'icon' + (live || mins <= 10 ? ' warn' : ''), onclick: () => api.call('meeting:open', nm.id), title: (live ? `Now: ${nm.title}` : `${hm(nm.start)} ${nm.title}`) + (after ? `\nNext: ${hm(after.start)} ${after.title}` : ''), 'aria-label': `Next meeting: ${nm.title}` },
        h('span', { class: 'ico ico-clock' }), live ? h('span', { class: 'tiny' }, 'now') : h('span', { class: 'tiny' }, mins >= 60 ? `${Math.floor(mins / 60)}h` : `${mins}m`)) : null,
      S.focusSession ? h('button', { class: 'icon on', onclick: () => api.call('focus:end'), title: `Focus${S.focusSession.jobNumber ? ' on ' + S.focusSession.jobNumber : ''}: click to end`, 'aria-label': 'End focus session' },
        h('span', { class: 'tiny', 'data-until': S.focusSession.until }, fmtLeft(new Date(S.focusSession.until) - Date.now()))) : null,
      h('button', { class: 'icon' + (S.muted ? ' warn' : ''), onclick: () => api.call('notify:menu'), title: muteText, 'aria-label': muteText }, h('span', { class: 'ico ico-bell' })),
      h('button', { class: 'icon' + (S.bw.unlocked ? ' on' : ''), onclick: S.bw.unlocked ? () => act(() => api.call('bw:lock')) : openUnlock,
        title: S.bw.unlocked ? 'Bitwarden unlocked: click to lock' : 'Bitwarden locked: click to unlock', 'aria-label': S.bw.unlocked ? 'Lock Bitwarden' : 'Unlock Bitwarden' },
      h('span', { class: 'ico ico-' + (S.bw.unlocked ? 'unlock' : 'lock') })),
      S.update.status === 'ready' ? h('button', { class: 'primary', onclick: () => api.call('update:install'), title: `Restart to update (${S.update.version})` }, ic('reload')) : null));
    return out;
  }
  if (run) {
    out.push(h('div', { class: 'timerpill' },
      h('span', { class: 'ico ico-timer', 'aria-hidden': 'true' }),
      h('button', { class: 'link', onclick: () => goJob(run.jobSysId), title: 'Open the job' }, run.jobNumber),
      h('span', { class: 'grow', 'data-since': run.start }, shortDur(Date.now() - new Date(run.start))),
      h('button', { class: 'icon', onclick: () => act(() => api.call('timer:stop')), title: 'Stop the timer', 'aria-label': `Stop the timer on ${run.jobNumber}` }, '■')));
  }
  if (nm) {
    out.push(h('button', { class: 'navbtn small meetingnext' + (live || mins <= 10 ? ' soon' : ''), onclick: () => api.call('meeting:open', nm.id), title: `${nm.title}: open in Outlook` },
      h('span', { class: 'mlabel' }, h('span', { class: 'ico ico-clock', 'aria-hidden': 'true' }),
        h('span', { class: 'mtext' }, live ? `Now: ${nm.title}` : `${hm(nm.start)} ${nm.title}`)),
      live ? h('span', { class: 'badge' }, `${until(Math.max(0, Math.round((new Date(nm.end) - new Date()) / 60000)))} left`) : h('span', { class: 'badge' }, until(mins))));
    if (after) out.push(h('button', { class: 'navbtn small meetingnext next', onclick: () => api.call('meeting:open', after.id), title: `${after.title}: open in Outlook` },
      h('span', { class: 'mlabel' }, h('span', { class: 'ico ico-clock', 'aria-hidden': 'true' }),
        h('span', { class: 'mtext' }, `Next: ${hm(after.start)} ${after.title}`)),
      h('span', { class: 'badge' }, until(afterMins))));
  }
  if (S.focusSession) {
    out.push(h('div', { class: 'focusbox' },
      h('div', {}, h('strong', {}, 'Focus '), h('span', { 'data-until': S.focusSession.until }, fmtLeft(new Date(S.focusSession.until) - Date.now())), ' left'),
      S.focusSession.jobNumber ? h('div', { class: 'muted tiny' }, S.focusSession.jobNumber) : null,
      h('button', { onclick: () => api.call('focus:end') }, 'End')));
  }
  out.push(h('button', { class: 'navbtn small', onclick: () => api.call('notify:menu'), title: 'Focus, mute or test notifications' },
    h('span', {}, h('span', { class: 'dot', style: `background:${S.muted ? 'var(--warn)' : 'var(--accent)'}` }), muteText)));
  out.push(h('div', { class: 'bw' },
    h('div', {}, h('span', { class: 'dot', style: `background:${S.bw.unlocked ? 'var(--accent)' : 'var(--muted)'}` }), S.bw.unlocked ? 'Bitwarden unlocked' : 'Bitwarden locked'),
    S.bw.unlocked ? h('button', { onclick: () => act(() => api.call('bw:lock')) }, 'Lock') : h('button', { class: 'primary', onclick: openUnlock }, 'Unlock')));
  if (S.update.status === 'ready') out.push(h('button', { class: 'primary', onclick: () => api.call('update:install') }, `Restart to update (${S.update.version})`));
  return out;
}

// ---------- browser: env tabs row ----------

function header() {
  if (S.section === 'browser') {
    const paused = S.autofillPaused.includes(S.env) || S.authBlocked[S.env];
    return [
      h('div', { class: 'envtabs', role: 'tablist', 'aria-label': 'Environments' }, ...S.cfg.envs.map((e) => h('button', {
        class: 'tab', role: 'tab', 'aria-selected': String(e.id === S.env), title: e.url,
        style: `border-bottom-color:${e.id === S.env ? e.color : 'transparent'}`, onclick: () => api.call('show', 'browser', e.id),
      }, h('span', { class: 'dot', style: `background:${e.color}` }), e.id, e.prod ? h('span', { class: 'pill p2 tiny' }, 'PROD') : null))),
      h('div', { class: 'end' },
        envInfoChip(),
        cloneChip(),
        S.extId
          ? h('button', { class: 'meta compact', title: `${S.ext}: popup and settings`, 'aria-label': 'SN Utils menu', onclick: (e) => {
            const r = e.currentTarget.getBoundingClientRect();
            api.call('snutils:menu', { x: r.left, y: r.top, width: r.width, height: r.height });
          } }, 'SN Utils ▾')
          : S.ext ? h('span', { class: 'meta compact muted', title: S.ext }, 'SN Utils') : null,
        paused ? h('button', { class: 'warnbtn', onclick: () => api.call('retryLogin', S.env), title: S.authBlocked[S.env] || 'Auto-login paused after a failed attempt' }, 'Retry login') : null,
        S.browser.signingIn || paused ? h('button', { onclick: () => act(() => api.call('bw:totp')), title: 'Copy the MFA code from Bitwarden' }, 'MFA code') : null,
        ...appButtons()),
    ];
  }
  if (WEB_APP[S.section]) {
    return [h('h1', {}, WEB_APP[S.section]), h('div', { class: 'end' },
      S.section === 'teams' && S.cfg.presenceKeepAlive ? h('button', { onclick: () => api.call('presence:set', !S.presence), 'aria-pressed': String(S.presence), title: 'Keeps you Available while you\'re using the PC' },
        h('span', { class: 'dot', style: `background:${S.presence ? 'var(--accent)' : 'var(--muted)'}` }), S.presence ? `Presence follows activity (${S.cfg.presenceIdleMinutes} min)` : 'Presence keep-alive off') : null,
      findBox(),
      S.cfg.panelApps.includes(S.section) ? h('button', { onclick: () => api.call('panel:toggle', S.section), title: 'Move to the side panel' }, 'Open in side panel') : null,
      h('button', { onclick: () => api.call('nav', 'back'), 'aria-label': 'Back' }, ic('back')),
      h('button', { onclick: () => api.call('nav', 'reload'), 'aria-label': 'Reload' }, ic('reload')))];
  }
  return [h('h1', {}, S.section === 'code' ? 'Dev tools' : SECTION_NAMES[S.section] || ''), h('div', { class: 'end' },
    h('button', { class: 'ghost', onclick: openPalette, title: 'Jump to anything' }, 'Search or run a command… ', h('kbd', {}, S.cfg.shortcuts.palette || '')),
    ...appButtons())];
}

/** Update set and scope on this env; amber in Default. Click: open the update set (or re-check). */
function envInfoChip() {
  const env = S.cfg.envs.find((e) => e.id === S.env);
  const i = S.envInfo && S.envInfo[S.env];
  if (!env || env.prod || !i) return null;
  if (i.error) return h('button', { class: 'meta', title: i.error, onclick: () => api.call('env:info', S.env) }, 'Update set: ?');
  return h('button', {
    class: 'meta usinfo' + (i.isDefault ? ' warnbtn' : ''),
    title: (i.isDefault ? 'You\'re in the Default update set: changes made now won\'t travel. ' : '') + 'Click to open the update set. Checked ' + new Date(i.checked).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }),
    onclick: () => (i.updateSetId ? api.call('env:open', S.env, `/sys_update_set.do?sys_id=${i.updateSetId}`) : api.call('env:info', S.env)),
  }, h('span', { class: 'ellip' }, i.updateSet), h('span', { class: 'muted' }, ' · '), h('span', { class: 'ellip' }, i.scope));
}

/** "Cloned 3 days ago": data and in-progress config there may have been reset. Dismissible per clone. */
function cloneChip() {
  const env = S.cfg.envs.find((e) => e.id === S.env);
  if (!env || env.prod) return null;
  const manual = (S.store.clones[env.id] || {}).last;
  const auto = (S.cloned || {})[env.id];
  const when = [auto, manual && new Date(manual).toISOString()].filter(Boolean).sort().pop();
  if (!when) return null;
  const days = Math.floor((Date.now() - new Date(when)) / 86400000);
  if (days < 0 || days > S.cfg.cloneWarnDays || (S.store.cloneDismissed || {})[env.id] === when) return null;
  return h('span', { class: 'clonechip', title: `${env.id} was cloned from PROD on ${new Date(when).toLocaleDateString('en-AU')}: data and in-progress config may have been reset.` },
    days === 0 ? 'Cloned today' : `Cloned ${days} day${days === 1 ? '' : 's'} ago`,
    h('button', { class: 'icon', 'aria-label': 'Dismiss clone warning', onclick: () => api.call('clone:dismiss', env.id, when) }, ic('close')));
}

/** Outlook, Teams and Claude, top right on every page: one click slides the app out, again to close. */
function appButtons() {
  const p = S.store.panel;
  return S.cfg.panelApps.map((id) => {
    const open = p.open && p.app === id;
    const n = S.cfg.showBadges ? S.unread[id] || 0 : 0;
    return h('button', {
      class: 'appbtn' + (open ? ' on' : ''), 'aria-pressed': String(open),
      'aria-label': WEB_APP[id] + (n ? ` (${n} unread)` : ''), title: open ? `Close ${WEB_APP[id]}` : `${WEB_APP[id]} in the side panel (right-click: full width)`,
      onclick: () => api.call('panel:toggle', id),
      oncontextmenu: (e) => { e.preventDefault(); api.call('show', id); },
    }, h('span', { class: 'ico ico-' + id, 'aria-hidden': 'true' }), h('span', { class: 'appname' }, WEB_APP[id]), n ? h('span', { class: 'badge hot' }, n > 99 ? '99+' : n) : null);
  });
}

// ---------- browser: page tabs with groups ----------

let dragTab = null;
function tabstrip() {
  const b = S.browser;
  const groups = Object.fromEntries(b.groups.map((g) => [g.id, g]));
  const out = [];
  let lastGroup = null;
  for (const t of b.tabs) {
    const g = t.groupId && groups[t.groupId];
    if (g && g.id !== lastGroup) {
      out.push(h('button', {
        class: 'grouplabel', style: `background:${g.hex};color:${contrastText(g.hex)}`, title: 'Click to collapse or expand · right-click for options',
        onclick: () => api.call('group:update', g.id, { collapsed: !g.collapsed }), oncontextmenu: (e) => { e.preventDefault(); api.call('group:menu', g.id); },
      }, g.name || ' ', g.collapsed ? ` (${b.tabs.filter((x) => x.groupId === g.id).length})` : ''));
    }
    lastGroup = g ? g.id : null;
    if (g && g.collapsed && !t.active) continue;
    out.push(h('div', {
      class: 'ptab' + (t.active ? ' active' : '') + (t.unloaded ? ' unloaded' : '') + (t.pinned ? ' pinned' : ''),
      style: g ? `box-shadow: inset 0 -2px 0 ${g.hex}` : null,
      title: `${t.title}\n${t.url}${t.unloaded ? '\n(asleep to save memory, opens instantly)' : ''}`,
      draggable: 'true', role: 'tab', 'aria-selected': String(t.active), tabindex: '0',
      onclick: () => api.call('tab:select', t.id),
      onauxclick: (e) => { if (e.button === 1) api.call('tab:close', t.id); },
      oncontextmenu: (e) => { e.preventDefault(); api.call('tab:menu', t.id); },
      onkeydown: (e) => { if (e.key === 'Enter') api.call('tab:select', t.id); if (e.key === 'Delete') api.call('tab:close', t.id); },
      ondragstart: () => { dragTab = t.id; },
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); if (dragTab) api.call('tab:move', dragTab, t.id); dragTab = null; },
    },
    t.loading ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : null,
    t.loading ? null : h('span', { class: 'ico tabico ico-pg-' + pageKind(t.url), 'aria-hidden': 'true' }),
    t.pinned ? h('span', { class: 'sr-only' }, 'Pinned: ' + tabLabel(t)) : h('span', { class: 'ttl' }, tabLabel(t)),
    t.pinned ? null : h('button', { class: 'x', 'aria-label': `Close ${t.title}`, onclick: (e) => { e.stopPropagation(); api.call('tab:close', t.id); } }, ic('close'))));
  }
  out.push(h('button', { class: 'newtab', 'aria-label': 'New tab', title: `New tab (${S.cfg.shortcuts.newTab})`, onclick: () => api.call('tab:new'),
    ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); if (dragTab) api.call('tab:move', dragTab, null); dragTab = null; } }, '+'));
  if (!b.tabs.length) out.push(h('span', { class: 'muted', style: 'align-self:center;margin-left:8px' }, `No tabs open. Press + or ${S.cfg.shortcuts.newTab}.`));
  return out;
}
const shortTitle = (t) => String(t).replace(/\s*\|\s*ServiceNow\s*$/i, '').slice(0, 40) || 'New tab';

/** What kind of ServiceNow page a URL is, for the tab icon. */
function pageKind(url) {
  let u;
  try { u = new URL(url); } catch { return 'page'; }
  const p = u.pathname.toLowerCase();
  if (/^\/(sp|esc|csm|hrportal|sharedservices)\b|_portal\b/.test(p) || u.searchParams.has('id') && /^\/[a-z_]+\/?$/.test(p) && !p.endsWith('.do')) return 'portal';
  if (/(sys_script|sys_ui_script|sys_ui_action|sys_ui_policy|catalog_script|sp_widget|sys_ws_operation|sys_script_include|sys_script_client)/.test(p + u.search)) return 'script';
  if (/_list\.do$|\/list\//.test(p)) return 'list';
  if (/\.do$/.test(p) && u.searchParams.has('sys_id') || /\/record\//.test(p)) return 'form';
  return 'page';
}
/** A tab's label: the page's title, or (when it's just "ServiceNow") something readable from the address. */
function tabLabel(t) {
  const title = shortTitle(t.title);
  if (title && !/^servicenow$/i.test(title) && title !== t.url && !/^[a-z]+ \//.test(title)) return title;
  try {
    const u = new URL(t.url);
    const num = (u.searchParams.get('sysparm_query') || '').match(/number=([A-Z]+\d+)/);
    const table = (u.pathname.split('/').pop() || '').replace(/\.do$/, '');
    const nice = table.replace(/_list$/, '').replace(/_/g, ' ');
    if (num) return num[1];
    if (/_list$/.test(table)) return `${nice[0].toUpperCase()}${nice.slice(1)} (list)`;
    if (u.searchParams.get('sys_id')) return `${nice[0].toUpperCase()}${nice.slice(1)} record`;
    return title || u.pathname;
  } catch { return title; }
}

// ---------- browser: toolbar ----------

function toolbar() {
  const b = S.browser;
  const env = envById(S.env);
  let shown = b.url;
  try { const u = new URL(b.url); if (env && u.origin === new URL(env.url).origin) shown = u.pathname + u.search + u.hash; } catch { /* keep */ }
  const addr = h('input', {
    id: 'address', value: shown, 'aria-label': 'Address: a path, ticket number, sys_id, table.list or search', spellcheck: 'false',
    placeholder: 'Path, INC/SCTASK number, sys_id, incident.list, or search',
    onfocus: (e) => e.target.select(),
    onkeydown: (e) => {
      if (e.key === 'Enter') { const v = e.target.value; e.target.blur(); act(() => api.call('address', v)); }
      if (e.key === 'Escape') { e.target.value = shown; e.target.blur(); }
    },
  });
  const bookmarked = S.store.bookmarks.some((bm) => (bm.env === '*' || bm.env === S.env) && shown && bm.path === shown);
  return [
    h('button', { 'aria-label': 'Back', title: `Back (${S.cfg.shortcuts.back})`, disabled: !b.canBack, onclick: () => api.call('nav', 'back') }, ic('back')),
    h('button', { 'aria-label': 'Forward', title: `Forward (${S.cfg.shortcuts.forward})`, disabled: !b.canForward, onclick: () => api.call('nav', 'forward') }, ic('forward')),
    h('button', { 'aria-label': 'Reload', title: `Reload (${S.cfg.shortcuts.reload})`, onclick: () => api.call('nav', 'reload') }, ic('reload')),
    h('div', { class: 'addr' }, h('span', { class: 'dot', style: `background:${env ? env.color : 'var(--muted)'}` }), addr,
      h('button', { class: 'icon', 'aria-label': bookmarked ? 'Bookmarked' : 'Bookmark this page', title: `Bookmark (${S.cfg.shortcuts.bookmark})`, onclick: () => api.call('bm:add') }, bookmarked ? '★' : '☆')),
    b.zoom !== 100 ? h('button', { title: 'Reset zoom', onclick: () => api.call('zoom', 'reset') }, `${b.zoom}%`) : null,
    findBox(),
    h('select', { 'aria-label': 'Open this page in another environment', title: 'Open this page in…', onchange: (e) => { if (e.target.value) api.call('openIn', e.target.value); e.target.value = ''; } },
      h('option', { value: '' }, 'Open in…'), ...S.cfg.envs.filter((e) => e.id !== S.env).map((e) => h('option', { value: e.id }, e.id))),
    h('button', { 'aria-label': 'Copy address', title: 'Copy address', onclick: () => api.call('copyUrl') }, ic('copy')),
    h('button', { 'aria-label': S.browser.split ? 'Close split view' : 'Split view', 'aria-pressed': String(!!S.browser.split), class: S.browser.split ? 'on' : '', title: `Split view: this tab beside another (${S.cfg.shortcuts.splitView})`, onclick: () => api.call('tabs:split') }, ic('split')),
    h('button', { 'aria-label': 'History', title: `History (${S.cfg.shortcuts.goHistory})`, onclick: () => api.call('show', 'history') }, ic('history')),
    h('button', { 'aria-label': 'Downloads', title: 'Downloads', onclick: () => api.call('downloads:menu') }, ic('download'), S.downloads ? h('span', { class: 'badge hot' }, S.downloads) : null),
    h('button', { 'aria-label': 'Reopen closed tab', title: `Reopen closed tab (${S.cfg.shortcuts.reopenTab})`, disabled: !b.closedCount, onclick: () => api.call('tab:reopen') }, ic('undo')),
  ];
}

function findBox() {
  if (!findOpen) return h('button', { 'aria-label': 'Find in page', title: `Find in page (${S.cfg.shortcuts.find})`, onclick: openFind }, ic('search'));
  const input = h('input', {
    id: 'findinput', class: 'find', value: findText, placeholder: 'Find in page', 'aria-label': 'Find in page',
    oninput: (e) => { findText = e.target.value; api.call('find', findText, true, false); },
    onkeydown: (e) => {
      if (e.key === 'Enter') api.call('find', findText, !e.shiftKey, true);
      if (e.key === 'Escape') closeFind();
    },
  });
  return h('span', { class: 'findbox' }, input, h('span', { class: 'muted tiny', id: 'foundcount' }, found ? `${found.active}/${found.total}` : ''),
    h('button', { class: 'icon', 'aria-label': 'Previous match', onclick: () => api.call('find', findText, false, true) }, '↑'),
    h('button', { class: 'icon', 'aria-label': 'Next match', onclick: () => api.call('find', findText, true, true) }, '↓'),
    h('button', { class: 'icon', 'aria-label': 'Close find', onclick: closeFind }, ic('close')));
}
function openFind() {
  if (!['browser', 'outlook', 'teams', 'claude'].includes(S.section)) { const i = document.querySelector('#page input[type=search]'); if (i) i.focus(); return; }
  findOpen = true;
  render(true);
  const i = $('findinput');
  if (i) { i.focus(); i.select(); }
}
function closeFind() {
  findOpen = false;
  found = null;
  api.call('find:stop');
  render(true);
}
function focusAddress() {
  if (S.section !== 'browser') return;
  const a = $('address');
  if (a) { a.focus(); a.select(); }
}
api.on('found', (r) => { found = r; const c = $('foundcount'); if (c) c.textContent = `${r.active}/${r.total}`; });

// ---------- bookmarks bar ----------

function bookmarksBar() {
  const mine = S.store.bookmarks.filter((b) => b.env === '*' || b.env === S.env);
  const loose = mine.filter((b) => !b.folder);
  const folders = [...new Set(mine.filter((b) => b.folder).map((b) => b.folder))];
  if (!mine.length) return h('span', { class: 'muted tiny' }, `Bookmark pages with ☆ or ${S.cfg.shortcuts.bookmark}. They work in every environment unless you limit them.`);
  return [
    ...folders.map((f) => h('button', { class: 'bm folder', onclick: () => api.call('bm:folder', f) }, '▸ ', f)),
    ...loose.map((b) => h('button', {
      class: 'bm', title: `${b.path}${b.env === '*' ? '' : ` (${b.env} only)`}\nCtrl+click: new tab · right-click: options`,
      onclick: (e) => api.call('bm:open', b.id, e.ctrlKey || e.metaKey),
      onauxclick: (e) => { if (e.button === 1) api.call('bm:open', b.id, true); },
      oncontextmenu: (e) => { e.preventDefault(); api.call('bm:menu', b.id); },
    }, b.title)),
  ];
}

// ---------- side panel ----------

let dragX = null;
function renderPanel(force) {
  const p = S.store.panel;
  const panel = $('panel');
  const width = S.panelWidth / zoom(); // main works in window pixels; CSS here is zoomed by Interface size
  panel.hidden = !p.open;
  document.body.classList.toggle('panel-float', !!S.panelFloat);
  document.documentElement.style.setProperty('--panel-w', `${p.open ? width : 0}px`);
  if (!p.open) return;
  region($('panelhead'), () => [
    ...S.cfg.panelApps.map((a) => h('button', { class: 'papp' + (p.app === a ? ' on' : ''), onclick: () => api.call('panel:toggle', a), 'aria-pressed': String(p.app === a) },
      WEB_APP[a], S.cfg.showBadges && S.unread[a] ? h('span', { class: 'badge hot' }, S.unread[a]) : null)),
    h('span', { class: 'grow' }),
    h('button', { class: 'icon', 'aria-label': 'Back', onclick: () => api.call('app:nav', p.app, 'back') }, ic('back')),
    h('button', { class: 'icon', 'aria-label': 'Reload', onclick: () => api.call('app:nav', p.app, 'reload') }, ic('reload')),
    h('button', { class: 'icon pin' + (p.pinned ? ' on' : ''), 'aria-label': p.pinned ? 'Unpin panel' : 'Pin panel', 'aria-pressed': String(!!p.pinned), title: p.pinned ? 'Pinned: stays beside the page. Click to unpin.' : 'Pin beside the page', onclick: () => api.call('panel:pin') }, ic('pin')),
    h('button', { class: 'icon', 'aria-label': 'Open full width', title: 'Open full width', onclick: () => api.call('panel:full') }, ic('maximize')),
    h('button', { class: 'icon', 'aria-label': 'Panel options', title: 'Width, side and more', onclick: () => api.call('panel:menu') }, ic('more')),
    h('button', { class: 'icon', 'aria-label': 'Close panel', title: `Close (${S.cfg.shortcuts.panelClose})`, onclick: () => api.call('panel:close') }, ic('close')),
  ], force);
  $('panelbody').textContent = S.dragging ? WEB_APP[p.app] : '';
}
const zoom = () => (S ? S.cfg.uiScale / 100 : 1);
api.on('panel-width', (w) => {
  document.documentElement.style.setProperty('--panel-w', `${w / zoom()}px`);
  $('panel').hidden = w <= 0 && !S.store.panel.open;
});

// Resizing: web pages swallow mouse events, so they're hidden while you drag and a shield catches the mouse.
$('handle').addEventListener('mousedown', (e) => {
  e.preventDefault();
  dragX = { startX: e.clientX, startW: S.panelWidth / zoom() };
  $('dragshield').hidden = false;
  api.call('panel:drag', true);
});
$('dragshield').addEventListener('mousemove', (e) => {
  if (!dragX) return;
  const left = S.store.panel.side === 'left';
  const w = Math.max(320 / zoom(), Math.min(window.innerWidth - 620, dragX.startW + (left ? e.clientX - dragX.startX : dragX.startX - e.clientX)));
  S.panelWidth = w * zoom();
  document.documentElement.style.setProperty('--panel-w', `${w}px`);
  api.call('panel:resize', w * zoom());
});
$('dragshield').addEventListener('mouseup', () => {
  dragX = null;
  $('dragshield').hidden = true;
  api.call('panel:drag', false);
});
$('handle').addEventListener('dblclick', () => api.call('panel:menu'));
// Clicking the page closes a floating panel (web pages report their own clicks from the main process).
$('main').addEventListener('mousedown', () => { if (S && S.panelFloat && S.store.panel.open) api.call('panel:close'); });

// ---------- dialogs ----------

// Back in the window with a dialog open: put the cursor back in it.
window.addEventListener('focus', () => {
  const d = document.querySelector('dialog[open]');
  if (d && !d.contains(document.activeElement)) d.querySelector('input:not([type=hidden]), select, textarea, button')?.focus();
});

function withOverlay(dialog) {
  api.call('overlay', true);
  dialog.showModal();
  dialog.addEventListener('close', () => api.call('overlay', false), { once: true });
}

// openUnlock() resolves true once the vault is unlocked, false if the dialog is closed without unlocking.
let unlockWaiters = [];
let unlockedHere = false;
function openUnlock() {
  $('unlockerr').textContent = '';
  $('pw').value = '';
  unlockedHere = false;
  if (!$('unlock').open) withOverlay($('unlock'));
  return new Promise((resolve) => unlockWaiters.push(resolve));
}
// Cancel is a plain button, so Enter in the password box unlocks rather than cancelling.
$('unlockcancel').addEventListener('click', () => $('unlock').close('cancel'));
$('unlock').addEventListener('close', () => { const w = unlockWaiters; unlockWaiters = []; for (const r of w) r(unlockedHere); });
$('unlockform').addEventListener('submit', async (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  e.preventDefault();
  const pw = $('pw').value;
  $('unlockbtn').disabled = true;
  $('unlockbtn').textContent = 'Unlocking…';
  try {
    await api.call('bw:unlock', pw);
    $('pw').value = '';
    unlockedHere = true;
    $('unlock').close();
  } catch (err) {
    $('unlockerr').textContent = errText(err);
  } finally {
    $('unlockbtn').disabled = false;
    $('unlockbtn').textContent = 'Unlock';
  }
});

/** A small form dialog. fields: [{name, label, value, type?, options?}] → resolves to values or null. */
function askForm(title, fields) {
  return new Promise((resolve) => {
    const d = $('askdialog');
    const inputs = {};
    const form = h('form', { method: 'dialog' }, h('h2', {}, title),
      ...fields.map((f) => {
        const el = f.options
          ? h('select', {}, ...f.options.map(([v, l]) => h('option', { value: v, selected: v === f.value }, l)))
          : h('input', { value: f.value ?? '', type: f.type || 'text', autocomplete: 'off' });
        inputs[f.name] = el;
        return h('label', {}, f.label, el);
      }),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => d.close('cancel') }, 'Cancel'), h('button', { value: 'ok', class: 'primary' }, 'Save')));
    d.replaceChildren(form);
    d.addEventListener('close', () => resolve(d.returnValue === 'ok' ? Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])) : null), { once: true });
    withOverlay(d);
    const first = Object.values(inputs)[0];
    if (first) { first.focus(); if (first.select) first.select(); }
  });
}

/** A question with a few answers as buttons; resolves the chosen value, or null if dismissed. The first answer is the default. */
function askChoice(title, text, choices) {
  return new Promise((resolve) => {
    const d = $('askdialog');
    d.replaceChildren(h('form', { method: 'dialog' }, h('h2', {}, title), h('p', {}, text),
      h('div', { class: 'row' }, ...choices.map(([v, label], i) => h('button', { value: v, class: i === 0 ? 'primary' : '', autofocus: i === 0 }, label)))));
    d.classList.add('choice');
    d.addEventListener('close', () => { d.classList.remove('choice'); resolve(choices.some(([v]) => v === d.returnValue) ? d.returnValue : null); }, { once: true });
    d.returnValue = '';
    withOverlay(d);
  });
}

// The timer kept running while you were away: keep that time, or take it off.
let awayAsked = null;
function awayPrompt() {
  const a = S.away;
  if (!a || awayAsked === a.since || $('askdialog').open || $('unlock').open) return;
  awayAsked = a.since;
  askChoice(`Still on ${a.jobNumber}?`, `You were away for ${a.minutes} min while the timer was running.`,
    [['keep', 'Keep the time'], ['remove', `Remove ${a.minutes} min`], ['stop', `Remove ${a.minutes} min and stop`]])
    .then((c) => api.call('away:resolve', c || 'keep'));
}

api.on('group-rename', async (id) => {
  const g = S.browser.groups.find((x) => x.id === id);
  const r = await askForm('Name this group', [{ name: 'name', label: 'Name', value: g ? g.name : '' }]);
  if (r) api.call('group:update', id, { name: r.name.trim() });
});

api.on('bm-edit', async (id) => {
  const b = S.store.bookmarks.find((x) => x.id === id);
  if (!b) return;
  const r = await askForm('Edit bookmark', [
    { name: 'title', label: 'Name', value: b.title },
    { name: 'path', label: 'Path', value: b.path },
    { name: 'env', label: 'Works in', value: b.env, options: [['*', 'Every environment'], ...S.cfg.envs.map((e) => [e.id, `${e.id} only`])] },
    { name: 'folder', label: 'Folder (optional)', value: b.folder },
  ]);
  if (r) act(() => api.call('bm:update', { ...b, ...r }));
});
