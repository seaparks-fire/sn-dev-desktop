// Meetings and email for Today: parse what Outlook shows on screen (or a published .ics calendar),
// and work out next meeting / meeting load / dev time left. No Electron imports, so it's unit tested.
import ical, { VEvent } from 'node-ical';

/** label: Outlook's own description of the event, used to find and open it again. */
export interface Meeting { id: string; title: string; start: string; end: string; allDay: boolean; online: boolean; label?: string }
export interface Mail { id: string; from: string; subject: string; when: string; unread: boolean; preview: string }

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const TIME = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*([ap]\.?\s?m\.?)?`;

function toMinutes(h: string, m: string | undefined, ap: string | undefined): number {
  let hour = Number(h) % 24;
  const pm = ap && /p/i.test(ap);
  const am = ap && /a/i.test(ap);
  if (pm && hour < 12) hour += 12;
  if (am && hour === 12) hour = 0;
  return hour * 60 + Number(m ?? 0);
}

/** A date in the label ("11 December 2026" or "December 11, 2026"), else the given day. */
function dateIn(label: string, fallback: Date): Date {
  const l = label.toLowerCase();
  const m1 = l.match(/(\d{1,2})(?:st|nd|rd|th)? (january|february|march|april|may|june|july|august|september|october|november|december),? (\d{4})/);
  const m2 = l.match(/(january|february|march|april|may|june|july|august|september|october|november|december) (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})/);
  if (m1) return new Date(Number(m1[3]), MONTHS.indexOf(m1[2]), Number(m1[1]));
  if (m2) return new Date(Number(m2[3]), MONTHS.indexOf(m2[1]), Number(m2[2]));
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate());
}

/**
 * Outlook on the web describes each calendar event in its accessibility label, e.g.
 * "Team standup, 9:00 am to 9:15 am, Friday, 11 December 2026, Microsoft Teams Meeting, Busy".
 * Returns null for anything that isn't an event.
 */
export function parseEventLabel(label: string, day: Date): Meeting | null {
  const text = label.replace(/\s+/g, ' ').trim();
  const d = dateIn(text, day);
  const online = /teams meeting|online meeting|join/i.test(text);
  const allDay = text.match(/^(.*?),\s*all[- ]day\b/i);
  if (allDay) {
    const start = new Date(d);
    const end = new Date(d); end.setDate(end.getDate() + 1);
    return { id: `${allDay[1]}|${start.toISOString()}`, title: allDay[1].trim(), start: start.toISOString(), end: end.toISOString(), allDay: true, online, label };
  }
  const m = text.match(new RegExp(`^(.*?),\\s*${TIME}\\s*(?:to|-|–)\\s*${TIME}`, 'i'));
  if (!m || !m[1].trim()) return null;
  const [, title, h1, m1, ap1, h2, m2, ap2] = m;
  // "9 to 10:30 am": the first time borrows the second's am/pm.
  const s = toMinutes(h1, m1, ap1 ?? ap2);
  let e = toMinutes(h2, m2, ap2);
  if (e <= s) e += 24 * 60; // runs past midnight
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, s);
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, e);
  return { id: `${title.trim()}|${start.toISOString()}`, title: title.trim(), start: start.toISOString(), end: end.toISOString(), allDay: false, online, label };
}

export function meetingsFromLabels(labels: string[], day: Date): Meeting[] {
  const seen = new Set<string>();
  const out: Meeting[] = [];
  for (const l of labels) {
    const m = parseEventLabel(l, day);
    if (m && !seen.has(m.id)) { seen.add(m.id); out.push(m); }
  }
  return onDay(out, day);
}

/** Meetings on a given local day from an .ics calendar, with recurring meetings and their exceptions expanded. */
export function meetingsFromIcs(text: string, day: Date): Meeting[] {
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const to = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59);
  const out: Meeting[] = [];
  for (const c of Object.values(ical.sync.parseICS(text))) {
    if (!c || c.type !== 'VEVENT') continue;
    const ev = c as VEvent;
    if (String(ev.status ?? '').toUpperCase() === 'CANCELLED') continue;
    for (const inst of ical.expandRecurringEvent(ev, { from, to })) {
      const title = String((inst.summary as unknown as { val?: string })?.val ?? inst.summary ?? 'Meeting');
      const start = new Date(inst.start);
      const end = new Date(inst.end ?? inst.start);
      const loc = String((ev.location as unknown as { val?: string })?.val ?? ev.location ?? '');
      out.push({ id: `${ev.uid}|${start.toISOString()}`, title, start: start.toISOString(), end: end.toISOString(), allDay: !!inst.isFullDay, online: /teams|zoom|webex|meet/i.test(loc + ' ' + String(ev.description ?? '')) });
    }
  }
  return onDay(out, day);
}

function onDay(ms: Meeting[], day: Date): Meeting[] {
  const s = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const e = s + 86400_000;
  return ms.filter((m) => new Date(m.start).getTime() < e && new Date(m.end).getTime() > s)
    .sort((a, b) => Number(a.allDay) - Number(b.allDay) || a.start.localeCompare(b.start));
}

export function nextMeeting(ms: Meeting[], now: Date): Meeting | undefined {
  return ms.find((m) => !m.allDay && new Date(m.end) > now);
}

export function currentMeeting(ms: Meeting[], now: Date): Meeting | undefined {
  return ms.find((m) => !m.allDay && new Date(m.start) <= now && new Date(m.end) > now);
}

/** Minutes of meetings, and free minutes left between now and the end of the work day (overlaps merged). */
export function dayLoad(ms: Meeting[], now: Date, workStartHour: number, workEndHour: number) {
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), workStartHour).getTime();
  const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), workEndHour).getTime();
  const spans = ms.filter((m) => !m.allDay).map((m) => [Math.max(dayStart, +new Date(m.start)), Math.min(dayEnd, +new Date(m.end))] as [number, number])
    .filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && sp[0] <= last[1]) last[1] = Math.max(last[1], sp[1]); else merged.push([...sp]);
  }
  const meetingMin = merged.reduce((a, [x, y]) => a + (y - x), 0) / 60000;
  const from = Math.max(+now, dayStart);
  let free = Math.max(0, dayEnd - from);
  for (const [a, b] of merged) free -= Math.max(0, Math.min(b, dayEnd) - Math.max(a, from));
  return { meetingMinutes: Math.round(meetingMin), freeMinutesLeft: Math.round(Math.max(0, free) / 60000) };
}

/**
 * Outlook's message list: each item's visible text is usually sender, subject, time, preview on separate lines,
 * and its label says "Unread" for unread mail. Best effort; returns what it can recognise.
 */
export function parseMailItems(items: { label: string; text: string; id: string }[]): Mail[] {
  const out: Mail[] = [];
  for (const it of items) {
    const lines = it.text.split('\n').map((l) => l.trim()).filter((l) => l && !/^(unread|flagged|pinned|has attachments?|important|external)$/i.test(l));
    if (lines.length < 2) continue;
    const timeIdx = lines.findIndex((l, i) => i > 0 && /^(\d{1,2}[:.]\d{2}\s*([ap]\.?m\.?)?|yesterday|mon|tue|wed|thu|fri|sat|sun|\d{1,2}\/\d{1,2}(\/\d{2,4})?)\b/i.test(l));
    const subject = lines[1];
    out.push({
      id: it.id || `${lines[0]}|${subject}`,
      from: lines[0],
      subject,
      when: timeIdx > 0 ? lines[timeIdx] : '',
      unread: /\bunread\b/i.test(it.label) || /^unread\b/i.test(it.text),
      preview: lines.filter((_, i) => i > 1 && i !== timeIdx).join(' ').slice(0, 160),
    });
  }
  return out;
}

/** Runs inside Outlook's page: collects event labels from the calendar view. */
export const READ_CALENDAR = `(() => {
  const labels = new Set();
  for (const el of document.querySelectorAll('[aria-label]')) {
    const l = el.getAttribute('aria-label') || '';
    if (/\\d{1,2}([:.]\\d{2})?\\s*([ap]\\.?\\s?m\\.?)?\\s*(to|-|–)\\s*\\d{1,2}/i.test(l) || /,\\s*all[- ]day\\b/i.test(l)) labels.add(l);
  }
  return [...labels].slice(0, 200);
})()`;

/** Runs inside Outlook's page: collects message-list items (label + visible text). */
export const READ_INBOX = `(() => {
  const list = document.querySelector('[role="listbox"]') || document.querySelector('[role="grid"]');
  if (!list) return null;
  const items = [...list.querySelectorAll('[role="option"], [role="row"]')].slice(0, 30);
  return items.map((el) => ({ label: el.getAttribute('aria-label') || '', text: (el.innerText || '').slice(0, 600), id: el.getAttribute('data-convid') || el.id || '' }));
})()`;

/**
 * Runs inside Teams or Outlook: clicks the chat or email that matches (by Outlook's conversation id, else by text),
 * as if you'd clicked it in the list. Picks the tightest match, so a folder holding the chat isn't clicked instead.
 */
export function openItemScript(app: 'teams' | 'outlook', key: { id?: string; text?: string }) {
  const sel = app === 'teams' ? '[role="treeitem"], [data-tid*="chat-list-item"], [role="listitem"]' : '[role="option"], [role="row"]';
  return `(() => {
    const norm = (s) => String(s || '').toLowerCase().replace(/\\s+/g, ' ').trim();
    const id = ${JSON.stringify(key.id || '')};
    const want = norm(${JSON.stringify(key.text || '')});
    let el = id ? (document.querySelector('[data-convid="' + CSS.escape(id) + '"]') || document.getElementById(id)) : null;
    if (!el && want) {
      const hits = [...document.querySelectorAll(${JSON.stringify(sel)})]
        .filter((e) => norm((e.getAttribute('aria-label') || '') + ' ' + e.innerText).includes(want));
      hits.sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
      el = hits[0] || null;
    }
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.click();
    return true;
  })()`;
}

/** Runs inside Outlook: the Inbox's unread count from the folder list ("Inbox 12" / "Inbox, 12 unread"), else unread rows, else null. */
export const READ_UNREAD = `(() => {
  const folders = [...document.querySelectorAll('[role="treeitem"], [role="option"], a, div[title]')];
  for (const f of folders) {
    const l = (f.getAttribute('aria-label') || f.getAttribute('title') || f.innerText || '').replace(/\\s+/g, ' ').trim();
    if (!/^inbox\\b/i.test(l) || l.length > 60) continue;
    const m = l.match(/(\\d+)\\s*unread/i) || l.match(/^inbox[,\\s]+(\\d+)\\b/i);
    return m ? Number(m[1]) : 0;
  }
  const list = document.querySelector('[role="listbox"]') || document.querySelector('[role="grid"]');
  if (!list) return null;
  return [...list.querySelectorAll('[role="option"], [role="row"]')].filter((r) => /^unread\\b/i.test(r.getAttribute('aria-label') || '')).length;
})()`;

/** Runs inside Outlook's calendar: opens the event with this label (or, failing that, title). True if found. */
export function openEventScript(label: string, title: string) {
  return `(() => {
    const label = ${JSON.stringify(label)}, title = ${JSON.stringify(title)};
    const all = [...document.querySelectorAll('[aria-label]')];
    const el = all.find((e) => e.getAttribute('aria-label') === label) || all.find((e) => (e.getAttribute('aria-label') || '').startsWith(title + ','));
    if (!el) return false;
    el.scrollIntoView({ block: 'center' });
    el.click();
    return true;
  })()`;
}

/** Runs inside Outlook with an event open: its Teams join link, if it shows one. */
export const READ_JOIN_LINK = `(() => {
  const a = [...document.querySelectorAll('a[href]')].find((x) => /meetup-join|teams\\.(microsoft|live)\\.com\\/meet\\//i.test(x.href));
  return a ? a.href : null;
})()`;
