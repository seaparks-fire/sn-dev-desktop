// Pure helpers for the Today view, time tracking and wrap-ups. No Electron imports.
import type { Data, TimeEntry } from './store';
import type { Job } from './work';

/** ServiceNow raw datetimes are UTC "YYYY-MM-DD HH:mm:ss". */
export function snDate(raw: string): Date | null {
  if (!raw) return null;
  const d = new Date(raw.replace(' ', 'T') + 'Z');
  return isNaN(+d) ? null : d;
}

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function dueStatus(job: Job, now: Date, soonHours = 24): 'overdue' | 'today' | 'soon' | null {
  const due = snDate(job.due);
  if (!due) return null;
  if (due < now) return 'overdue';
  if (dayKey(due) === dayKey(now)) return 'today';
  if (+due - +now < soonHours * 3600_000) return 'soon';
  return null;
}

function overlapMs(e: TimeEntry, from: Date, to: Date, now: Date): number {
  const s = Math.max(+new Date(e.start), +from);
  const end = Math.min(e.end ? +new Date(e.end) : +now, +to);
  return Math.max(0, end - s);
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
/** Start of the week, 00:00 local (Monday unless weekStartsOn is 'sun'). */
export function startOfWeek(d: Date, weekStartsOn: 'mon' | 'sun' = 'mon') {
  const s = startOfDay(d);
  s.setDate(s.getDate() - (weekStartsOn === 'sun' ? s.getDay() : (s.getDay() + 6) % 7));
  return s;
}

export function totals(time: TimeEntry[], from: Date, to: Date, now: Date): { jobNumber: string; ms: number }[] {
  const by = new Map<string, number>();
  for (const e of time) {
    const ms = overlapMs(e, from, to, now);
    if (ms > 0) by.set(e.jobNumber, (by.get(e.jobNumber) ?? 0) + ms);
  }
  return [...by].map(([jobNumber, ms]) => ({ jobNumber, ms })).sort((a, b) => b.ms - a.ms);
}

export const hours = (ms: number) => (Math.round(ms / 360_000) / 10).toFixed(1) + ' h';

export function weekText(d: Data, now: Date, weekStartsOn: 'mon' | 'sun' = 'mon'): string {
  const from = startOfWeek(now, weekStartsOn);
  const t = totals(d.time, from, now, now);
  if (!t.length) return 'No time logged this week.';
  const sum = t.reduce((a, b) => a + b.ms, 0);
  return [`Week from ${dayKey(from)}`, ...t.map((x) => `${x.jobNumber}\t${hours(x.ms)}`), `Total\t${hours(sum)}`].join('\n');
}

function dayActivity(d: Data, jobs: Job[], from: Date, to: Date, now: Date) {
  const time = totals(d.time, from, to, now);
  const closed = d.closed.filter((c) => +new Date(c.at) >= +from && +new Date(c.at) < +to);
  const done = d.todos.filter((t) => t.doneAt && +new Date(t.doneAt) >= +from && +new Date(t.doneAt) < +to);
  return { time, closed, done };
}

export function wrapText(d: Data, jobs: Job[], now: Date): string {
  const { time, closed, done } = dayActivity(d, jobs, startOfDay(now), now, now);
  const open = d.todos.filter((t) => !t.done);
  return [
    `Wrap-up ${dayKey(now)}`,
    '',
    'Closed: ' + (closed.map((c) => `${c.number} ${c.title}`).join('; ') || 'none'),
    'Done: ' + (done.map((t) => t.text).join('; ') || 'none'),
    'Time: ' + (time.map((t) => `${t.jobNumber} ${hours(t.ms)}`).join(', ') || 'none logged'),
    'Carried to tomorrow: ' + (open.map((t) => t.text).join('; ') || 'nothing'),
  ].join('\n');
}

export function standupText(d: Data, jobs: Job[], now: Date, skipWeekend = true): string {
  // "Yesterday" = previous working day (Friday on a Monday) unless weekends count.
  const today = startOfDay(now);
  const prev = new Date(today);
  do prev.setDate(prev.getDate() - 1); while (skipWeekend && (prev.getDay() === 0 || prev.getDay() === 6));
  const y = dayActivity(d, jobs, prev, new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + 1), now);
  const worked = [...new Set([...y.time.map((t) => t.jobNumber), ...y.closed.map((c) => c.number)])];
  const focus = d.focus.map((f) => {
    if (f.startsWith('job:')) { const j = jobs.find((x) => x.sysId === f.slice(4)); return j && `${j.number} ${j.shortDescription}`; }
    return d.todos.find((t) => t.id === f.slice(5))?.text;
  }).filter(Boolean);
  const overdue = jobs.filter((j) => dueStatus(j, now) === 'overdue').map((j) => j.number);
  return [
    'Yesterday: ' + ([...worked.map((n) => `worked on ${n}`), ...y.closed.map((c) => `closed ${c.number}`), ...y.done.map((t) => t.text)].join('; ') || 'nothing logged'),
    'Today: ' + (focus.join('; ') || 'not set (star up to 3 focus items)'),
    'Blockers: ' + (overdue.length ? `overdue: ${overdue.join(', ')}` : 'none'),
  ].join('\n');
}
