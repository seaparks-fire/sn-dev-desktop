// A software passkey authenticator for the user's own Bitwarden passkeys, the same job the Bitwarden browser
// extension does in Chrome. Pure functions here; the checks on who may ask (which page, which click) live in main.ts.
import crypto from 'crypto';

export interface Passkey {
  credentialId: string;
  keyValue: string; // PKCS#8 private key, base64 or base64url
  rpId: string;
  userHandle?: string | null;
  userName?: string | null;
  counter?: string | number | null;
  keyAlgorithm?: string;
  keyCurve?: string;
}

export interface AssertionRequest {
  challenge: string; // base64url
  rpId: string;
  origin: string;
  allow: string[]; // base64url credential ids the site will accept; empty = any for this site
  userVerified: boolean;
}

export interface Assertion { id: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null; userName: string | null }

const b64url = (b: Buffer) => b.toString('base64url');

/** Bitwarden stores credential ids as a GUID (its own passkeys) or "b64.<base64url>" (imported ones). */
export function credentialIdBytes(id: string): Buffer {
  if (id.startsWith('b64.')) return Buffer.from(id.slice(4), 'base64url');
  const hex = id.replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/i.test(hex)) throw new Error(`Unrecognised passkey id ${id}`);
  return Buffer.from(hex, 'hex');
}

/** Whether a page on `host` may use passkeys for `rpId`: the same host, or a parent domain of it (never a bare TLD). */
export function rpIdAllowed(rpId: string, host: string): boolean {
  const r = rpId.toLowerCase();
  const h = host.toLowerCase();
  return !!r && r.includes('.') && (h === r || h.endsWith('.' + r));
}

/** The passkey for this site: matching rpId, and one of the ids the site listed (if it listed any). */
export function choosePasskey(passkeys: Passkey[], rpId: string, allow: string[]): Passkey | null {
  const forSite = passkeys.filter((p) => p.rpId?.toLowerCase() === rpId.toLowerCase() && p.keyValue);
  if (!allow.length) return forSite[0] ?? null;
  return forSite.find((p) => { try { return allow.includes(b64url(credentialIdBytes(p.credentialId))); } catch { return false; } }) ?? null;
}

/** A WebAuthn assertion (ES256), shaped like what the browser returns. */
export function makeAssertion(pk: Passkey, req: AssertionRequest): Assertion {
  if ((pk.keyAlgorithm && pk.keyAlgorithm !== 'ECDSA') || (pk.keyCurve && pk.keyCurve !== 'P-256')) throw new Error(`Passkey type ${pk.keyAlgorithm}/${pk.keyCurve} isn't supported`);
  const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: req.challenge, origin: req.origin, crossOrigin: false }));
  // Flags: user present, user verified (the vault was unlocked with your master password), backup eligible + backed up (synced passkey).
  const flags = 0x01 | (req.userVerified ? 0x04 : 0) | 0x08 | 0x10;
  const count = Buffer.alloc(4);
  count.writeUInt32BE(Number(pk.counter) || 0);
  const authenticatorData = Buffer.concat([crypto.createHash('sha256').update(req.rpId).digest(), Buffer.from([flags]), count]);
  const key = crypto.createPrivateKey({ key: Buffer.from(pk.keyValue, 'base64'), format: 'der', type: 'pkcs8' });
  const signature = crypto.sign('sha256', Buffer.concat([authenticatorData, crypto.createHash('sha256').update(clientDataJSON).digest()]), key);
  return {
    id: b64url(credentialIdBytes(pk.credentialId)),
    clientDataJSON: b64url(clientDataJSON),
    authenticatorData: b64url(authenticatorData),
    signature: b64url(signature),
    userHandle: pk.userHandle ? b64url(Buffer.from(pk.userHandle, 'base64')) : null,
    userName: pk.userName ?? null,
  };
}
