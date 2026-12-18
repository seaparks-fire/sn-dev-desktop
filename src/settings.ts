// Every user-adjustable setting: defaults, types and where it shows in Options. Stored in config.json.
// No Electron imports.

export interface Env {
  id: string;
  url: string;
  color: string;
  prod?: boolean;
  /** Name (or id) of the Bitwarden login item for this instance. */
  bitwardenItem?: string;
  /** Other hosts this env's tabs may navigate to (e.g. an SSO page). Everything else opens in your normal browser. */
  allowHosts?: string[];
  /** Fill the login page automatically. Default true. */
  autoLogin?: boolean;
}

export type SectionId = 'today' | 'work' | 'browser' | 'code' | 'tools' | 'notes' | 'outlook' | 'teams' | 'claude' | 'settings' | 'history';
export type SoundName = 'system' | 'chime' | 'ping' | 'pop' | 'none';

export const SHORTCUT_ACTIONS = {
  palette: 'Command palette',
  find: 'Find in page',
  newTab: 'New tab',
  closeTab: 'Close tab',
  reopenTab: 'Reopen closed tab',
  nextTab: 'Next tab',
  prevTab: 'Previous tab',
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomReset: 'Reset zoom',
  print: 'Print',
  focusAddress: 'Go to address bar',
  bookmark: 'Bookmark page',
  bookmarksBar: 'Show/hide bookmarks bar',
  sidebar: 'Collapse/expand sidebar',
  panelOutlook: 'Toggle Outlook panel',
  panelTeams: 'Toggle Teams panel',
  panelClaude: 'Toggle Claude panel',
  panelClose: 'Close side panel',
  goToday: 'Go to Today',
  goWork: 'Go to My work',
  goBrowser: 'Go to Browser',
  goHistory: 'History',
  splitView: 'Split view',
  sync: 'Sync now',
} as const;
export type ShortcutAction = keyof typeof SHORTCUT_ACTIONS;

export const DEFAULT_SHORTCUTS: Record<ShortcutAction, string> = {
  palette: 'Ctrl+K', find: 'Ctrl+F', newTab: 'Ctrl+T', closeTab: 'Ctrl+W', reopenTab: 'Ctrl+Shift+T',
  nextTab: 'Ctrl+Tab', prevTab: 'Ctrl+Shift+Tab', back: 'Alt+Left', forward: 'Alt+Right', reload: 'Ctrl+R',
  zoomIn: 'Ctrl+=', zoomOut: 'Ctrl+-', zoomReset: 'Ctrl+0', print: 'Ctrl+P', focusAddress: 'Ctrl+L',
  bookmark: 'Ctrl+D', bookmarksBar: 'Ctrl+Shift+B', sidebar: 'Ctrl+\\', panelOutlook: 'Ctrl+Shift+1', panelTeams: 'Ctrl+Shift+2',
  panelClaude: 'Ctrl+Shift+3', panelClose: 'Ctrl+Shift+0', goToday: 'Ctrl+Shift+H', goWork: 'Ctrl+Shift+J',
  goBrowser: 'Ctrl+Shift+E', goHistory: 'Ctrl+H', splitView: 'Ctrl+Shift+\\', sync: 'Ctrl+Shift+S',
};

