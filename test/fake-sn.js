// A small fake ServiceNow (and fake Outlook/Teams/Claude pages) for the end-to-end test.
// Pages: /<env>/login.do, /prod (a form with gsftSubmit), /claude, /outlook, /teams. API: /api/now/table/*, /api/sn_codesearch, /api/sn_cicd.
const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');

const USERS = { 'stephen:devpass': 'stephen', 'stephen:prodpass': 'stephen' };
const v = (value, display) => ({ value, display_value: display ?? value });
const utc = (msFromNow = 0) => new Date(Date.now() + msFromNow).toISOString().slice(0, 19).replace('T', ' ');

const TASK = {
  sys_id: v('t1'), number: v('SCTASK0104821'), short_description: v('Add cost centre lookup to allowance form'),
  description: v('Requester Jane Citizen (jane.citizen@example.gov.au, 0412 345 678) wants the cost centre defaulted.'),
  state: v('2', 'Work in Progress'), priority: v('2', '2 - High'), due_date: v('2026-12-12 17:00:00'),
  sys_updated_on: v('2026-12-10 09:00:00'), sys_updated_by: v('analyst'), request_item: v('r1', 'RITM0098812'),
  'request_item.number': v('RITM0098812'), 'request_item.cat_item': v('c1', 'Allowance request'),
  'request_item.requested_for': v('u1', 'Jane Citizen'), opened_by: v('u2', 'Sam Analyst'),
};
const INCIDENT = () => ({
  sys_id: v('i1'), number: v('INC0231455'), short_description: v('Catalog item not visible to contractors'),
  description: v(''), state: v('2', 'In Progress'), priority: v('2', '2 - High'), due_date: v(utc(2 * 3600e3)),
  sys_updated_on: v('2026-12-10 08:00:00'), sys_updated_by: v('servicedesk'), caller_id: v('u3', 'Pat Caller'),
  category: v('software', 'Software'), cmdb_ci: v('ci1', 'Service Portal'), impact: v('2', '2 - Medium'), urgency: v('2', '2 - Medium'),
});
const RITM = {
  sys_id: v('r9'), number: v('RITM6253911'), short_description: v('OneGov Website Request - Existing item/s: approvals page'), description: v(''),
  state: v('2', 'Work in Progress'), priority: v('3', '3 - Moderate'), due_date: v(''), sys_updated_on: v('2026-12-10 06:00:00'), sys_updated_by: v('x'),
  cat_item: v('c9', 'OneGov Website Request'), request: v('q9', 'REQ0099001'), 'request.number': v('REQ0099001'), requested_for: v('u5', 'Alex Requester'), opened_by: v('u5', 'Alex Requester'),
};
const QUEUE = [{
  sys_id: v('q1'), number: v('SCTASK0200001'), short_description: v('Unassigned: update footer links'), description: v(''),
  state: v('1', 'Open'), priority: v('4', '4 - Low'), due_date: v(''), sys_updated_on: v('2026-12-10 07:00:00'), sys_updated_by: v('x'),
  assignment_group: v('g1', 'ServiceNow Dev'), request_item: v('r7', 'RITM0200001'),
}];

