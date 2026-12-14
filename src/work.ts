// "My work": active sc_task + incident assigned to me, with requirements and notes. Read-only.
import { SnClient, dv, rv } from './servicenow';

export interface Job {
  sysId: string;
  table: 'sc_task' | 'incident' | 'sc_req_item';
  number: string;
  shortDescription: string;
  description: string;
  state: string;
  priority: string;
  due: string; // raw UTC "YYYY-MM-DD HH:mm:ss"
  updatedOn: string;
  updatedBy: string;
  parent: string; // e.g. "RITM0098812 · Allowance request"
  people: string[]; // display names found on the record, for redaction
  vars: { label: string; value: string }[];
  notes: { by: string; on: string; type: string; text: string }[];
  attachments: string[];
}

const MINE = 'active=true^assigned_to=javascript:gs.getUserID()';

export async function fetchJobs(sn: SnClient, previous: Job[], notesPerJob = 10): Promise<Job[]> {
  const [tasks, incs, ritms] = await Promise.all([
    sn.table('sc_task', MINE + '^ORDERBYpriority', [
      'sys_id', 'number', 'short_description', 'description', 'state', 'priority', 'due_date', 'sys_updated_on', 'sys_updated_by',
      'request_item', 'request_item.number', 'request_item.cat_item', 'request_item.requested_for', 'opened_by',
    ]),
    sn.table('incident', MINE + '^ORDERBYpriority', [
      'sys_id', 'number', 'short_description', 'description', 'state', 'priority', 'due_date', 'sys_updated_on', 'sys_updated_by',
      'caller_id', 'category', 'cmdb_ci', 'impact', 'urgency',
    ]),
    // Requested items assigned straight to you (some teams work RITMs without catalog tasks).
    sn.table('sc_req_item', MINE + '^ORDERBYpriority', [
      'sys_id', 'number', 'short_description', 'description', 'state', 'priority', 'due_date', 'sys_updated_on', 'sys_updated_by',
      'cat_item', 'request', 'request.number', 'requested_for', 'opened_by',
    ]),
  ]);

  const prevById = new Map(previous.map((j) => [j.sysId, j]));
  const jobs: Job[] = [];
  const ritmOf = new Map<string, string>(); // job sys_id -> RITM sys_id

  for (const r of tasks) {
    const base = baseJob(r, 'sc_task');
    base.parent = [dv(r, 'request_item.number'), dv(r, 'request_item.cat_item')].filter(Boolean).join(' · ');
    base.people = [dv(r, 'request_item.requested_for'), dv(r, 'opened_by')].filter(Boolean);
    if (rv(r, 'request_item')) ritmOf.set(base.sysId, rv(r, 'request_item'));
    jobs.push(base);
  }
  for (const r of incs) {
    const base = baseJob(r, 'incident');
    base.parent = 'Caller: ' + dv(r, 'caller_id');
    base.people = [dv(r, 'caller_id')].filter(Boolean);
    base.vars = [
      { label: 'Category', value: dv(r, 'category') },
      { label: 'CI', value: dv(r, 'cmdb_ci') },
      { label: 'Impact', value: dv(r, 'impact') },
      { label: 'Urgency', value: dv(r, 'urgency') },
    ].filter((v) => v.value);
    jobs.push(base);
  }

  for (const r of ritms) {
    const base = baseJob(r, 'sc_req_item');
    base.parent = [dv(r, 'request.number'), dv(r, 'cat_item')].filter(Boolean).join(' · ');
    base.people = [dv(r, 'requested_for'), dv(r, 'opened_by')].filter(Boolean);
    ritmOf.set(base.sysId, base.sysId); // its own variables
    jobs.push(base);
  }

  // Unchanged since last sync: reuse details. Changed: fetch details for all of them in one go.
  const changed: Job[] = [];
  for (const j of jobs) {
    const prev = prevById.get(j.sysId);
    if (prev && prev.updatedOn === j.updatedOn) {
      if (j.table !== 'incident') j.vars = prev.vars;
      j.notes = prev.notes;
      j.attachments = prev.attachments;
    } else changed.push(j);
  }
  await fetchDetails(sn, changed, ritmOf, notesPerJob);
  return jobs;
}

