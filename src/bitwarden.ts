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

export class Bitwarden {
  private session: string | null = null;
  private cache = new Map<string, BwItem>();

  constructor(private bwPath: string) {}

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
    return new Promise((resolve, reject) => {
      execFile(this.bwPath, args, { env: { ...process.env, ...extraEnv }, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim().split('\n')[0]));
        else resolve(stdout.trim());
      });
    });
  }

  async unlock(masterPassword: string): Promise<void> {
    let status: string;
    try {
      status = JSON.parse(await this.run(['status'])).status;
    } catch (e) {
      throw new Error(`Couldn't run Bitwarden CLI (${this.bwPath}): ${(e as Error).message}`);
    }
    if (status === 'unauthenticated') {
      if (!this.hasApiKey()) throw new Error('Bitwarden API key not set. Add it in Settings first.');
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
