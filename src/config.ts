import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { DEFAULTS, Config, Env, validateEnvs } from './settings';

export type { Config, Env };

// Config lives in the app's user-data folder (%APPDATA%\sn-dev-desktop on Windows).
// SNDD_CONFIG overrides the path, for tests.
export function configPath(): string {
  return process.env.SNDD_CONFIG || path.join(app.getPath('userData'), 'config.json');
}

export function loadConfig(): Config {
  const file = configPath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', 'config.example.json'), file);
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const cfg = { ...structuredClone(DEFAULTS), ...raw, shortcuts: { ...DEFAULTS.shortcuts, ...raw.shortcuts } } as Config;
  cfg.envs = validateEnvs(raw.envs);
  const ids = cfg.envs.map((e) => e.id);
  if (!ids.includes(cfg.workEnv)) cfg.workEnv = cfg.envs.find((e) => e.prod)?.id ?? ids[0];
  if (!ids.includes(cfg.codeSearchEnv)) cfg.codeSearchEnv = cfg.envs.find((e) => !e.prod)?.id ?? ids[0];
  if (cfg.defaultEnv && !ids.includes(cfg.defaultEnv)) cfg.defaultEnv = '';
  return cfg;
}

/** Writes only what differs from the defaults, so the file stays short and readable. */
export function saveConfig(cfg: Config) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    if (k === 'envs' || JSON.stringify(v) !== JSON.stringify((DEFAULTS as Record<string, unknown>)[k])) out[k] = v;
  }
  const file = configPath();
  fs.writeFileSync(file + '.tmp', JSON.stringify(out, null, 2));
  fs.renameSync(file + '.tmp', file);
}
