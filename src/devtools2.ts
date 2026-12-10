// More dev tools: catalog inspector, "what runs on save", widget usage, record history, ACLs, update set tracker,
// email/event tracer, property compare, script review. All read-only. No Electron imports.
import { SnClient, AuthError, dv, rv, Row } from './servicenow';

const isId = (s: string) => /^[0-9a-f]{32}$/i.test(s.trim());
const q = (s: string) => s.replace(/\^/g, '').trim();
/** Optional extras: a missing plugin or table shouldn't sink the whole tool. */
async function maybe<T>(p: Promise<T>, fallback: T, notes: string[], what: string): Promise<T> {
  try { return await p; } catch (e) {
    if (e instanceof AuthError) throw e;
    notes.push(`${what}: ${(e as Error).message.split(':')[0]}`);
    return fallback;
  }
}

// ---------- table hierarchy ----------

/** incident → [incident, task]: rules on parent tables run too. */
export async function tableChain(sn: SnClient, table: string): Promise<string[]> {
  const chain = [table];
  for (let i = 0; i < 8; i++) {
    const rows = await sn.table('sys_db_object', `name=${chain[chain.length - 1]}`, ['super_class.name'], 1);
    const parent = rows.length ? rv(rows[0], 'super_class.name') : '';
    if (!parent || chain.includes(parent)) break;
    chain.push(parent);
  }
  return chain;
}

// ---------- 1. catalog item inspector ----------

export async function inspectCatalogItem(sn: SnClient, nameOrId: string) {
  const key = q(nameOrId);
  const items = await sn.table('sc_cat_item', isId(key) ? `sys_id=${key}` : `name=${key}^ORsys_name=${key}`,
    ['sys_id', 'name', 'sys_class_name', 'short_description', 'active', 'category', 'workflow', 'flow_designer_flow', 'sc_catalogs'], 5);
  if (!items.length) return null;
  const it = items[0];
  const id = rv(it, 'sys_id');
  const notes: string[] = [];
  const sets = await maybe(sn.table('io_set_item', `sc_cat_item=${id}^ORDERBYorder`, ['variable_set', 'variable_set.type', 'order'], 100), [] as Row[], notes, 'Variable sets');
  const setIds = sets.map((s) => rv(s, 'variable_set')).filter(Boolean);
  const varFields = ['sys_id', 'name', 'question_text', 'type', 'mandatory', 'order', 'reference', 'default_value', 'active', 'variable_set', 'cat_item'];
  const [vars, policies, scripts] = await Promise.all([
    sn.table('item_option_new', `cat_item=${id}${setIds.length ? `^ORvariable_setIN${setIds.join(',')}` : ''}^ORDERBYorder`, varFields, 500),
    maybe(sn.table('catalog_ui_policy', `catalog_item=${id}${setIds.length ? `^ORvariable_setIN${setIds.join(',')}` : ''}^ORDERBYorder`, ['short_description', 'active', 'order', 'catalog_conditions', 'applies_catalog', 'applies_req_item', 'applies_sc_task', 'variable_set'], 200), [] as Row[], notes, 'UI policies'),
    maybe(sn.table('catalog_script_client', `cat_item=${id}${setIds.length ? `^ORvariable_setIN${setIds.join(',')}` : ''}`, ['sys_id', 'name', 'type', 'active', 'cat_variable', 'ui_type', 'variable_set', 'applies_catalog', 'applies_req_item', 'applies_sc_task'], 200), [] as Row[], notes, 'Client scripts'),
  ]);
  const setName = (r: Row) => dv(r, 'variable_set');
  return {
    item: { sysId: id, name: dv(it, 'name'), kind: dv(it, 'sys_class_name'), description: dv(it, 'short_description'), active: rv(it, 'active') === 'true', category: dv(it, 'category'), workflow: dv(it, 'workflow'), flow: dv(it, 'flow_designer_flow') },
    sets: sets.map((s) => ({ name: dv(s, 'variable_set'), type: dv(s, 'variable_set.type') })),
    variables: [...vars].sort((a, b) => (Number(rv(a, 'order')) || 0) - (Number(rv(b, 'order')) || 0)).map((v) => ({ name: dv(v, 'name'), question: dv(v, 'question_text'), type: dv(v, 'type'), mandatory: rv(v, 'mandatory') === 'true', order: Number(rv(v, 'order')) || 0, reference: dv(v, 'reference'), default: dv(v, 'default_value'), active: rv(v, 'active') !== 'false', set: setName(v) })),
    policies: policies.map((p) => ({ name: dv(p, 'short_description'), active: rv(p, 'active') === 'true', order: dv(p, 'order'), conditions: dv(p, 'catalog_conditions'), set: setName(p), appliesOn: ['catalog', 'req_item', 'sc_task'].filter((k) => rv(p, `applies_${k === 'catalog' ? 'catalog' : k}`) === 'true') })),
    scripts: scripts.map((c) => ({ sysId: rv(c, 'sys_id'), name: dv(c, 'name'), type: dv(c, 'type'), field: dv(c, 'cat_variable'), active: rv(c, 'active') === 'true', ui: dv(c, 'ui_type'), set: setName(c) })),
    notes,
  };
}

