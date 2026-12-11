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

const cal = require('../dist/calendar');

test('calendar: Outlook event labels in AU and US formats, all-day, junk', () => {
  const day = new Date(2026, 11, 11);
  const a = cal.parseEventLabel('Team standup, 9:00 am to 9:15 am, Friday, 11 December 2026, Microsoft Teams Meeting, Busy', day);
  assert.equal(a.title, 'Team standup');
  assert.equal(new Date(a.start).getHours(), 9);
  assert.equal(new Date(a.end).getMinutes(), 15);
  assert.ok(a.online);
  const b = cal.parseEventLabel('Sprint review, 2 to 3:30 PM, Friday, December 11, 2026', day);
  assert.equal(new Date(b.start).getHours(), 14);
  assert.equal(new Date(b.end).getHours(), 15);
  const c = cal.parseEventLabel('Late deploy, 23:30 to 00:30, Friday, 11 December 2026', day);
  assert.ok(new Date(c.end) > new Date(c.start));
  assert.ok(cal.parseEventLabel('Leave, all day, Friday, 11 December 2026', day).allDay);
  assert.equal(cal.parseEventLabel('Search, button', day), null);
});

test('calendar: day load merges overlaps and counts dev time left', () => {
  const at = (h, m = 0) => new Date(2026, 11, 11, h, m).toISOString();
  const ms = [
    { id: '1', title: 'A', start: at(9), end: at(10), allDay: false },
    { id: '2', title: 'B', start: at(9, 30), end: at(10, 30), allDay: false },
    { id: '3', title: 'C', start: at(14), end: at(15), allDay: false },
    { id: '4', title: 'Leave', start: at(0), end: at(23, 59), allDay: true },
  ];
  const load = cal.dayLoad(ms, new Date(2026, 11, 11, 8), 8, 17);
  assert.equal(load.meetingMinutes, 150);
  assert.equal(load.freeMinutesLeft, 9 * 60 - 150);
  assert.equal(cal.nextMeeting(ms, new Date(2026, 11, 11, 10, 45)).title, 'C');
  assert.equal(cal.currentMeeting(ms, new Date(2026, 11, 11, 9, 45)).title, 'A');
});

test('mail: message list items parsed, unread detected, junk skipped', () => {
  const m = cal.parseMailItems([
    { label: 'Unread Sam Analyst RE: thing', text: 'Unread\nSam Analyst\nRE: thing\n10:42 am\nPreview text here', id: 'c1' },
    { label: 'Pat', text: 'Pat Caller\nHello\nYesterday', id: 'c2' },
    { label: '', text: 'just one line', id: 'c3' },
  ]);
  assert.deepEqual(m.map((x) => [x.from, x.subject, x.when, x.unread]), [['Sam Analyst', 'RE: thing', '10:42 am', true], ['Pat Caller', 'Hello', 'Yesterday', false]]);
});

const qry = require('../dist/query');

test('query: explain ^OR, ^NQ, operators, ordering', () => {
  const t = qry.explainText('active=true^priority<=2^ORurgency=1^NQstate=6^ORDERBYnumber');
  assert.match(t, /active is true/);
  assert.match(t, /priority is at most 2\s+OR\s+urgency is 1/);
  assert.match(t, /OR \(new query\)/);
  assert.match(t, /Sorted by number/);
  assert.match(qry.explainText('short_descriptionLIKEcost^assigned_toISEMPTY'), /contains cost[\s\S]*assigned_to is empty/);
});