export const DEFAULTS = {
  // General
  userName: '',
  startSection: 'today' as SectionId,
  theme: 'dark' as 'dark' | 'light' | 'system',
  accent: '#3ecf8e',
  uiScale: 100,
  density: 'comfortable' as 'comfortable' | 'compact',
  sidebarItems: ['today', 'work', 'browser', 'code', 'tools', 'notes', 'outlook', 'teams', 'claude', 'settings'] as SectionId[],
  sidebarHidden: [] as SectionId[],
  showEnvsInSidebar: true,
  launchAtLogin: false,
  startMinimised: false,
  closeToTray: false,
  // Environments
  workEnv: 'PROD',
  codeSearchEnv: 'DEV',
  defaultEnv: '',
  // Browser
  restoreTabs: true,
  idleUnloadMinutes: 30,
  newTabPath: '/',
  defaultZoom: 100,
  spellcheck: true,
  spellcheckLanguage: 'en-AU',
  prodGuard: true,
  prodBanner: true,
  autoLogin: true,
  passkeys: true,
  historyDays: 90,
  snUtilsPath: null as string | null,
  // Bitwarden
  promptUnlockOnStart: true,
  bwPath: 'bw',
  autoLockMinutes: 30,
  lockOnScreenLock: true,
  // My work
  syncMinutes: 5,
  showGroupQueue: true,
  notifyNewJobs: true,
  notifyPriority: true,
  notifyUpdated: true,
  notifyDue: true,
  dueSoonHours: 24,
  notesPerJob: 10,
  // Today
  focusLimit: 3,
  weekStartsOn: 'mon' as 'mon' | 'sun',
  standupSkipWeekend: true,
  focusMinutes: 25,
  /** Job timers and timesheets. Off: no timer anywhere (Focus still works, as a countdown). */
  timeTracking: false,
  /** Heads-up this long before a job's SLA breaches. */
  slaWarnMinutes: 30,
  /** Warn on an env's tab bar for this many days after it was cloned. */
  cloneWarnDays: 14,
  /** Also list Outlook, Teams and Claude in the sidebar (they're always in the header). */
  sidebarApps: false,
  focusLongMinutes: 50,
  focusSilences: true,
  awayMinutes: 15,
  wrapUpPrompt: true,
  // Side panel
  panelSide: 'right' as 'left' | 'right',
  panelWidth: 480,
  panelAnimate: true,
  panelApps: ['outlook', 'teams', 'claude'] as ('outlook' | 'teams' | 'claude')[],
  // Notifications
  notifyOutlook: true,
  soundOutlook: 'chime' as SoundName,
  notifyTeams: true,
  soundTeams: 'pop' as SoundName,
  notifyClaude: false,
  soundClaude: 'none' as SoundName,
  notifyMeetings: true,
  soundMeetings: 'chime' as SoundName,
  notifyJobs: true,
  soundJobs: 'ping' as SoundName,
  soundVolume: 80,
  quietWhenVisible: true,
  showBadges: true,
  quietOutsideHours: false,
  workStartHour: 8,
  workEndHour: 17,
  quietWeekends: true,
  // Outlook & Teams
  outlookUrl: 'https://outlook.office.com/mail/',
  teamsUrl: 'https://teams.microsoft.com/',
  /** PROD pages get a red frame (and a red-tinted tab bar). */
  prodFrame: true,
  /** Remember pages you visit (History, Ctrl+H); kept this many days. */
  recordHistory: true,
  m365AutoSignIn: true,
  m365BitwardenItem: '',
  /** Your organisation's own sign-in page, if Microsoft hands over to one (e.g. sts.example.gov.au). Comma-separated. */
  m365SignInHosts: '',
  loadAppsInBackground: true,
  presenceKeepAlive: true,
  presenceIdleMinutes: 15,
  readCalendar: true,
  calendarIcsUrl: '',
  calendarRefreshMinutes: 10,
  readInbox: true,
  meetingReminderMinutes: 5,
  pauseTimerInMeetings: true,
  endFocusBeforeMeetings: true,
  // Claude
  claudeProjectUrl: 'https://claude.ai/projects',
  claudeAutoPaste: true,
  claudeOpenIn: 'panel' as 'panel' | 'full',
  redactNames: true,
  redactEmails: true,
  redactPhones: true,
  includeAttachmentNames: true,
  // Code search & dev tools
  codeSearchUseIndex: true,
  codeSearchIncludeInactive: false,
  logPollSeconds: 5,
  logMinutesBack: 5,
  slowThresholdMs: 2000,
  slowHours: 24,
  atfPollSeconds: 5,
  // Shortcuts
  shortcuts: { ...DEFAULT_SHORTCUTS } as Record<ShortcutAction, string>,
  quickAddShortcut: 'Ctrl+Shift+Space',
  // Updates
  updateRepo: 'seaparks-fire/sn-dev-desktop',
};

export type Settings = typeof DEFAULTS;
export type Config = Settings & { envs: Env[] };
export type SettingKey = keyof Settings;

type Base = { key: SettingKey; label: string; help?: string; restart?: boolean };
export type SettingDef = Base & (
  | { type: 'bool' }
  | { type: 'number'; min: number; max: number; step?: number; unit?: string }
  | { type: 'text' | 'path' | 'url' | 'color' | 'shortcut' }
  | { type: 'select'; options: [string, string][] }
  | { type: 'env' }
  | { type: 'sound' }
  | { type: 'sidebar' }
  | { type: 'apps' }
  | { type: 'shortcuts' }
);