export type CatalogInspection = NonNullable<Awaited<ReturnType<typeof inspectCatalogItem>>>;

export function catalogMarkdown(c: CatalogInspection): string {
  const yes = (b: boolean) => (b ? 'Yes' : '');
  const lines = [
    `# ${c.item.name}`,
    '',
    `${c.item.kind}${c.item.category ? ` · ${c.item.category}` : ''}${c.item.active ? '' : ' · INACTIVE'}`,
    c.item.description ? `\n${c.item.description}` : '',
    c.item.flow || c.item.workflow ? `\nFulfilment: ${c.item.flow ? `flow "${c.item.flow}"` : `workflow "${c.item.workflow}"`}` : '',
    c.sets.length ? `\nVariable sets: ${c.sets.map((s) => `${s.name}${/multi/i.test(s.type) ? ' (multi-row)' : ''}`).join(', ')}` : '',
    '',
    '## Variables',
    '',
    '| Order | Question | Name | Type | Mandatory | Set |',
    '|---|---|---|---|---|---|',
    ...c.variables.map((v) => `| ${v.order} | ${v.question || '(none)'} | ${v.name} | ${v.type}${v.reference ? ` → ${v.reference}` : ''} | ${yes(v.mandatory)} | ${v.set} |`),
    '',
    '## Catalog UI policies',
    '',
    ...(c.policies.length ? c.policies.map((p) => `- ${p.name}${p.active ? '' : ' (inactive)'}${p.conditions ? ` — when ${p.conditions}` : ''}${p.set ? ` [${p.set}]` : ''}`) : ['None']),
    '',
    '## Catalog client scripts',
    '',
    ...(c.scripts.length ? c.scripts.map((s) => `- ${s.name}: ${s.type}${s.field ? ` on ${s.field}` : ''}${s.active ? '' : ' (inactive)'}${s.set ? ` [${s.set}]` : ''}`) : ['None']),
  ];
  return lines.filter((l) => l !== null).join('\n').replace(/\n{3,}/g, '\n\n');
}

// ---------- 2. what runs when I save? ----------

const WHEN_ORDER = ['before', 'after', 'async', 'async_always', 'display', ''];

