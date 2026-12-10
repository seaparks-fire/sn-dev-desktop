// Auto-update from GitHub Releases (installed app only). Off unless config.updateRepo is set.
import { app } from 'electron';
import { autoUpdater } from 'electron-updater';

export interface UpdateState { status: 'off' | 'checking' | 'none' | 'downloading' | 'ready' | 'error'; version?: string; percent?: number; error?: string }

export function startUpdater(repo: string, onChange: (s: UpdateState) => void): { check: () => void; install: () => void } {
  const off = { check: () => undefined, install: () => undefined };
  const m = repo.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!app.isPackaged || !m) { onChange({ status: 'off' }); return off; }

  autoUpdater.setFeedURL({ provider: 'github', owner: m[1], repo: m[2] });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => onChange({ status: 'checking' }));
  autoUpdater.on('update-not-available', () => onChange({ status: 'none' }));
  autoUpdater.on('update-available', (i) => onChange({ status: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => onChange({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => onChange({ status: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => onChange({ status: 'error', error: e.message }));

  const check = () => void autoUpdater.checkForUpdates().catch((e) => onChange({ status: 'error', error: e.message }));
  check();
  setInterval(check, 6 * 3600_000);
  return { check, install: () => autoUpdater.quitAndInstall() };
}
