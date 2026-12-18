// Dev tools page.
'use strict';

const TOOL_GROUPS = [
  ['Build', [['code', 'Code search'], ['execmap', 'What runs on save'], ['catalog', 'Catalog item inspector'], ['widget', 'Widget usage'], ['acl', 'ACL viewer'], ['query', 'Encoded query'], ['snippets', 'Snippets']]],
  ['Debug', [['logs', 'Log tail'], ['history', 'Record history'], ['email', 'Email & events'], ['slow', 'Slow transactions'], ['rest', 'REST tester'], ['a11y', 'Accessibility check']]],
  ['Compare', [['compare', 'Compare record'], ['props', 'Property compare']]],
  ['Release', [['changes', 'What I changed'], ['ustrack', 'Update set tracker'], ['preflight', 'Update set pre-flight'], ['atf', 'ATF runner'], ['releases', 'Release checklist'], ['clones', 'Clone tracker']]],
];
const TOOL_LIST = TOOL_GROUPS.flatMap(([, tools]) => tools);
const TOOLS_UI = { tool: 'changes', env: null, out: {}, logs: { on: false, rows: [], filter: '', timer: null, error: null } };
const nonProd = () => S.cfg.envs.filter((e) => !e.prod);
const toolEnv = () => TOOLS_UI.env || S.cfg.codeSearchEnv;

async function runTool(key, fn) {
  TOOLS_UI.out[key] = { loading: true };
  render(true);
  try { TOOLS_UI.out[key] = { data: await fn() }; } catch (e) { TOOLS_UI.out[key] = { error: errText(e) }; }
  render(true);
}
function toolOut(key, show) {
  const o = TOOLS_UI.out[key];
  if (!o) return null;
  if (o.loading) return h('p', { class: 'muted' }, 'Working…');
  if (o.error) return h('p', { class: 'error' }, o.error);
  return show(o.data);
}
const envSelect = (envs, value, onchange, label = 'Environment') =>
  h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, ...envs.map((e) => h('option', { value: e.id, selected: e.id === value }, e.id)));

PAGES.tools = function () {
  const tabs = h('div', { class: 'toolgroups', role: 'tablist', 'aria-label': 'Dev tools' }, ...TOOL_GROUPS.map(([group, tools]) => h('div', { class: 'toolgroup' },
    h('span', { class: 'section-label' }, group),
    ...tools.map(([id, label]) => h('button', { role: 'tab', 'aria-selected': String(TOOLS_UI.tool === id), class: TOOLS_UI.tool === id ? 'primary' : '', onclick: () => { TOOLS_UI.tool = id; render(true); } }, label)))));
  const label = (TOOL_LIST.find(([id]) => id === TOOLS_UI.tool) || [])[1];
  const pinned = (S.store.pinnedTools || []).includes(TOOLS_UI.tool);
  const pin = h('button', { class: 'icon pin' + (pinned ? ' on' : ''), 'aria-pressed': String(pinned), 'aria-label': pinned ? `Unpin ${label} from the sidebar` : `Pin ${label} to the sidebar`,
    title: pinned ? 'Pinned to the sidebar. Click to unpin.' : 'Pin to the sidebar', onclick: () => api.call('tools:pin', TOOLS_UI.tool) }, ic('pin'));
  return [tabs, h('h2', { class: 'toolh' }, label, ' ', pin), TOOLS[TOOLS_UI.tool]()];
};
// Code search is a Dev tool now; its old page (shortcut, palette) opens it there.
PAGES.code = () => { TOOLS_UI.tool = 'code'; return PAGES.tools(); };

/** "Review with Claude" for a script record. */
const reviewBtn = (envId, table, sysId) => (sysId ? h('button', { class: 'claude small', title: 'Paste this script into your Claude Project for a review', onclick: () => act(() => api.call('tools:review', envId, table, sysId)) }, 'Review') : null);
const openBtn = (envId, table, sysId) => (sysId ? h('button', { class: 'small', onclick: () => api.call('env:open', envId, `/${table}.do?sys_id=${sysId}`) }, 'Open') : null);