export async function executionMap(sn: SnClient, table: string) {
  const t = q(table);
  const chain = await tableChain(sn, t);
  const inChain = `IN${chain.join(',')}`;
  const notes: string[] = [];
  const [brs, clients, policies, dataPolicies, flows, workflows] = await Promise.all([
    sn.table('sys_script', `collection${inChain}^active=true^ORDERBYorder`, ['sys_id', 'name', 'collection', 'when', 'order', 'action_insert', 'action_update', 'action_delete', 'action_query', 'filter_condition', 'condition', 'advanced'], 500),
    maybe(sn.table('sys_script_client', `table${inChain}^active=true`, ['sys_id', 'name', 'table', 'type', 'field_name', 'ui_type'], 500), [] as Row[], notes, 'Client scripts'),
    maybe(sn.table('sys_ui_policy', `table${inChain}^active=true^ORDERBYorder`, ['short_description', 'table', 'order', 'on_load', 'run_scripts', 'conditions', 'global'], 500), [] as Row[], notes, 'UI policies'),
    maybe(sn.table('sys_data_policy2', `model_table${inChain}^active=true`, ['short_description', 'model_table', 'conditions', 'enforce_ui'], 200), [] as Row[], notes, 'Data policies'),
    maybe(sn.table('sys_flow_record_trigger', `table${inChain}`, ['table', 'condition', 'trigger_type', 'remote_trigger_id'], 200), [] as Row[], notes, 'Flow triggers'),
    maybe(sn.table('wf_workflow_version', `table${inChain}^published=true^active=true`, ['name', 'table', 'condition', 'run_multiple'], 200), [] as Row[], notes, 'Workflows'),
  ]);
  const ops = (r: Row) => ['insert', 'update', 'delete', 'query'].filter((o) => rv(r, `action_${o}`) === 'true');
  const server = brs.map((r) => ({ sysId: rv(r, 'sys_id'), name: dv(r, 'name'), table: rv(r, 'collection'), when: rv(r, 'when'), order: Number(rv(r, 'order')) || 0, ops: ops(r), condition: dv(r, 'filter_condition') || dv(r, 'condition') }))
    .sort((a, b) => WHEN_ORDER.indexOf(a.when) - WHEN_ORDER.indexOf(b.when) || a.order - b.order);
  const typeOrder = ['onLoad', 'onChange', 'onCellEdit', 'onSubmit'];
  return {
    chain,
    client: clients.map((r) => ({ sysId: rv(r, 'sys_id'), name: dv(r, 'name'), table: rv(r, 'table'), type: rv(r, 'type'), field: dv(r, 'field_name'), ui: dv(r, 'ui_type') }))
      .sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type)),
    policies: policies.map((r) => ({ name: dv(r, 'short_description'), table: rv(r, 'table'), order: Number(rv(r, 'order')) || 0, onLoad: rv(r, 'on_load') === 'true', scripts: rv(r, 'run_scripts') === 'true', conditions: dv(r, 'conditions') })),
    dataPolicies: dataPolicies.map((r) => ({ name: dv(r, 'short_description'), table: rv(r, 'model_table'), conditions: dv(r, 'conditions') })),
    server,
    flows: flows.map((r) => ({ table: rv(r, 'table'), trigger: dv(r, 'trigger_type'), condition: dv(r, 'condition'), flow: dv(r, 'remote_trigger_id') })),
    workflows: workflows.map((r) => ({ name: dv(r, 'name'), table: rv(r, 'table'), condition: dv(r, 'condition') })),
    notes,
  };
}

// ---------- 3. widget usage ----------

export async function widgetUsage(sn: SnClient, idOrName: string) {
  const k = q(idOrName);
  const ws = await sn.table('sp_widget', isId(k) ? `sys_id=${k}` : `id=${k}^ORname=${k}`, ['sys_id', 'name', 'id', 'sys_updated_on', 'sys_updated_by'], 2);
  if (!ws.length) return null;
  const w = ws[0];
  const wid = rv(w, 'sys_id');
  const wId = dv(w, 'id');
  const notes: string[] = [];
  const [instances, embedded, deps, providers] = await Promise.all([
    sn.table('sp_instance', `sp_widget=${wid}`, ['sys_id', 'title', 'sp_column.sp_row.sp_container.sp_page', 'sp_column.sp_row.sp_container.sp_page.id', 'sp_column.sp_row.sp_container.sp_page.title'], 500),
    wId ? maybe(sn.table('sp_widget', `sys_id!=${wid}^templateLIKE${wId}^ORscriptLIKE${wId}^ORclient_scriptLIKE${wId}`, ['sys_id', 'name', 'id'], 100), [] as Row[], notes, 'Embedding widgets') : Promise.resolve([] as Row[]),
    maybe(sn.table('m2m_sp_widget_dependency', `sp_widget=${wid}`, ['sp_dependency'], 100), [] as Row[], notes, 'Dependencies'),
    maybe(sn.table('m2m_sp_ng_pro_sp_widget', `sp_widget=${wid}`, ['sp_angular_provider'], 100), [] as Row[], notes, 'Angular providers'),
  ]);
  const pages = new Map<string, { id: string; title: string; instances: number }>();
  for (const i of instances) {
    const pid = dv(i, 'sp_column.sp_row.sp_container.sp_page.id') || '(no page)';
    const p = pages.get(pid) ?? { id: pid, title: dv(i, 'sp_column.sp_row.sp_container.sp_page.title'), instances: 0 };
    p.instances++;
    pages.set(pid, p);
  }
  return {
    widget: { sysId: wid, name: dv(w, 'name'), id: wId, updated: rv(w, 'sys_updated_on'), by: dv(w, 'sys_updated_by') },
    pages: [...pages.values()].sort((a, b) => a.id.localeCompare(b.id)),
    instanceCount: instances.length,
    embeddedIn: embedded.map((e) => ({ name: dv(e, 'name'), id: dv(e, 'id'), sysId: rv(e, 'sys_id') })),
    dependencies: deps.map((d) => dv(d, 'sp_dependency')),
    providers: providers.map((p) => dv(p, 'sp_angular_provider')),
    notes,
  };
}

