#!/usr/bin/env node
// Stand-in for the Bitwarden CLI. Master password is "master". Websites are path-style here ("/dev"), since every fake instance shares a host.
const ITEMS = [
  // A test-only passkey (key pair generated for the fakes): fake-sn.js holds the matching public key.
  { id: 'id-dev', name: 'SN DEV', login: { username: 'stephen', password: 'devpass', totp: null, uris: [{ uri: '/dev' }],
    fido2Credentials: [{ credentialId: '3f2a9c1e-7b4d-4e8a-9c1f-2d6b8e0a5c71', keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256',
      keyValue: 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgsNo9rCzwi0M1TW8Y6FJ0V3CDshs8DQJcqZ9MV83ToH+hRANCAASG2pSGH/Ge6a2ucepfyjajusqTxP+UMMu+Dnkqvu4dNcUnmSAzxOsRUFifcRRSUhFFSrk73Xf2cew42qHxMStj',
      rpId: '127.0.0.1', userHandle: 'c3RlcGhlbi1oYW5kbGU', userName: 'stephen', counter: '0', discoverable: 'true' }] } },
  { id: 'id-prod', name: 'SN PROD', login: { username: 'stephen', password: 'prodpass', totp: 'otpauth://x', uris: [{ uri: '/prod' }] } },
  { id: 'id-bad', name: 'SN BAD', login: { username: 'stephen', password: 'wrongpass', totp: null } },
  // Like a real vault: each instance's passkey in its own item, the password in one shared item.
  { id: 'id-pkonly', name: 'pkonly', login: { username: 'stephen', uris: [{ uri: '/pkx' }],
    fido2Credentials: [{ credentialId: '0b9e7a51-3c2d-4f6e-8a1b-5c4d3e2f1a0b', keyAlgorithm: 'ECDSA', keyCurve: 'P-256', keyValue: 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgsNo9rCzwi0M1TW8Y6FJ0V3CDshs8DQJcqZ9MV83ToH+hRANCAASG2pSGH/Ge6a2ucepfyjajusqTxP+UMMu+Dnkqvu4dNcUnmSAzxOsRUFifcRRSUhFFSrk73Xf2cew42qHxMStj', rpId: '127.0.0.1', userName: 'stephen', counter: '0' }] } },
  { id: 'id-shared', name: 'SHARED', login: { username: 'stephen', password: 'devpass', uris: [{ uri: '/pk' }] } },
  { id: 'id-m365', name: 'Microsoft 365', login: { username: 'stephen@act.example', password: 'mspass', uris: [{ uri: 'https://login.microsoftonline.com' }] } },
  { id: 'id-twin1', name: 'SN TWIN one', login: { username: 'a', password: '1' } },
  { id: 'id-twin2', name: 'SN TWIN two', login: { username: 'b', password: '2' } },
];
const args = process.argv.slice(2);
const [cmd, a, b] = args;
const flag = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const out = (s) => { process.stdout.write(s); process.exit(0); };
const fail = (s) => { process.stderr.write(s + '\n'); process.exit(1); };

if (cmd === '--version') out('2026.11.0');
if (cmd === 'status') out(JSON.stringify({ status: 'locked' }));
if (cmd === 'unlock') process.env.SNDD_BW_PASSWORD === 'master' ? out('SESSIONKEY') : fail('Invalid master password.');
if (cmd === 'sync' || cmd === 'lock') out('');
if (cmd === 'get' && a === 'item') {
  // Like the real CLI: an id, else a search on the name.
  const hits = ITEMS.filter((i) => i.id === b || i.name.toLowerCase().includes(String(b).toLowerCase()));
  const exact = hits.filter((i) => i.id === b || i.name.toLowerCase() === String(b).toLowerCase());
  if (exact.length === 1 && hits.length === 1) out(JSON.stringify(exact[0]));
  if (hits.length > 1) fail('More than one result was found. Try getting a specific object by `id` instead.');
  fail('Not found.');
}
if (cmd === 'list' && a === 'items') {
  const url = flag('--url');
  const search = flag('--search');
  if (url) out(JSON.stringify(ITEMS.filter((i) => (i.login.uris || []).some((u) => url.includes(u.uri)))));
  if (search) out(JSON.stringify(ITEMS.filter((i) => i.name.toLowerCase().includes(search.toLowerCase()))));
  out(JSON.stringify(ITEMS));
}
if (cmd === 'get' && a === 'totp') ITEMS.some((i) => i.id === b && i.login.totp) ? out('123456') : fail('Not found.');
fail('unknown command ' + args.join(' '));
