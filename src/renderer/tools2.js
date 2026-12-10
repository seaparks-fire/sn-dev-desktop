// The second set of dev tools: execution map, catalog inspector, widget usage, ACLs, encoded queries,
// record history, email & events, property compare, update set tracker.
'use strict';

const field = (placeholder, key, opts = {}) => h('input', {
  placeholder, value: TOOLS_UI[key] || '', 'aria-label': placeholder, style: opts.style || 'flex:1 1 240px', class: opts.mono ? 'mono' : null,
  oninput: (e) => { TOOLS_UI[key] = e.target.value; },
  onkeydown: (e) => { if (e.key === 'Enter' && opts.onEnter) opts.onEnter(); },
});
const notesLine = (notes) => (notes && notes.length ? h('p', { class: 'muted tiny' }, 'Not available here: ' + notes.join(' · ')) : null);
const yesNo = (b) => (b ? '✓' : '');

Object.assign(TOOLS, {
  execmap() {
    const env = toolEnv();
    const go = () => runTool('execmap', () => api.call('tools:execMap', env, TOOLS_UI.execTable || ''));
    return [
      h('p', { class: 'muted' }, 'Everything that runs on a table, in the order it runs, including rules inherited from parent tables (e.g. task).'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Table, e.g. incident or sc_task', 'execTable', { onEnter: go, style: 'flex:0 1 280px' }), h('button', { class: 'primary', onclick: go }, 'Show')),
      toolOut('execmap', (r) => h('div', { class: 'exec' },
        h('p', { class: 'muted' }, 'Tables: ' + r.chain.join(' → ')),
        h('h3', {}, `In the browser (${r.client.length + r.policies.length})`),
        h('ul', { class: 'plain' },
          ...r.policies.map((p) => h('li', {}, h('span', { class: 'when' }, 'UI policy'), p.name, h('span', { class: 'muted tiny' }, `order ${p.order}${p.onLoad ? ' · on load' : ''}${p.scripts ? ' · runs scripts' : ''}${p.table !== r.chain[0] ? ` · from ${p.table}` : ''}`))),
          ...r.client.map((c) => h('li', {}, h('span', { class: 'when' }, c.type), c.name, c.field ? h('span', { class: 'muted tiny' }, `on ${c.field}`) : null, c.table !== r.chain[0] ? h('span', { class: 'muted tiny' }, `from ${c.table}`) : null, reviewBtn(env, 'sys_script_client', c.sysId), openBtn(env, 'sys_script_client', c.sysId)))),
        h('h3', {}, `On the server (${r.server.length + r.dataPolicies.length})`),
        h('ul', { class: 'plain' },
          ...r.dataPolicies.map((p) => h('li', {}, h('span', { class: 'when' }, 'data policy'), p.name, p.conditions ? h('span', { class: 'muted tiny' }, p.conditions) : null)),
          ...r.server.map((b) => h('li', {}, h('span', { class: 'when' }, b.when || '?'), h('span', { class: 'muted tiny' }, String(b.order)), b.name,
            h('span', { class: 'muted tiny' }, `${b.ops.join('/') || 'no operations'}${b.table !== r.chain[0] ? ` · from ${b.table}` : ''}${b.condition ? ` · when ${b.condition}` : ''}`),
            reviewBtn(env, 'sys_script', b.sysId), openBtn(env, 'sys_script', b.sysId)))),
        r.flows.length || r.workflows.length ? h('h3', {}, 'Flows and workflows') : null,
        h('ul', { class: 'plain' },
          ...r.flows.map((f) => h('li', {}, h('span', { class: 'when' }, 'flow'), f.flow || '(flow)', h('span', { class: 'muted tiny' }, `${f.trigger}${f.condition ? ` · when ${f.condition}` : ''}`))),
          ...r.workflows.map((w) => h('li', {}, h('span', { class: 'when' }, 'workflow'), w.name, w.condition ? h('span', { class: 'muted tiny' }, `when ${w.condition}`) : null))),
        notesLine(r.notes))),
    ];
  },

  catalog() {
    const env = toolEnv();
    const go = () => runTool('catalog', () => api.call('tools:catalog', env, TOOLS_UI.catKey || ''));
    return [
      h('p', { class: 'muted' }, 'A catalog item or record producer on one page: variables (including sets and multi-row sets), UI policies, client scripts and fulfilment.'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Catalog item name or sys_id', 'catKey', { onEnter: go }), h('button', { class: 'primary', onclick: go }, 'Inspect')),
      toolOut('catalog', (r) => [
        h('div', { class: 'toolbar' }, h('strong', {}, r.item.name), h('span', { class: 'pill' }, r.item.kind), r.item.active ? null : h('span', { class: 'pill p2' }, 'inactive'),
          r.item.flow ? h('span', { class: 'muted' }, `flow: ${r.item.flow}`) : r.item.workflow ? h('span', { class: 'muted' }, `workflow: ${r.item.workflow}`) : null,
          h('span', { style: 'flex:1' }),
          h('button', { onclick: () => api.call('copy', r.markdown) }, 'Copy as Markdown spec'),
          h('button', { class: 'claude', onclick: () => act(() => api.call('tools:catalogAtf', env, r.item.sysId)) }, 'Draft ATF tests with Claude'),
          openBtn(env, 'sc_cat_item', r.item.sysId)),
        r.sets.length ? h('p', { class: 'muted' }, 'Variable sets: ' + r.sets.map((x) => `${x.name}${/multi/i.test(x.type) ? ' (multi-row)' : ''}`).join(', ')) : null,
        h('table', { class: 'jobs' },
          h('thead', {}, h('tr', {}, ...['Order', 'Question', 'Name', 'Type', 'Mandatory', 'Set'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, ...r.variables.map((v) => h('tr', { class: v.active ? '' : 'muted' },
            h('td', {}, v.order), h('td', {}, v.question || '(none)'), h('td', {}, h('code', {}, v.name)), h('td', {}, v.type, v.reference ? h('span', { class: 'muted' }, ` → ${v.reference}`) : null),
            h('td', {}, yesNo(v.mandatory)), h('td', {}, v.set))))),
        h('div', { class: 'split', style: 'margin-top:16px' },
          h('div', { class: 'list' }, h('h3', {}, `UI policies (${r.policies.length})`), h('ul', { class: 'plain' }, ...r.policies.map((p) => h('li', {}, p.name, p.active ? '' : h('span', { class: 'muted' }, ' (inactive)'), p.conditions ? h('div', { class: 'muted tiny' }, `when ${p.conditions}`) : null)))),
          h('div', { class: 'detail' }, h('h3', {}, `Client scripts (${r.scripts.length})`), h('ul', { class: 'plain' }, ...r.scripts.map((c) => h('li', {}, `${c.name}: ${c.type}${c.field ? ` on ${c.field}` : ''}`, c.active ? '' : h('span', { class: 'muted' }, ' (inactive)'), ' ', reviewBtn(env, 'catalog_script_client', c.sysId)))))),
        notesLine(r.notes),
      ]),
    ];
  },

  widget() {
    const env = toolEnv();
    const go = () => runTool('widget', () => api.call('tools:widget', env, TOOLS_UI.widgetKey || ''));
    return [
      h('p', { class: 'muted' }, 'Which portal pages use a widget, which widgets embed it, and what it depends on, so you know what a change touches.'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Widget id, name or sys_id', 'widgetKey', { onEnter: go }), h('button', { class: 'primary', onclick: go }, 'Find usage')),
      toolOut('widget', (r) => [
        h('div', { class: 'toolbar' }, h('strong', {}, r.widget.name), h('code', {}, r.widget.id), h('span', { class: 'muted' }, `updated ${fmtWhen(r.widget.updated)} by ${r.widget.by}`), reviewBtn(env, 'sp_widget', r.widget.sysId), openBtn(env, 'sp_widget', r.widget.sysId)),
        h('h3', {}, `On ${plural(r.pages.length, 'page')} (${plural(r.instanceCount, 'instance')})`),
        r.pages.length ? h('ul', { class: 'plain' }, ...r.pages.map((p) => h('li', {}, h('button', { class: 'link plain', onclick: () => api.call('env:open', env, `/sp_page.do?sysparm_query=id=${encodeURIComponent(p.id)}`) }, p.id), ' ', h('span', { class: 'muted' }, p.title), p.instances > 1 ? h('span', { class: 'pill tiny' }, `×${p.instances}`) : null)))
          : h('p', { class: 'muted' }, 'Not placed on any page.'),
        h('h3', {}, 'Embedded in other widgets'),
        r.embeddedIn.length ? h('ul', { class: 'plain' }, ...r.embeddedIn.map((w) => h('li', {}, w.name, ' ', h('code', {}, w.id), ' ', openBtn(env, 'sp_widget', w.sysId)))) : h('p', { class: 'muted' }, 'None found.'),
        h('p', {}, h('strong', {}, 'Dependencies: '), r.dependencies.join(', ') || 'none', ' · ', h('strong', {}, 'Angular providers: '), r.providers.join(', ') || 'none'),
        notesLine(r.notes),
      ]),
    ];
  },

  acl() {
    const env = toolEnv();
    const go = () => runTool('acl', () => api.call('tools:acl', env, TOOLS_UI.aclTable || '', TOOLS_UI.aclField || '', TOOLS_UI.aclUser || ''));
    return [
      h('p', { class: 'muted' }, 'Record ACLs for a table (or one field), including those inherited from parent tables. Add a user name to see which ACLs their roles meet. Conditions and scripts are listed, not evaluated.'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Table', 'aclTable', { onEnter: go, style: 'flex:0 1 200px' }), field('Field (optional)', 'aclField', { onEnter: go, style: 'flex:0 1 180px' }), field('User name (optional)', 'aclUser', { onEnter: go, style: 'flex:0 1 200px' }), h('button', { class: 'primary', onclick: go }, 'Show ACLs')),
      toolOut('acl', (r) => [
        h('p', { class: 'muted' }, 'Tables: ' + r.chain.join(' → ')),
        h('table', { class: 'jobs' },
          h('thead', {}, h('tr', {}, ...['Operation', 'ACL', 'Roles', 'Condition / script', r.userChecked ? 'User has a role' : ''].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, ...r.acls.map((a) => h('tr', { class: a.active ? '' : 'muted' },
            h('td', {}, a.operation), h('td', {}, h('code', {}, a.name), a.active ? '' : ' (inactive)'),
            h('td', {}, a.roles.join(', ') || h('span', { class: 'muted' }, 'none'), a.adminOverrides ? h('div', { class: 'muted tiny' }, 'admin overrides') : null),
            h('td', {}, a.condition || '', a.script ? h('span', { class: 'pill tiny' }, 'script') : null),
            h('td', {}, a.userHasRole === null ? h('br') : a.userHasRole ? h('span', { class: 'ok' }, '✓') : h('span', { class: 'bad' }, '✕')))))),
      ]),
    ];
  },

  query() {
    const env = toolEnv();
    const go = () => runTool('query', () => api.call('tools:query', env, TOOLS_UI.qTable || '', TOOLS_UI.qText || ''));
    const glide = h('textarea', { rows: 6, class: 'mono', placeholder: "Paste GlideRecord code, e.g.\nvar gr = new GlideRecord('incident');\ngr.addActiveQuery();\ngr.addQuery('priority', '<=', 2);", 'aria-label': 'GlideRecord code', oninput: (e) => { TOOLS_UI.glideCode = e.target.value; } });
    glide.value = TOOLS_UI.glideCode || '';
    return [
      h('p', { class: 'muted' }, 'Paste an encoded query (from a list\'s breadcrumb: right-click › Copy query) to see it in plain English, count matches and get the GlideRecord code. Or go the other way.'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Table', 'qTable', { onEnter: go, style: 'flex:0 1 180px' }), field('Encoded query, e.g. active=true^priority<=2', 'qText', { onEnter: go, mono: true }), h('button', { class: 'primary', onclick: go }, 'Run')),
      toolOut('query', (r) => h('div', { class: 'split' },
        h('div', { class: 'list' }, h('pre', { class: 'note', style: 'margin:0' }, r.explain || '(empty query: every record)'),
          h('p', {}, h('strong', {}, `${r.count.toLocaleString('en-AU')} records`), ' · showing up to 10'),
          h('ul', { class: 'plain' }, ...r.sample.map((x) => h('li', {}, h('button', { class: 'link plain', onclick: () => api.call('env:open', env, `/${TOOLS_UI.qTable}.do?sys_id=${x.sysId}`) }, x.label), ' ', h('span', { class: 'muted' }, x.detail))))),
        h('div', { class: 'detail' }, h('pre', { class: 'code' }, r.glide), h('button', { onclick: () => api.call('copy', r.glide) }, 'Copy code')))),
      h('h3', {}, 'GlideRecord → encoded query'),
      glide,
      h('div', { class: 'toolbar', style: 'margin-top:8px' }, h('button', { onclick: () => runTool('fromGlide', () => api.call('tools:fromGlide', glide.value)) }, 'Convert')),
      toolOut('fromGlide', (r) => h('div', { class: 'card' },
        h('div', {}, h('strong', {}, r.table || '(table not found)'), ' ', h('code', {}, r.query || '(nothing recognised)'), ' ',
          r.query ? h('button', { class: 'small', onclick: () => { TOOLS_UI.qTable = r.table; TOOLS_UI.qText = r.query; render(true); } }, 'Use above') : null,
          r.query ? h('button', { class: 'small', onclick: () => api.call('copy', r.query) }, 'Copy') : null),
        r.explain ? h('pre', { class: 'note', style: 'margin:0' }, r.explain) : null,
        r.skipped.length ? h('p', { class: 'muted tiny' }, 'Skipped: ' + r.skipped.join(' · ')) : null)),
    ];
  },

  history() {
    TOOLS_UI.histEnvs = TOOLS_UI.histEnvs || [toolEnv()];
    const go = () => runTool('history', () => api.call('tools:history', TOOLS_UI.histEnvs, TOOLS_UI.hTable || '', TOOLS_UI.hKey || ''));
    return [
      h('p', { class: 'muted' }, 'Who changed which field and when (sys_audit), side by side for the environments you tick.'),
      h('div', { class: 'toolbar' }, field('Table', 'hTable', { onEnter: go, style: 'flex:0 1 180px' }), field('Number, name or sys_id', 'hKey', { onEnter: go }),
        ...S.cfg.envs.map((e) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: TOOLS_UI.histEnvs.includes(e.id), onchange: (ev) => { TOOLS_UI.histEnvs = ev.target.checked ? [...TOOLS_UI.histEnvs, e.id] : TOOLS_UI.histEnvs.filter((x) => x !== e.id); } }), e.id)),
        h('button', { class: 'primary', onclick: go }, 'Show history')),
      toolOut('history', (byEnv) => h('div', { class: 'split' }, ...Object.entries(byEnv).map(([env, r]) => h('div', { class: 'list', style: 'flex:1 1 360px' },
        h('h3', {}, env),
        r.error ? h('p', { class: 'error' }, r.error) : r.changes.length ? h('table', { class: 'jobs' },
          h('thead', {}, h('tr', {}, ...['When', 'Field', 'From', 'To', 'By'].map((t) => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, ...r.changes.map((c) => h('tr', {}, h('td', {}, fmtWhen(c.at)), h('td', {}, h('code', {}, c.field)), h('td', { class: 'muted' }, c.from.slice(0, 120)), h('td', {}, c.to.slice(0, 120)), h('td', {}, c.by)))))
          : h('p', { class: 'muted' }, 'No audited changes.'))))),
    ];
  },

  email() {
    const env = toolEnv();
    const go = () => runTool('email', () => api.call('tools:email', env, TOOLS_UI.eTable || '', TOOLS_UI.eKey || ''));
    return [
      h('p', { class: 'muted' }, 'For "the email never arrived": the events a record fired, the emails generated (and their state), and every active notification on its table with its trigger and conditions.'),
      h('div', { class: 'toolbar' }, envSelect(S.cfg.envs, env, (v) => { TOOLS_UI.env = v; }), field('Table', 'eTable', { onEnter: go, style: 'flex:0 1 180px' }), field('Number or sys_id', 'eKey', { onEnter: go }), h('button', { class: 'primary', onclick: go }, 'Trace')),
      toolOut('email', (r) => [
        h('h3', {}, `Emails (${r.emails.length})`),
        r.emails.length ? h('ul', { class: 'plain' }, ...r.emails.map((m) => h('li', {}, h('span', { class: 'pill' + (/ignored|failed/i.test(m.type) ? ' p2' : '') }, m.type), ' ', m.subject, ' ', h('span', { class: 'muted' }, `to ${m.to || '(nobody)'} · ${fmtWhen(m.at)}`), m.error ? h('div', { class: 'error tiny' }, m.error) : null, ' ', openBtn(env, 'sys_email', m.sysId))))
          : h('p', { class: 'muted' }, 'No emails generated for this record.'),
        h('h3', {}, `Events (${r.events.length})`),
        r.events.length ? h('ul', { class: 'plain' }, ...r.events.map((e) => h('li', {}, h('code', {}, e.name), ' ', h('span', { class: 'muted' }, `${e.state} · ${fmtWhen(e.at)}${e.parm1 ? ` · parm1 ${e.parm1}` : ''}${e.parm2 ? ` · parm2 ${e.parm2}` : ''}`))))
          : h('p', { class: 'muted' }, 'No events fired for this record.'),
        h('h3', {}, `Notifications on ${TOOLS_UI.eTable} (${r.notifications.length})`),
        h('ul', { class: 'plain' }, ...r.notifications.map((n) => h('li', {}, h('strong', {}, n.name), ' ', h('span', { class: 'muted' }, `${n.trigger}${n.condition ? ` · when ${n.condition}` : ''}${n.recipients ? ` · to ${n.recipients}` : ''}${n.table !== TOOLS_UI.eTable ? ` · from ${n.table}` : ''}`)))),
        notesLine(r.notes),
      ]),
    ];
  },

  props() {
    const P2 = TOOLS_UI.props2 || (TOOLS_UI.props2 = { a: S.cfg.envs[0].id, b: (S.cfg.envs[1] || S.cfg.envs[0]).id });
    const go = () => runTool('props', () => api.call('tools:props', P2.a, P2.b, TOOLS_UI.propTerm || ''));
    return [
      h('p', { class: 'muted' }, 'Search system properties by name or description and compare values between two environments. Password and private properties are never shown.'),
      h('div', { class: 'toolbar' }, field('Search, e.g. glide.ui or x_myapp', 'propTerm', { onEnter: go }), envSelect(S.cfg.envs, P2.a, (v) => { P2.a = v; }, 'First environment'), h('span', {}, 'vs'), envSelect(S.cfg.envs, P2.b, (v) => { P2.b = v; }, 'Second environment'), h('button', { class: 'primary', onclick: go }, 'Compare')),
      toolOut('props', (rows) => [
        h('p', { class: 'muted' }, `${plural(rows.length, 'property')} · ${rows.filter((x) => !x.same).length} differ`),
        h('table', { class: 'jobs' },
          h('thead', {}, h('tr', {}, h('th', { scope: 'col', style: 'width:34%' }, 'Property'), h('th', { scope: 'col', style: 'width:33%' }, P2.a), h('th', { scope: 'col', style: 'width:33%' }, P2.b))),
          h('tbody', {}, ...rows.map((x) => h('tr', { class: x.same ? '' : 'diffrow' },
            h('td', { title: x.description }, h('code', {}, x.name)),
            h('td', { class: x.same ? '' : 'diff' }, x.a === null ? h('span', { class: 'muted' }, 'missing') : x.a),
            h('td', { class: x.same ? '' : 'diff' }, x.b === null ? h('span', { class: 'muted' }, 'missing') : x.b))))),
      ]),
    ];
  },

  ustrack() {
    const go = () => runTool('ustrack', () => api.call('tools:usStatus', TOOLS_UI.usName || ''));
    return [
      h('p', { class: 'muted' }, 'Where an update set has got to in every environment: in progress, complete, loaded, previewed or committed.'),
      h('div', { class: 'toolbar' }, field('Update set name', 'usName', { onEnter: go }), h('button', { class: 'primary', onclick: go }, 'Check all environments')),
      toolOut('ustrack', (byEnv) => {
        const applied = Object.entries(byEnv).filter(([, r]) => /committed|complete here|in progress here/.test(r.status)).map(([e]) => e);
        return [
          h('table', { class: 'jobs' },
            h('thead', {}, h('tr', {}, ...['Environment', 'Status', 'Last change'].map((t) => h('th', { scope: 'col' }, t)))),
            h('tbody', {}, ...S.cfg.envs.map((e) => {
              const r = byEnv[e.id] || { status: '?' };
              const last = [...(r.local || []), ...(r.remote || [])].map((x) => x.updated).sort().pop();
              return h('tr', {}, h('td', {}, h('span', { class: 'dot', style: `background:${e.color}` }), e.id),
                h('td', { class: r.status === 'committed' ? 'status-committed' : r.status === 'not found' ? 'status-missing' : '' }, r.error ? h('span', { class: 'error' }, r.error) : r.status),
                h('td', {}, last ? fmtWhen(last) : ''));
            }))),
          h('div', { class: 'toolbar', style: 'margin-top:12px' }, h('button', { onclick: () => act(() => api.call('tools:usFillRelease', TOOLS_UI.usName, applied)) }, `Tick "applied in" on the release checklist (${applied.join(', ') || 'none'})`)),
        ];
      }),
      h('h3', {}, 'Back up before a clone'),
      h('p', { class: 'muted' }, 'Downloads every change in each of your in-progress update sets as XML, through that environment\'s signed-in tab. Restore with Import XML after the clone.'),
      h('div', { class: 'toolbar' }, envSelect(nonProd(), toolEnv(), (v) => { TOOLS_UI.env = v; }), h('button', { onclick: () => act(() => api.call('tools:usBackup', toolEnv())) }, 'Back up my in-progress update sets')),
    ];
  },
});