// ---------- 4. encoded query: count + sample ----------

export async function runQuery(sn: SnClient, table: string, query: string) {
  const t = table.replace(/[^a-zA-Z0-9_]/g, '');
  const stats = await sn.json('GET', `/api/now/stats/${t}?sysparm_count=true&sysparm_query=${encodeURIComponent(query)}`);
  const count = Number(stats?.result?.stats?.count ?? 0);
  const rows = await sn.table(t, query, ['sys_id', 'number', 'name', 'short_description', 'sys_updated_on'], 10);
  return { count, sample: rows.map((r) => ({ sysId: rv(r, 'sys_id'), label: dv(r, 'number') || dv(r, 'name') || rv(r, 'sys_id'), detail: dv(r, 'short_description'), updated: rv(r, 'sys_updated_on') })) };
}

// ---------- 5. record history ----------

export async function recordHistory(sn: SnClient, table: string, key: string) {
  const t = table.replace(/[^a-zA-Z0-9_]/g, '');
  let sysId = q(key);
  if (!isId(sysId)) {
    const r = await sn.table(t, `number=${sysId}^ORname=${sysId}`, ['sys_id'], 1);
    if (!r.length) return null;
    sysId = rv(r[0], 'sys_id');
  }
  const rows = await sn.table('sys_audit', `tablename=${t}^documentkey=${sysId}^ORDERBYDESCsys_created_on`, ['fieldname', 'oldvalue', 'newvalue', 'user', 'sys_created_on', 'reason'], 300);
  return { sysId, changes: rows.map((r) => ({ field: dv(r, 'fieldname'), from: dv(r, 'oldvalue'), to: dv(r, 'newvalue'), by: dv(r, 'user'), at: rv(r, 'sys_created_on'), reason: dv(r, 'reason') })) };
}

// ---------- 6. ACLs ----------

export async function aclView(sn: SnClient, table: string, field: string, userName: string) {
  const t = q(table);
  const chain = await tableChain(sn, t);
  const names = chain.flatMap((x) => (field ? [`${x}.${q(field)}`, `${x}.*`, x] : [x, `${x}.*`]));
  const acls = await sn.table('sys_security_acl', `nameIN${names.join(',')}^type=record`, ['sys_id', 'name', 'operation', 'active', 'admin_overrides', 'condition', 'advanced', 'script'], 500);
  const ids = acls.map((a) => rv(a, 'sys_id'));
  const roles = ids.length ? await sn.table('sys_security_acl_role', `sys_security_aclIN${ids.join(',')}`, ['sys_security_acl', 'sys_user_role.name'], 2000) : [];
  const rolesFor = (id: string) => roles.filter((r) => rv(r, 'sys_security_acl') === id).map((r) => dv(r, 'sys_user_role.name'));
  let userRoles: Set<string> | null = null;
  if (userName.trim()) {
    const u = await sn.table('sys_user', `user_name=${q(userName)}`, ['sys_id'], 1);
    if (!u.length) throw new Error(`No user "${userName}"`);
    const ur = await sn.table('sys_user_has_role', `user=${rv(u[0], 'sys_id')}^state=active`, ['role.name'], 1000);
    userRoles = new Set(ur.map((r) => dv(r, 'role.name')));
  }
  return {
    chain,
    userChecked: !!userRoles,
    acls: acls.map((a) => {
      const id = rv(a, 'sys_id');
      const need = rolesFor(id);
      const hasRole = userRoles ? (need.length === 0 || need.some((r) => userRoles!.has(r)) || (rv(a, 'admin_overrides') === 'true' && userRoles.has('admin'))) : null;
      return {
        sysId: id, name: dv(a, 'name'), operation: dv(a, 'operation'), active: rv(a, 'active') === 'true', roles: need,
        condition: dv(a, 'condition'), script: rv(a, 'advanced') === 'true' && !!rv(a, 'script').trim(), adminOverrides: rv(a, 'admin_overrides') === 'true', userHasRole: hasRole,
      };
    }).sort((a, b) => a.operation.localeCompare(b.operation) || b.name.length - a.name.length),
  };
}