function table(name, q, auth, log) {
  const prod = auth === 'stephen:prodpass';
  const x = (nm, type, target, set, by, at) => ({ name: v(nm), type: v(type), target_name: v(target), action: v('INSERT_OR_UPDATE'), update_set: v(set, set), sys_updated_by: v(by), sys_updated_on: v(at) });
  switch (name) {
    case 'sc_task': return q.includes('assigned_toISEMPTY') ? QUEUE : [TASK];
    case 'sc_req_item':
      // The variables' display values, as the Table API gives them for sysparm_fields=variables.<name>.
      if (q.startsWith('sys_idIN')) return [
        { sys_id: v('r1'), 'variables.cost_centre': v('From HR profile'), 'variables.editable_by': v('hr_only', 'HR team only'), 'variables.approver': v('6816f79cc0a8016401c5a33be04be441', 'Jane Citizen'), 'variables.urgent': v('true', 'true') },
        { sys_id: v('r7'), 'variables.page': v('footer', 'Site footer') },
      ];
      return q.includes('assigned_toISEMPTY') ? [] : [RITM];
    case 'incident':
      if (q.startsWith('number=')) return [{ sys_id: v('i1') }];
      return q.includes('assigned_toISEMPTY') || log.dropIncident ? [] : [INCIDENT()];
    // Stored values; the form's display values come from sc_req_item's variables.<name> (below).
    case 'sc_item_option_mtom': return [
      { request_item: v('r1'), 'sc_item_option.item_option_new.question_text': v('Cost centre'), 'sc_item_option.item_option_new.name': v('cost_centre'), 'sc_item_option.value': v('From HR profile') },
      { request_item: v('r1'), 'sc_item_option.item_option_new.question_text': v('Editable by'), 'sc_item_option.item_option_new.name': v('editable_by'), 'sc_item_option.value': v('hr_only') },
      { request_item: v('r1'), 'sc_item_option.item_option_new.question_text': v('Approver'), 'sc_item_option.item_option_new.name': v('approver'), 'sc_item_option.value': v('6816f79cc0a8016401c5a33be04be441') },
      { request_item: v('r1'), 'sc_item_option.item_option_new.question_text': v('Urgent'), 'sc_item_option.item_option_new.name': v('urgent'), 'sc_item_option.value': v('true') },
      { request_item: v('r7'), 'sc_item_option.item_option_new.question_text': v('Page'), 'sc_item_option.item_option_new.name': v('page'), 'sc_item_option.value': v('footer') },
    ];
    case 'sc_multi_row_question_answer': return q.includes('r1') ? [
      { parent_id: v('r1'), row_index: v('a'), 'item_option_new.question_text': v('Name'), value: v('Sam Analyst'), 'variable_set.title': v('Testers') },
      { parent_id: v('r1'), row_index: v('a'), 'item_option_new.question_text': v('Environment'), value: v('TEST'), 'variable_set.title': v('Testers') },
      { parent_id: v('r1'), row_index: v('b'), 'item_option_new.question_text': v('Name'), value: v('Pat Caller'), 'variable_set.title': v('Testers') },
    ] : [];
    case 'task_sla': return q.includes('t1') ? [{ task: v('t1'), sla: v('s1', 'Resolution 4h'), planned_end_time: v(utc(20 * 60e3)), has_breached: v('false'), stage: v('in_progress', 'In progress') }] : [];
    case 'sys_user_preference': return [{ name: v('sys_update_set'), value: v(log.usDefault ? 'def1' : 'us1') }, { name: v('apps.current_app'), value: v('sc1') }];
    case 'sys_scope': return [{ name: v('Allowance HR'), scope: v('x_act_allowance') }];
    case 'clone_instance': return prod ? [{ 'target_instance.instance_name': v('dev'), 'target_instance.instance_url': v(''), state: v('3', 'Completed'), sys_updated_on: v(utc(-3 * 86400e3)) }] : [];
    case 'sys_journal_field': return [
      { element_id: v('t1'), element: v('work_notes'), value: v('Sam Analyst says: must not be free text.'), sys_created_on: v('2026-12-09 10:00:00'), sys_created_by: v('Sam Analyst') },
      { element_id: v('i1'), element: v('comments'), value: v('Contractors see an empty page.'), sys_created_on: v('2026-12-10 07:00:00'), sys_created_by: v('Pat Caller') },
    ];
    case 'sys_attachment': return [{ table_sys_id: v('t1'), file_name: v('requirements_v3.docx') }];
    case 'sys_update_set':
      if (q.startsWith('name=')) return prod ? [] : [{ sys_id: v('us1'), state: v('in progress'), sys_updated_on: v('2026-12-09 00:00:00'), application: v('global', 'Global') }];
      if (q === 'sys_id=def1') return [{ name: v('Default'), state: v('in progress') }];
      if (q === 'sys_id=us1') return [{ name: v('STRY0042 Allowance'), state: v('in progress') }];
      return [{ sys_id: v('us1'), name: v('STRY0042 Allowance'), application: v('global', 'Global'), sys_updated_on: v('2026-12-09 00:00:00') }];
    case 'sys_update_xml':
      if (q.startsWith('sys_updated_by=')) return [x('sys_script_include_si1', 'Script Include', 'AllowanceUtils', 'STRY0042 Allowance', 'stephen', '2026-12-10 01:00:00'), x('sys_script_br1', 'Business Rule', 'Set cost centre', 'Default', 'stephen', '2026-12-10 02:00:00')];
      if (q.startsWith('update_set=us1')) return [x('sys_script_include_si1', 'Script Include', 'AllowanceUtils', 'STRY0042 Allowance', 'stephen', '2026-12-08 01:00:00')];
      // One change after mine (a collision) and one before (not a collision).
      if (q.startsWith('nameIN')) return [x('sys_script_include_si1', 'Script Include', 'AllowanceUtils', 'STRY0050 Other', 'alex', '2026-12-09 03:00:00'), x('sys_script_include_si1', 'Script Include', 'AllowanceUtils', 'STRY0001 Old', 'kim', '2026-12-01 03:00:00')];
      if (q.startsWith('update_set.name=Default')) return [x('sys_script_br1', 'Business Rule', 'Set cost centre', 'Default', 'stephen', '2026-12-10 02:00:00')];
      return [];
    case 'syslog': return [
      { sys_id: v('l1'), level: v('0', 'Information'), source: v('AllowanceUtils'), message: v('getCostCentre called for u1'), sys_created_on: v(utc()) },
      { sys_id: v('l2'), level: v('2', 'Error'), source: v('Set cost centre'), message: v('Cost centre missing on profile'), sys_created_on: v(utc()) },
    ];
    case 'syslog_transaction': return [{ url: v('/sc_task.do?sys_id=t1'), response_time: v('6400'), sql_time: v('5100'), sql_count: v('412'), business_rule_time: v('900'), type: v('form'), sys_created_on: v(utc(-3600e3)) }];
    case 'sys_script_include':
      if (q.startsWith('name=')) {
        return [{ sys_id: v('si1'), sys_updated_on: v('2026-12-09 00:00:00'), sys_updated_by: v(prod ? 'alex' : 'stephen'), api_name: v('global.AllowanceUtils'), client_callable: v('false'), active: v('true'),
          script: v(prod ? 'var AllowanceUtils = Class.create();\nreturn "";' : 'var AllowanceUtils = Class.create();\nreturn gs.getUser().getCostCentre();\n// new line') }];
      }
      return [{ sys_id: v('si1'), name: v('AllowanceUtils'), script: v('var AllowanceUtils = Class.create();\nAllowanceUtils.prototype = {\n  getCostCentre: function(userId) {\n    return "";\n  }\n};') }];
    case 'sys_script':
      if (q.startsWith('collectionIN')) return [
        { sys_id: v('br2'), name: v('Task: set number'), collection: v('task'), when: v('before', 'before'), order: v('50'), action_insert: v('true'), action_update: v('false'), action_delete: v('false'), action_query: v('false'), filter_condition: v(''), condition: v(''), advanced: v('true') },
        { sys_id: v('br3'), name: v('Incident: notify caller'), collection: v('incident'), when: v('async', 'async'), order: v('100'), action_insert: v('false'), action_update: v('true'), action_delete: v('false'), action_query: v('false'), filter_condition: v('state=6'), condition: v(''), advanced: v('true') },
        { sys_id: v('br4'), name: v('Incident: validate'), collection: v('incident'), when: v('before', 'before'), order: v('100'), action_insert: v('true'), action_update: v('true'), action_delete: v('false'), action_query: v('false'), filter_condition: v(''), condition: v(''), advanced: v('true') },
      ];
      return [{ sys_id: v('br1'), name: v('Set cost centre'), script: v('current.u_cc = new AllowanceUtils().getCostCentre(current.requested_for);') }];
    case 'sys_metadata': return q === 'sys_id=0123456789abcdef0123456789abcdef' ? [{ sys_class_name: v('sys_script_include'), sys_name: v('AllowanceUtils') }] : [];
    case 'sys_user':
      if (q === 'user_name=itiluser') return [{ sys_id: v('u-itil'), name: v('Itil User') }];
      return q.startsWith('user_name=') ? [{ sys_id: v('me1'), name: v('Stephen Dev') }] : [];
    case 'sys_user_has_role': return q.startsWith('user=u-itil') ? [{ 'role.name': v('itil') }] : [{ 'role.name': v('admin') }];
    // ----- dev tools set 2 -----
    case 'sys_db_object': return q === 'name=incident' ? [{ 'super_class.name': v('task') }] : [{ 'super_class.name': v('') }];
    case 'sc_cat_item': return q.includes('Allowance request') || q.includes('c1') ? [{ sys_id: v('c1'), name: v('Allowance request'), sys_class_name: v('sc_cat_item', 'Catalog Item'), short_description: v('Request an allowance'), active: v('true'), category: v('cat', 'HR'), workflow: v(''), flow_designer_flow: v('f1', 'Allowance fulfilment'), sc_catalogs: v('') }] : [];
    case 'io_set_item': return [{ variable_set: v('vs1', 'Requester details'), 'variable_set.type': v('one_to_one', 'Single-Row') }, { variable_set: v('vs2', 'Cost lines'), 'variable_set.type': v('one_to_many', 'Multi-Row') }];
    case 'item_option_new': return [
      { sys_id: v('v1'), name: v('cost_centre'), question_text: v('Cost centre'), type: v('8', 'Reference'), mandatory: v('true'), order: v('100'), reference: v('cmn_cost_center', 'Cost Center'), default_value: v(''), active: v('true'), variable_set: v(''), cat_item: v('c1') },
      { sys_id: v('v2'), name: v('requested_for'), question_text: v('Requested for'), type: v('31', 'Requested For'), mandatory: v('true'), order: v('10'), reference: v(''), default_value: v(''), active: v('true'), variable_set: v('vs1', 'Requester details'), cat_item: v('') },
    ];
    case 'catalog_ui_policy': return [{ short_description: v('Hide cost centre for HR'), active: v('true'), order: v('100'), catalog_conditions: v('requested_for.department=HR'), applies_catalog: v('true'), applies_req_item: v('false'), applies_sc_task: v('false'), variable_set: v('') }];
    case 'catalog_script_client': return [{ sys_id: v('cs1'), name: v('Default cost centre'), type: v('onLoad'), active: v('true'), cat_variable: v(''), ui_type: v('All'), variable_set: v('') }];
    case 'sys_script_client': return [{ sys_id: v('cl1'), name: v('Set priority hint'), table: v(q.includes('incident') ? 'incident' : 'task'), type: v('onChange'), field_name: v('impact', 'Impact'), ui_type: v('Desktop') }];
    case 'sys_ui_policy': return [{ short_description: v('Make CI mandatory'), table: v('incident'), order: v('100'), on_load: v('true'), run_scripts: v('false'), conditions: v('state=2'), global: v('true') }];
    case 'sys_data_policy2': return [];
    case 'sys_flow_record_trigger': return [];
    case 'wf_workflow_version': return [];
    case 'sp_widget':
      if (q.startsWith('sys_id!=')) return [{ sys_id: v('w2'), name: v('Allowance dashboard'), id: v('allowance-dash') }];
      return [{ sys_id: v('w1'), name: v('Allowance form'), id: v('allowance-form'), sys_updated_on: v('2026-12-09 00:00:00'), sys_updated_by: v('stephen'),
        template: v('<div class="allowance">{{c.data.costCentre}}</div>'), css: v('.allowance { color: red }'), script: v('data.costCentre = "";'), client_script: v('api.controller = function() {};') }];
    case 'sp_instance': return [
      { sys_id: v('i1'), title: v(''), 'sp_column.sp_row.sp_container.sp_page': v('p1'), 'sp_column.sp_row.sp_container.sp_page.id': v('allowance'), 'sp_column.sp_row.sp_container.sp_page.title': v('Allowance') },
      { sys_id: v('i2'), title: v(''), 'sp_column.sp_row.sp_container.sp_page': v('p1'), 'sp_column.sp_row.sp_container.sp_page.id': v('allowance'), 'sp_column.sp_row.sp_container.sp_page.title': v('Allowance') },
      { sys_id: v('i3'), title: v(''), 'sp_column.sp_row.sp_container.sp_page': v('p2'), 'sp_column.sp_row.sp_container.sp_page.id': v('index'), 'sp_column.sp_row.sp_container.sp_page.title': v('Home') },
    ];
    case 'm2m_sp_widget_dependency': return [{ sp_dependency: v('d1', 'Chart.js') }];
    case 'm2m_sp_ng_pro_sp_widget': return [];
    case 'sys_audit': return [{ fieldname: v('priority'), oldvalue: v('3'), newvalue: v('2'), user: v('analyst'), sys_created_on: v('2026-12-10 09:00:00'), reason: v('') }];
    case 'sys_security_acl': return [
      { sys_id: v('a1'), name: v('incident'), operation: v('read', 'read'), active: v('true'), admin_overrides: v('true'), condition: v(''), advanced: v('false'), script: v('') },
      { sys_id: v('a2'), name: v('task'), operation: v('write', 'write'), active: v('true'), admin_overrides: v('true'), condition: v('active=true'), advanced: v('true'), script: v('answer = true;') },
    ];
    case 'sys_security_acl_role': return [{ sys_security_acl: v('a1'), 'sys_user_role.name': v('itil') }, { sys_security_acl: v('a2'), 'sys_user_role.name': v('sn_incident_write') }];
    case 'sys_remote_update_set': return prod ? [{ sys_id: v('r1'), state: v('committed'), sys_updated_on: v('2026-12-10 05:00:00') }] : [];
    case 'sysevent': return [{ name: v('incident.updated'), state: v('processed'), parm1: v(''), parm2: v(''), queue: v(''), processed: v('2026-12-10 09:00:01'), sys_created_on: v('2026-12-10 09:00:00') }];
    case 'sys_email': return [{ sys_id: v('e1'), subject: v('INC0231455 updated'), type: v('send-ignored'), recipients: v(''), direct: v(''), error_string: v('No recipients'), sys_created_on: v('2026-12-10 09:00:02') }];
    case 'sysevent_email_action': return [{ name: v('Incident updated'), collection: v('incident'), generation_type: v('engine'), event_name: v(''), action_insert: v('false'), action_update: v('true'), condition: v('active=true'), recipient_fields: v('caller_id'), recipient_groups: v('') }];
    case 'sys_properties': return [
      { name: v('x_allow.max_amount'), value: v(prod ? '500' : '1000'), type: v('integer'), description: v('Max allowance'), private: v('false') },
      { name: v('x_allow.api_key'), value: v('s3cret'), type: v('password2'), description: v('Key'), private: v('false') },
    ];
    default: return [];
  }
}

