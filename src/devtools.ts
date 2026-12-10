// Dev tools that talk to an instance. Read-only except the ATF run. No Electron imports.
import { SnClient, AuthError, dv, rv } from './servicenow';

// ---------- what I changed ----------

export interface ChangeRow { name: string; type: string; target: string; action: string; updateSet: string; updatedOn: string }

export async function myChanges(sn: SnClient, me: string, days: number) {
  const rows = await sn.table('sys_update_xml',
    `sys_updated_by=${me}^sys_updated_on>=javascript:gs.daysAgoStart(${days})^ORDERBYDESCsys_updated_on`,
    ['name', 'type', 'target_name', 'action', 'update_set', 'sys_updated_on'], 500);
  const groups = new Map<string, ChangeRow[]>();
  for (const r of rows) {
    const set = dv(r, 'update_set') || '(none)';
    const row = { name: dv(r, 'name'), type: dv(r, 'type'), target: dv(r, 'target_name'), action: dv(r, 'action'), updateSet: set, updatedOn: rv(r, 'sys_updated_on') };
    groups.set(set, [...(groups.get(set) ?? []), row]);
  }
  return [...groups].map(([updateSet, items]) => ({ updateSet, isDefault: /^default\b/i.test(updateSet), items }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || b.items[0].updatedOn.localeCompare(a.items[0].updatedOn));
}

// ---------- log tail ----------

/**
 * Logs from the last few minutes. Uses ServiceNow's own relative time (gs.minutesAgoStart) because literal
 * datetimes in a query are read in the user's timezone, not UTC. Overlap between polls is removed by sys_id.
 */
export async function tailLogs(sn: SnClient, minutes: number, filter: string, seen: Set<string>) {
  const f = filter.replace(/\^/g, '').trim();
  const q = `sys_created_on>=javascript:gs.minutesAgoStart(${minutes})` + (f ? `^messageLIKE${f}^ORsourceLIKE${f}` : '') + '^ORDERBYsys_created_on';
  const rows = await sn.table('syslog', q, ['sys_id', 'level', 'source', 'message', 'sys_created_on'], 500);
  const fresh = rows.filter((r) => !seen.has(rv(r, 'sys_id')));
  for (const r of fresh) seen.add(rv(r, 'sys_id'));
  if (seen.size > 20_000) seen.clear();
  return fresh.map((r) => ({ level: dv(r, 'level'), source: dv(r, 'source'), message: dv(r, 'message'), at: rv(r, 'sys_created_on') }));
}

// ---------- slow transactions ----------

export async function slowTransactions(sn: SnClient, me: string, hours: number, minMs: number) {
  const rows = await sn.table('syslog_transaction',
    `sys_created_by=${me}^sys_created_on>=javascript:gs.hoursAgoStart(${hours})^response_time>${minMs}^ORDERBYDESCresponse_time`,
    ['url', 'response_time', 'sql_time', 'sql_count', 'business_rule_time', 'client_response_time', 'type', 'sys_created_on'], 100);
  return rows.map((r) => ({
    url: dv(r, 'url'), ms: Number(rv(r, 'response_time')) || 0, sqlMs: Number(rv(r, 'sql_time')) || 0, sqlCount: Number(rv(r, 'sql_count')) || 0,
    brMs: Number(rv(r, 'business_rule_time')) || 0, type: dv(r, 'type'), at: rv(r, 'sys_created_on'),
  }));
}

// ---------- update sets: pre-flight + release notes ----------

export async function myUpdateSets(sn: SnClient, me: string) {
  const rows = await sn.table('sys_update_set', `state=in progress^sys_created_by=${me}^ORDERBYDESCsys_updated_on`, ['sys_id', 'name', 'application', 'sys_updated_on'], 100);
  return rows.map((r) => ({ sysId: rv(r, 'sys_id'), name: dv(r, 'name'), app: dv(r, 'application') }));
}

async function setEntries(sn: SnClient, setId: string) {
  const rows = await sn.table('sys_update_xml', `update_set=${setId}^ORDERBYsys_updated_on`, ['name', 'type', 'target_name', 'action', 'sys_updated_on'], 1000);
  return rows.map((r) => ({ name: dv(r, 'name'), type: dv(r, 'type'), target: dv(r, 'target_name'), action: dv(r, 'action'), updatedOn: rv(r, 'sys_updated_on') }));
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

export async function preflight(sn: SnClient, setId: string, me: string) {
  const entries = await setEntries(sn, setId);
  const collisions: { target: string; type: string; by: string; set: string; at: string }[] = [];
  // Someone else changed the same record in another update set after I first touched it.
  // Dates are compared here on raw UTC values, not in the query (query datetimes use the user's timezone).
  for (const chunk of chunks(entries, 50)) {
    const first = chunk.reduce((m, e) => (e.updatedOn < m ? e.updatedOn : m), chunk[0].updatedOn);
    const rows = await sn.table('sys_update_xml',
      `nameIN${chunk.map((e) => e.name).join(',')}^update_set!=${setId}^sys_updated_by!=${me}^ORDERBYDESCsys_updated_on`,
      ['name', 'type', 'target_name', 'update_set', 'sys_updated_by', 'sys_updated_on'], 500, 'all');
    for (const r of rows) {
      if (rv(r, 'sys_updated_on') <= first) continue;
      collisions.push({ target: dv(r, 'target_name'), type: dv(r, 'type'), by: dv(r, 'sys_updated_by'), set: dv(r, 'update_set'), at: rv(r, 'sys_updated_on') });
    }
  }
  const inDefault = await sn.table('sys_update_xml',
    `update_set.name=Default^sys_updated_by=${me}^sys_updated_on>=javascript:gs.daysAgoStart(30)^ORDERBYDESCsys_updated_on`,
    ['type', 'target_name', 'sys_updated_on'], 200);
  return {
    count: entries.length,
    collisions,
    inDefault: inDefault.map((r) => ({ type: dv(r, 'type'), target: dv(r, 'target_name'), at: rv(r, 'sys_updated_on') })),
  };
}

export async function releaseNotesPrompt(sn: SnClient, setId: string, setName: string) {
  const entries = await setEntries(sn, setId);
  const lines = [...new Set(entries.map((e) => `- ${e.type}: ${e.target}${e.action === 'DELETE' ? ' (deleted)' : ''}`))];
  return [
    `Draft short, plain-English release notes for business users from this ServiceNow update set ("${setName}", ${entries.length} changes).`,
    'Group related changes, explain what users will notice, and list anything that needs testing. Skip purely technical entries unless they change behaviour.',
    '',
    ...lines,
  ].join('\n');
}

// ---------- ATF (CICD API) ----------

export async function runAtfSuite(sn: SnClient, suite: string, onProgress: (pct: number, status: string) => void, pollMs = 5000) {
  const param = /^[0-9a-f]{32}$/.test(suite) ? 'test_suite_sys_id' : 'test_suite_name';
  const start = await sn.json('POST', `/api/sn_cicd/testsuite/run?${param}=${encodeURIComponent(suite)}`);
  const progressId = start.result?.links?.progress?.id;
  if (!progressId) throw new Error('No progress id returned. Is the CICD API plugin active, and do you have sn_cicd.sys_ci_automation?');
  for (let i = 0, end = Date.now() + 30 * 60_000; Date.now() < end; i++) {
    const p = (await sn.json('GET', `/api/sn_cicd/progress/${progressId}`)).result;
    onProgress(Number(p.percent_complete ?? 0), p.status_label ?? '');
    if (['2', '3', '4'].includes(String(p.status))) {
      const resultsId = p.links?.results?.id;
      const res = resultsId ? (await sn.json('GET', `/api/sn_cicd/testsuite/results/${resultsId}`)).result : {};
      return {
        status: p.status_label as string,
        passed: Number(res.rolledup_test_success_count ?? 0),
        failed: Number(res.rolledup_test_failure_count ?? 0) + Number(res.rolledup_test_error_count ?? 0),
        skipped: Number(res.rolledup_test_skip_count ?? 0),
        url: resultsId ? `/sys_atf_test_suite_result.do?sys_id=${resultsId}` : null,
      };
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error('ATF run timed out after 30 minutes');
}

// ---------- compare a record across envs ----------

export const COMPARE_FIELDS: Record<string, string[]> = {
  sys_script_include: ['script', 'api_name', 'client_callable', 'active'],
  sys_script: ['script', 'condition', 'when', 'order', 'active', 'filter_condition'],
  sys_script_client: ['script', 'type', 'field_name', 'active'],
  catalog_script_client: ['script', 'type', 'active'],
  sys_ui_action: ['script', 'condition', 'action_name', 'active'],
  sys_ui_policy: ['conditions', 'script_true', 'script_false', 'active'],
  sp_widget: ['template', 'css', 'script', 'client_script', 'link', 'option_schema'],
  sys_ws_operation: ['operation_script', 'http_method', 'relative_path'],
};

export async function fetchForCompare(sn: SnClient, table: string, name: string) {
  const fields = COMPARE_FIELDS[table];
  if (!fields) throw new Error(`Compare doesn't know ${table}`);
  const key = table === 'sp_widget' ? 'id' : 'name';
  const rows = await sn.table(table, `${key}=${name}`, ['sys_id', 'sys_updated_on', 'sys_updated_by', ...fields], 2, 'false');
  if (rows.length === 0) return null;
  if (rows.length > 1) throw new Error(`More than one ${table} called "${name}"`);
  const r = rows[0];
  return { sysId: rv(r, 'sys_id'), updatedOn: rv(r, 'sys_updated_on'), updatedBy: rv(r, 'sys_updated_by'), fields: Object.fromEntries(fields.map((f) => [f, rv(r, f)])) };
}

/** Line diff (LCS). Returns rows of [' ' | '-' | '+', text]. Big inputs fall back to a plain before/after. */
export function diffLines(a: string, b: string): [string, string][] {
  const x = a.split('\n'), y = b.split('\n');
  if (x.length * y.length > 4_000_000) return [...x.map((l) => ['-', l] as [string, string]), ...y.map((l) => ['+', l] as [string, string])];
  const n = x.length, m = y.length;
  const L: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: [string, string][] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push([' ', x[i]]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', x[i++]]);
    else out.push(['+', y[j++]]);
  }
  while (i < n) out.push(['-', x[i++]]);
  while (j < m) out.push(['+', y[j++]]);
  return out;
}

// ---------- find a record by sys_id ----------

/** sys_metadata covers configuration records (scripts, widgets…), task covers tickets. */
export async function findSysId(sn: SnClient, sysId: string): Promise<{ table: string; label: string } | null> {
  for (const [table, nameField] of [['sys_metadata', 'sys_name'], ['task', 'number'], ['sys_user', 'name']] as const) {
    const rows = await sn.table(table, `sys_id=${sysId}`, ['sys_class_name', nameField], 1);
    if (rows.length) return { table: rv(rows[0], 'sys_class_name') || table, label: dv(rows[0], nameField) };
  }
  return null;
}

// ---------- self-test ----------

export interface Check { name: string; ok: boolean | null; detail: string } // null = not applicable / warning

/** Read-only checks of what the app needs from one instance. */
export async function selfTest(sn: SnClient, me: string, opts: { isWorkEnv: boolean; prod: boolean }): Promise<Check[]> {
  const out: Check[] = [];
  const check = async (name: string, fn: () => Promise<string>, warnOnly = false) => {
    try { out.push({ name, ok: true, detail: await fn() }); } catch (e) {
      if (e instanceof AuthError) throw e;
      out.push({ name, ok: warnOnly ? null : false, detail: (e as Error).message });
    }
  };
  let userSysId = '';
  await check('REST login', async () => {
    const rows = await sn.table('sys_user', `user_name=${me}`, ['sys_id', 'name'], 1);
    if (!rows.length) throw new Error(`Logged in, but no sys_user with user_name "${me}"`);
    userSysId = rv(rows[0], 'sys_id');
    return `Logged in as ${dv(rows[0], 'name')}`;
  });
  if (!userSysId) return out;
  const readable = async (table: string) => { await sn.table(table, '', ['sys_id'], 1); return 'Readable'; };
  if (opts.isWorkEnv) {
    await check('Read sc_task', () => readable('sc_task'));
    await check('Read incident', () => readable('incident'));
    await check('Read catalog variables', () => readable('sc_item_option_mtom'));
    await check('Read journal (notes)', () => readable('sys_journal_field'));
  }
  if (!opts.prod) {
    await check('Read update sets (sys_update_xml)', () => readable('sys_update_xml'), true);
    await check('Read system log (syslog)', () => readable('syslog'), true);
    await check('Read transactions (syslog_transaction)', () => readable('syslog_transaction'), true);
    await check('Read script includes', () => readable('sys_script_include'), true);
    await check('Code search API', async () => {
      await sn.json('GET', '/api/sn_codesearch/code_search/search?term=gs.info&limit=1&search_all_scopes=true&search_group=' + encodeURIComponent('sn_devstudio.Studio Search Group'));
      return 'Available: searches use the index';
    }, true);
  }
  await check('Roles', async () => {
    const rows = await sn.table('sys_user_has_role', `user=${userSysId}^state=active`, ['role.name'], 500);
    const roles = new Set(rows.map((r) => dv(r, 'role.name')));
    const want = ['admin', 'sn_cicd.sys_ci_automation'].filter((r) => !opts.prod || r === 'admin');
    return want.map((r) => `${r}: ${roles.has(r) ? 'yes' : 'no'}`).join(' · ') + (roles.has('sn_cicd.sys_ci_automation') || opts.prod ? '' : ' (ATF runner needs sn_cicd.sys_ci_automation)');
  }, true);
  return out;
}
