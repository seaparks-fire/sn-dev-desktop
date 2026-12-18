// Local, personal data (to-dos, notes, time, snippets…). One JSON file in the user-data folder. No Electron imports.
import fs from 'fs';

export interface Todo { id: string; text: string; jobSysId?: string; jobNumber?: string; done: boolean; created: string; doneAt?: string }
export interface TimeEntry { jobSysId: string; jobNumber: string; start: string; end?: string }
/** html: the formatted note (text is its plain version, for search, Today and Claude). */
export interface JobNote { number: string; title: string; text: string; html?: string; updated: string; archived?: boolean }
/** A note not tied to a job; job optionally points at one for context. */
export interface FreeNote { id: string; title: string; html: string; text: string; created: string; updated: string; archived?: boolean; job?: { sysId: string; number: string } }
export interface ClosedJob { sysId: string; number: string; title: string; at: string }
export interface Snippet { id: string; name: string; code: string }
export interface SavedRequest { id: string; name: string; env: string; method: string; path: string; body: string }
export interface Release { id: string; updateSet: string; envs: Record<string, boolean>; checks: Record<string, boolean>; created: string }

export interface Bookmark { id: string; title: string; path: string; env: string; folder: string } // env '*' = every env
export interface HistoryItem { env: string; url: string; title: string; at: string }
export interface TabGroup { id: string; env: string; name: string; color: string; collapsed: boolean }
export interface SavedTab { id: string; env: string; url: string; title: string; groupId?: string; pinned?: boolean; zoom?: number }
export interface Session { tabs: SavedTab[]; groups: TabGroup[]; active: Record<string, string> }

export type WebAppName = 'outlook' | 'teams' | 'claude';
export type Sound = 'system' | 'chime' | 'ping' | 'pop' | 'none';
export interface NotifyPref { enabled: boolean; sound: Sound }
export interface NotifyPrefs { outlook: NotifyPref; teams: NotifyPref; claude: NotifyPref; jobs: NotifyPref; quietWhenVisible: boolean; muteUntil: string | null }
/** pinned: stays docked beside the page (never floats over it or closes when you click the page). */
export interface Panel { open: boolean; app: WebAppName; side: 'left' | 'right'; width: number; pinned: boolean }

export interface Data {
  todos: Todo[];
  focus: string[]; // "job:<sysId>" or "todo:<id>", max 3
  time: TimeEntry[];
  notes: Record<string, JobNote>; // by job sys_id
  closed: ClosedJob[];
  alerted: Record<string, true>; // "<sysId>:<kind>:<yyyy-mm-dd>"
  snippets: Snippet[];
  requests: SavedRequest[];
  releases: Release[];
  clones: Record<string, { next?: string; last?: string }>; // by env id, yyyy-mm-dd
  bookmarks: Bookmark[];
  history: HistoryItem[];
  /** Dev tools pinned to the sidebar, in order. */
  pinnedTools: string[];
  /** Notes not tied to a job. */
  freeNotes: FreeNote[];
  /** Where the meeting window was last. */
  /** Clone warnings you've dismissed: env -> the clone date dismissed. */
  cloneDismissed?: Record<string, string>;
  meetingBounds?: { x: number; y: number; width: number; height: number };
  session: Session;
  bookmarksBar: boolean;
  sidebarCollapsed: boolean;
  /** The day you last pressed Start my day (YYYY-MM-DD). */
  dayStarted: string;
  panel: Panel;
  notify: NotifyPrefs;
  window: { width: number; height: number; x?: number; y?: number; maximized: boolean } | null;
}

const EMPTY: Data = { todos: [], focus: [], time: [], notes: {}, closed: [], alerted: {}, snippets: [], requests: [], releases: [], clones: {}, bookmarks: [], history: [], pinnedTools: [], freeNotes: [], session: { tabs: [], groups: [], active: {} }, bookmarksBar: true, sidebarCollapsed: false, dayStarted: '',
  panel: { open: false, app: 'teams', side: 'right', width: 480, pinned: false },
  notify: {
    outlook: { enabled: true, sound: 'chime' }, teams: { enabled: true, sound: 'pop' }, claude: { enabled: false, sound: 'none' },
    jobs: { enabled: true, sound: 'ping' }, quietWhenVisible: true, muteUntil: null,
  },
  window: null,
};

export class Store {
  data: Data;
  constructor(private file: string) {
    let text: string | null = null;
    try { text = fs.readFileSync(file, 'utf8'); } catch { /* first run */ }
    try {
      const saved = JSON.parse(text ?? '{}');
      this.data = { ...structuredClone(EMPTY), ...saved, notify: { ...EMPTY.notify, ...saved.notify }, panel: { ...EMPTY.panel, ...saved.panel } };
    } catch {
      // Unreadable file: keep a copy rather than silently losing your to-dos and notes.
      if (text) fs.copyFileSync(file, `${file}.corrupt-${Date.now()}`);
      this.data = structuredClone(EMPTY);
    }
  }
  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file); // atomic-ish, so a crash can't leave half a file
  }
}

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
