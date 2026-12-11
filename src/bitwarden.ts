// Bitwarden via the official CLI (bw). The API key is stored encrypted with the OS (DPAPI on Windows);
// the master password is never stored; the unlocked session key lives in memory only.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { app, safeStorage } from 'electron';
import type { Creds } from './servicenow';
import type { Passkey } from './passkey';

export interface BwItem extends Creds {
  totp: string | null;
  id: string;
  name: string;
  passkeys: Passkey[];
}

export interface RawItem { id: string; name: string; login?: { username?: string; password?: string; totp?: string | null; uris?: { uri: string }[]; fido2Credentials?: Passkey[] } }

const hasPassword = (i: RawItem) => !!i.login?.username && !!i.login.password;

const hostOf = (uri: string) => { try { return new URL(/^[a-z]+:\/\//i.test(uri) ? uri : `https://${uri}`).host.toLowerCase(); } catch { return ''; } };

/**
 * Of the logins Bitwarden matched to an instance's address, the one whose password to use. Bitwarden matches on the base
 * domain by default, so every *.service-now.com login matches every instance: a password saved for this exact host
 * comes first, then one saved for the domain (one item for all instances). Passkey-only items are skipped here; their
 * passkeys are picked up separately.
 */
export function pickLogin(items: RawItem[], url: string, name?: string): { item?: RawItem; error?: string } {
  const host = hostOf(url);
  const logins = items.filter(hasPassword);
  const exact = logins.filter((i) => i.login!.uris?.some((u) => hostOf(u.uri) === host));
  const pool = exact.length ? exact : logins;
  const called = name ? ` called "${name}"` : '';
  if (!pool.length && items.some((i) => i.login?.fido2Credentials?.length)) {
    return { error: `Bitwarden has a passkey for ${host} but no password${name ? `, and no item${called} with one` : ''}. Put the name of the item that holds your ServiceNow password in Options › Environments.` };
  }
  if (!pool.length) return { error: `Bitwarden has no login${called}, and none saved for ${host}. Put the Bitwarden item's exact name in Options › Environments, or add ${host} as a website on that item.` };
  if (pool.length === 1) return { item: pool[0] };
  const same = pool.every((i) => i.login!.username === pool[0].login!.username && i.login!.password === pool[0].login!.password);
  if (same) return { item: pool[0] };
  return { error: `${pool.length} Bitwarden logins match ${host} (${pool.slice(0, 4).map((i) => `"${i.name}"`).join(', ')}). Put the name of the one to use in Options › Environments.` };
}

const INSTALL_HINT = 'install it with "winget install --id Bitwarden.CLI -e" in a terminal, or set its full path in Options › Bitwarden';

/**
 * Where bw.exe can be on Windows. PATH comes first, but an app that was open when the CLI was installed still has the
 * old PATH, so the usual install folders are checked directly too (winget, Scoop, Chocolatey).
 */
export function findBwOnWindows(env: Record<string, string | undefined>, exists: (p: string) => boolean, list: (dir: string) => string[]): string | null {
  const w = path.win32;
  const dirs = (env.PATH || env.Path || '').split(';').filter(Boolean);
  const local = env.LOCALAPPDATA || '';
  const candidates = [
    ...dirs.map((d) => w.join(d, 'bw.exe')),
    local && w.join(local, 'Microsoft', 'WinGet', 'Links', 'bw.exe'),
    ...(local ? list(w.join(local, 'Microsoft', 'WinGet', 'Packages')).filter((n) => /^Bitwarden\.CLI_/i.test(n)).map((n) => w.join(local, 'Microsoft', 'WinGet', 'Packages', n, 'bw.exe')) : []),
    env.USERPROFILE && w.join(env.USERPROFILE, 'scoop', 'shims', 'bw.exe'),
    w.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin', 'bw.exe'),
  ].filter((p): p is string => !!p);
  return candidates.find((p) => exists(p)) ?? null;
}

export class Bitwarden {
  private session: string | null = null;
  private cache = new Map<string, BwItem>();
  private exe: string | null = null;

  constructor(private bwPath: string) {}

  /** The CLI to run: the configured path, or on Windows (default "bw") wherever bw.exe actually is. */
  private resolveExe(): string {
    if (this.exe) return this.exe;
    if (process.platform !== 'win32' || this.bwPath !== 'bw') return this.bwPath;
    const list = (d: string) => { try { return fs.readdirSync(d); } catch { return []; } };
    const found = findBwOnWindows(process.env, (p) => fs.existsSync(p), list);
    if (found) this.exe = found; // not cached when missing, so installing it later works without a restart
    return found ?? this.bwPath;
  }

  get unlocked() {
    return this.session !== null;
  }

  private keyFile() {
    return path.join(app.getPath('userData'), 'bw-apikey.bin');
  }

  hasApiKey() {
    return fs.existsSync(this.keyFile());
  }

  saveApiKey(clientId: string, clientSecret: string) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('OS encryption is not available, so the API key cannot be stored safely');
    fs.writeFileSync(this.keyFile(), safeStorage.encryptString(JSON.stringify({ clientId, clientSecret })));
  }

  private run(args: string[], extraEnv: Record<string, string> = {}): Promise<string> {
    const exe = this.resolveExe();
    return new Promise((resolve, reject) => {
      // BW_NOINTERACTION: if bw ever wants to ask something, it fails straight away instead of waiting forever.
      execFile(exe, args, { env: { ...process.env, BW_NOINTERACTION: 'true', ...extraEnv }, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') reject(new Error(`the Bitwarden CLI wasn't found (${exe}): ${INSTALL_HINT}.`));
        else if (err && err.killed) reject(new Error('the Bitwarden CLI didn\'t answer within a minute.'));
        else if (err) reject(new Error((stderr || err.message).trim().split('\n')[0]));
        else resolve(stdout.trim());
      });
    });
  }

  async unlock(masterPassword: string): Promise<void> {
    let status: string;
    try {
      status = JSON.parse(await this.run(['status'])).status;
    } catch (e) {
      throw new Error(`Couldn't run Bitwarden: ${(e as Error).message}`);
    }
    if (status === 'unauthenticated') {
      if (!this.hasApiKey()) throw new Error('The Bitwarden CLI isn\'t logged in and no API key is saved. Add it in Options › Bitwarden API key first.');
      const { clientId, clientSecret } = JSON.parse(safeStorage.decryptString(fs.readFileSync(this.keyFile())));
      await this.run(['login', '--apikey'], { BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret });
    }
    // Password goes via an env var, never the command line.
    this.session = await this.run(['unlock', '--passwordenv', 'SNDD_BW_PASSWORD', '--raw'], { SNDD_BW_PASSWORD: masterPassword });
    await this.run(['sync', '--session', this.session]).catch(() => undefined); // stale vault is still usable
  }

  async lock(): Promise<void> {
    this.session = null;
    this.cache.clear();
    await this.run(['lock']).catch(() => undefined);
  }

  /**
   * The login for an instance: the item named in Options if there is one, otherwise (or if that name isn't in the vault)
   * the login saved for the instance's web address, the way the Bitwarden browser extension finds it.
   */
  async item(name: string | undefined, url: string): Promise<BwItem> {
    if (!this.session) throw new Error('Bitwarden is locked');
    const key = `${name ?? ''}|${url}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    let raw: RawItem | null = null;
    let named: RawItem | null = null;
    if (name) {
      try {
        raw = named = JSON.parse(await this.run(['get', 'item', name, '--session', this.session]));
      } catch (e) {
        const msg = (e as Error).message;
        if (/more than one/i.test(msg)) {
          const list: RawItem[] = JSON.parse(await this.run(['list', 'items', '--search', name, '--session', this.session]));
          const exact = list.filter((i) => i.name.toLowerCase() === name.toLowerCase());
          if (exact.length !== 1) throw new Error(`${list.length} Bitwarden items match "${name}" (${list.slice(0, 4).map((i) => `"${i.name}"`).join(', ')}). Use one item's exact name in Options › Environments.`);
          raw = named = exact[0];
        } else if (!/not found/i.test(msg)) throw e;
      }
    }
    if (raw && !hasPassword(raw)) raw = null; // the named item only holds a passkey: find the password for this address
    if (!raw) {
      const list: RawItem[] = JSON.parse(await this.run(['list', 'items', '--url', url, '--session', this.session]));
      const picked = pickLogin(list, url, name);
      if (!picked.item) throw new Error(picked.error);
      raw = picked.item;
    }
    if (!hasPassword(raw)) throw new Error(`Bitwarden item "${raw.name}" has no username and password`);
    const passkeys = [...(raw.login!.fido2Credentials ?? []), ...(named && named !== raw ? named.login?.fido2Credentials ?? [] : [])];
    const item: BwItem = { id: raw.id, name: raw.name, username: raw.login!.username!, password: raw.login!.password!, totp: raw.login!.totp || null, passkeys };
    this.cache.set(key, item);
    return item;
  }

  /** Drop a cached item and re-sync the vault, so a password changed in Bitwarden is picked up. */
  async refresh(name: string | undefined, url: string): Promise<BwItem> {
    this.cache.delete(`${name ?? ''}|${url}`);
    if (this.session) await this.run(['sync', '--session', this.session]).catch(() => undefined);
    return this.item(name, url);
  }

  async version(): Promise<string> {
    return this.run(['--version']);
  }

  /** Passkeys for a site, from the item named in Options and every login saved for its address (they're often separate). */
  async passkeys(name: string | undefined, url: string): Promise<(Passkey & { itemName: string })[]> {
    if (!this.session) throw new Error('Bitwarden is locked');
    const named: RawItem | null = name ? await this.run(['get', 'item', name, '--session', this.session]).then((t) => JSON.parse(t) as RawItem, () => null) : null;
    const list: RawItem[] = JSON.parse(await this.run(['list', 'items', '--url', url, '--session', this.session]).catch(() => '[]'));
    const seen = new Set<string>();
    return [named, ...list].filter((i): i is RawItem => !!i)
      .flatMap((i) => (i.login?.fido2Credentials ?? []).map((p) => ({ ...p, itemName: i.name })))
      .filter((p) => !seen.has(p.credentialId) && !!seen.add(p.credentialId));
  }

  async totp(name: string | undefined, url: string): Promise<string> {
    const it = await this.item(name, url);
    if (!it.totp) throw new Error(`Bitwarden item "${it.name}" has no authenticator key`);
    return this.run(['get', 'totp', it.id, '--session', this.session!]);
  }
}
