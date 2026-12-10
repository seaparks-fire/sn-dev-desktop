// Export / import of local data. Import merges, so nothing already here is lost. No Electron imports.
import type { Data } from './store';

export function exportData(d: Data): string {
  const { alerted: _skip, ...keep } = d; // notification bookkeeping isn't worth backing up
  return JSON.stringify({ app: 'sn-dev-desktop', version: 1, exported: new Date().toISOString(), data: keep }, null, 1);
}

export function importData(current: Data, text: string): { data: Data; added: number } {
  const parsed = JSON.parse(text);
  if (parsed?.app !== 'sn-dev-desktop' || !parsed.data) throw new Error("That file isn't an SN Dev Desktop backup");
  const inc = parsed.data as Partial<Data>;
  const d: Data = structuredClone(current);
  let added = 0;
  const byId = <T extends { id: string }>(mine: T[], theirs: T[] | undefined) => {
    const ids = new Set(mine.map((x) => x.id));
    for (const x of theirs ?? []) if (!ids.has(x.id)) { mine.push(x); added++; }
  };
  byId(d.todos, inc.todos);
  byId(d.snippets, inc.snippets);
  byId(d.requests, inc.requests);
  byId(d.releases, inc.releases);
  byId(d.bookmarks, inc.bookmarks);
  for (const [k, n] of Object.entries(inc.notes ?? {})) {
    if (!d.notes[k] || d.notes[k].updated < n.updated) { d.notes[k] = n; added++; }
  }
  const seenTime = new Set(d.time.map((e) => `${e.jobSysId}|${e.start}`));
  for (const e of inc.time ?? []) if (!seenTime.has(`${e.jobSysId}|${e.start}`)) { d.time.push(e); added++; }
  const seenClosed = new Set(d.closed.map((c) => `${c.sysId}|${c.at}`));
  for (const c of inc.closed ?? []) if (!seenClosed.has(`${c.sysId}|${c.at}`)) d.closed.push(c);
  for (const [env, c] of Object.entries(inc.clones ?? {})) d.clones[env] ??= c;
  return { data: d, added };
}
