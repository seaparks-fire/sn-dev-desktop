// Unit tests for the pure modules (run after `npm run build`): node --test test/
const test = require('node:test');
const assert = require('node:assert');
const { redact } = require('../dist/claudeprompt');
const { shouldKeepActive } = require('../dist/presence');
const { loginScript } = require('../dist/inject');
const { diffLines } = require('../dist/devtools');
const { diffJobs } = require('../dist/work');
const { dueStatus, standupText } = require('../dist/today');

test('presence: active under the limit, idle at/over it, never when locked', () => {
  assert.equal(shouldKeepActive(14 * 60 + 59, 15, false), true);
  assert.equal(shouldKeepActive(15 * 60, 15, false), false);
  assert.equal(shouldKeepActive(0, 15, true), false);
});

test('redact: emails, AU phones, names (longest first, case-insensitive)', () => {
  const out = redact('Jane Smith (jane.smith@act.gov.au) on 0412 345 678 or (02) 6205 1234 or 1300 123 456. jane said hi.', ['Jane', 'Jane Smith']);
  assert.equal(out, '[PERSON] ([EMAIL]) on [PHONE] or [PHONE] or [PHONE]. [PERSON] said hi.');
});

test('redact: leaves ticket numbers and dates alone', () => {
  assert.equal(redact('SCTASK0104821 due 2026-12-12 10:00:00', []), 'SCTASK0104821 due 2026-12-12 10:00:00');
});

test('loginScript: quotes and script-breaking characters stay inside the string', () => {
  const js = loginScript(`o'brien"\\`, `p</script>'"\n\`$\{x}`);
  assert.ok(js.includes(JSON.stringify(`o'brien"\\`)));
  assert.ok(js.includes(JSON.stringify(`p</script>'"\n\`$\{x}`)));
  assert.doesNotThrow(() => new Function(js));
});

test('diffLines: marks removed and added lines', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc'), [[' ', 'a'], ['-', 'b'], ['+', 'x'], [' ', 'c']]);
});

test('diffJobs: first sync is quiet; my own updates are ignored', () => {
  const j = (id, pr, upd, by) => ({ sysId: id, priority: pr, updatedOn: upd, updatedBy: by });
  assert.deepEqual(diffJobs([], [j('1', '2', 'a', 'x')], 'me'), []);
  const ch = diffJobs([j('1', '3', 'a', 'x'), j('2', '3', 'a', 'x')], [j('1', '2', 'b', 'x'), j('2', '3', 'b', 'ME'), j('3', '4', 'a', 'x')], 'me');
  assert.deepEqual(ch.map((c) => `${c.job.sysId}:${c.kind}`), ['1:priority', '3:new']);
});

test('dueStatus: overdue / today / soon / none', () => {
  const now = new Date('2026-12-10T01:00:00Z');
  const job = (due) => ({ due });
  assert.equal(dueStatus(job('2026-12-09 23:00:00'), now), 'overdue');
  assert.equal(dueStatus(job(''), now), null);
  assert.equal(dueStatus(job('2026-12-20 00:00:00'), now), null);
});

test('standup: Monday looks back to Friday', () => {
  const fri = new Date(2026, 11, 11, 10); // Fri 11 Dec 2026, local
  const mon = new Date(2026, 11, 14, 9);
  const data = { todos: [], focus: [], time: [{ jobSysId: 'a', jobNumber: 'SCTASK1', start: fri.toISOString(), end: new Date(+fri + 3600e3).toISOString() }], closed: [] };
  assert.match(standupText(data, [], mon), /Yesterday: worked on SCTASK1/);
});

const { resolveAddress } = require('../dist/address');
const { parseAccelerator, matches, validate, validateEnvs, toElectronAccelerator } = require('../dist/settings');
const { importData, exportData } = require('../dist/backup');

