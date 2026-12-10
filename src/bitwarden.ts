// Bitwarden via the official CLI (bw). The API key is stored encrypted with the OS (DPAPI on Windows);
// the master password is never stored; the unlocked session key lives in memory only.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { app, safeStorage } from 'electron';
import type { Creds } from './servicenow';

export interface BwItem extends Creds {
  totp: string | null;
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

  async item(name: string): Promise<BwItem> {
    if (!this.session) throw new Error('Bitwarden is locked');
    const hit = this.cache.get(name);
    if (hit) return hit;
    const raw = JSON.parse(await this.run(['get', 'item', name, '--session', this.session]));
    if (!raw.login?.username || !raw.login?.password) throw new Error(`Bitwarden item "${name}" has no username/password`);
    const item: BwItem = { username: raw.login.username, password: raw.login.password, totp: raw.login.totp || null };
    this.cache.set(name, item);
    return item;
  }

  /** Drop a cached item and re-sync the vault, so a password changed in Bitwarden is picked up. */
  async refresh(name: string): Promise<BwItem> {
    this.cache.delete(name);
    if (this.session) await this.run(['sync', '--session', this.session]).catch(() => undefined);
    return this.item(name);
  }

  async version(): Promise<string> {
    return this.run(['--version']);
  }

  async totp(name: string): Promise<string> {
    if (!this.session) throw new Error('Bitwarden is locked');
    return this.run(['get', 'totp', name, '--session', this.session]);
  }
}