const SECTIONS = [['today', 'Today'], ['work', 'My work'], ['browser', 'Browser'], ['code', 'Code search'], ['tools', 'Dev tools'], ['notes', 'Notes'], ['outlook', 'Outlook'], ['teams', 'Teams'], ['claude', 'Claude']] as [string, string][];

export const SCHEMA: { id: string; title: string; items: SettingDef[] }[] = [
  { id: 'general', title: 'General', items: [
    { key: 'userName', label: 'Your first name', type: 'text', help: 'For the greeting on Today. Leave empty for none.' },
    { key: 'startSection', label: 'Open on', type: 'select', options: SECTIONS },
    { key: 'theme', label: 'Theme', type: 'select', options: [['dark', 'Dark'], ['light', 'Light'], ['system', 'Match Windows']] },
    { key: 'accent', label: 'Accent colour', type: 'color' },
    { key: 'uiScale', label: 'Interface size', type: 'number', min: 80, max: 150, step: 10, unit: '%', help: 'Size of the app itself. ServiceNow pages have their own zoom.' },
    { key: 'density', label: 'Density', type: 'select', options: [['comfortable', 'Comfortable'], ['compact', 'Compact']] },
    { key: 'sidebarItems', label: 'Sidebar', type: 'sidebar', help: 'Reorder or hide sections.' },
    { key: 'showEnvsInSidebar', label: 'Show environments in the sidebar', type: 'bool' },
    { key: 'launchAtLogin', label: 'Start with Windows', type: 'bool' },
    { key: 'startMinimised', label: 'Start minimised', type: 'bool' },
    { key: 'closeToTray', label: 'Closing the window keeps the app running in the tray', type: 'bool', help: 'Keeps notifications and sync going. Quit from the tray icon.' },
  ] },
  { id: 'envs', title: 'Environments', items: [
    { key: 'defaultEnv', label: 'Default environment', type: 'env', help: 'Opened first in the Browser.' },
    { key: 'workEnv', label: 'My work syncs from', type: 'env' },
    { key: 'codeSearchEnv', label: 'Code search and dev tools default to', type: 'env' },
  ] },
  { id: 'browser', title: 'Browser', items: [
    { key: 'restoreTabs', label: 'Reopen my tabs when the app starts', type: 'bool' },
    { key: 'newTabPath', label: 'New tab opens', type: 'text', help: 'A path on the instance, e.g. / or /now/nav/ui/home or /incident_list.do' },
    { key: 'defaultZoom', label: 'Default page zoom', type: 'number', min: 50, max: 200, step: 10, unit: '%' },
    { key: 'idleUnloadMinutes', label: 'Unload unused tabs after', type: 'number', min: 0, max: 480, step: 5, unit: 'min', help: '0 = never. Unloaded tabs reopen instantly, still logged in.' },
    { key: 'autoLogin', label: 'Log in automatically with Bitwarden', type: 'bool' },
    { key: 'passkeys', label: 'Sign in with Bitwarden passkeys', type: 'bool', help: 'Answers a ServiceNow page\'s passkey request from your vault instead of the Windows security key prompt. Only for the page\'s own address, and only after you (or auto-login) press the button.' },
    { key: 'prodBanner', label: 'Show the red PRODUCTION banner', type: 'bool' },
    { key: 'prodGuard', label: 'Ask before saving on PROD', type: 'bool', help: 'Classic forms and lists.' },
    { key: 'spellcheck', label: 'Spell check', type: 'bool' },
    { key: 'spellcheckLanguage', label: 'Spell check language', type: 'select', options: [['en-AU', 'English (Australia)'], ['en-GB', 'English (UK)'], ['en-US', 'English (US)']] },
    { key: 'recordHistory', label: 'Remember pages I visit (History, Ctrl+H)', type: 'bool', help: 'Kept on this PC only. Sign-in pages are never recorded.' },
    { key: 'historyDays', label: 'Keep history for', type: 'number', min: 1, max: 365, unit: 'days' },
    { key: 'prodFrame', label: 'Red frame around PROD pages', type: 'bool' },
    { key: 'snUtilsPath', label: 'SN Utils folder', type: 'path', restart: true, help: 'A copy of the SN Utils extension folder (the one with manifest.json).' },
  ] },
  { id: 'bitwarden', title: 'Bitwarden', items: [
    { key: 'promptUnlockOnStart', label: 'Ask me to unlock when the app starts', type: 'bool' },
    { key: 'bwPath', label: 'Bitwarden CLI', type: 'path', restart: true, help: 'bw.exe, or just "bw" if it\'s on your PATH.' },
    { key: 'autoLockMinutes', label: 'Lock after inactivity', type: 'number', min: 1, max: 480, unit: 'min' },
    { key: 'lockOnScreenLock', label: 'Lock when Windows locks', type: 'bool' },
  ] },
  { id: 'work', title: 'My work', items: [
    { key: 'syncMinutes', label: 'Sync every', type: 'number', min: 1, max: 60, unit: 'min' },
    { key: 'showGroupQueue', label: 'Show the group queue', type: 'bool' },
    { key: 'notifyNewJobs', label: 'Notify: new job assigned', type: 'bool' },
    { key: 'notifyPriority', label: 'Notify: priority changed', type: 'bool' },
    { key: 'notifyUpdated', label: 'Notify: updated by someone else', type: 'bool' },
    { key: 'notifyDue', label: 'Notify: due soon or overdue', type: 'bool' },
    { key: 'dueSoonHours', label: '"Due soon" means within', type: 'number', min: 1, max: 168, unit: 'hours' },
    { key: 'notesPerJob', label: 'Notes to fetch per job', type: 'number', min: 1, max: 50 },
    { key: 'slaWarnMinutes', label: 'Warn before an SLA breaches', type: 'number', min: 0, max: 480, step: 5, unit: 'min', help: '0 turns the heads-up off (you still hear about a breach).' },
  ] },
  { id: 'today', title: 'Today', items: [
    { key: 'focusLimit', label: 'Focus items', type: 'number', min: 1, max: 10 },
    { key: 'weekStartsOn', label: 'Week starts on', type: 'select', options: [['mon', 'Monday'], ['sun', 'Sunday']] },
    { key: 'standupSkipWeekend', label: 'On Mondays, "yesterday" means Friday', type: 'bool' },
    { key: 'timeTracking', label: 'Time tracking', type: 'bool', help: 'Job timers, timesheets and logged hours. Off hides them all; Focus still works as a plain countdown.' },
    { key: 'focusMinutes', label: 'Focus session', type: 'number', min: 5, max: 120, step: 5, unit: 'min' },
    { key: 'focusLongMinutes', label: 'Long focus session', type: 'number', min: 10, max: 240, step: 5, unit: 'min' },
    { key: 'focusSilences', label: 'Silence alerts during a focus session', type: 'bool', help: 'You get one chime when it ends.' },
    { key: 'awayMinutes', label: 'Ask about the timer after you\'ve been away for', type: 'number', min: 0, max: 120, step: 5, unit: 'min', help: 'Keep or remove the away time when you\'re back. 0 turns it off.' },
    { key: 'wrapUpPrompt', label: 'Nudge me to wrap up at my finishing time', type: 'bool', help: 'Uses the work hours under Notifications. Only on days you logged time.' },
  ] },
  { id: 'panel', title: 'Side panel', items: [
    { key: 'panelSide', label: 'Dock on the', type: 'select', options: [['right', 'Right'], ['left', 'Left']] },
    { key: 'panelWidth', label: 'Default width', type: 'number', min: 320, max: 1200, step: 20, unit: 'px' },
    { key: 'panelAnimate', label: 'Slide animation', type: 'bool' },
    { key: 'panelApps', label: 'Apps in the panel', type: 'apps' },
  ] },
  { id: 'notify', title: 'Notifications', items: [
    { key: 'notifyOutlook', label: 'New email', type: 'bool' },
    { key: 'soundOutlook', label: 'Email sound', type: 'sound' },
    { key: 'notifyTeams', label: 'Teams messages', type: 'bool' },
    { key: 'soundTeams', label: 'Teams sound', type: 'sound' },
    { key: 'notifyJobs', label: 'Jobs and ATF', type: 'bool' },
    { key: 'soundJobs', label: 'Jobs sound', type: 'sound' },
    { key: 'notifyMeetings', label: 'Meeting reminders', type: 'bool' },
    { key: 'soundMeetings', label: 'Meeting sound', type: 'sound' },
    { key: 'notifyClaude', label: 'Claude', type: 'bool' },
    { key: 'soundClaude', label: 'Claude sound', type: 'sound' },
    { key: 'soundVolume', label: 'Sound volume', type: 'number', min: 0, max: 100, step: 10, unit: '%', help: 'For the built-in sounds. "Windows sound" follows Windows.' },
    { key: 'quietWhenVisible', label: 'No alerts for the app you\'re looking at', type: 'bool' },
    { key: 'showBadges', label: 'Unread badges in the sidebar', type: 'bool' },
    { key: 'quietOutsideHours', label: 'No alerts outside my work hours', type: 'bool' },
    { key: 'workStartHour', label: 'Work starts', type: 'number', min: 0, max: 23, unit: ':00' },
    { key: 'workEndHour', label: 'Work ends', type: 'number', min: 1, max: 24, unit: ':00' },
    { key: 'quietWeekends', label: 'No alerts on weekends', type: 'bool', help: 'Only when "outside my work hours" is on.' },
  ] },
  { id: 'apps', title: 'Outlook & Teams', items: [
    { key: 'outlookUrl', label: 'Outlook address', type: 'url', restart: true },
    { key: 'teamsUrl', label: 'Teams address', type: 'url', restart: true },
    { key: 'm365AutoSignIn', label: 'Sign in to Microsoft 365 from Bitwarden', type: 'bool', help: 'Fills your email and password on Microsoft\'s own sign-in page only. You still approve any Authenticator prompt.' },
    { key: 'm365BitwardenItem', label: 'Bitwarden item for Microsoft 365', type: 'text', help: 'Its name. Leave empty to find it by website (Microsoft sign-in, Outlook or Office addresses).' },
    { key: 'm365SignInHosts', label: 'Also sign in on these pages', type: 'text', help: 'Only if Microsoft passes you to your organisation\'s own sign-in page: its address, e.g. sts.example.gov.au. Comma-separated.' },
    { key: 'loadAppsInBackground', label: 'Load Outlook and Teams at startup', type: 'bool', help: 'Needed for notifications before you first open them.' },
    { key: 'presenceKeepAlive', label: 'Keep Teams Available while I\'m using the PC', type: 'bool' },
    { key: 'presenceIdleMinutes', label: 'Go Away after I\'m idle for', type: 'number', min: 1, max: 60, unit: 'min' },
    { key: 'readCalendar', label: 'Show today\'s meetings on Today (read from Outlook\'s calendar)', type: 'bool', help: 'Reads what Outlook shows you, in your own session. Nothing leaves your PC.' },
    { key: 'calendarIcsUrl', label: 'Or use a published calendar (.ics) link', type: 'url', help: 'Outlook › Settings › Calendar › Shared calendars › Publish a calendar, if your organisation allows it. Handles recurring meetings best.' },
    { key: 'calendarRefreshMinutes', label: 'Refresh meetings every', type: 'number', min: 2, max: 60, unit: 'min' },
    { key: 'readInbox', label: 'Show unread email on Today (read from Outlook\'s inbox list)', type: 'bool' },
    { key: 'meetingReminderMinutes', label: 'Remind me before meetings', type: 'number', min: 0, max: 30, unit: 'min', help: '0 = no reminder.' },
    { key: 'pauseTimerInMeetings', label: 'Pause my job timer when a meeting starts', type: 'bool', help: 'You\'re offered Resume when it ends.' },
    { key: 'endFocusBeforeMeetings', label: 'End focus sessions 2 minutes before a meeting', type: 'bool' },
  ] },
  { id: 'claude', title: 'Claude', items: [
    { key: 'claudeProjectUrl', label: 'Claude Project address', type: 'url' },
    { key: 'claudeOpenIn', label: 'Open Claude in', type: 'select', options: [['panel', 'Side panel'], ['full', 'Full view']] },
    { key: 'claudeAutoPaste', label: 'Paste the ticket automatically', type: 'bool', help: 'You still press Send.' },
    { key: 'redactNames', label: 'Redact names', type: 'bool' },
    { key: 'redactEmails', label: 'Redact email addresses', type: 'bool' },
    { key: 'redactPhones', label: 'Redact phone numbers', type: 'bool' },
    { key: 'includeAttachmentNames', label: 'Include attachment file names', type: 'bool' },
  ] },
  { id: 'tools', title: 'Code search & dev tools', items: [
    { key: 'codeSearchUseIndex', label: 'Use ServiceNow\'s code search index when available', type: 'bool' },
    { key: 'codeSearchIncludeInactive', label: 'Include inactive scripts', type: 'bool' },
    { key: 'logPollSeconds', label: 'Log tail refresh', type: 'number', min: 2, max: 60, unit: 's' },
    { key: 'logMinutesBack', label: 'Log tail starts from', type: 'number', min: 1, max: 60, unit: 'min ago' },
    { key: 'slowThresholdMs', label: 'Slow transaction threshold', type: 'number', min: 200, max: 60000, step: 100, unit: 'ms' },
    { key: 'slowHours', label: 'Slow transactions from the last', type: 'number', min: 1, max: 168, unit: 'hours' },
    { key: 'atfPollSeconds', label: 'ATF progress check', type: 'number', min: 2, max: 60, unit: 's' },
  ] },
  { id: 'shortcuts', title: 'Keyboard shortcuts', items: [
    { key: 'quickAddShortcut', label: 'Quick-add to-do (works anywhere in Windows)', type: 'shortcut' },
    { key: 'shortcuts', label: 'In the app', type: 'shortcuts' },
  ] },
  { id: 'updates', title: 'Updates', items: [
    { key: 'updateRepo', label: 'GitHub repo for updates', type: 'text', restart: true, help: 'owner/repo whose Releases hold the installer. Leave empty to turn off.' },
  ] },
];

