// Options: every setting, grouped, searchable, applied as you change it.
'use strict';

const EXTRA_SECTIONS = [['selftest', 'Self-test'], ['apikey', 'Bitwarden API key'], ['data', 'Backup & data'], ['about', 'About']];
const SOUND_OPTIONS = [['system', 'Windows sound'], ['chime', 'Chime'], ['ping', 'Ping'], ['pop', 'Pop'], ['none', 'Silent']];
const SOUND_KIND = { soundOutlook: 'outlook', soundTeams: 'teams', soundJobs: 'jobs', soundClaude: 'claude' };
let envDraft = null; // environments being edited, saved together

const setSetting = (key, value) => act(async () => { await api.call('settings:set', key, value); });
const isDefault = (key) => JSON.stringify(S.cfg[key]) === JSON.stringify(boot.defaults[key]);

PAGES.settings = function () {
  const q = UI.optionsQuery.trim().toLowerCase();
  const search = h('input', { id: 'optq', type: 'search', value: UI.optionsQuery, placeholder: 'Search options', 'aria-label': 'Search options',
    oninput: (e) => { UI.optionsQuery = e.target.value; render(true); const n = $('optq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } });
  const nav = h('nav', { class: 'optnav', 'aria-label': 'Option categories' },
    search,
    ...boot.schema.map((s) => h('button', { class: 'navbtn' + (!q && UI.optionsSection === s.id ? ' on' : ''), onclick: () => { UI.optionsSection = s.id; UI.optionsQuery = ''; render(true); } }, s.title)),
    h('div', { class: 'label' }, 'Tools'),
    ...EXTRA_SECTIONS.map(([id, t]) => h('button', { class: 'navbtn' + (!q && UI.optionsSection === id ? ' on' : ''), onclick: () => { UI.optionsSection = id; UI.optionsQuery = ''; render(true); } }, t)));

  let body;
  if (q) {
    const hits = boot.schema.flatMap((s) => s.items.filter((d) => `${d.label} ${d.help || ''} ${s.title}`.toLowerCase().includes(q)).map((d) => [s, d]));
    body = [h('h2', {}, `Results for "${UI.optionsQuery}"`), hits.length ? hits.map(([s, d]) => settingRow(d, s.title)) : h('p', { class: 'muted' }, 'No options match.')];
  } else {
    const sec = boot.schema.find((s) => s.id === UI.optionsSection);
    if (sec) {
      const changed = sec.items.filter((d) => !isDefault(d.key));
      body = [
        h('div', { class: 'toolbar' }, h('h2', { style: 'margin:0' }, sec.title), h('span', { style: 'flex:1' }),
          changed.length ? h('button', { onclick: () => act(() => api.call('settings:reset', changed.map((d) => d.key))) }, 'Reset this page') : null),
        ...sec.items.map((d) => settingRow(d)),
        sec.id === 'envs' ? envEditor() : null,
        sec.id === 'notify' ? h('div', { class: 'toolbar' }, h('span', { class: 'muted' }, 'Try them:'), ...['outlook', 'teams', 'jobs'].map((k) => h('button', { onclick: () => api.call('notify:test', k) }, `Test ${k === 'jobs' ? 'job' : k} alert`))) : null,
      ];
    } else body = EXTRA[UI.optionsSection]();
  }
  return h('div', { class: 'options' }, nav, h('div', { class: 'optbody' }, body));
};

function settingRow(d, where) {
  const v = S.cfg[d.key];
  const control = CONTROLS[d.type] ? CONTROLS[d.type](d, v) : CONTROLS.text(d, v);
  const wide = ['sidebar', 'shortcuts', 'apps'].includes(d.type);
  return h('div', { class: 'setting' + (wide ? ' wide' : '') },
    h('div', { class: 'slabel' },
      h('label', { for: `opt-${d.key}` }, d.label), d.restart ? h('span', { class: 'pill tiny' }, 'restart') : null,
      where ? h('span', { class: 'muted tiny' }, ` · ${where}`) : null,
      d.help ? h('div', { class: 'muted tiny' }, d.help) : null),
    h('div', { class: 'scontrol' }, control,
      !isDefault(d.key) && !wide ? h('button', { class: 'link plain tiny', onclick: () => act(() => api.call('settings:reset', [d.key])), title: `Default: ${JSON.stringify(boot.defaults[d.key])}` }, 'Reset') : null));
}

const CONTROLS = {
  bool: (d, v) => h('label', { class: 'switch' }, h('input', { id: `opt-${d.key}`, type: 'checkbox', checked: v, role: 'switch', onchange: (e) => setSetting(d.key, e.target.checked) }), h('span', { 'aria-hidden': 'true' })),
  number: (d, v) => h('span', { class: 'inline' }, h('input', { id: `opt-${d.key}`, type: 'number', min: d.min, max: d.max, step: d.step || 1, value: v, style: 'width:110px', onchange: (e) => setSetting(d.key, e.target.value) }), d.unit ? h('span', { class: 'muted' }, d.unit) : null),
  text: (d, v) => h('input', { id: `opt-${d.key}`, value: v ?? '', onchange: (e) => setSetting(d.key, e.target.value) }),
  url: (d, v) => h('input', { id: `opt-${d.key}`, type: 'url', value: v ?? '', onchange: (e) => setSetting(d.key, e.target.value) }),
  path: (d, v) => h('span', { class: 'inline grow' }, h('input', { id: `opt-${d.key}`, value: v ?? '', placeholder: d.key === 'snUtilsPath' ? 'Not set' : '', onchange: (e) => setSetting(d.key, e.target.value) }),
    h('button', { onclick: async () => { const p = await api.call('pick-path', d.key === 'snUtilsPath' ? 'folder' : 'file'); if (p) setSetting(d.key, p); } }, 'Browse…')),
  color: (d, v) => h('span', { class: 'inline' }, h('input', { id: `opt-${d.key}`, type: 'color', value: v, onchange: (e) => setSetting(d.key, e.target.value) }), h('code', {}, v),
    ...['#3ecf8e', '#60a5fa', '#a78bfa', '#f472b6', '#fb923c', '#fbbf24'].map((c) => h('button', { class: 'swatch', style: `background:${c}`, 'aria-label': `Use ${c}`, onclick: () => setSetting(d.key, c) }))),
  select: (d, v) => h('select', { id: `opt-${d.key}`, onchange: (e) => setSetting(d.key, e.target.value) }, ...d.options.map(([val, l]) => h('option', { value: val, selected: val === v }, l))),
  env: (d, v) => h('select', { id: `opt-${d.key}`, onchange: (e) => setSetting(d.key, e.target.value) },
    d.key === 'defaultEnv' ? h('option', { value: '', selected: !v }, 'First in the list') : null,
    ...S.cfg.envs.map((e) => h('option', { value: e.id, selected: e.id === v }, e.id))),
  sound: (d, v) => h('span', { class: 'inline' },
    h('select', { id: `opt-${d.key}`, onchange: (e) => { setSetting(d.key, e.target.value); playSound(e.target.value, S.cfg.soundVolume / 100); } }, ...SOUND_OPTIONS.map(([val, l]) => h('option', { value: val, selected: val === v }, l))),
    h('button', { 'aria-label': 'Preview', onclick: () => (v === 'system' ? api.call('notify:test', SOUND_KIND[d.key]) : playSound(v, S.cfg.soundVolume / 100)) }, '▶')),
  shortcut: (d, v) => recorder(v, (acc) => setSetting(d.key, acc), () => setSetting(d.key, boot.defaults[d.key])),
  apps: (d, v) => h('div', { class: 'toolbar', style: 'margin:0' }, ...['outlook', 'teams', 'claude'].map((a) => h('label', { class: 'check' },
    h('input', { type: 'checkbox', checked: v.includes(a), onchange: (e) => setSetting(d.key, e.target.checked ? [...v, a] : v.filter((x) => x !== a)) }), WEB_APP[a]))),
  sidebar: (d, v) => {
    const hidden = new Set(S.cfg.sidebarHidden);
    const move = (i, dir) => { const a = [...v]; [a[i], a[i + dir]] = [a[i + dir], a[i]]; setSetting('sidebarItems', a); };
    return h('ul', { class: 'plain orderlist' }, ...v.map((id, i) => h('li', {},
      h('label', { class: 'check', style: 'flex:1' }, h('input', { type: 'checkbox', checked: !hidden.has(id), disabled: id === 'settings',
        onchange: (e) => setSetting('sidebarHidden', e.target.checked ? [...hidden].filter((x) => x !== id) : [...hidden, id]) }), SECTION_NAMES[id]),
      h('button', { class: 'icon', 'aria-label': `Move ${SECTION_NAMES[id]} up`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'icon', 'aria-label': `Move ${SECTION_NAMES[id]} down`, disabled: i === v.length - 1, onclick: () => move(i, 1) }, '↓'))),
    !isDefault('sidebarItems') || S.cfg.sidebarHidden.length ? h('li', {}, h('button', { onclick: () => act(() => api.call('settings:reset', ['sidebarItems', 'sidebarHidden'])) }, 'Reset sidebar')) : null);
  },
  shortcuts: (d, v) => {
    const used = {};
    for (const [k, acc] of Object.entries(v)) if (acc) (used[acc.toLowerCase()] ||= []).push(k);
    return h('table', { class: 'jobs shortcuts' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', style: 'width:45%' }, 'Action'), h('th', { scope: 'col', style: 'width:35%' }, 'Shortcut'), h('th', { scope: 'col', style: 'width:20%' }, ''))),
      h('tbody', {}, ...Object.entries(boot.shortcutNames).map(([k, label]) => {
        const clash = v[k] && used[v[k].toLowerCase()].length > 1;
        return h('tr', {}, h('td', {}, label, clash ? h('div', { class: 'error tiny' }, 'Also used by ' + used[v[k].toLowerCase()].filter((x) => x !== k).map((x) => boot.shortcutNames[x]).join(', ')) : null),
          h('td', {}, recorder(v[k], (acc) => setSetting('shortcuts', { ...v, [k]: acc }), null)),
          h('td', {}, v[k] !== boot.defaults.shortcuts[k] ? h('button', { class: 'link plain tiny', onclick: () => setSetting('shortcuts', { ...v, [k]: boot.defaults.shortcuts[k] }) }, 'Reset') : null,
            v[k] ? h('button', { class: 'link plain tiny', onclick: () => setSetting('shortcuts', { ...v, [k]: '' }) }, 'Clear') : null));
      })),
      h('tfoot', {}, h('tr', {}, h('td', {}, h('span', { class: 'muted tiny' }, 'Fixed: Ctrl+1…9 switch tabs, F5 reload, F12 DevTools.')), h('td', {}, h('br')),
        h('td', {}, !isDefault('shortcuts') ? h('button', { onclick: () => act(() => api.call('settings:reset', ['shortcuts'])) }, 'Reset all') : null))));
  },
};

/** Click, then press the keys you want. */
function recorder(value, onSet) {
  return h('button', { class: 'recorder', 'aria-label': `Shortcut ${value || 'not set'}. Press to change.`,
    onclick: (e) => {
      const b = e.currentTarget;
      b.textContent = 'Press keys… (Esc to cancel)';
      b.classList.add('recording');
      const onKey = (k) => {
        k.preventDefault();
        k.stopPropagation();
        if (k.key === 'Escape') return done();
        const acc = accelFromEvent(k);
        if (!acc) return;
        if (!/[+]/.test(acc) && acc.length === 1) { b.textContent = 'Add Ctrl or Alt'; return; }
        onSet(acc);
        done();
      };
      const done = () => { window.removeEventListener('keydown', onKey, true); b.classList.remove('recording'); render(true); };
      window.addEventListener('keydown', onKey, true);
    } }, h('kbd', {}, value || 'Not set'));
}

// ---------- environments editor ----------

function envEditor() {
  if (!envDraft) envDraft = S.cfg.envs.map((e) => ({ ...e, allowHosts: (e.allowHosts || []).join(', ') }));
  const dirty = JSON.stringify(envDraft) !== JSON.stringify(S.cfg.envs.map((e) => ({ ...e, allowHosts: (e.allowHosts || []).join(', ') })));
  const set = (i, k, val) => { envDraft[i][k] = val; render(true); };
  const move = (i, dir) => { [envDraft[i], envDraft[i + dir]] = [envDraft[i + dir], envDraft[i]]; render(true); };
  return h('div', { class: 'card', style: 'margin-top:16px' },
    h('h3', { style: 'margin:0' }, 'Instances'),
    h('div', { class: 'muted tiny' }, 'Bitwarden item: the name of the login item for that instance. Extra hosts: other sites that instance\'s tabs may visit (e.g. an SSO page), comma-separated.'),
    ...envDraft.map((e, i) => h('div', { class: 'envrow' },
      h('input', { type: 'color', value: e.color, 'aria-label': `${e.id} colour`, onchange: (ev) => set(i, 'color', ev.target.value) }),
      h('input', { value: e.id, 'aria-label': 'Name', placeholder: 'Name', style: 'width:110px', onchange: (ev) => set(i, 'id', ev.target.value) }),
      h('input', { value: e.url, 'aria-label': `${e.id} address`, placeholder: 'https://instance.service-now.com', style: 'flex:2 1 240px', onchange: (ev) => set(i, 'url', ev.target.value) }),
      h('input', { value: e.bitwardenItem || '', 'aria-label': `${e.id} Bitwarden item`, placeholder: 'Bitwarden item (optional)', title: 'Name of the Bitwarden item. Leave empty to use the login saved for this address.', style: 'flex:1 1 150px', onchange: (ev) => set(i, 'bitwardenItem', ev.target.value) }),
      h('input', { value: e.allowHosts, 'aria-label': `${e.id} extra hosts`, placeholder: 'Extra hosts', style: 'flex:1 1 140px', onchange: (ev) => set(i, 'allowHosts', ev.target.value) }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!e.prod, onchange: (ev) => set(i, 'prod', ev.target.checked) }), 'PROD'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: e.autoLogin !== false, onchange: (ev) => set(i, 'autoLogin', ev.target.checked) }), 'Auto-login'),
      h('button', { class: 'icon', 'aria-label': `Move ${e.id} up`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'icon', 'aria-label': `Move ${e.id} down`, disabled: i === envDraft.length - 1, onclick: () => move(i, 1) }, '↓'),
      h('button', { class: 'icon', 'aria-label': `Remove ${e.id}`, onclick: () => { envDraft.splice(i, 1); render(true); } }, ic('close')))),
    h('div', { class: 'toolbar', style: 'margin:0' },
      h('button', { onclick: () => { envDraft.push({ id: `ENV${envDraft.length + 1}`, url: 'https://', color: '#9aa1ad', bitwardenItem: '', allowHosts: '', prod: false, autoLogin: true }); render(true); } }, '+ Add instance'),
      h('span', { style: 'flex:1' }),
      dirty ? h('button', { onclick: () => { envDraft = null; render(true); } }, 'Discard changes') : null,
      h('button', { class: 'primary', disabled: !dirty, onclick: () => act(async () => {
        await api.call('envs:save', envDraft.map((e) => ({ ...e, allowHosts: String(e.allowHosts || '').split(',').map((x) => x.trim()).filter(Boolean) })));
        envDraft = null;
      }) }, 'Save instances')));
}
api.on('envs', () => { envDraft = null; });

// ---------- extra pages ----------

const EXTRA = {
  selftest() {
    const st = S.selfTest;
    const icon = (ok) => (ok === true ? h('span', { class: 'ok', 'aria-label': 'Pass' }, '✓') : ok === false ? h('span', { class: 'bad', 'aria-label': 'Fail' }, '✕') : h('span', { class: 'meh', 'aria-label': 'Note' }, '•'));
    return [
      h('h2', {}, 'Self-test'),
      h('p', { class: 'muted' }, 'Read-only checks of Bitwarden and each instance: login, REST access, the tables the app reads, roles, the code search index, SN Utils. Running it also clears a paused login once you\'ve fixed the password.'),
      h('button', { class: 'primary', disabled: st && st.running, onclick: () => act(() => api.call('selftest')) }, st && st.running ? 'Testing…' : 'Run self-test'),
      st ? h('div', { class: 'hits', style: 'margin-top:16px' }, ...st.results.map((r) => h('div', { class: 'hit' + (r.checks.some((c) => c.ok === false) ? ' warn' : ' good') },
        h('strong', {}, r.env),
        h('ul', { class: 'plain' }, ...r.checks.map((c) => h('li', {}, icon(c.ok), ' ', h('strong', {}, c.name), ' ', h('span', { class: 'muted' }, c.detail))))))) : null,
    ];
  },
  apikey() {
    // Typed values live in UI, so an update arriving while you type can't wipe them.
    const save = async () => {
      UI.keyStatus = { text: 'Saving…' };
      render(true);
      try {
        UI.keyStatus = await api.call('bw:saveKey', UI.keyId || '', UI.keySecret || '');
        if (UI.keyStatus.saved) UI.keyId = UI.keySecret = '';
      } catch (e) {
        UI.keyStatus = { text: errText(e), error: true };
      }
      render(true);
    };
    return [h('form', { class: 'form', onsubmit: (e) => { e.preventDefault(); save(); } },
      h('h2', {}, 'Bitwarden API key'),
      h('p', { class: 'muted' }, 'From the Bitwarden web vault: Settings › Security › Keys › View API key. Stored encrypted by Windows, and only needed when the CLI is logged out.'),
      S.bw.hasApiKey ? h('p', {}, '✓ An API key is saved. Enter a new one to replace it.') : null,
      h('label', {}, 'client_id', h('input', { autocomplete: 'off', spellcheck: 'false', 'aria-label': 'client_id', placeholder: 'user.…', value: UI.keyId || '', oninput: (e) => { UI.keyId = e.target.value; } })),
      h('label', {}, 'client_secret', h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'client_secret', value: UI.keySecret || '', oninput: (e) => { UI.keySecret = e.target.value; } })),
      h('div', {}, h('button', { id: 'savekey', class: 'primary' }, 'Save API key')),
      UI.keyStatus ? h('p', { id: 'keystatus', role: 'status', class: UI.keyStatus.error ? 'error' : '' }, UI.keyStatus.text) : null)];
  },
  data() {
    return [h('div', { class: 'form' },
      h('h2', {}, 'Backup & data'),
      h('p', { class: 'muted' }, 'Back up your to-dos, notes, time, snippets, bookmarks, saved requests and checklists. Importing merges: nothing already here is overwritten.'),
      h('div', { class: 'toolbar' }, h('button', { class: 'primary', onclick: () => act(() => api.call('backup:export')) }, 'Export backup…'), h('button', { onclick: () => act(() => api.call('backup:import')) }, 'Import backup…')),
      h('h3', {}, 'History'),
      h('div', { class: 'toolbar' }, h('button', { onclick: () => act(() => api.call('history:clear')) }, 'Clear browsing history')),
      h('h3', {}, 'Config file'),
      h('p', { class: 'muted' }, 'Everything in Options is saved here. You can also edit it by hand; restart afterwards.'),
      h('code', {}, S.configPath),
      h('div', {}, h('button', { onclick: () => api.call('open-config') }, 'Open config file')))];
  },
  about() {
    const u = S.update;
    return [h('div', { class: 'form' },
      h('h2', {}, 'SN Dev Desktop'),
      h('p', { class: 'muted' }, 'Personal ServiceNow developer desktop.'),
      h('h3', {}, 'Updates'),
      h('p', {}, u.status === 'off' ? 'Auto-update is off (set a GitHub repo in Options › Updates, installed app only).'
        : u.status === 'ready' ? `Version ${u.version} is ready.` : u.status === 'downloading' ? `Downloading ${u.version || ''} ${u.percent || 0}%` : u.status === 'error' ? `Update check failed: ${u.error}` : u.status === 'none' ? 'You have the latest version.' : 'Checking…'),
      h('div', { class: 'toolbar' }, u.status !== 'off' ? h('button', { onclick: () => api.call('update:check') }, 'Check now') : null, u.status === 'ready' ? h('button', { class: 'primary', onclick: () => api.call('update:install') }, 'Restart and update') : null),
      h('h3', {}, 'Keyboard'),
      h('p', { class: 'muted' }, `${S.cfg.shortcuts.palette}: command palette (jump to anything). ${S.cfg.quickAddShortcut}: quick-add a to-do from anywhere in Windows. All shortcuts are in Options › Keyboard shortcuts.`))];
  },
};
