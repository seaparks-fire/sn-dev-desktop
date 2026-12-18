// Today, My work, Notes and Code search pages.
'use strict';

function dueStatus(j, now = new Date()) {
  const d = snDate(j.due);
  if (!d || isNaN(d)) return null;
  if (d < now) return 'overdue';
  if (dayKey(d) === dayKey(now)) return 'today';
  if (d - now < S.cfg.dueSoonHours * 3600e3) return 'soon';
  return null;
}
const DUE_LABEL = { overdue: 'Overdue', today: 'Due today', soon: 'Due soon' };
const prioClass = (p) => 'pill p' + (String(p).match(/^\d/) || [''])[0];
const allJobs = () => [...S.jobs, ...S.queue];
const running = () => (S.cfg.timeTracking ? S.store.time.find((e) => !e.end) : undefined);
const isFocus = (key) => S.store.focus.includes(key);
const star = (key, label) => h('button', {
  class: 'star', 'aria-pressed': String(isFocus(key)), 'aria-label': `${isFocus(key) ? 'Remove from' : 'Add to'} focus: ${label}`,
  title: `Focus (max ${S.cfg.focusLimit})`, onclick: () => act(() => api.call('focus:toggle', key)),
}, isFocus(key) ? '★' : '☆');
const goJob = (sysId) => { UI.selectedJob = sysId; UI.workFilter = 'all'; api.call('show', 'work'); };
function copyBox(text) {
  return h('div', { class: 'card' }, h('pre', { class: 'note', style: 'margin:0;font:inherit' }, text), h('div', {}, h('button', { onclick: () => api.call('copy', text) }, 'Copy')));
}
function totalsBy(time, from, now) {
  const by = new Map();
  for (const e of time) {
    const ms = Math.min(e.end ? new Date(e.end) : now, now) - Math.max(new Date(e.start), from);
    if (ms > 0) by.set(e.jobNumber, (by.get(e.jobNumber) || 0) + ms);
  }
  return [...by].map(([jobNumber, ms]) => ({ jobNumber, ms })).sort((a, b) => b.ms - a.ms);
}

// ---------- Today ----------