// ---------- 7. update set tracker ----------

export async function updateSetStatus(sn: SnClient, name: string) {
  const n = q(name);
  const [local, remote] = await Promise.all([
    sn.table('sys_update_set', `name=${n}`, ['sys_id', 'state', 'sys_updated_on', 'application'], 5),
    sn.table('sys_remote_update_set', `name=${n}`, ['sys_id', 'state', 'sys_updated_on'], 5),
  ]);
  // A committed remote update set also leaves a local update set behind; report the furthest state.
  const r = remote.map((x) => rv(x, 'state'));
  const l = local.map((x) => rv(x, 'state'));
  const status = r.includes('committed') ? 'committed' : r.includes('previewed') ? 'previewed' : r.includes('loaded') ? 'loaded' : l.includes('complete') ? 'complete here' : l.includes('in progress') ? 'in progress here' : l.length ? l[0] : 'not found';
  return { status, local: local.map((x) => ({ sysId: rv(x, 'sys_id'), state: rv(x, 'state'), updated: rv(x, 'sys_updated_on') })), remote: remote.map((x) => ({ state: rv(x, 'state'), updated: rv(x, 'sys_updated_on') })) };
}

// ---------- 8. email and event tracer ----------

export async function emailTrace(sn: SnClient, table: string, key: string) {
  const t = table.replace(/[^a-zA-Z0-9_]/g, '');
  let sysId = q(key);
  if (!isId(sysId)) {
    const r = await sn.table(t, `number=${sysId}`, ['sys_id'], 1);
    if (!r.length) return null;
    sysId = rv(r[0], 'sys_id');
  }
  const chain = await tableChain(sn, t);
  const notes: string[] = [];
  const [events, emails, rules] = await Promise.all([
    sn.table('sysevent', `instance=${sysId}^ORDERBYDESCsys_created_on`, ['name', 'state', 'parm1', 'parm2', 'queue', 'processed', 'sys_created_on'], 100),
    sn.table('sys_email', `instance=${sysId}^ORDERBYDESCsys_created_on`, ['sys_id', 'subject', 'type', 'recipients', 'direct', 'error_string', 'sys_created_on'], 100),
    maybe(sn.table('sysevent_email_action', `collectionIN${chain.join(',')}^active=true`, ['name', 'collection', 'generation_type', 'event_name', 'action_insert', 'action_update', 'condition', 'recipient_fields', 'recipient_groups'], 200), [] as Row[], notes, 'Notifications'),
  ]);
  return {
    sysId,
    events: events.map((e) => ({ name: dv(e, 'name'), state: dv(e, 'state'), parm1: dv(e, 'parm1'), parm2: dv(e, 'parm2'), at: rv(e, 'sys_created_on'), processed: rv(e, 'processed') })),
    emails: emails.map((m) => ({ sysId: rv(m, 'sys_id'), subject: dv(m, 'subject'), type: dv(m, 'type'), to: dv(m, 'recipients') || dv(m, 'direct'), error: dv(m, 'error_string'), at: rv(m, 'sys_created_on') })),
    notifications: rules.map((n) => ({
      name: dv(n, 'name'), table: rv(n, 'collection'),
      trigger: rv(n, 'generation_type') === 'event' ? `event ${dv(n, 'event_name')}` : ['insert', 'update'].filter((o) => rv(n, `action_${o}`) === 'true').map((o) => `record ${o}d`).join(' or ') || 'record',
      condition: dv(n, 'condition'), recipients: [dv(n, 'recipient_fields'), dv(n, 'recipient_groups')].filter(Boolean).join('; '),
    })),
    notes,
  };
}