test('address bar: paths, URLs, table shortcuts, ticket numbers, sys_ids, searches', () => {
  const base = 'https://dev1.service-now.com';
  assert.deepEqual(resolveAddress(base, '/incident.do'), { url: base + '/incident.do' });
  assert.deepEqual(resolveAddress(base, 'incident.list'), { url: base + '/incident_list.do' });
  assert.deepEqual(resolveAddress(base, 'sys_script_include.do'), { url: base + '/sys_script_include.do' });
  assert.deepEqual(resolveAddress(base, 'INC0012345'), { url: base + '/text_search_exact_match.do?sysparm_search=INC0012345' });
  assert.deepEqual(resolveAddress(base, '0123456789ABCDEF0123456789abcdef'), { sysId: '0123456789abcdef0123456789abcdef' });
  assert.deepEqual(resolveAddress(base, 'cost centre & stuff'), { url: base + '/text_search_exact_match.do?sysparm_search=cost%20centre%20%26%20stuff' });
  assert.equal(resolveAddress(base, '   '), null);
});

test('shortcuts: parse, match regardless of Shift producing symbols, reject bare keys', () => {
  const a = parseAccelerator('Ctrl+Shift+1');
  assert.ok(matches(a, { ctrl: true, shift: true, alt: false, code: 'Digit1', key: '!' }));
  assert.ok(!matches(a, { ctrl: true, shift: false, alt: false, code: 'Digit1', key: '1' }));
  assert.ok(matches(parseAccelerator('Alt+Left'), { ctrl: false, shift: false, alt: true, code: 'ArrowLeft', key: 'ArrowLeft' }));
  assert.ok(matches(parseAccelerator('Ctrl+='), { ctrl: true, shift: false, alt: false, code: 'Equal', key: '=' }));
  assert.equal(parseAccelerator('K'), null);
  assert.equal(parseAccelerator('Ctrl+K+J'), null);
  assert.equal(toElectronAccelerator('Ctrl+Shift+Space'), 'CommandOrControl+Shift+Space');
});

test('settings: numbers clamp, bad values throw, envs validated', () => {
  assert.equal(validate('syncMinutes', 0, []), 1);
  assert.equal(validate('syncMinutes', '7', []), 7);
  assert.throws(() => validate('theme', 'purple', []));
  assert.throws(() => validate('accent', 'green', []));
  assert.throws(() => validate('workEnv', 'NOPE', ['DEV']));
  assert.equal(validate('workEnv', 'DEV', ['DEV']), 'DEV');
  assert.throws(() => validateEnvs([]));
  assert.throws(() => validateEnvs([{ id: 'A', url: 'http://insecure.example.com', color: '#ffffff' }]));
  assert.throws(() => validateEnvs([{ id: 'A', url: 'https://a.service-now.com', color: '#ffffff' }, { id: 'a', url: 'https://b.service-now.com', color: '#ffffff' }]));
  const [e] = validateEnvs([{ id: 'DEV', url: 'https://dev.service-now.com/', color: '#60a5fa', allowHosts: [' sso.example.com ', ''] }]);
  assert.equal(e.url, 'https://dev.service-now.com');
  assert.deepEqual(e.allowHosts, ['sso.example.com']);
});

test('backup: import merges without duplicating or overwriting', () => {
  const base = { todos: [{ id: 'a', text: 'A' }], snippets: [], requests: [], releases: [], bookmarks: [], notes: { j1: { text: 'new', updated: '2026-12-10' } }, time: [], closed: [], clones: {}, alerted: {} };
  const backup = exportData({ ...base, todos: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }], notes: { j1: { text: 'old', updated: '2026-12-01' } } });
  const { data, added } = importData(base, backup);
  assert.deepEqual(data.todos.map((t) => t.id), ['a', 'b']);
  assert.equal(data.notes.j1.text, 'new'); // newer note kept
  assert.equal(added, 1);
  assert.throws(() => importData(base, '{"hello":1}'));
});