const page = (title, body, script = '') => `<!doctype html><html><head><title>${title}</title></head><body style="font:16px sans-serif;padding:32px">${body}<script>${script}</script></body></html>`;

function start(cb) {
  const log = { logins: [], api: [], unauthorised: 0, atfPolls: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, type, body, headers = {}) => { res.writeHead(code, { 'content-type': type, ...headers }); res.end(body); };
    const auth = Buffer.from((req.headers.authorization || '').replace('Basic ', ''), 'base64').toString();

    if (url.pathname.startsWith('/api/')) {
      if (!USERS[auth]) { log.unauthorised++; return send(401, 'application/json', '{"error":"no"}'); }
      if (url.pathname === '/api/sn_codesearch/code_search/search') {
        if (log.noCodeSearchApi) return send(404, 'application/json', '{}');
        return send(200, 'application/json', JSON.stringify({ result: [{ recordType: 'sys_script_include', tableLabel: 'Script Include', hits: [{ name: 'AllowanceUtils', sysId: 'si1', matches: [{ field: 'script', lineMatches: [{ line: 3, context: '  getCostCentre: function(userId) {' }] }] }] }] }));
      }
      if (url.pathname.startsWith('/api/sn_cicd/')) {
        if (req.method === 'POST' && url.pathname === '/api/sn_cicd/testsuite/run') { log.atfPolls = 0; return send(200, 'application/json', JSON.stringify({ result: { links: { progress: { id: 'p1' } } } })); }
        if (url.pathname === '/api/sn_cicd/progress/p1') {
          const done = ++log.atfPolls >= 2;
          return send(200, 'application/json', JSON.stringify({ result: done ? { status: '2', status_label: 'Successful', percent_complete: 100, links: { results: { id: 'res1' } } } : { status: '1', status_label: 'Running', percent_complete: 50 } }));
        }
        if (url.pathname === '/api/sn_cicd/testsuite/results/res1') return send(200, 'application/json', JSON.stringify({ result: { rolledup_test_success_count: 7, rolledup_test_failure_count: 1, rolledup_test_error_count: 0, rolledup_test_skip_count: 2 } }));
        return send(404, 'application/json', '{}');
      }
      if (url.pathname.startsWith('/api/now/stats/')) return send(200, 'application/json', JSON.stringify({ result: { stats: { count: '42' } } }));
      if (url.pathname.startsWith('/api/now/table/')) {
        const name = url.pathname.split('/').pop();
        const q = url.searchParams.get('sysparm_query') || '';
        log.api.push({ table: name, user: auth, query: q });
        let rows = table(name, q, auth, log);
        const like = !q.startsWith('name=') && q.match(/LIKE([^^]+)/);
        if (like && name !== 'syslog' && !q.startsWith('sys_id!=')) rows = rows.filter((r) => Object.values(r).some((f) => String(f.value).includes(like[1])));
        return send(200, 'application/json', JSON.stringify({ result: rows }));
      }
      return send(404, 'application/json', '{}');
    }

    if (url.pathname === '/test-drop-incident') { log.dropIncident = true; return send(200, 'text/plain', 'ok'); }
    // Single sign-on like a real gov instance: signed-out pages go to an identity provider. "strict" sends login.do there too.
    if (url.pathname === '/test-mfa') { log.mfaMode = url.searchParams.get('on') === '0' ? null : url.searchParams.get('on'); return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/test-sso') { log.ssoMode = url.searchParams.get('mode') === 'off' ? null : url.searchParams.get('mode'); return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/test-no-codesearch') { log.noCodeSearchApi = true; return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/claude') return send(200, 'text/html', page('Claude', '<div contenteditable="true" id="composer" style="border:1px solid #999;min-height:80px;padding:8px"></div>'));
    if (url.pathname === '/claude-redirect') return send(302, 'text/plain', '', { location: url.searchParams.get('to') });
    if (url.pathname === '/test-outlook-moved') { log.outlookMoved = url.searchParams.get('on') === '1'; return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/calendar/view/day' && log.outlookMoved && req.headers.host.startsWith('127.0.0.1')) {
      // Like outlook.office.com → outlook.cloud.microsoft: same calendar, new host.
      return send(302, 'text/plain', '', { location: `http://localhost:${req.headers.host.split(':')[1]}/calendar/view/day` });
    }
    if (url.pathname === '/calendar/view/day') {
      // Outlook-style accessibility labels, drawn a moment after load like the real thing.
      const t = (ms) => new Date(Date.now() + ms).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
      const d = new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
      const labels = [
        ...(log.calNow ? [`Stand-up, ${t(-5 * 60e3)} to ${t(10 * 60e3)}, ${d}, Microsoft Teams Meeting, Busy`] : []),
        `Sprint planning, ${t(3 * 60e3)} to ${t(33 * 60e3)}, ${d}, Microsoft Teams Meeting, Busy`,
        `Leave cover, all day, ${d}, Free`,
      ];
      // Clicking an event opens its details, with a Teams join link for online ones (like Outlook's reading pane).
      return send(200, 'text/html', page('Calendar', '<div id="cal"></div><div id="details"></div>', `setTimeout(() => { for (const l of ${JSON.stringify(labels)}) { const b = document.createElement('div'); b.setAttribute('role', 'button'); b.setAttribute('aria-label', l); b.textContent = l.split(',')[0];
        b.onclick = () => { window.openedEvent = l.split(',')[0]; document.getElementById('details').innerHTML = '<h2>' + window.openedEvent + '</h2>' + (/Teams/.test(l) ? '<a href="' + location.origin + '/l/meetup-join/' + encodeURIComponent(window.openedEvent) + '">Join</a>' : ''); };
        document.getElementById('cal').append(b); } }, 400);`));
    }
    if (url.pathname === '/cal.ics') {
      const z = (d) => d.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
      const start = new Date(Date.now() + 60 * 60e3); start.setSeconds(0, 0);
      const yesterday = new Date(start.getTime() - 86400e3);
      return send(200, 'text/calendar', ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:standup-1', `DTSTART:${z(yesterday)}`, `DTEND:${z(new Date(yesterday.getTime() + 15 * 60e3))}`, 'RRULE:FREQ=DAILY', 'SUMMARY:Daily standup', 'LOCATION:Microsoft Teams Meeting', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
    }
    // Like Microsoft's sign-in: one page whose email and password steps swap in place.
    if (url.pathname === '/test-ms') { log.msBad = url.searchParams.get('mode') === 'bad'; log.msAdfs = url.searchParams.get('mode') === 'adfs'; return send(200, 'text/plain', 'ok'); }
    // Like ADFS: user name filled from the hint, a fixed-position password box, and a span for a Sign in button.
    if (url.pathname === '/adfs/ls/') {
      return send(200, 'text/html', `<!doctype html><title>Sign In</title><form id="loginForm"><input id="userNameInput" name="UserName" value="${(url.searchParams.get('login_hint') || '').replace(/[^\w@.]/g, '')}"><div style="position:fixed;top:120px;left:20px"><input id="passwordInput" name="Password" type="password"></div><span id="submitButton" role="button" tabindex="0">Sign in</span><span id="errorText"></span></form>
        <script>document.getElementById('submitButton').onclick = async () => { const u = document.getElementById('userNameInput').value, p = document.getElementById('passwordInput').value;
          await fetch('/ms-attempt?u=' + encodeURIComponent(u) + '&p=' + encodeURIComponent(p)); if (u === 'stephen@act.example' && p === 'mspass') location.href = '/outlook?signedin=1'; else document.getElementById('errorText').textContent = 'Incorrect user ID or password.'; };</script>`);
    }
    if (url.pathname === '/ms-attempt') { log.msAttempts = (log.msAttempts || 0) + 1; log.msLast = url.searchParams.get('u') + '|' + url.searchParams.get('p'); return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/ms-log') return send(200, 'application/json', JSON.stringify({ msAttempts: log.msAttempts || 0, msLast: log.msLast || '' }));
    if (url.pathname === '/ms-login') {
      return send(200, 'text/html', `<!doctype html><title>Sign in to your account</title>
        <div id="email"><input name="loginfmt" type="email"></div>
        <div id="pw" style="display:none"><input name="passwd" type="password"><div id="passwordError" style="display:none">Your account or password is incorrect.</div></div>
        <input type="submit" id="idSIButton9" value="Next">
        <script>
          const bad = ${log.msBad ? 'true' : 'false'};
          document.getElementById('idSIButton9').onclick = async () => {
            const u = document.querySelector('[name=loginfmt]').value, p = document.querySelector('[name=passwd]').value;
            if (document.getElementById('pw').style.display === 'none') {
              if (u && ${log.msAdfs ? 'true' : 'false'}) { location.href = '/adfs/ls/?login_hint=' + encodeURIComponent(u); return; } // federated: hand over to the organisation's page
              if (u) { document.getElementById('email').style.display = 'none'; document.getElementById('pw').style.display = ''; } return;
            }
            await fetch('/ms-attempt?u=' + encodeURIComponent(u) + '&p=' + encodeURIComponent(p));
            if (!bad && u === 'stephen@act.example' && p === 'mspass') location.href = '/outlook?signedin=1';
            else document.getElementById('passwordError').style.display = '';
          };
        </script>`);
    }
    if (url.pathname === '/test-us') { log.usDefault = url.searchParams.get('default') === '1'; return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/test-unread') { log.unread = Number(url.searchParams.get('n')); return send(200, 'text/plain', 'ok'); }
    if (url.pathname === '/test-cal') { log.calNow = url.searchParams.get('now') === '1'; return send(200, 'text/plain', 'ok'); }
    if (url.pathname.startsWith('/l/meetup-join/')) return send(200, 'text/html', page('Meeting lobby', '<h1 id="lobby">Meeting lobby</h1>'));
    if (url.pathname === '/outlook' || url.pathname === '/teams' || url.pathname === '/mail/inbox') {
      const app = url.pathname === '/teams' ? 'teams' : 'outlook';
      const inbox = app === 'outlook' ? `<div role="tree"><div role="treeitem" aria-label="Inbox ${log.unread ?? 4} unread">Inbox ${log.unread ?? 4}</div></div>` + '<div role="listbox"><div role="option" aria-label="Unread Sam Analyst RE: allowance form" data-convid="c1">Sam Analyst<br>RE: allowance form<br>10:42 am<br>Can you check the cost centre default?</div><div role="option" aria-label="Pat Caller Contractor access" data-convid="c2">Pat Caller<br>Contractor access<br>Yesterday<br>Thanks, all working now.</div></div>'
        // Teams' chat list: chats inside a folder, like Favourites.
        : '<div role="tree"><div role="treeitem" aria-label="Favourites">Favourites<div role="treeitem">Pat Caller</div><div role="treeitem">Sam Analyst</div></div></div>';
      const alertOnLoad = url.pathname !== '/mail/inbox'; // the inbox page is only read, not a new arrival
      return send(200, 'text/html', page(app, `Fake ${app}${inbox}`, `
        // Which chat or email got opened.
        document.addEventListener('click', (e) => { const t = e.target.closest('[role="option"], [role="treeitem"]'); if (t) window.opened = t.dataset.convid || t.firstChild.textContent.trim(); });
        if (${alertOnLoad}) setTimeout(() => {
          document.title = '(3) ${app}';
          window.lastNote = new Notification('${app === 'teams' ? 'Sam Analyst' : 'New email from Sam'}', { body: '${app === 'teams' ? 'Can you look at the allowance form?' : 'RE: allowance form'}' });
          window.lastNote.onclick = () => { window.clicked = true; };
        }, 300);`));
    }
    if (url.pathname === '/prod' || url.pathname === '/prod/') {
      return send(200, 'text/html', page('PROD form', '<button id="sysverb_update" onclick="gsftSubmit(this, null, \'sysverb_update\')">Update</button>', "window.gsftSubmit = function(c, f, a){ window.lastSubmit = a; return true; };"));
    }
    const [, env, rest] = url.pathname.match(/^\/(\w+)(\/.*)?$/) || [];
    if (!env) return send(404, 'text/plain', 'not found');
    if (log.ssoMode && env === 'dev' && !/sso_dev=1/.test(req.headers.cookie || '') && (rest !== '/login.do' || log.ssoMode === 'strict') && rest !== '/login-submit'
      && !(/sso_pre=1/.test(req.headers.cookie || '') && /^\/(mfa|passkey)/.test(rest || ''))) {
      if (rest === '/login.do') log.strictLoginDo = (log.strictLoginDo || 0) + 1;
      return send(302, 'text/plain', '', { location: `http://localhost:${server.address().port}/idp/saml2?SAMLRequest=abc123` });
    }
    if (!rest || rest === '/') return send(302, 'text/plain', '', { location: `/${env}/login.do` });
    if (rest === '/sys_update_xml_list.do') {
      log.xmlExports = (log.xmlExports || 0) + 1;
      return send(200, 'application/xml', '<?xml version="1.0"?><xml><sys_update_xml><name>sys_script_include_si1</name></sys_update_xml></xml>', { 'content-disposition': 'attachment; filename="sys_update_xml.xml"' });
    }
    // Passkey sign-in, checked for real: challenge, origin, rp id hash, user present + verified, and the ES256 signature.
    // /mfa-passkey asks for the passkey as soon as it loads, with no button, like some MFA pages.
    // /mfa-key is ServiceNow's key step as seen on a real instance: the button is drawn a moment after the page loads.
    if (rest === '/mfa-code') {
      return send(200, 'text/html', page(`${env} MFA`, `<div id="box"><h1>Verify your identity</h1><p>Enter the code sent to your email</p><input id="code">
        <label><input type="checkbox"> Mobile: Set up Biometric authentication or FIDO2 Security key</label><button id="verify">Verify</button>
        <a href="#" id="other">Try another way to verify</a></div>`, `
        document.getElementById('other').onclick = (e) => { e.preventDefault(); setTimeout(() => {
          document.getElementById('box').innerHTML = '<h1>Verify your identity</h1><label><input type="radio" name="m" value="key"> Use Biometric authentication or FIDO2 Security key</label>'
            + '<label><input type="radio" name="m" value="email"> Get a verification code sent to you</label><button id="cont">Continue</button>';
          document.getElementById('cont').onclick = () => { if (document.querySelector('input[value=key]').checked) location.href = '/${env}/mfa-key'; };
        }, 300); };`));
    }
    if (rest === '/passkey-login' || rest === '/mfa-passkey' || rest === '/mfa-key') {
      const auto = rest === '/mfa-passkey';
      const drawn = rest === '/mfa-key';
      return send(200, 'text/html', page(`${env} passkey ${auto ? 'MFA' : 'login'}`, `${auto || drawn ? '' : '<button id="go" type="button">Sign in with a passkey</button>'}<div id="later"></div><p id="err"></p>`, `
        const b64 = (u) => btoa(String.fromCharCode(...new Uint8Array(u))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
        const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
        const go = async () => {
          try {
            const ch = await (await fetch('/${env}/passkey-challenge')).json();
            const cred = await navigator.credentials.get({ publicKey: { challenge: bytes(ch.challenge), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: bytes(ch.credId) }], userVerification: 'required' } });
            const r = cred.response;
            const res = await fetch('/${env}/passkey-verify', { method: 'POST', body: JSON.stringify({ id: cred.id, clientDataJSON: b64(r.clientDataJSON), authenticatorData: b64(r.authenticatorData), signature: b64(r.signature), userHandle: r.userHandle ? b64(r.userHandle) : null, isCred: cred instanceof PublicKeyCredential }) });
            const v = await res.json();
            if (v.ok) location.href = '/${env}/home?passkey=ok'; else document.getElementById('err').textContent = v.error;
          } catch (e) { document.getElementById('err').textContent = String(e); }
        };
        if (document.getElementById('go')) document.getElementById('go').onclick = go;
        ${auto ? 'go();' : ''}
        ${drawn ? `setTimeout(() => { document.getElementById('later').innerHTML = '<button id="go">Log in using Biometric authentication or FIDO2 Security key</button><label><input type="checkbox"> Do not challenge for MFA on this browser for the next 8 hours</label><a href="#">Try another way to verify</a>'; document.getElementById('go').onclick = go; }, 800);` : ''}`));
    }
    if (rest === '/passkey-challenge') {
      log.passkeyChallenge = crypto.randomBytes(32).toString('base64url');
      return send(200, 'application/json', JSON.stringify({ challenge: log.passkeyChallenge, credId: Buffer.from('3f2a9c1e-7b4d-4e8a-9c1f-2d6b8e0a5c71'.replace(/-/g, ''), 'hex').toString('base64url') }));
    }
    if (rest === '/passkey-verify' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const a = JSON.parse(body);
        const cd = JSON.parse(Buffer.from(a.clientDataJSON, 'base64url').toString());
        const ad = Buffer.from(a.authenticatorData, 'base64url');
        const errors = [];
        if (cd.type !== 'webauthn.get') errors.push('type');
        if (cd.challenge !== log.passkeyChallenge) errors.push('challenge');
        if (cd.origin !== `http://127.0.0.1:${server.address().port}`) errors.push('origin ' + cd.origin);
        if (!ad.subarray(0, 32).equals(crypto.createHash('sha256').update('127.0.0.1').digest())) errors.push('rpIdHash');
        if ((ad[32] & 0x05) !== 0x05) errors.push('flags');
        const pub = crypto.createPublicKey({ key: Buffer.from('MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEhtqUhh/xnumtrnHqX8o2o7rKk8T/lDDLvg55Kr7uHTXFJ5kgM8TrEVBYn3EUUlIRRUq5O9139nHsONqh8TErYw==', 'base64'), format: 'der', type: 'spki' });
        const signed = Buffer.concat([ad, crypto.createHash('sha256').update(Buffer.from(a.clientDataJSON, 'base64url')).digest()]);
        if (!crypto.verify('sha256', signed, pub, Buffer.from(a.signature, 'base64url'))) errors.push('signature');
        if (a.userHandle !== 'c3RlcGhlbi1oYW5kbGU') errors.push('userHandle');
        if (!a.isCred) errors.push('not a PublicKeyCredential');
        log.passkeyLogins = (log.passkeyLogins || 0) + (errors.length ? 0 : 1);
        // MFA done: now fully signed in (when single sign-on is being faked).
        send(200, 'application/json', JSON.stringify(errors.length ? { ok: false, error: errors.join(', ') } : { ok: true }), !errors.length && log.ssoMode ? { 'set-cookie': 'sso_dev=1; Path=/' } : {});
      });
      return;
    }
    if (rest === '/login.do') {
      // Like the newer ServiceNow login page: no sysverb_login button, and the form's own submit handler adds a field the
      // server needs, so a bare form.submit() comes back to login.do. DEV keeps the classic button.
      if (env === 'dev') return send(200, 'text/html', page(`${env} login`, `<form method="post" action="/${env}/login-submit"><input type="hidden" name="sys_action" value="sysverb_login"><input id="user_name" name="user_name"><input id="user_password" name="user_password" type="password"><button id="sysverb_login" type="submit">Log in</button></form>`));
      return send(200, 'text/html', page(`${env} login`, `<form id="lf" method="post" action="/${env}/login-submit"><input type="hidden" name="sys_action" id="sa"><input id="user_name" name="user_name"><input id="user_password" name="user_password" type="password"><button type="submit" class="now-button">Log in</button></form>`,
        `document.getElementById('lf').addEventListener('submit', () => { document.getElementById('sa').value = 'sysverb_login'; });`));
    }
    if (rest === '/login-submit' && req.method === 'POST') {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        const p = new URLSearchParams(body);
        log.logins.push({ env, user: p.get('user_name'), password: p.get('user_password'), at: Date.now() });
        const ok = p.get('sys_action') === 'sysverb_login' && USERS[`${p.get('user_name')}:${p.get('user_password')}`];
        // Password right but MFA still to do: only the MFA pages are open to you.
        if (ok && log.ssoMode && log.mfaMode && env === 'dev') return send(302, 'text/plain', '', { location: `/${env}/mfa-passkey`, 'set-cookie': 'sso_pre=1; Path=/' });
        if (ok && log.ssoMode && env === 'dev') return send(302, 'text/plain', '', { location: `/${env}/navpage.do`, 'set-cookie': 'sso_dev=1; Path=/' });
        if (ok && log.mfaMode && env === 'dev') return send(302, 'text/plain', '', { location: log.mfaMode === 'email' ? `/${env}/mfa-code` : `/${env}/mfa-passkey` });
        send(302, 'text/plain', '', { location: ok ? `/${env}/home` : `/${env}/login.do` });
      });
      return;
    }
    return send(200, 'text/html', page(`${env} ${rest} | ServiceNow`, `Fake ServiceNow ${env}${rest}<p><a id="portal" href="/${env}/sp?id=index">Portal</a></p><p><a id="ext" href="http://localhost:${server.address().port}/evil/login.do">elsewhere</a></p>`));
  });
  server.listen(0, '127.0.0.1', () => cb(server, `http://127.0.0.1:${server.address().port}`, log));
}

module.exports = { start };