const DEFS = new Map(SCHEMA.flatMap((s) => s.items).map((d) => [d.key, d]));

/** Checks a value against its setting's type; returns the cleaned value or throws a readable error. */
export function validate(key: SettingKey, value: unknown, envIds: string[]): unknown {
  if (key === 'sidebarHidden') return (Array.isArray(value) ? value : []).filter((x) => (DEFAULTS.sidebarItems as string[]).includes(x) && x !== 'settings');
  const d = DEFS.get(key);
  if (!d) throw new Error(`Unknown setting ${key}`);
  switch (d.type) {
    case 'bool': return !!value;
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) throw new Error(`${d.label}: enter a number`);
      return Math.min(d.max, Math.max(d.min, n));
    }
    case 'select': {
      if (!d.options.some(([v]) => v === value)) throw new Error(`${d.label}: not an option`);
      return value;
    }
    case 'env': {
      if (key === 'defaultEnv' && value === '') return '';
      if (!envIds.includes(String(value))) throw new Error(`${d.label}: unknown environment`);
      return value;
    }
    case 'sound': {
      if (!['system', 'chime', 'ping', 'pop', 'none'].includes(String(value))) throw new Error('Unknown sound');
      return value;
    }
    case 'color': {
      if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error(`${d.label}: use a colour like #3ecf8e`);
      return value;
    }
    case 'url': {
      if (key === 'calendarIcsUrl' && !value) return '';
      try { const u = new URL(String(value)); if (!/^https?:$/.test(u.protocol)) throw new Error(); } catch { throw new Error(`${d.label}: enter a full https:// address`); }
      return String(value);
    }
    case 'shortcut': {
      if (!parseAccelerator(String(value))) throw new Error(`${d.label}: not a valid shortcut`);
      return String(value);
    }
    case 'shortcuts': {
      const v = value as Record<string, string>;
      const out = { ...DEFAULT_SHORTCUTS };
      for (const k of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
        if (v?.[k] === '') out[k] = '';
        else if (v?.[k]) {
          if (!parseAccelerator(v[k])) throw new Error(`${SHORTCUT_ACTIONS[k]}: "${v[k]}" isn't a valid shortcut`);
          out[k] = v[k];
        }
      }
      return out;
    }
    case 'sidebar': {
      const all = DEFAULTS.sidebarItems;
      const v = (value as string[]).filter((x) => (all as string[]).includes(x));
      return [...new Set([...v, ...all])];
    }
    case 'apps': {
      const v = (value as string[]).filter((x) => ['outlook', 'teams', 'claude'].includes(x));
      return v;
    }
    case 'path':
      return value === '' || value == null ? (key === 'snUtilsPath' ? null : DEFAULTS[key as 'bwPath']) : String(value);
    default:
      return String(value ?? '');
  }
}