test('query: GlideRecord round trip, escaping, skipped calls', () => {
  assert.match(qry.toGlideRecord('incident', "short_descriptionLIKEit's"), /addEncodedQuery\('short_descriptionLIKEit\\'s'\)/);
  const r = qry.fromGlideRecord("var gr = new GlideRecord('sc_task');\ngr.addQuery('active', true);\ngr.addNullQuery('assigned_to');\ngr.addQuery('short_description', 'CONTAINS', 'cost');\nvar q = gr.addQuery('a', 1); q.addOrCondition('b', 2);");
  assert.equal(r.table, 'sc_task');
  assert.equal(r.query, 'active=true^assigned_toISEMPTY^short_descriptionLIKEcost^a=1');
  assert.ok(r.skipped.some((x) => /addOrCondition/.test(x)));
});

const { findBwOnWindows } = require('../dist/bitwarden');

test('bitwarden: finds bw.exe on PATH, then winget/Scoop/Chocolatey even with a stale PATH', () => {
  const env = { PATH: 'C:\\Windows;C:\\Tools', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', USERPROFILE: 'C:\\Users\\me' };
  const none = () => [];
  assert.equal(findBwOnWindows(env, (p) => p === 'C:\\Tools\\bw.exe', none), 'C:\\Tools\\bw.exe');
  const pkg = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Bitwarden.CLI_Microsoft.Winget.Source_8wekyb3d8bbwe\\bw.exe';
  assert.equal(findBwOnWindows(env, (p) => p === pkg, () => ['Other.App_x', 'Bitwarden.CLI_Microsoft.Winget.Source_8wekyb3d8bbwe']), pkg);
  assert.equal(findBwOnWindows(env, (p) => p.endsWith('WinGet\\Links\\bw.exe'), none), 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\bw.exe');
  assert.equal(findBwOnWindows(env, () => false, none), null);
});

const { loginUrl, looksLikeSso } = require('../dist/tabs');

test('login: always the instance login.do; single sign-on hand-offs recognised', () => {
  assert.equal(loginUrl('https://actssdev.service-now.com'), 'https://actssdev.service-now.com/login.do');
  assert.equal(loginUrl('https://x.service-now.com/'), 'https://x.service-now.com/login.do');
  for (const u of ['https://login.microsoftonline.com/abc/saml2?SAMLRequest=xyz', 'https://login.microsoftonline.com/t/oauth2/v2.0/authorize?client_id=1',
    'https://sts.example.gov.au/adfs/ls/?wa=wsignin1.0', 'https://act.okta.com/app/sso/saml', 'https://idp.example/x?SAMLRequest=1']) assert.ok(looksLikeSso(u), u);
  for (const u of ['https://www.google.com/', 'https://docs.servicenow.com/bundle', 'https://github.com/login']) assert.ok(!looksLikeSso(u), u);
});

const { pickLogin } = require('../dist/bitwarden');
const { plainChromeUA } = require('../dist/ua');

test('bitwarden: picks the login for this exact host over base-domain matches; clear errors otherwise', () => {
  const it = (id, name, user, pass, uris) => ({ id, name, login: { username: user, password: pass, uris: uris.map((uri) => ({ uri })) } });
  const dev = it('1', 'Gov DEV', 'me', 'a', ['https://actssdev.service-now.com']);
  const prod = it('2', 'Gov PROD', 'me', 'b', ['actss.service-now.com']);
  assert.equal(pickLogin([dev, prod], 'https://actssdev.service-now.com').item.id, '1'); // both match service-now.com; exact host wins
  assert.equal(pickLogin([prod], 'https://actsstst.service-now.com').item.id, '2'); // only a base-domain match: use it
  const same = it('3', 'Gov AD', 'me', 'a', ['https://service-now.com']);
  assert.equal(pickLogin([it('4', 'AD copy', 'me', 'a', []), same], 'https://actssuat.service-now.com').item.id, '4'); // identical logins: either is fine
  assert.match(pickLogin([it('5', 'X', 'a', '1', []), it('6', 'Y', 'b', '2', [])], 'https://u.service-now.com').error, /2 Bitwarden logins match u\.service-now\.com \("X", "Y"\)/);
  assert.match(pickLogin([], 'https://u.service-now.com', 'ServiceNow UAT').error, /no login called "ServiceNow UAT", and none saved for u\.service-now\.com/);
});

test('user agent: Electron and app tokens removed for web apps', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) sn-dev-desktop/0.2.2 Chrome/140.0.7339.41 Electron/45.7.0 Safari/537.36';
  assert.equal(plainChromeUA(ua, 'sn-dev-desktop'), 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.7339.41 Safari/537.36');
});

const pk = require('../dist/passkey');
const nodeCrypto = require('crypto');

test('passkey: ids, which sites may ask, which passkey, and a signature the site can verify', () => {
  assert.equal(pk.credentialIdBytes('3f2a9c1e-7b4d-4e8a-9c1f-2d6b8e0a5c71').toString('hex'), '3f2a9c1e7b4d4e8a9c1f2d6b8e0a5c71');
  assert.equal(pk.credentialIdBytes('b64.AQID').toString('hex'), '010203');
  assert.ok(pk.rpIdAllowed('actssdev.service-now.com', 'actssdev.service-now.com'));
  assert.ok(pk.rpIdAllowed('service-now.com', 'actssdev.service-now.com'));
  assert.ok(!pk.rpIdAllowed('actss.service-now.com', 'actssdev.service-now.com'));
  assert.ok(!pk.rpIdAllowed('com', 'actssdev.service-now.com'));
  assert.ok(!pk.rpIdAllowed('evil.example', 'actssdev.service-now.com'));

  const { privateKey, publicKey } = nodeCrypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const key = { credentialId: '3f2a9c1e-7b4d-4e8a-9c1f-2d6b8e0a5c71', keyValue: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'), rpId: 'x.service-now.com', userHandle: 'dXNlcg', counter: '0' };
  const other = { ...key, credentialId: 'b64.AQID', rpId: 'y.service-now.com' };
  assert.equal(pk.choosePasskey([other, key], 'x.service-now.com', []), key);
  assert.equal(pk.choosePasskey([other, key], 'x.service-now.com', ['AQID']), null); // listed id is for another site
  assert.equal(pk.choosePasskey([key], 'x.service-now.com', [Buffer.from('3f2a9c1e7b4d4e8a9c1f2d6b8e0a5c71', 'hex').toString('base64url')]), key);

  const a = pk.makeAssertion(key, { challenge: 'Y2hhbGxlbmdl', rpId: 'x.service-now.com', origin: 'https://x.service-now.com', allow: [], userVerified: true });
  const cd = JSON.parse(Buffer.from(a.clientDataJSON, 'base64url').toString());
  assert.deepEqual(cd, { type: 'webauthn.get', challenge: 'Y2hhbGxlbmdl', origin: 'https://x.service-now.com', crossOrigin: false });
  const ad = Buffer.from(a.authenticatorData, 'base64url');
  assert.ok(ad.subarray(0, 32).equals(nodeCrypto.createHash('sha256').update('x.service-now.com').digest()));
  assert.equal(ad[32] & 0x05, 0x05);
  const signed = Buffer.concat([ad, nodeCrypto.createHash('sha256').update(Buffer.from(a.clientDataJSON, 'base64url')).digest()]);
  assert.ok(nodeCrypto.verify('sha256', signed, publicKey, Buffer.from(a.signature, 'base64url')));
  assert.equal(a.userHandle, 'dXNlcg');
});

test('bitwarden: password from the shared item when the instance item only holds the passkey', () => {
  const pkOnly = { id: 'p', name: 'tempdev100', login: { username: 'me', uris: [{ uri: 'https://tempdev100.service-now.com' }], fido2Credentials: [{ credentialId: 'x', rpId: 'tempdev100.service-now.com' }] } };
  const shared = { id: 's', name: 'ServiceNow (all)', login: { username: 'me', password: 'pw', uris: [{ uri: 'https://actss.service-now.com' }] } };
  assert.equal(pickLogin([pkOnly, shared], 'https://tempdev100.service-now.com').item.id, 's');
  assert.match(pickLogin([pkOnly], 'https://tempdev100.service-now.com', 'ServiceNow TempDev').error, /has a passkey for tempdev100\.service-now\.com but no password, and no item called "ServiceNow TempDev" with one/);
});