function greeting(now) {
  const hr = now.getHours();
  return hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
/** "9:00–9:30 am", or "11:30 am–12:15 pm" when it crosses midday: short enough for one line. */
const rangeOf = (a, b) => {
  const [x, y] = [timeOf(a), timeOf(b)];
  const suf = (t) => t.replace(/^[\d:.\s]+/, '');
  return suf(x) === suf(y) ? `${x.slice(0, x.length - suf(x).length).trim()}–${y}` : `${x}–${y}`;
};
const minsUntil = (iso, now = new Date()) => Math.round((new Date(iso) - now) / 60000);
const fmtMins = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`);
const nextMeeting = (now = new Date()) => S.meetings.find((m) => !m.allDay && new Date(m.end) > now);
const inMeeting = (now = new Date()) => S.meetings.find((m) => !m.allDay && new Date(m.start) <= now && new Date(m.end) > now);

/** Meeting minutes today and free minutes left in the work day (same maths as the main process). */
function dayLoad(now) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), S.cfg.workStartHour).getTime();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), S.cfg.workEndHour).getTime();
  const spans = S.meetings.filter((m) => !m.allDay).map((m) => [Math.max(start, +new Date(m.start)), Math.min(end, +new Date(m.end))]).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const sp of spans) { const l = merged[merged.length - 1]; if (l && sp[0] <= l[1]) l[1] = Math.max(l[1], sp[1]); else merged.push([...sp]); }
  const from = Math.max(+now, start);
  let free = Math.max(0, end - from);
  for (const [a, b] of merged) free -= Math.max(0, Math.min(b, end) - Math.max(a, from));
  return { meeting: Math.round(merged.reduce((a, [x, y]) => a + (y - x), 0) / 60000), free: Math.round(Math.max(0, free) / 60000) };
}

/** One glance at the start of the day: what's urgent, what's waiting, and the one thing to do first. */
function briefing(now) {
  const overdue = S.jobs.filter((j) => dueStatus(j, now) === 'overdue');
  const today = S.jobs.filter((j) => dueStatus(j, now) === 'today');
  const p1 = S.jobs.filter((j) => /^[12]\b/.test(j.priority));
  const open = S.store.todos.filter((t) => !t.done);
  // Only what needs you soon: what's due, and the next meeting. Counts live on the cards and in the sidebar.
  const nm = nextMeeting(now);
  const cur = inMeeting(now);
  const facts = [
    overdue.length && h('span', { class: 'pill p2' }, `${overdue.length} overdue`),
    today.length && h('span', { class: 'pill p3' }, `${today.length} due today`),
    S.calendar.source && (cur ? h('span', { class: 'pill p3' }, `In ${cur.title} until ${timeOf(cur.end)}`)
      : nm ? h('span', { class: 'pill' + (minsUntil(nm.start, now) <= 15 ? ' p3' : '') }, `Next: ${nm.title} at ${timeOf(nm.start)} (in ${fmtMins(Math.max(0, minsUntil(nm.start, now)))})`)
        : S.meetings.length ? h('span', { class: 'pill' }, 'No more meetings today') : null),
  ].filter(Boolean);
  // Suggest exactly one next step, so there's no deciding to do.
  const firstFocus = S.store.focus[0];
  const next = overdue[0] || today[0] || (firstFocus && firstFocus.startsWith('job:') && S.jobs.find((j) => j.sysId === firstFocus.slice(4))) || p1[0];
  const nextTodo = !next && open[0];
  return h('div', { class: 'card hero' },
    h('div', { class: 'hero-top' }, h('h2', {}, `${greeting(now)}${S.cfg.userName ? ', ' + S.cfg.userName : ''}`),
      h('span', { class: 'muted' }, now.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' }), ' · synced ', S.syncing ? 'now…' : ago(S.lastSync))),
    S.store.dayStarted !== dayKey(now) && now.getHours() < S.cfg.workEndHour
      ? h('div', { class: 'toolbar', style: 'margin:0' },
        h('button', { class: 'primary', onclick: startDay, title: `${S.bw.unlocked ? '' : 'Unlock Bitwarden, '}sync your jobs and sign in to ${S.cfg.envs.map((e) => e.id).join(', ')}` }, 'Start my day'),
        h('span', { class: 'muted' }, `${S.bw.unlocked ? '' : 'Unlocks Bitwarden, '}syncs and signs in to ${S.cfg.envs.map((e) => e.id).join(', ')}`))
      : !S.bw.unlocked ? h('div', { class: 'toolbar', style: 'margin:0' }, h('span', {}, 'Unlock Bitwarden to log in and sync your jobs.'), h('button', { class: 'primary', onclick: openUnlock }, 'Unlock')) : null,
    leftOff(now),
    facts.length ? h('div', { class: 'toolbar', style: 'margin:0' }, ...facts) : null,
    S.pausedForMeeting ? h('div', { class: 'nextup' }, `Timer on ${S.pausedForMeeting.jobNumber} paused for ${S.pausedForMeeting.title}.`, h('button', { onclick: () => api.call('resume:paused') }, `▶ Resume ${S.pausedForMeeting.jobNumber} now`)) : null,
    next ? h('div', { class: 'nextup' }, h('span', { class: 'section-label' }, 'Start with'), ' ',
      h('button', { class: 'link', onclick: () => goJob(next.sysId) }, next.number), ' ', next.shortDescription, ' ',
      S.focusSession ? null : focusButtons(next.sysId))
      : nextTodo ? h('div', { class: 'nextup' }, h('span', { class: 'section-label' }, 'Start with'), ' ', nextTodo.text)
        : S.jobs.length ? null : h('div', { class: 'muted' }, 'Nothing urgent. Good time for focused dev work.'));
}

/** Shown until the basics are configured, so a half-set-up app says what's missing instead of failing quietly. */
function setupCard() {
  const todo = [];
  if (S.cfg.envs.some((e) => /YOUR-/i.test(e.url))) todo.push(['Set your TEST and PROD addresses', 'envs']);
  if (!S.cfg.snUtilsPath) todo.push(['Point the app at your SN Utils folder', 'browser']);
  if (/\/projects\/?$/.test(S.cfg.claudeProjectUrl)) todo.push(['Paste your Claude Project\'s address', 'claude']);
  if (!todo.length) return null;
  return h('div', { class: 'card warn' }, h('div', { class: 'section-label' }, 'Finish setting up'),
    h('ul', { class: 'plain' }, ...todo.map(([text, sec]) => h('li', {}, '• ', text, ' ', h('button', { class: 'link plain', onclick: () => { UI.optionsSection = sec; UI.optionsQuery = ''; api.call('show', 'settings'); } }, 'Open')))),
    h('div', {}, h('button', { onclick: () => { UI.optionsSection = 'selftest'; api.call('show', 'settings'); api.call('selftest'); } }, 'Run self-test')));
}

/** The job you were last timing today, for picking up after a meeting. */
function lastTimedJob() {
  const today = dayKey(new Date());
  const last = [...S.store.time].reverse().find((e) => e.end && dayKey(new Date(e.start)) === today);
  return last && allJobs().find((j) => j.sysId === last.jobSysId);
}

const focusButtons = (sysId) => [
  h('button', { onclick: () => act(() => api.call('focus:start', S.cfg.focusMinutes, sysId)), title: 'Start the timer and silence alerts' }, `Focus ${S.cfg.focusMinutes} min`),
  h('button', { onclick: () => act(() => api.call('focus:start', S.cfg.focusLongMinutes, sysId)) }, `${S.cfg.focusLongMinutes} min`),
];

function cloneWarnings() {
  const today0 = new Date(dayKey(new Date()));
  const soon = Object.entries(S.store.clones).filter(([, c]) => c.next && (new Date(c.next) - new Date()) / 864e5 <= 14 && new Date(c.next) >= today0);
  if (!soon.length) return null;
  return h('div', { class: 'card warn' }, h('div', { class: 'section-label' }, 'Upcoming clones'),
    ...soon.map(([env, c]) => h('div', {}, h('strong', {}, env), ` is cloned over on ${new Date(c.next).toLocaleDateString('en-AU')}. Export or finish your in-progress update sets first. `,
      h('button', { class: 'link plain', onclick: () => { TOOLS_UI.tool = 'preflight'; TOOLS_UI.env = env; api.call('show', 'tools'); } }, 'See my update sets'))));
}

let dragTodo = null;
PAGES.today = function () {
  const now = new Date();
  const todos = S.store.todos.filter((t) => !t.done);
  const doneToday = S.store.todos.filter((t) => t.done && t.doneAt && dayKey(new Date(t.doneAt)) === dayKey(now));
  const due = S.jobs.filter((j) => dueStatus(j, now)).sort((a, b) => snDate(a.due) - snDate(b.due));

  const focusItems = S.store.focus.map((key) => {
    if (key.startsWith('job:')) {
      const j = allJobs().find((x) => x.sysId === key.slice(4));
      return j && h('li', {}, star(key, j.number), ' ', h('button', { class: 'link', onclick: () => goJob(j.sysId) }, j.number), ' ', j.shortDescription);
    }
    const t = S.store.todos.find((x) => x.id === key.slice(5));
    return t && h('li', {}, star(key, t.text), ' ', t.text);
  }).filter(Boolean);

  const addForm = h('form', { class: 'toolbar', onsubmit: async (e) => {
    e.preventDefault();
    const [i, sel] = [e.target.querySelector('input'), e.target.querySelector('select')];
    if (!i.value.trim()) return;
    await act(() => api.call('todo:add', i.value, sel.value || undefined));
    i.value = '';
    render(true);
    $('todoinput').focus();
  } }, h('input', { id: 'todoinput', placeholder: 'Add a to-do', title: `${S.cfg.quickAddShortcut} adds one from anywhere`, 'aria-label': 'New to-do', style: 'flex:1 1 140px; min-width:0' }),
  h('select', { 'aria-label': 'Link to a job', style: 'flex:0 1 130px; min-width:0' }, h('option', { value: '' }, 'No job'), ...S.jobs.map((j) => h('option', { value: j.sysId }, `${j.number} · ${j.shortDescription.slice(0, 40)}`))),
  h('button', { class: 'primary', style: 'flex:none' }, 'Add'));

  const todoRow = (t) => h('li', {
    class: 'todo', draggable: t.done ? null : 'true',
    ondragstart: () => { dragTodo = t.id; }, ondragover: (e) => e.preventDefault(),
    ondrop: (e) => { e.preventDefault(); if (dragTodo && dragTodo !== t.id) api.call('todo:move', dragTodo, t.id); dragTodo = null; },
  },
  t.done ? null : h('span', { class: 'grip', 'aria-hidden': 'true', title: 'Drag to reorder' }, '⋮⋮'),
  h('input', { type: 'checkbox', checked: t.done, 'aria-label': `Done: ${t.text}`, onchange: () => act(() => api.call('todo:toggle', t.id)) }),
  h('span', { class: t.done ? 'muted strike' : '', style: 'flex:1', title: 'Double-click to edit', ondblclick: async () => {
    if (t.done) return;
    const r = await askForm('Edit to-do', [{ name: 'text', label: 'To-do', value: t.text }]);
    if (r) act(() => api.call('todo:edit', t.id, r.text));
  } }, t.text, t.jobNumber ? h('button', { class: 'pill linkpill', onclick: () => goJob(t.jobSysId) }, t.jobNumber) : null),
  t.done ? null : star('todo:' + t.id, t.text),
  h('button', { class: 'icon', 'aria-label': `Delete ${t.text}`, onclick: () => act(() => api.call('todo:delete', t.id)) }, ic('close')));

  const r = running();
  const todayTotals = totalsBy(S.store.time, new Date(now.getFullYear(), now.getMonth(), now.getDate()), now);
  const loggedToday = todayTotals.reduce((a, b) => a + b.ms, 0);
  const textBtn = (kind, label) => h('button', { onclick: async () => { UI.todayText = { title: label, text: await api.call('text', kind) }; render(true); } }, label);

  return [
    setupCard(),
    wrapCard(loggedToday),
    briefing(now),
    h('div', { class: 'split' },
      h('div', { class: 'list col' },
        cloneWarnings(),
        h('div', { class: 'card' }, h('div', { class: 'section-label' }, `Focus (${S.store.focus.length}/${S.cfg.focusLimit})`),
          focusItems.length ? h('ul', { class: 'plain' }, ...focusItems) : h('div', { class: 'muted' }, `Star up to ${S.cfg.focusLimit} jobs or to-dos to focus on today.`)),
        h('div', { class: 'card' }, h('div', { class: 'section-label' }, 'Due and overdue'),
          due.length ? h('ul', { class: 'plain' }, ...due.map((j) => h('li', {}, h('span', { class: 'pill p2' }, DUE_LABEL[dueStatus(j, now)]), ' ',
            h('button', { class: 'link', onclick: () => goJob(j.sysId) }, j.number), ' ', j.shortDescription, ' ', h('span', { class: 'muted' }, fmtWhen(j.due)))))
            : h('div', { class: 'muted' }, `Nothing due in the next ${S.cfg.dueSoonHours} hours.`)),
        h('div', { class: 'card' }, h('div', { class: 'section-label' }, `To-dos (${todos.length})`), addForm,
          todos.length ? h('ul', { class: 'plain' }, ...todos.map(todoRow)) : null,
          doneToday.length ? h('details', {}, h('summary', { class: 'muted' }, `Done today (${doneToday.length})`), h('ul', { class: 'plain' }, ...doneToday.map(todoRow))) : null,
          S.store.todos.some((t) => t.done) ? h('div', {}, h('button', { onclick: () => act(() => api.call('todo:clearDone')) }, 'Clear finished to-dos')) : null)),
      h('div', { class: 'detail col' },
        h('div', { class: 'card timeonly' }, h('div', { class: 'section-label' }, 'Timer'),
          r ? h('div', { class: 'toolbar', style: 'margin:0' }, h('button', { class: 'link', onclick: () => goJob(r.jobSysId) }, r.jobNumber), h('span', { 'data-start': r.start, class: 'big' }, fmtDur(Date.now() - new Date(r.start))), h('button', { onclick: () => act(() => api.call('timer:stop')) }, '■ Stop'))
            : lastTimedJob() ? h('div', { class: 'toolbar', style: 'margin:0' }, h('span', { class: 'muted' }, 'Back from a meeting?'),
              h('button', { class: 'primary', onclick: () => act(() => api.call('timer:start', lastTimedJob().sysId)) }, `▶ Resume ${lastTimedJob().number}`))
              : h('div', { class: 'muted' }, 'No timer running. Start one from a job.'),
          h('div', { class: 'section-label' }, 'Today · ', h('span', { class: 'nocaps' }, fmtDur(loggedToday))),
          todayTotals.length ? h('dl', { class: 'kv' }, ...todayTotals.flatMap((t) => [h('dt', {}, t.jobNumber), h('dd', {}, fmtDur(t.ms))])) : h('div', { class: 'muted' }, 'Nothing logged yet.')),
        meetingsCard(now),
        inboxCard(),
        feedCard(),
        h('div', { class: 'card' }, h('div', { class: 'section-label' }, 'Summaries'),
          h('div', { class: 'toolbar', style: 'margin:0' }, textBtn('standup', 'Standup'), textBtn('wrap', 'End-of-day wrap'), S.cfg.timeTracking ? textBtn('week', 'Week timesheet') : null)),
        UI.todayText ? h('div', {}, h('div', { class: 'section-label', style: 'margin-bottom:8px' }, UI.todayText.title), copyBox(UI.todayText.text)) : null)),
  ];
};

/** At your finishing time on a day you worked: stop the timer, grab the summary, go home. */
function wrapCard(loggedToday) {
  if (!S.wrapUp) return null;
  const r = running();
  return h('div', { class: 'card warn' }, h('div', { class: 'section-label' }, 'Time to wrap up'),
    h('div', {}, `You've logged ${fmtDur(loggedToday)} today.`, r ? ` The timer's still running on ${r.jobNumber}.` : ''),
    h('div', { class: 'toolbar', style: 'margin:0' },
      h('button', { class: 'primary', onclick: () => act(() => api.call('wrap:done')) }, r ? '■ Stop timer and finish' : 'Done for today'),
      h('button', { onclick: async () => { UI.wrapText = await api.call('text', 'wrap'); render(true); } }, 'Show summary'),
      h('button', { class: 'ghost', onclick: () => { UI.wrapText = null; api.call('wrap:dismiss'); } }, 'Not yet')),
    UI.wrapText ? copyBox(UI.wrapText) : null);
}

/** Before you've timed anything today: the job you were last on, and your last note on it. */
function leftOff(now) {
  const today = dayKey(now);
  if (S.store.time.some((e) => dayKey(new Date(e.start)) === today)) return null;
  const last = [...S.store.time].reverse().find((e) => dayKey(new Date(e.start)) < today);
  if (!last) return null;
  const day = new Date(last.start);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const when = dayKey(day) === dayKey(yesterday) ? 'Yesterday' : day.toLocaleDateString('en-AU', { weekday: 'long' });
  const job = allJobs().find((j) => j.sysId === last.jobSysId);
  const note = (S.store.notes[last.jobSysId] || {}).text || '';
  const lastLine = note.trim().split('\n').filter((l) => l.trim()).pop() || '';
  return h('div', { class: 'nextup leftoff' },
    h('span', { class: 'section-label' }, `${when} you were on`), ' ',
    h('button', { class: 'link', onclick: () => goJob(last.jobSysId) }, last.jobNumber), ' ', job ? job.shortDescription : '',
    lastLine ? h('div', { class: 'muted', title: note }, `Last note: ${lastLine.length > 160 ? lastLine.slice(0, 160) + '…' : lastLine}`) : null,
    job ? h('div', {}, S.cfg.timeTracking ? h('button', { onclick: () => act(() => api.call('timer:start', job.sysId)) }, `▶ Pick up ${job.number}`) : h('button', { onclick: () => goJob(job.sysId) }, `Open ${job.number}`)) : null);
}

/** Unlock (if needed), then sync and sign in to every environment. */
async function startDay() {
  if (!S.bw.unlocked && !(await openUnlock())) return;
  await act(() => api.call('day:start'));
}

const openApp = (a) => api.call('panel:toggle', a).then(() => { if (!S.store.panel.open) api.call('panel:toggle', a); });

function meetingsCard(now) {
  if (!S.cfg.readCalendar && !S.cfg.calendarIcsUrl) return null;
  const ms = S.meetings;
  const load = dayLoad(now);
  const timed = ms.filter((m) => !m.allDay).length;
  return h('div', { class: 'card' },
    h('div', { class: 'toolbar', style: 'margin:0' }, h('span', { class: 'section-label', style: 'flex:1' }, 'Meetings today'),
      h('button', { class: 'icon', 'aria-label': 'Refresh meetings', title: S.calendar.updated ? `Updated ${ago(S.calendar.updated)}` : 'Refresh', onclick: () => api.call('cal:refresh') }, ic('reload'))),
    timed ? h('div', { class: 'muted' }, `${plural(timed, 'meeting')} · ${fmtMins(load.meeting)} · `,
      h('span', { class: load.free < 90 ? 'error' : '' }, `${fmtMins(load.free)} of dev time left`)) : null,
    ms.length ? h('ul', { class: 'plain meetings' }, ...ms.map((m) => {
      const past = !m.allDay && new Date(m.end) <= now;
      const nowOn = !m.allDay && new Date(m.start) <= now && !past;
      return h('li', { class: past ? 'past' : nowOn ? 'now' : '' },
        h('span', { class: 'mtime' }, m.allDay ? 'All day' : rangeOf(m.start, m.end)),
        h('button', { class: 'link plain', onclick: () => api.call('meeting:open', m.id), title: 'Open in Outlook' }, m.title),
        m.online && !past ? h('button', { class: 'small', onclick: () => act(() => api.call('meeting:join', m.id)), title: 'Join in its own window' }, 'Join') : m.online ? h('span', { class: 'pill tiny' }, 'online') : null,
        nowOn ? h('span', { class: 'pill tiny p3' }, 'now') : null);
    })) : null,
    S.calendar.signIn || S.m365Status
      ? h('div', { class: 'signin' }, h('button', { class: 'primary', onclick: () => api.call('m365:signin') }, 'Sign in to Microsoft 365'),
        S.m365Status ? h('span', { class: 'muted tiny' }, S.m365Status) : h('span', { class: 'muted tiny' }, 'Outlook and Teams, in one go. Bitwarden fills it in.'))
      : null,
    S.calendar.signIn ? null : h('div', { class: 'muted tiny' }, S.calendar.status || 'Reading your calendar…'));
}

function inboxCard() {
  if (!S.cfg.readInbox) return null;
  const unreadMail = S.inbox.filter((m) => m.unread);
  const list = (unreadMail.length ? unreadMail : S.inbox).slice(0, 6);
  // Outlook's own count covers the whole inbox; the list only has what's on its screen. Show the bigger, so it matches the badge.
  const total = Math.max(S.unread.outlook || 0, unreadMail.length);
  const more = total - Math.min(unreadMail.length, list.length);
  return h('div', { class: 'card' },
    h('div', { class: 'toolbar', style: 'margin:0' }, h('span', { class: 'section-label', style: 'flex:1' }, total ? `Unread email (${total})` : 'Recent email'),
      h('button', { class: 'icon', 'aria-label': 'Refresh email', onclick: () => api.call('inbox:refresh') }, ic('reload'))),
    list.length ? h('ul', { class: 'plain mail' }, ...list.map((m) => h('li', {},
      h('button', { class: 'mailrow', onclick: () => api.call('mail:open', m.id, m.subject), title: m.preview },
        h('span', { class: 'from' + (m.unread ? ' unread' : '') }, m.from), h('span', { class: 'muted tiny' }, m.when),
        h('span', { class: 'subj' }, m.subject))))) : null,
    total && more > 0 ? h('button', { class: 'link plain tiny', onclick: () => openApp('outlook') }, `${more} more unread in Outlook`) : null,
    h('div', { class: 'muted tiny' }, S.inboxStatus || (list.length ? '' : 'Nothing to show yet.')));
}

function feedCard() {
  if (!S.feed.length) return null;
  return h('div', { class: 'card' },
    h('div', { class: 'toolbar', style: 'margin:0' }, h('span', { class: 'section-label', style: 'flex:1' }, 'Messages'),
      h('button', { class: 'link plain tiny', onclick: () => api.call('feed:clear') }, 'Clear')),
    h('ul', { class: 'plain mail' }, ...S.feed.slice(0, 8).map((f) => h('li', {},
      h('button', { class: 'mailrow', onclick: () => api.call('feed:open', f.id) },
        h('span', { class: 'from' }, f.title), h('span', { class: 'muted tiny' }, `${f.app === 'teams' ? 'Teams' : f.app === 'outlook' ? 'Email' : 'Claude'} · ${timeOf(f.at)}`),
        h('span', { class: 'subj' }, f.body))))));
}

// ---------- My work ----------

PAGES.work = function () {
  const f = UI.workFilter;
  const jobs = f === 'queue' ? S.queue : S.jobs.filter((j) => f === 'all' || j.table === f);
  if (!jobs.some((j) => j.sysId === UI.selectedJob)) UI.selectedJob = jobs[0] && jobs[0].sysId;
  const job = jobs.find((j) => j.sysId === UI.selectedJob);
  const filters = [['all', `All (${S.jobs.length})`], ['sc_req_item', 'Requested items'], ['sc_task', 'Catalog tasks'], ['incident', 'Incidents']];
  if (S.cfg.showGroupQueue) filters.push(['queue', `Group queue (${S.queue.length})`]);

  const toolbar = h('div', { class: 'toolbar' },
    h('span', { class: 'muted' }, `From ${S.cfg.workEnv} · read-only · synced ${S.syncing ? 'now…' : ago(S.lastSync)}`),
    S.syncError ? h('span', { class: 'error' }, S.syncError) : null,
    f === 'queue' && S.queueError ? h('span', { class: 'error' }, 'Queue: ' + S.queueError) : null,
    h('div', { style: 'flex:1' }),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' }, ...filters.map(([id, l]) => h('button', { 'aria-pressed': String(f === id), class: f === id ? 'on' : '', onclick: () => { UI.workFilter = id; render(true); } }, l))),
    h('button', { class: 'withicon', onclick: () => act(() => api.call('work:sync')), disabled: S.syncing, title: S.cfg.shortcuts.sync }, ic('reload'), S.syncing ? 'Syncing…' : 'Sync now'));

  if (!jobs.length) {
    const empty = f === 'queue' ? 'Nothing unassigned in your groups.' : S.bw.unlocked ? 'No active jobs assigned to you, or not synced yet.' : 'Unlock Bitwarden to sync your jobs.';
    return [toolbar, h('p', { class: 'muted' }, empty), !S.bw.unlocked ? h('button', { class: 'primary', onclick: openUnlock }, 'Unlock Bitwarden') : null];
  }

  const table = h('table', { class: 'jobs' },
    h('thead', {}, h('tr', {}, ...['', 'Number', 'Short description', 'Priority', 'Due'].map((t, i) => h('th', { scope: 'col', style: i === 0 ? 'width:36px' : null }, t)))),
    h('tbody', {}, ...jobs.map((j) => {
      const ds = dueStatus(j);
      return h('tr', { class: j.sysId === UI.selectedJob ? 'sel' : '' },
        h('td', {}, star('job:' + j.sysId, j.number)),
        h('td', {}, h('button', { class: 'link', onclick: () => { UI.selectedJob = j.sysId; render(true); } }, j.number), S.store.notes[j.sysId] ? h('span', { class: 'muted', title: 'Has your notes' }, ' ✎') : null),
        h('td', { class: 'desc' }, h('div', { class: 'clamp2', title: j.shortDescription }, j.shortDescription), h('div', { class: 'muted tiny' }, j.state)),
        h('td', {}, h('span', { class: prioClass(j.priority) }, j.priority)),
        h('td', {}, fmtWhen(j.due), ds ? h('div', {}, h('span', { class: 'pill p2' }, DUE_LABEL[ds])) : null, slaPill(j) ? h('div', {}, slaPill(j)) : null));
    })));

  return [toolbar, h('div', { class: 'split' }, h('div', { class: 'list' }, table), job ? h('div', { class: 'detail' }, jobDetail(job)) : null)];
};

let noteTimer = null;
/** "SLA 3h 20m left" / "SLA breached": soonest active SLA on a job, or null. */
function slaPill(j) {
  const s = (j.slas || []).find((x) => !x.paused) || (j.slas || [])[0];
  if (!s || !s.due) return null;
  const left = Math.round((new Date(s.due.replace(' ', 'T') + 'Z') - Date.now()) / 60000);
  const text = s.breached || left <= 0 ? 'SLA breached' : s.paused ? 'SLA paused' : `SLA ${left >= 60 ? `${Math.floor(left / 60)}h ${left % 60}m` : `${left}m`} left`;
  const cls = s.breached || left <= 0 ? 'p1' : left <= (S.cfg.slaWarnMinutes || 30) ? 'p2' : '';
  return h('span', { class: 'pill tiny sla ' + cls, title: `${s.name}: due ${fmtWhen(s.due)}` }, text);
}

function jobDetail(j) {
  // Group queue jobs load their details when opened.
  if (UI.workFilter === 'queue' && !j.detailsLoaded && UI.loadingDetails !== j.sysId) {
    UI.loadingDetails = j.sysId;
    act(() => api.call('work:details', j.sysId)).finally(() => { UI.loadingDetails = null; });
  }
  const r = running();
  const cur = S.store.notes[j.sysId] || {};
  const ta = noteEditor({
    id: 'jobnote-' + j.sysId, label: `Notes for ${j.number}`, placeholder: 'Decisions, sys_ids, test steps… (private, kept after the job closes)',
    html: cur.html || htmlFromText(cur.text),
    onChange: (html, text) => {
      clearTimeout(noteTimer);
      S.store.notes[j.sysId] = { ...(S.store.notes[j.sysId] || { number: j.number, title: j.shortDescription }), text, html, updated: new Date().toISOString() };
      noteTimer = setTimeout(() => api.call('note:set', j.sysId, text, html), 500);
    },
  });
  return h('div', { class: 'card' },
    h('div', {}, h('code', { class: 'num' }, j.number), ' ', h('span', { class: 'pill' }, ({ sc_task: 'Catalog task', sc_req_item: 'Requested item', incident: 'Incident' })[j.table]), ' ', h('span', { class: prioClass(j.priority) }, j.priority), ' ', h('span', { class: 'muted' }, j.state)),
    h('h2', {}, j.shortDescription),
    j.parent ? h('div', { class: 'muted' }, j.parent) : null,
    h('div', { class: 'toolbar', style: 'margin:0' },
      h('button', { class: 'primary', onclick: () => act(() => api.call('work:open', j.sysId, S.cfg.workEnv)) }, `Open in ${S.cfg.workEnv}`),
      r && r.jobSysId === j.sysId
        ? h('button', { onclick: () => act(() => api.call('timer:stop')) }, '■ Stop ', h('span', { 'data-start': r.start }, fmtDur(Date.now() - new Date(r.start))))
        : S.cfg.timeTracking ? h('button', { onclick: () => act(() => api.call('timer:start', j.sysId)), title: 'Start timing this job' }, '▶ Timer') : null,
      S.focusSession ? null : h('button', { 'aria-haspopup': 'menu', onclick: () => api.call('job:menu', 'focus', j.sysId), title: 'Start the timer and silence alerts' }, 'Focus ▾'),
      h('button', { class: 'claude', 'aria-haspopup': 'menu', onclick: () => api.call('job:menu', 'claude', j.sysId), title: 'Analyse, draft test steps or draft an update' }, 'Claude ▾')),
    j.description ? h('div', { class: 'note' }, j.description) : null,
    h('div', { class: 'section-label' }, j.table !== 'incident' ? 'Requirements (catalog variables)' : 'Details'),
    UI.workFilter === 'queue' && !j.detailsLoaded ? h('div', { class: 'muted' }, 'Loading…')
      : j.vars.length ? h('dl', { class: 'kv' }, ...j.vars.flatMap((v) => [h('dt', {}, v.label), h('dd', {}, v.value)])) : h('div', { class: 'muted' }, 'None'),
    ...(j.mrvs || []).map((t) => h('div', { class: 'mrvs' }, h('div', { class: 'muted tiny' }, `${t.title} · ${plural(t.rows.length, 'row')}`),
      h('table', { class: 'jobs' }, h('thead', {}, h('tr', {}, ...t.columns.map((c) => h('th', { scope: 'col' }, c)))),
        h('tbody', {}, ...t.rows.slice(0, 25).map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c)))))),
      t.rows.length > 25 ? h('div', { class: 'muted tiny' }, `…and ${t.rows.length - 25} more rows`) : null)),
    h('div', { class: 'section-label' }, 'Latest notes'),
    j.notes.length ? j.notes.slice(0, 5).map((n) => h('div', { class: 'note' }, h('div', { class: 'muted' }, `${n.by} · ${n.on} · ${n.type === 'work_notes' ? 'work note' : 'comment'}`), n.text)) : h('div', { class: 'muted' }, 'None'),
    j.notes.length > 5 ? h('details', {}, h('summary', { class: 'muted' }, `${j.notes.length - 5} older`), j.notes.slice(5).map((n) => h('div', { class: 'note' }, h('div', { class: 'muted' }, `${n.by} · ${n.on}`), n.text))) : null,
    h('div', { class: 'muted' }, 'Attachments: ' + (j.attachments.join(', ') || 'none')),
    h('div', { class: 'toolbar', style: 'margin:12px 0 4px' }, h('div', { class: 'section-label', style: 'margin:0' }, 'My notes'),
      cur.text ? h('button', { class: 'link plain tiny', title: 'Formatted for a ServiceNow work note ([code] tags)', onclick: () => api.call('copy', forWorkNote(S.store.notes[j.sysId].html || htmlFromText(S.store.notes[j.sysId].text))) }, 'Copy for a work note') : null),
    ta,
    h('form', { class: 'toolbar', style: 'margin:0', onsubmit: async (e) => {
      e.preventDefault();
      const i = e.target.querySelector('input');
      if (!i.value.trim()) return;
      await act(() => api.call('todo:add', i.value, j.sysId));
      i.value = '';
      toast('To-do added to Today');
    } }, h('input', { placeholder: `Add a to-do for ${j.number}`, 'aria-label': `New to-do for ${j.number}`, style: 'flex:1' }), h('button', {}, 'Add to-do')));
}
api.on('select-job', (sysId) => { UI.selectedJob = sysId; UI.workFilter = S && S.queue.some((j) => j.sysId === sysId) ? 'queue' : 'all'; render(true); });

// ---------- Notes ----------

// Notes: job notes and your own, side by side with an editor. Archive keeps them out of the way without deleting.
const NOTES = { sel: null, archived: false };
let freeNoteTimer = null;
function allNotes() {
  const jobs = Object.entries(S.store.notes).map(([sysId, n]) => ({ key: 'job:' + sysId, kind: 'job', sysId, title: n.title, number: n.number, text: n.text || '', html: n.html || htmlFromText(n.text), updated: n.updated, archived: !!n.archived }));
  const free = (S.store.freeNotes || []).map((n) => ({ key: n.id, kind: 'free', title: n.title || 'Untitled', number: n.job ? n.job.number : '', job: n.job, text: n.text || '', html: n.html, updated: n.updated, archived: !!n.archived }));
  return [...jobs, ...free].sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}
async function newNote() {
  const id = await api.call('note:new');
  NOTES.sel = id; NOTES.archived = false;
  render(true);
  setTimeout(() => { const t = $('notetitle'); if (t) t.focus(); }, 50);
}
PAGES.notes = function () {
  const q = UI.notesQuery.toLowerCase();
  const all = allNotes();
  const list = all.filter((n) => n.archived === NOTES.archived && (!q || `${n.number} ${n.title} ${n.text}`.toLowerCase().includes(q)));
  if (!list.some((n) => n.key === NOTES.sel)) NOTES.sel = list[0] ? list[0].key : null;
  const sel = all.find((n) => n.key === NOTES.sel);
  const input = h('input', { id: 'notesq', type: 'search', value: UI.notesQuery, placeholder: 'Search notes', 'aria-label': 'Search notes',
    oninput: (e) => { UI.notesQuery = e.target.value; render(true); const n = $('notesq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); } });
  const archivedCount = all.filter((n) => n.archived).length;
  const toolbar = h('div', { class: 'toolbar' },
    h('button', { class: 'primary', onclick: () => void newNote(), title: 'New note (Ctrl+N)' }, 'New note'),
    h('div', { style: 'flex:1 1 260px;max-width:420px' }, input),
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' },
      h('button', { class: NOTES.archived ? '' : 'on', 'aria-pressed': String(!NOTES.archived), onclick: () => { NOTES.archived = false; render(true); } }, 'Notes'),
      h('button', { class: NOTES.archived ? 'on' : '', 'aria-pressed': String(NOTES.archived), onclick: () => { NOTES.archived = true; render(true); } }, `Archived (${archivedCount})`)),
    h('div', { style: 'flex:1' }),
    NOTES.archived ? null : h('button', { onclick: () => act(() => api.call('notes:archiveClosed')), title: 'Notes for jobs that are no longer in My work' }, 'Archive notes for closed jobs'));
  const items = h('ul', { class: 'plain notelist', role: 'listbox', 'aria-label': 'Notes' }, ...list.map((n) => {
    const active = n.kind === 'job' && allJobs().some((j) => j.sysId === n.sysId);
    return h('li', { role: 'option', 'aria-selected': String(n.key === NOTES.sel), class: 'noteitem' + (n.key === NOTES.sel ? ' on' : ''), tabindex: '0',
      onclick: () => { NOTES.sel = n.key; render(true); }, onkeydown: (e) => { if (e.key === 'Enter') { NOTES.sel = n.key; render(true); } } },
      h('div', { class: 'ntitle' }, n.number ? h('code', { class: 'num' }, n.number) : null, ' ', n.title),
      h('div', { class: 'muted tiny' }, (n.kind === 'job' && !active ? 'closed · ' : '') + new Date(n.updated).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ' · ' + (n.text.split('\n')[0] || 'Empty').slice(0, 80)));
  }));
  const editorPane = sel ? noteDetail(sel) : h('div', { class: 'muted', style: 'padding:24px' }, NOTES.archived ? 'No archived notes.' : list.length ? '' : 'No notes yet. New note starts one; notes you write on a job in My work show up here too.');
  return [toolbar, h('div', { class: 'split notes' }, h('div', { class: 'list' }, items), h('div', { class: 'detail' }, editorPane))];
};

function noteDetail(n) {
  const save = (patch) => api.call('note:save', n.key, patch);
  const editor = noteEditor({
    id: 'noteedit-' + n.key, label: n.kind === 'job' ? `Notes for ${n.number}` : `Note: ${n.title}`, placeholder: 'Write…', html: n.html,
    onChange: (html, text) => {
      clearTimeout(freeNoteTimer);
      if (n.kind === 'job') {
        const cur = S.store.notes[n.sysId];
        S.store.notes[n.sysId] = { ...cur, html, text, updated: new Date().toISOString() };
        freeNoteTimer = setTimeout(() => api.call('note:set', n.sysId, text, html), 500);
      } else {
        const cur = S.store.freeNotes.find((x) => x.id === n.key);
        if (cur) Object.assign(cur, { html, text, updated: new Date().toISOString() });
        freeNoteTimer = setTimeout(() => save({ html, text }), 500);
      }
    },
  });
  const jobs = allJobs();
  const head = n.kind === 'job'
    ? h('div', {}, h('code', { class: 'num' }, n.number), ' ', h('strong', {}, n.title), ' ',
      jobs.some((j) => j.sysId === n.sysId) ? h('button', { class: 'link plain tiny', onclick: () => goJob(n.sysId) }, 'Open job') : h('span', { class: 'muted tiny' }, 'job closed'))
    : h('div', { class: 'toolbar', style: 'margin:0' },
      h('input', { id: 'notetitle', value: n.title === 'Untitled' ? '' : n.title, placeholder: 'Title', 'aria-label': 'Note title', style: 'flex:1;font-weight:600',
        oninput: (e) => { const cur = S.store.freeNotes.find((x) => x.id === n.key); if (cur) cur.title = e.target.value; clearTimeout(freeNoteTimer); freeNoteTimer = setTimeout(() => save({ title: e.target.value }), 400); } }),
      h('select', { 'aria-label': 'Link to a job', title: 'Link to a job (for context)', onchange: (e) => { const j = jobs.find((x) => x.sysId === e.target.value); void save({ job: j ? { sysId: j.sysId, number: j.number } : null }).then(() => render(true)); } },
        h('option', { value: '' }, 'No job'), ...jobs.map((j) => h('option', { value: j.sysId, selected: n.job && n.job.sysId === j.sysId }, `${j.number} ${j.shortDescription.slice(0, 40)}`))));
  return h('div', { class: 'card notecard' }, head, editor,
    h('div', { class: 'toolbar', style: 'margin:8px 0 0' },
      h('button', { onclick: () => api.call('copy', forWorkNote(n.html)), title: 'Formatted for a ServiceNow work note ([code] tags)' }, 'Copy for a work note'),
      h('div', { style: 'flex:1' }),
      h('button', { onclick: () => act(() => api.call('note:archive', n.key, !n.archived)) }, n.archived ? 'Restore' : 'Archive'),
      n.archived ? h('button', { class: 'danger', onclick: async () => {
        if (await askChoice('Delete this note?', `"${n.title}" will be gone for good.`, [['delete', 'Delete'], ['cancel', 'Cancel']]) === 'delete') act(() => api.call('note:delete', n.key));
      } }, 'Delete permanently') : null));
}

// ---------- Code search ----------

function codeSearchPage() {
  if (UI.codeInactive === null) UI.codeInactive = S.cfg.codeSearchIncludeInactive;
  const input = h('input', { type: 'search', value: UI.codeTerm, placeholder: 'e.g. getCostCentre', 'aria-label': 'Search term', oninput: (e) => { UI.codeTerm = e.target.value; } });
  const form = h('form', { class: 'toolbar', onsubmit: async (e) => {
    e.preventDefault();
    UI.codeTerm = input.value;
    UI.codeResult = { loading: true };
    render(true);
    UI.codeResult = (await act(() => api.call('code:search', UI.codeTerm, UI.codeInactive, UI.codeEnv || S.cfg.codeSearchEnv))) || { hits: [], errors: [] };
    render(true);
  } }, h('div', { style: 'flex:1 1 320px' }, input), h('button', { class: 'primary' }, 'Search'),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: UI.codeInactive, onchange: (e) => { UI.codeInactive = e.target.checked; } }), 'Include inactive'),
  h('select', { 'aria-label': 'Environment', onchange: (e) => { UI.codeEnv = e.target.value; } },
    ...S.cfg.envs.map((e) => h('option', { value: e.id, selected: e.id === (UI.codeEnv || S.cfg.codeSearchEnv) }, e.id)),
    h('option', { value: 'ALL', selected: UI.codeEnv === 'ALL' }, 'All environments')));
  const out = [form];
  const r = UI.codeResult;
  if (r && r.loading) out.push(h('p', { class: 'muted' }, 'Searching…'));
  else if (r) {
    out.push(h('p', { class: 'muted' }, `${plural(r.hits.length, 'matching line')} · ${r.method === 'api' ? "ServiceNow's code search index" : 'table scan of script fields'}`));
    for (const e of r.errors) out.push(h('p', { class: 'error' }, e));
    const hitRow = (hit) => h('div', { class: 'hit' },
      h('div', { class: 'toolbar', style: 'margin:0' }, h('button', { class: 'link plain', style: 'font-weight:600', onclick: () => api.call('code:open', hit) }, hit.name || hit.sysId),
        h('span', { class: 'muted' }, `${hit.label} · ${hit.field} · line ${hit.line}`), reviewBtn(hit.env || S.cfg.codeSearchEnv, hit.table, hit.sysId)),
      h('code', {}, hit.text));
    // All environments: grouped under each one, so a missing or different script stands out.
    if (r.all) for (const e of S.cfg.envs) {
      const hs = r.hits.filter((x) => x.env === e.id);
      out.push(h('h3', { class: 'section-label' }, `${e.id} · ${plural(hs.length, 'line')}`), h('div', { class: 'hits' }, ...hs.map(hitRow)));
    }
    else out.push(h('div', { class: 'hits' }, ...r.hits.map(hitRow)));
  } else out.push(h('p', { class: 'muted' }, 'Searches script includes, business rules, client scripts, UI actions and policies, widgets and scripted REST.'));
  return out;
};

// ---------- History (Ctrl+H) ----------

const HIST = { q: '', env: '', rows: null, timer: null };
function loadHistory() {
  clearTimeout(HIST.timer);
  HIST.loadedAt = Date.now();
  HIST.timer = setTimeout(async () => { HIST.rows = await api.call('history:list', HIST.q, HIST.env, 500); render(true); }, 120);
}
PAGES.history = function () {
  if (HIST.rows === null || Date.now() - (HIST.loadedAt || 0) > 5000) loadHistory(); // fresh when you come back to it
  const input = h('input', { id: 'histq', type: 'search', value: HIST.q, placeholder: 'Search titles and addresses', 'aria-label': 'Search history',
    oninput: (e) => { HIST.q = e.target.value; loadHistory(); } });
  const envSel = h('select', { 'aria-label': 'Environment', onchange: (e) => { HIST.env = e.target.value; loadHistory(); } },
    h('option', { value: '', selected: !HIST.env }, 'All environments'), ...S.cfg.envs.map((e) => h('option', { value: e.id, selected: HIST.env === e.id }, e.id)));
  const rows = HIST.rows || [];
  const byDay = new Map();
  for (const r of rows) {
    const d = new Date(r.at);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(r);
  }
  const dayName = (key) => {
    const today = new Date(); const d = new Date(key + 'T00:00');
    const diff = Math.round((new Date(today.toDateString()) - d) / 86400000);
    return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  };
  return [
    h('div', { class: 'toolbar' }, h('div', { style: 'flex:1 1 320px;max-width:520px' }, input), envSel,
      h('span', { class: 'muted' }, S.cfg.recordHistory ? `Kept ${S.cfg.historyDays} days, on this PC only` : 'History is off (Options › Browser)'),
      h('div', { style: 'flex:1' }),
      h('button', { onclick: async () => { if (await askChoice('Clear all history?', 'Every page you\'ve visited, in every environment.', [['clear', 'Clear history'], ['cancel', 'Cancel']]) === 'clear') { await api.call('history:clear'); loadHistory(); } } }, 'Clear all')),
    HIST.rows === null ? h('p', { class: 'muted' }, 'Loading…') : rows.length ? null : h('p', { class: 'muted' }, HIST.q || HIST.env ? 'Nothing matches.' : 'Pages you visit in the browser show up here.'),
    ...[...byDay].map(([day, list]) => h('section', { class: 'histday' },
      h('div', { class: 'toolbar', style: 'margin:12px 0 4px' }, h('h3', { class: 'section-label', style: 'margin:0' }, dayName(day)),
        h('button', { class: 'link plain tiny', onclick: async () => { await api.call('history:clearDay', day); loadHistory(); } }, 'Clear this day')),
      h('ul', { class: 'plain histlist' }, ...list.map((r) => h('li', { class: 'histrow' },
        h('span', { class: 'muted tiny htime' }, new Date(r.at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })),
        h('span', { class: 'dot', style: `background:${(S.cfg.envs.find((e) => e.id === r.env) || {}).color || 'var(--muted)'}`, title: r.env }),
        h('span', { class: 'ico tabico ico-pg-' + pageKind(r.url), 'aria-hidden': 'true' }),
        h('button', { class: 'link plain htitle', title: r.url, onclick: () => api.call('history:open', r.env, r.url) }, tabLabel(r) || r.url),
        h('span', { class: 'muted tiny' }, r.env),
        h('button', { class: 'icon', 'aria-label': `Remove ${r.title || r.url} from history`, onclick: async () => { await api.call('history:delete', r.at); loadHistory(); } }, ic('close'))))))),
  ];
};