export function validateEnvs(envs: Env[]): Env[] {
  if (!Array.isArray(envs) || !envs.length) throw new Error('Add at least one environment');
  const seen = new Set<string>();
  return envs.map((e, i) => {
    const id = String(e.id ?? '').trim();
    if (!/^[A-Za-z0-9_-]{1,20}$/.test(id)) throw new Error(`Environment ${i + 1}: name must be letters, numbers, - or _ (max 20)`);
    if (seen.has(id.toLowerCase())) throw new Error(`Two environments are called ${id}`);
    seen.add(id.toLowerCase());
    let url: URL;
    try { url = new URL(String(e.url)); } catch { throw new Error(`${id}: enter the instance address, e.g. https://dev12345.service-now.com`); }
    if (url.protocol !== 'https:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') throw new Error(`${id}: address must start with https://`);
    if (!/^#[0-9a-f]{6}$/i.test(String(e.color))) throw new Error(`${id}: colour must look like #60a5fa`);
    return {
      id, url: url.origin + url.pathname.replace(/\/$/, ''), color: e.color, prod: !!e.prod,
      bitwardenItem: String(e.bitwardenItem ?? '').trim() || undefined,
      allowHosts: (e.allowHosts ?? []).map((h) => String(h).trim()).filter(Boolean),
      autoLogin: e.autoLogin !== false,
    };
  });
}

// ---------- shortcuts ----------

export interface Accel { ctrl: boolean; shift: boolean; alt: boolean; key: string }

const KEY_ALIASES: Record<string, string> = { plus: '=', left: 'arrowleft', right: 'arrowright', up: 'arrowup', down: 'arrowdown', esc: 'escape', del: 'delete', return: 'enter' };

export function parseAccelerator(s: string): Accel | null {
  const parts = s.split('+').map((p) => p.trim()).filter(Boolean);
  // "Ctrl+=" and "Ctrl++" style
  if (s.endsWith('++')) parts.push('=');
  if (!parts.length) return null;
  const a: Accel = { ctrl: false, shift: false, alt: false, key: '' };
  for (const p of parts) {
    const l = p.toLowerCase();
    if (['ctrl', 'control', 'cmdorctrl', 'commandorcontrol', 'cmd', 'command'].includes(l)) a.ctrl = true;
    else if (l === 'shift') a.shift = true;
    else if (l === 'alt' || l === 'option') a.alt = true;
    else if (a.key) return null;
    else a.key = KEY_ALIASES[l] ?? l;
  }
  if (!a.key) return null;
  // Plain letters/digits need a modifier, or they'd fire while typing.
  if (!a.ctrl && !a.alt && a.key.length === 1) return null;
  return a;
}

/** The key of a keydown, independent of Shift (so Ctrl+Shift+1 is "1", not "!"). */
export function keyOf(code: string, key: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (code === 'Equal' || code === 'NumpadAdd') return '=';
  if (code === 'Minus' || code === 'NumpadSubtract') return '-';
  if (code === 'Space') return 'space';
  return key.toLowerCase();
}

export function matches(a: Accel, e: { ctrl: boolean; shift: boolean; alt: boolean; code: string; key: string }): boolean {
  return a.ctrl === e.ctrl && a.shift === e.shift && a.alt === e.alt && a.key === keyOf(e.code, e.key);
}

/** Our "Ctrl+Shift+K" → Electron's "CommandOrControl+Shift+K" for global shortcuts. */
export function toElectronAccelerator(s: string): string {
  const a = parseAccelerator(s);
  if (!a) return '';
  const key = a.key === 'space' ? 'Space' : a.key === '=' ? '=' : a.key.length === 1 ? a.key.toUpperCase() : a.key[0].toUpperCase() + a.key.slice(1);
  return [a.ctrl && 'CommandOrControl', a.alt && 'Alt', a.shift && 'Shift', key].filter(Boolean).join('+');
}
