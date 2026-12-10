#!/usr/bin/env node
// Stand-in for the Bitwarden CLI. Master password is "master".
const ITEMS = {
  'SN DEV': { login: { username: 'stephen', password: 'devpass', totp: null } },
  'SN PROD': { login: { username: 'stephen', password: 'prodpass', totp: 'otpauth://x' } },
  'SN BAD': { login: { username: 'stephen', password: 'wrongpass', totp: null } },
};
const [cmd, a, b] = process.argv.slice(2);
const out = (s) => { process.stdout.write(s); process.exit(0); };
const fail = (s) => { process.stderr.write(s + '\n'); process.exit(1); };

if (cmd === '--version') out('2026.11.0');
if (cmd === 'status') out(JSON.stringify({ status: 'locked' }));
if (cmd === 'unlock') process.env.SNDD_BW_PASSWORD === 'master' ? out('SESSIONKEY') : fail('Invalid master password.');
if (cmd === 'sync' || cmd === 'lock') out('');
if (cmd === 'get' && a === 'item') ITEMS[b] ? out(JSON.stringify(ITEMS[b])) : fail('Not found.');
if (cmd === 'get' && a === 'totp') out('123456');
fail('unknown command ' + process.argv.slice(2).join(' '));