const TOOLS = {
  code: () => codeSearchPage(),
  changes() {
    const days = h('select', { 'aria-label': 'Period' }, ...[[1, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([d, l]) => h('option', { value: d, selected: d === (TOOLS_UI.days || 7) }, l)));
    return [
      h('p', { class: 'muted' }, 'Everything you touched (sys_update_xml), grouped by update set. Changes in Default are listed first.'),
      h('div', { class: 'toolbar' }, envSelect(nonProd(), toolEnv(), (v) => { TOOLS_UI.env = v; }), days,
        h('button', { class: 'primary', onclick: () => { TOOLS_UI.days = Number(days.value); runTool('changes', () => api.call('tools:changes', toolEnv(), TOOLS_UI.days)); } }, 'Show changes')),
      toolOut('changes', (groups) => groups.length ? h('div', { class: 'hits' }, ...groups.map((g) => h('div', { class: 'hit' + (g.isDefault ? ' warn' : '') },
        h('div', {}, h('strong', {}, g.updateSet), ' ', h('span', { class: 'muted' }, plural(g.items.length, 'change')), g.isDefault ? h('span', { class: 'pill p2', style: 'margin-left:8px' }, 'Default: move these') : null),
        h('ul', { class: 'plain' }, ...g.items.slice(0, 50).map((i) => h('li', {}, h('span', { class: 'muted' }, i.type), ' ', i.target, ' ', h('span', { class: 'muted' }, `${i.action} · ${fmtWhen(i.updatedOn)}`)))))))
        : h('p', { class: 'muted' }, 'No changes in that period.')),
    ];
  },

  logs() {
    const L = TOOLS_UI.logs;
    const filter = h('input', { value: L.filter, placeholder: 'Filter message or source (e.g. AllowanceUtils)', 'aria-label': 'Log filter', oninput: (e) => { L.filter = e.target.value; }, style: 'flex:1 1 280px' });
    return [
      h('p', { class: 'muted' }, `Shows syslog from the last ${S.cfg.logMinutesBack} min, then refreshes every ${S.cfg.logPollSeconds} s. gs.info() output shows up here.`),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, toolEnv(), (v) => { TOOLS_UI.env = v; stopLogs(); L.rows = []; render(true); }), filter,
        L.on ? h('button', { onclick: () => { stopLogs(); render(true); } }, '■ Stop') : h('button', { class: 'primary', onclick: startLogs }, '▶ Start'),
        h('button', { onclick: () => { L.rows = []; renderLogRows(); } }, 'Clear')),
      L.error ? h('p', { class: 'error' }, L.error) : null,
      h('div', { id: 'logrows', class: 'logs', role: 'log', 'aria-live': 'off' }, ...logRowEls()),
    ];
  },

  slow() {
    return [
      h('p', { class: 'muted' }, `Your transactions over ${S.cfg.slowThresholdMs} ms in the last ${S.cfg.slowHours} h (syslog_transaction), slowest first. Change the limits in Options › Code search & dev tools.`),
      h('div', { class: 'toolbar' }, envSelect(nonProd(), toolEnv(), (v) => { TOOLS_UI.env = v; }),
        h('button', { class: 'primary', onclick: () => runTool('slow', () => api.call('tools:slow', toolEnv())) }, 'Find slow transactions')),
      toolOut('slow', (rows) => rows.length ? h('table', { class: 'jobs' },
        h('thead', {}, h('tr', {}, ...['Total', 'SQL', 'Business rules', 'Queries', 'URL', 'When'].map((t) => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, ...rows.map((r) => h('tr', {},
          h('td', {}, h('span', { class: 'pill ' + (r.ms > 5000 ? 'p2' : 'p3') }, `${(r.ms / 1000).toFixed(1)} s`)),
          h('td', {}, `${(r.sqlMs / 1000).toFixed(1)} s`), h('td', {}, `${(r.brMs / 1000).toFixed(1)} s`), h('td', {}, r.sqlCount),
          h('td', { style: 'word-break:break-all' }, h('code', {}, r.url)), h('td', {}, fmtWhen(r.at))))))
        : h('p', { class: 'muted' }, 'Nothing slow. Nice.')),
    ];
  },

  preflight() {
    const sets = (TOOLS_UI.out.sets && TOOLS_UI.out.sets.data) || [];
    const sel = h('select', { 'aria-label': 'Update set' }, ...sets.map((s) => h('option', { value: s.sysId, selected: s.sysId === TOOLS_UI.setId }, s.name)));
    const current = () => sets.find((s) => s.sysId === sel.value);
    return [
      h('p', { class: 'muted' }, 'Checks one of your in-progress update sets before you move it: records someone else changed since, and your recent changes stuck in Default. It does not check dependencies.'),
      h('div', { class: 'toolbar' }, envSelect(nonProd(), toolEnv(), (v) => { TOOLS_UI.env = v; TOOLS_UI.out.sets = null; render(true); }),
        h('button', { onclick: () => runTool('sets', () => api.call('tools:sets', toolEnv())) }, sets.length ? 'Reload update sets' : 'Load my update sets'),
        sets.length ? sel : null,
        sets.length ? h('button', { class: 'primary', onclick: () => { TOOLS_UI.setId = sel.value; runTool('preflight', () => api.call('tools:preflight', toolEnv(), sel.value)); } }, 'Run pre-flight') : null,
        sets.length ? h('button', { class: 'claude', onclick: () => { const c = current(); act(() => api.call('tools:releaseNotes', toolEnv(), c.sysId, c.name)); } }, 'Release notes with Claude') : null),
      TOOLS_UI.out.sets && TOOLS_UI.out.sets.error ? h('p', { class: 'error' }, TOOLS_UI.out.sets.error) : null,
      TOOLS_UI.out.sets && TOOLS_UI.out.sets.data && !sets.length ? h('p', { class: 'muted' }, 'You have no in-progress update sets here.') : null,
      toolOut('preflight', (r) => h('div', { class: 'hits' },
        h('div', { class: 'hit' }, h('strong', {}, `${plural(r.count, 'record')} in the set`)),
        h('div', { class: 'hit' + (r.collisions.length ? ' warn' : '') }, h('strong', {}, r.collisions.length ? `${r.collisions.length} changed by someone else since` : 'No collisions found'),
          h('ul', { class: 'plain' }, ...r.collisions.map((c) => h('li', {}, `${c.type}: ${c.target}`, ' ', h('span', { class: 'muted' }, `by ${c.by} in "${c.set}" · ${fmtWhen(c.at)}`))))),
        h('div', { class: 'hit' + (r.inDefault.length ? ' warn' : '') }, h('strong', {}, r.inDefault.length ? `${r.inDefault.length} of your changes in Default (last 30 days)` : 'Nothing of yours in Default'),
          h('ul', { class: 'plain' }, ...r.inDefault.map((c) => h('li', {}, `${c.type}: ${c.target}`, ' ', h('span', { class: 'muted' }, fmtWhen(c.at)))))))),
    ];
  },

  rest() {
    const R = TOOLS_UI.rest || (TOOLS_UI.rest = { method: 'GET', path: '/api/now/table/incident?sysparm_limit=1', body: '', name: '' });
    const method = h('select', { 'aria-label': 'Method', onchange: (e) => { R.method = e.target.value; } }, ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => h('option', { selected: m === R.method }, m)));
    const path = h('input', { value: R.path, 'aria-label': 'Path', oninput: (e) => { R.path = e.target.value; }, class: 'mono', style: 'flex:1 1 360px' });
    const body = h('textarea', { rows: 5, class: 'mono', 'aria-label': 'Request body (JSON)', placeholder: 'JSON body for POST/PUT/PATCH', oninput: (e) => { R.body = e.target.value; } });
    body.value = R.body;
    const name = h('input', { value: R.name, placeholder: 'Name to save as', 'aria-label': 'Request name', oninput: (e) => { R.name = e.target.value; }, style: 'max-width:240px' });
    const env = envById(toolEnv());
    return [
      h('p', { class: 'muted' }, "Sends requests with that environment's Bitwarden login. PROD is GET-only."),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, toolEnv(), (v) => { TOOLS_UI.env = v; render(true); }), method, path,
        h('button', { class: 'primary', onclick: () => runTool('rest', () => api.call('tools:rest', toolEnv(), method.value, path.value, body.value)) }, 'Send')),
      env && env.prod ? h('p', { class: 'error' }, 'PROD selected: only GET is allowed.') : null,
      body,
      h('div', { class: 'toolbar', style: 'margin-top:8px' }, name, h('button', { onclick: () => act(() => api.call('req:save', { id: R.id || '', name: R.name || R.path, env: toolEnv(), method: method.value, path: path.value, body: body.value })) }, 'Save request')),
      S.store.requests.length ? h('div', { class: 'toolbar' }, h('span', { class: 'muted' }, 'Saved:'), ...S.store.requests.map((q) => h('span', { class: 'chip' },
        h('button', { class: 'link plain', onclick: () => { TOOLS_UI.rest = { ...q }; TOOLS_UI.env = q.env; render(true); } }, `${q.method} ${q.name}`),
        h('button', { class: 'icon', 'aria-label': `Delete saved request ${q.name}`, onclick: () => act(() => api.call('req:delete', q.id)) }, ic('close'))))) : null,
      toolOut('rest', (r) => h('div', { class: 'card' }, h('div', {}, h('span', { class: 'pill ' + (r.status < 300 ? '' : 'p2') }, r.status), ' ', h('span', { class: 'muted' }, `${r.ms} ms`), ' ', h('button', { onclick: () => api.call('copy', r.body) }, 'Copy')), h('pre', { class: 'code' }, r.body))),
    ];
  },

  a11y() {
    const order = ['critical', 'serious', 'moderate', 'minor'];
    return [
      h('p', { class: 'muted' }, 'Runs axe-core (WCAG 2.x A/AA rules) on the page open in the Browser. Open the portal page or form first.'),
      h('div', { class: 'toolbar' }, h('span', {}, 'Current page: ', h('strong', {}, S.env), ' ', h('span', { class: 'muted' }, S.browser.url)), h('button', { class: 'primary', onclick: () => runTool('a11y', () => api.call('tools:a11y')) }, 'Check current page')),
      toolOut('a11y', (r) => [h('p', { class: 'muted' }, `${r.env} · ${r.url} · ${plural(r.violations.length, 'rule')} failed, ${r.passes} passed`),
        h('div', { class: 'hits' }, ...r.violations.sort((a, b) => order.indexOf(a.impact) - order.indexOf(b.impact)).map((v) => h('div', { class: 'hit' },
          h('div', {}, h('span', { class: 'pill ' + (/critical|serious/.test(v.impact) ? 'p2' : 'p3') }, v.impact), ' ', h('strong', {}, v.help), ' ', h('span', { class: 'muted' }, `${v.id} · ${plural(v.count, 'element')}`)),
          ...v.targets.map((t) => h('code', {}, t)))))]),
    ];
  },

  atf() {
    const suite = h('input', { placeholder: 'Test suite name or sys_id', 'aria-label': 'Test suite', value: TOOLS_UI.suite || '', oninput: (e) => { TOOLS_UI.suite = e.target.value; }, style: 'flex:1 1 300px' });
    const a = S.atf;
    return [
      h('p', { class: 'muted' }, 'Runs a test suite through the CI/CD API and notifies you when it finishes. Needs the sn_cicd.sys_ci_automation role. Not available on PROD.'),
      h('div', { class: 'toolbar' }, envSelect(nonProd(), toolEnv(), (v) => { TOOLS_UI.env = v; }), suite,
        h('button', { class: 'primary', onclick: () => act(() => api.call('tools:atf', toolEnv(), suite.value)) }, 'Run suite')),
      a ? h('div', { class: 'card' },
        h('div', {}, h('strong', {}, `${a.suite} on ${a.env}`), ' ', h('span', { class: 'muted' }, a.error ? 'failed to run' : a.result ? 'finished' : `${a.pct}% · ${a.status}`)),
        !a.result && !a.error ? h('progress', { max: 100, value: a.pct }) : null,
        a.error ? h('p', { class: 'error' }, a.error) : null,
        a.result ? h('div', {}, h('span', { class: 'pill ' + (a.result.failed ? 'p2' : '') }, a.result.status), ` ${a.result.passed} passed · ${a.result.failed} failed · ${a.result.skipped} skipped `,
          a.result.url ? h('button', { class: 'link plain', onclick: () => { const u = new URL(a.result.url); api.call('env:open', a.env, u.pathname + u.search); } }, 'Open results') : null) : null) : null,
    ];
  },

  compare() {
    const C = TOOLS_UI.cmp || (TOOLS_UI.cmp = { table: 'sys_script_include', name: '', a: S.cfg.envs[0].id, b: (S.cfg.envs[1] || S.cfg.envs[0]).id });
    const tables = ['sys_script_include', 'sys_script', 'sys_script_client', 'catalog_script_client', 'sys_ui_action', 'sys_ui_policy', 'sp_widget', 'sys_ws_operation'];
    const table = h('select', { 'aria-label': 'Table', onchange: (e) => { C.table = e.target.value; } }, ...tables.map((t) => h('option', { selected: t === C.table }, t)));
    const name = h('input', { value: C.name, placeholder: 'Name (widget: its id)', 'aria-label': 'Record name', oninput: (e) => { C.name = e.target.value; }, style: 'flex:1 1 240px' });
    return [
      h('p', { class: 'muted' }, 'Finds the record by name in two environments and diffs its script fields.'),
      h('div', { class: 'toolbar' }, table, name, envSelect(S.cfg.envs, C.a, (v) => { C.a = v; }, 'First environment'), h('span', {}, 'vs'), envSelect(S.cfg.envs, C.b, (v) => { C.b = v; }, 'Second environment'),
        h('button', { class: 'primary', onclick: () => runTool('compare', () => api.call('tools:compare', C.table, C.name, C.a, C.b)) }, 'Compare')),
      toolOut('compare', (r) => {
        if (!r.a || !r.b) return h('p', { class: 'error' }, `Not found in ${[!r.a && C.a, !r.b && C.b].filter(Boolean).join(' and ')}`);
        const changed = r.fields.filter((f) => !f.same);
        return [h('p', { class: 'muted' }, `${C.a}: updated ${fmtWhen(r.a.updatedOn)} by ${r.a.updatedBy} · ${C.b}: updated ${fmtWhen(r.b.updatedOn)} by ${r.b.updatedBy}`),
          changed.length ? null : h('p', {}, 'Identical in both environments.'),
          h('div', { class: 'toolbar' }, h('span', { class: 'muted' }, 'Review with Claude:'), reviewBtn(C.a, C.table, r.a.sysId) && h('span', {}, C.a, ' ', reviewBtn(C.a, C.table, r.a.sysId)), h('span', {}, C.b, ' ', reviewBtn(C.b, C.table, r.b.sysId))),
        ...changed.map((f) => h('div', { class: 'card', style: 'margin-bottom:12px' }, h('strong', {}, f.field),
            h('pre', { class: 'code diff' }, ...f.rows.map(([k, line]) => h('div', { class: k === '+' ? 'add' : k === '-' ? 'del' : '' }, `${k} ${line}`)))))];
      }),
    ];
  },

  snippets() {
    const Sn = TOOLS_UI.snip || (TOOLS_UI.snip = { id: '', name: '', code: '', q: '' });
    const name = h('input', { value: Sn.name, placeholder: 'Name, e.g. GlideAjax client call', 'aria-label': 'Snippet name', oninput: (e) => { Sn.name = e.target.value; } });
    const code = h('textarea', { rows: 10, class: 'mono', 'aria-label': 'Snippet code', oninput: (e) => { Sn.code = e.target.value; } });
    code.value = Sn.code;
    const q = Sn.q.toLowerCase();
    const list = S.store.snippets.filter((x) => !q || (x.name + x.code).toLowerCase().includes(q));
    const reset = () => { TOOLS_UI.snip = { id: '', name: '', code: '', q: Sn.q }; render(true); };
    return h('div', { class: 'split' },
      h('div', { class: 'list' },
        h('input', { id: 'snipq', type: 'search', value: Sn.q, placeholder: 'Search snippets', 'aria-label': 'Search snippets', oninput: (e) => { Sn.q = e.target.value; render(true); const n = $('snipq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }),
        list.length ? null : h('p', { class: 'muted' }, 'Save code you reuse. Copy it from here or from the command palette.'),
        h('div', { class: 'hits', style: 'margin-top:12px' }, ...list.map((x) => h('div', { class: 'hit' },
          h('div', { class: 'toolbar', style: 'margin:0' }, h('strong', {}, x.name), h('button', { onclick: () => api.call('copy', x.code) }, 'Copy'),
            h('button', { onclick: () => { TOOLS_UI.snip = { ...x, q: Sn.q }; render(true); } }, 'Edit'),
            h('button', { class: 'icon', 'aria-label': `Delete ${x.name}`, onclick: () => act(() => api.call('snip:delete', x.id)) }, ic('close'))),
          h('pre', { class: 'code' }, x.code))))),
      h('div', { class: 'detail' }, h('div', { class: 'card' }, h('strong', {}, Sn.id ? 'Edit snippet' : 'New snippet'), name, code,
        h('div', { class: 'toolbar', style: 'margin:0' },
          h('button', { class: 'primary', onclick: () => act(async () => { if (!Sn.name.trim()) throw new Error('Give the snippet a name'); await api.call('snip:save', { id: Sn.id, name: Sn.name, code: Sn.code }); reset(); }) }, 'Save'),
          Sn.id ? h('button', { onclick: reset }, 'Cancel') : null))));
  },

  releases() {
    const CHECKS = ['Preview has no errors', 'Tested in TEST', 'ATF suite passed', 'Change approved', 'Backout plan noted', 'Release notes sent'];
    const name = h('input', { placeholder: 'Update set name', 'aria-label': 'Update set name', style: 'flex:1 1 280px' });
    return [
      h('p', { class: 'muted' }, "Track where each update set has been applied and what's left before PROD. Stored on this PC."),
      h('form', { class: 'toolbar', onsubmit: (e) => { e.preventDefault(); if (name.value.trim()) act(() => api.call('rel:save', { id: '', updateSet: name.value.trim(), envs: {}, checks: {} })); } }, name, h('button', { class: 'primary' }, 'Add')),
      h('div', { class: 'hits' }, ...S.store.releases.map((r) => {
        const toggle = (kind, key) => act(() => api.call('rel:save', { ...r, [kind]: { ...r[kind], [key]: !r[kind][key] } }));
        const done = CHECKS.filter((c) => r.checks[c]).length;
        return h('div', { class: 'hit' + (done === CHECKS.length ? ' good' : '') },
          h('div', { class: 'toolbar', style: 'margin:0' }, h('strong', {}, r.updateSet), h('span', { class: 'muted' }, `${done}/${CHECKS.length} checks`),
            h('button', { class: 'icon', 'aria-label': `Delete ${r.updateSet}`, onclick: () => act(() => api.call('rel:delete', r.id)) }, ic('close'))),
          h('div', { class: 'toolbar', style: 'margin:0' }, h('span', { class: 'muted' }, 'Applied in:'), ...S.cfg.envs.map((e) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!r.envs[e.id], onchange: () => toggle('envs', e.id) }), e.id))),
          h('div', { class: 'toolbar', style: 'margin:0' }, ...CHECKS.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!r.checks[c], onchange: () => toggle('checks', c) }), c))));
      })),
    ];
  },

  clones() {
    return [
      h('p', { class: 'muted' }, 'Recent clones are read from PROD\'s clone history and shown on that environment\'s tab bar. You can also record dates from the clone notice emails; Today warns you 14 days ahead so you can export in-progress update sets first.'),
      S.cloneStatus ? h('p', { class: 'error' }, S.cloneStatus) : null,
      Object.keys(S.cloned || {}).length ? h('p', { class: 'muted' }, 'From clone history: ' + Object.entries(S.cloned).map(([k, d]) => `${k} ${new Date(d).toLocaleDateString('en-AU')}`).join(' · ')) : null,
      h('div', { class: 'hits' }, ...nonProd().map((e) => {
        const c = S.store.clones[e.id] || {};
        const next = h('input', { type: 'date', value: c.next || '', 'aria-label': `${e.id} next clone` });
        const last = h('input', { type: 'date', value: c.last || '', 'aria-label': `${e.id} last clone` });
        return h('div', { class: 'hit' }, h('strong', {}, e.id),
          h('div', { class: 'toolbar', style: 'margin:0' }, h('label', { class: 'inline' }, 'Last clone', last), h('label', { class: 'inline' }, 'Next clone', next),
            h('button', { onclick: () => act(() => api.call('clone:set', e.id, next.value, last.value)) }, 'Save')));
      })),
    ];
  },
};

