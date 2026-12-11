// Preload for ServiceNow tabs: a narrow bridge so the page's passkey requests reach the app instead of Windows.
// The app answers only after a real click or key press on the page, or right after its own password auto-login.
// Self-contained: sandboxed preloads can only load 'electron'.
import { contextBridge, ipcRenderer, webFrame } from 'electron';

// Whether the request follows a real click or key press is read here, where page scripts can't change it.
contextBridge.exposeInMainWorld('__snddPasskey', (req: unknown) => ipcRenderer.invoke('passkey:get', req, navigator.userActivation?.isActive === true));

/**
 * Runs in the page before its own scripts. Swaps navigator.credentials.get for a version that asks the app first, and
 * falls back to the browser's own (the Windows prompt) when the app has no passkey for the site.
 */
const PAGE_SHIM = `(() => {
  const bridge = window.__snddPasskey;
  if (!bridge || !window.navigator.credentials || window.__snddPasskeyShim) return;
  window.__snddPasskeyShim = true;
  const creds = navigator.credentials;
  const orig = creds.get.bind(creds);
  const toB64 = (v) => { const b = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, ''); };
  const fromB64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(s + '==='.slice((s.length + 3) % 4)); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
  const own = (o, props) => { for (const [k, v] of Object.entries(props)) Object.defineProperty(o, k, { value: v, enumerable: true }); return o; };
  creds.get = function (opts) {
    if (!opts || !opts.publicKey || opts.mediation === 'conditional') return orig(opts);
    const pk = opts.publicKey;
    const req = { challenge: toB64(pk.challenge), rpId: pk.rpId || '', allow: (pk.allowCredentials || []).map((c) => toB64(c.id)), userVerification: pk.userVerification || 'preferred' };
    return bridge(req).then((r) => {
      if (!r) return orig(opts);
      const response = own(Object.create(window.AuthenticatorAssertionResponse ? AuthenticatorAssertionResponse.prototype : Object.prototype), {
        clientDataJSON: fromB64(r.clientDataJSON), authenticatorData: fromB64(r.authenticatorData), signature: fromB64(r.signature), userHandle: r.userHandle ? fromB64(r.userHandle) : null,
      });
      const json = () => ({ id: r.id, rawId: r.id, type: 'public-key', authenticatorAttachment: 'cross-platform', clientExtensionResults: {},
        response: { clientDataJSON: r.clientDataJSON, authenticatorData: r.authenticatorData, signature: r.signature, userHandle: r.userHandle } });
      return own(Object.create(window.PublicKeyCredential ? PublicKeyCredential.prototype : Object.prototype), {
        id: r.id, rawId: fromB64(r.id), type: 'public-key', authenticatorAttachment: 'cross-platform', response,
        getClientExtensionResults: () => ({}), toJSON: json,
      });
    });
  };
})();`;

void webFrame.executeJavaScript(PAGE_SHIM);