function baseJob(r: Record<string, any>, table: Job['table']): Job {
  return {
    sysId: rv(r, 'sys_id'), table, number: dv(r, 'number'),
    shortDescription: dv(r, 'short_description'), description: dv(r, 'description'),
    state: dv(r, 'state'), priority: dv(r, 'priority'), due: rv(r, 'due_date'),
    updatedOn: rv(r, 'sys_updated_on'), updatedBy: rv(r, 'sys_updated_by'),
    parent: '', people: [], vars: [], notes: [], attachments: [],
  };
}

const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function fetchDetails(sn: SnClient, jobs: Job[], ritmOf: Map<string, string>, notesPerJob: number) {
  for (const batch of chunks(jobs, 40)) {
    const ids = batch.map((j) => j.sysId);
    const ritms = [...new Set(batch.map((j) => ritmOf.get(j.sysId)).filter(Boolean))] as string[];
    const [vars, notes, atts] = await Promise.all([
      ritms.length
        ? sn.table('sc_item_option_mtom', `request_itemIN${ritms.join(',')}^ORDERBYsc_item_option.order`, ['request_item', 'sc_item_option.item_option_new.question_text', 'sc_item_option.value'], 2000)
        : Promise.resolve([]),
      sn.table('sys_journal_field', `element_idIN${ids.join(',')}^ORDERBYDESCsys_created_on`, ['element_id', 'element', 'value', 'sys_created_on', 'sys_created_by'], 1000),
      sn.table('sys_attachment', `table_sys_idIN${ids.join(',')}`, ['table_sys_id', 'file_name'], 1000),
    ]);
    for (const j of batch) {
      const ritm = ritmOf.get(j.sysId);
      if (ritm) {
        // Reference variables come back as sys_ids; that's a known gap, shown as-is.
        j.vars = vars.filter((v) => rv(v, 'request_item') === ritm)
          .map((v) => ({ label: dv(v, 'sc_item_option.item_option_new.question_text'), value: dv(v, 'sc_item_option.value') }))
          .filter((v) => v.label && v.value);
      }
      j.notes = notes.filter((n) => rv(n, 'element_id') === j.sysId).slice(0, notesPerJob)
        .map((n) => ({ by: dv(n, 'sys_created_by'), on: dv(n, 'sys_created_on'), type: dv(n, 'element'), text: dv(n, 'value') }));
      j.attachments = atts.filter((a) => rv(a, 'table_sys_id') === j.sysId).map((a) => dv(a, 'file_name'));
    }
  }
}

export interface Change { job: Job; kind: 'new' | 'priority' | 'updated' }

/** What's worth a notification between two syncs. Updates by me don't count. */
export function diffJobs(prev: Job[], next: Job[], me: string): Change[] {
  if (prev.length === 0) return []; // first sync: no flood of notifications
  const byId = new Map(prev.map((j) => [j.sysId, j]));
  const out: Change[] = [];
  for (const j of next) {
    const p = byId.get(j.sysId);
    if (!p) out.push({ job: j, kind: 'new' });
    else if (p.priority !== j.priority) out.push({ job: j, kind: 'priority' });
    else if (p.updatedOn !== j.updatedOn && j.updatedBy.toLowerCase() !== me.toLowerCase()) out.push({ job: j, kind: 'updated' });
  }
  return out;
}

const QUEUE = 'active=true^assigned_toISEMPTY^assignment_group=javascript:getMyGroups()^ORDERBYpriority';

/** Unassigned tickets in my groups. Light: no variables or notes. */
export async function fetchQueue(sn: SnClient): Promise<Job[]> {
  const fields = ['sys_id', 'number', 'short_description', 'description', 'state', 'priority', 'due_date', 'sys_updated_on', 'sys_updated_by', 'assignment_group'];
  const [tasks, incs, ritms] = await Promise.all([sn.table('sc_task', QUEUE, fields, 50), sn.table('incident', QUEUE, fields, 50), sn.table('sc_req_item', QUEUE, fields, 50)]);
  return [
    ...tasks.map((r) => ({ ...baseJob(r, 'sc_task'), parent: 'Queue: ' + dv(r, 'assignment_group') })),
    ...incs.map((r) => ({ ...baseJob(r, 'incident'), parent: 'Queue: ' + dv(r, 'assignment_group') })),
    ...ritms.map((r) => ({ ...baseJob(r, 'sc_req_item'), parent: 'Queue: ' + dv(r, 'assignment_group') })),
  ];
}