function logRowEls() {
  return TOOLS_UI.logs.rows.slice(-1000).map((r) => h('div', { class: 'logrow lvl-' + String(r.level).toLowerCase() }, h('span', { class: 'muted' }, fmtWhen(r.at)), ' ', h('span', { class: 'pill' }, r.level || '-'), ' ', h('span', { class: 'muted' }, r.source), ' ', r.message));
}
function renderLogRows() {
  const el = $('logrows');
  if (!el) return;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.replaceChildren(...logRowEls());
  if (atBottom) el.scrollTop = el.scrollHeight;
}
async function pollLogs(reset) {
  const L = TOOLS_UI.logs;
  try {
    const res = await api.call('tools:logs', toolEnv(), !!reset, L.filter);
    L.error = null;
    if (res.rows.length) { L.rows.push(...res.rows); renderLogRows(); }
  } catch (e) { L.error = errText(e); stopLogs(); render(true); }
}
function startLogs() {
  const L = TOOLS_UI.logs;
  L.on = true;
  L.rows = [];
  pollLogs(true);
  L.timer = setInterval(() => pollLogs(false), S.cfg.logPollSeconds * 1000);
  render(true);
}
function stopLogs() { clearInterval(TOOLS_UI.logs.timer); TOOLS_UI.logs.on = false; }