// ---------- 9. system properties ----------

export async function findProperties(sn: SnClient, term: string) {
  const t = q(term);
  if (t.length < 2) throw new Error('Type at least 2 characters');
  const rows = await sn.table('sys_properties', `nameLIKE${t}^ORdescriptionLIKE${t}^ORDERBYname`, ['name', 'value', 'type', 'description', 'private'], 300, 'false');
  // Passwords and private properties are never shown.
  return rows.map((r) => ({ name: rv(r, 'name'), value: rv(r, 'type') === 'password' || rv(r, 'type') === 'password2' || rv(r, 'private') === 'true' ? '(hidden)' : rv(r, 'value'), type: rv(r, 'type'), description: rv(r, 'description') }));
}

export function compareProperties(a: { name: string; value: string; description: string }[], b: { name: string; value: string }[]) {
  const bm = new Map(b.map((x) => [x.name, x.value]));
  const am = new Map(a.map((x) => [x.name, x.value]));
  const names = [...new Set([...am.keys(), ...bm.keys()])].sort();
  return names.map((n) => ({ name: n, a: am.has(n) ? am.get(n)! : null, b: bm.has(n) ? bm.get(n)! : null, same: am.get(n) === bm.get(n), description: a.find((x) => x.name === n)?.description ?? '' }));
}

// ---------- 10. script review with Claude ----------

const SCRIPT_FIELDS: Record<string, { field: string; label: string }[]> = {
  sys_script_include: [{ field: 'script', label: 'Script include' }],
  sys_script: [{ field: 'script', label: 'Business rule' }],
  sys_script_client: [{ field: 'script', label: 'Client script' }],
  catalog_script_client: [{ field: 'script', label: 'Catalog client script' }],
  sys_ui_action: [{ field: 'script', label: 'UI action' }],
  sys_ui_policy: [{ field: 'script_true', label: 'UI policy (if true)' }, { field: 'script_false', label: 'UI policy (if false)' }],
  sp_widget: [{ field: 'template', label: 'Widget HTML' }, { field: 'css', label: 'Widget CSS' }, { field: 'script', label: 'Widget server script' }, { field: 'client_script', label: 'Widget client script' }],
  sys_ws_operation: [{ field: 'operation_script', label: 'Scripted REST resource' }],
};

export async function reviewPrompt(sn: SnClient, table: string, sysId: string) {
  const fields = SCRIPT_FIELDS[table];
  if (!fields) throw new Error(`Review doesn't support ${table} yet`);
  const extra = table === 'sys_script' ? ['collection', 'when', 'order', 'filter_condition', 'action_insert', 'action_update'] : table === 'sys_script_client' || table === 'catalog_script_client' ? ['type', 'field_name', 'cat_variable'] : [];
  const rows = await sn.table(table, `sys_id=${sysId}`, ['name', 'id', ...fields.map((f) => f.field), ...extra], 1);
  if (!rows.length) throw new Error('Record not found');
  const r = rows[0];
  const name = dv(r, 'name') || dv(r, 'id');
  const context = extra.map((f) => (dv(r, f) ? `${f}: ${dv(r, f)}` : '')).filter(Boolean).join('\n');
  const code = fields.map((f) => (dv(r, f.field).trim() ? `### ${f.label}\n\`\`\`${f.field === 'css' ? 'css' : f.field === 'template' ? 'html' : 'javascript'}\n${dv(r, f.field)}\n\`\`\`` : '')).filter(Boolean).join('\n\n');
  return [
    `Task: review this ServiceNow ${fields[0].label.toLowerCase()} "${name}" instead of the usual ticket analysis.`,
    'Check: correctness and edge cases; performance (queries in loops, missing setLimit, getRowCount on big tables, client-side GlideRecord); security (ACL bypass, GlideRecord vs GlideRecordSecure, injection in encoded queries, XSS in templates); upgrade safety and best practice (no hard-coded sys_ids, use of gs.getProperty, scoped APIs); accessibility for portal markup.',
    'Give the most important issues first, each with a corrected snippet. Say clearly if it looks fine.',
    context ? `\nContext:\n${context}` : '',
    '',
    code,
  ].join('\n');
}
