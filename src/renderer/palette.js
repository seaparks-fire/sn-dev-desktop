// Command palette: type anything (a ticket number, sys_id, path, job, tab, bookmark, snippet, command) and press Enter.
'use strict';

const P = { items: [], index: 0, history: [], q: '' };

function score(text, q) {
  if (!q) return 1;
  const t = text.toLowerCase();
  const i = t.indexOf(q);
  if (i === 0) return 100;
  if (i > 0) return 80 - Math.min(i, 40);
  // Letters in order (e.g. "mwk" → "My work"), for people who type fast.
  let pos = 0;
  for (const c of q) { pos = t.indexOf(c, pos) + 1; if (!pos) return 0; }
  return 10;
}

function paletteItems(raw) {
  const q = raw.trim().toLowerCase();
  const out = [];
  const add = (group, label, run, opts = {}) => out.push({ group, label, run, hint: opts.hint || '', s: opts.always ? 1000 - out.length : score(label + ' ' + (opts.keywords || ''), q) });
  const envs = [...S.cfg.envs].sort((a, b) => (a.id === S.cfg.workEnv ? -1 : b.id === S.cfg.workEnv ? 1 : 0));

  // Things typed, recognised exactly.
  if (/^[a-z]{2,8}\d{5,}$/i.test(raw.trim())) {
    const num = raw.trim().toUpperCase();
    const job = [...S.jobs, ...S.queue].find((j) => j.number === num);
    if (job) add('Open', `${num} in My work`, () => goJob(job.sysId), { always: true, hint: job.shortDescription });
    for (const e of envs) add('Open', `${num} in ${e.id}`, () => act(() => api.call('palette:number', e.id, num)), { always: true });
  }
  if (/^[0-9a-f]{32}$/i.test(raw.trim())) {
    for (const e of envs) add('Find', `sys_id in ${e.id}`, () => act(() => api.call('palette:sysid', e.id, raw.trim().toLowerCase())), { always: true });
  }
  if (raw.trim().startsWith('/')) {
    for (const e of envs) add('Open', `${raw.trim()} in ${e.id}`, () => act(() => api.call('env:open', e.id, raw.trim())), { always: true });
  }
  if (/^[a-z0-9_]+\.(list|do|form|config)$/i.test(raw.trim())) {
    add('Open', `${raw.trim()} in ${S.env}`, () => act(async () => { await api.call('show', 'browser'); await api.call('address', raw.trim()); }), { always: true });
  }
  // Adding a to-do comes last unless it reads like a sentence and nothing else matches well.
  if (raw.trim().length > 2) out.push({ group: 'Add', label: `To-do: ${raw.trim()}`, run: () => act(() => api.call('todo:add', raw.trim())), hint: 'Adds it to Today', s: /\s/.test(raw.trim()) ? 15 : 0.5 });

  // Commands.
  const sc = S.cfg.shortcuts;
  const cmd = (label, run, keywords, hint) => add('Command', label, run, { keywords, hint });
  cmd('Go to Today', () => api.call('show', 'today'), 'home dashboard morning', sc.goToday);
  cmd('Go to My work', () => api.call('show', 'work'), 'jobs tickets tasks incidents', sc.goWork);
  cmd('Go to Browser', () => api.call('show', 'browser'), 'servicenow tabs', sc.goBrowser);
  cmd('Go to Code search', () => api.call('show', 'code'), 'find script');
  cmd('Go to Notes', () => api.call('show', 'notes'), 'my notes');
  cmd('Open Options', () => api.call('show', 'settings'), 'settings preferences config');
  for (const [id, label] of TOOL_LIST) cmd(`Dev tools: ${label}`, () => { TOOLS_UI.tool = id; api.call('show', 'tools'); }, 'tool');
  for (const a of S.cfg.panelApps) cmd(`Toggle ${WEB_APP[a]} panel`, () => api.call('panel:toggle', a), 'side panel email chat mail', sc[`panel${WEB_APP[a]}`]);
  cmd('Sync my work now', () => api.call('work:sync'), 'refresh', sc.sync);
  cmd('New tab', () => api.call('tab:new'), 'browser', sc.newTab);
  cmd('Reopen closed tab', () => api.call('tab:reopen'), 'undo close', sc.reopenTab);
  cmd(S.muted ? 'Turn notifications back on' : 'Mute notifications for 1 hour', () => api.call('notify:mute', S.muted ? null : 'hour'), 'quiet focus dnd do not disturb');
  cmd('Mute notifications until tomorrow', () => api.call('notify:mute', 'tomorrow'), 'quiet focus dnd');
  cmd(S.bw.unlocked ? 'Lock Bitwarden' : 'Unlock Bitwarden', () => (S.bw.unlocked ? api.call('bw:lock') : openUnlock()), 'vault password');
  cmd('Copy standup', async () => api.call('copy', await api.call('text', 'standup')), 'summary yesterday');
  cmd('Copy end-of-day wrap', async () => api.call('copy', await api.call('text', 'wrap')), 'summary');
  cmd('History', () => api.call('show', 'history'), 'visited pages');
  cmd('Split view', () => api.call('show', 'browser').then(() => api.call('tabs:split')), 'side by side');
  if (S.cfg.timeTracking) cmd('Copy week timesheet', async () => api.call('copy', await api.call('text', 'week')), 'time hours');
  if (S.cfg.timeTracking) cmd('Stop timer', () => api.call('timer:stop'), 'time');
  cmd('Refresh meetings', () => api.call('cal:refresh'), 'calendar');
  cmd('Refresh email', () => api.call('inbox:refresh'), 'inbox mail');
  for (const m of S.meetings) add('Meeting', `${m.allDay ? 'All day' : new Date(m.start).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })} ${m.title}`, () => openApp(m.online ? 'teams' : 'outlook'), { keywords: 'meeting calendar' });
  for (const m of S.inbox.slice(0, 15)) add('Email', `${m.from}: ${m.subject}`, () => api.call('mail:open', m.id, m.subject), { keywords: 'mail ' + m.preview });
  cmd('Run self-test', () => { UI.optionsSection = 'selftest'; api.call('show', 'settings'); api.call('selftest'); }, 'diagnose check');
  cmd('Toggle bookmarks bar', () => api.call('key', { ctrl: true, shift: true, alt: false, code: 'KeyB', key: 'B' }), 'bookmarks');

  cmd(`Focus for ${S.cfg.focusMinutes} min`, () => api.call('focus:start', S.cfg.focusMinutes), 'pomodoro concentrate deep work');
  cmd(`Focus for ${S.cfg.focusLongMinutes} min`, () => api.call('focus:start', S.cfg.focusLongMinutes), 'pomodoro concentrate deep work');
  if (S.focusSession) cmd('End focus session', () => api.call('focus:end'), 'stop');

  // The job you're looking at in My work.
  const sel = [...S.jobs, ...S.queue].find((j) => j.sysId === UI.selectedJob);
  if (sel) {
    const jc = (label, run, keywords) => add(`Selected job · ${sel.number}`, label, run, { keywords: `${sel.number} ${keywords}` });
    jc('Analyse with Claude', () => api.call('work:analyse', sel.sysId, 'analyse'), 'claude requirements');
    jc('Draft test steps with Claude', () => api.call('work:analyse', sel.sysId, 'tests'), 'claude atf testing');
    jc('Draft an update with Claude', () => api.call('work:analyse', sel.sysId, 'worknote'), 'claude work note comment');
    jc(`Open in ${S.cfg.workEnv}`, () => api.call('work:open', sel.sysId, S.cfg.workEnv), 'browser');
    if (S.cfg.timeTracking) jc('Start timer', () => api.call('timer:start', sel.sysId), 'time');
    jc(`Focus ${S.cfg.focusMinutes} min on it`, () => api.call('focus:start', S.cfg.focusMinutes, sel.sysId), 'pomodoro');
  }

  // Jobs, tabs, bookmarks, snippets, notes.
  for (const j of [...S.jobs, ...S.queue]) add('Job', `${j.number} ${j.shortDescription}`, () => goJob(j.sysId), { hint: j.state });
  for (const t of S.browser.tabs) add('Tab', `${shortTitle(t.title)}`, () => api.call('tab:select', t.id).then(() => api.call('show', 'browser')), { hint: S.env, keywords: t.url });
  for (const b of S.store.bookmarks) add('Bookmark', b.title, () => api.call('bm:open', b.id, false), { hint: b.path, keywords: b.path + ' ' + b.folder });
  for (const s of S.store.snippets) add('Snippet', `Copy: ${s.name}`, () => api.call('copy', s.code), { keywords: s.code.slice(0, 200) });
  cmd('New note', () => api.call('show', 'notes').then(() => newNote()), 'write');
  for (const n of S.store.freeNotes || []) if (!n.archived) add('Note', n.title || 'Untitled', () => { NOTES.sel = n.id; NOTES.archived = false; api.call('show', 'notes'); }, { keywords: (n.text || '').slice(0, 300) });
  for (const [sysId, n] of Object.entries(S.store.notes)) add('Note', `${n.number} ${n.title}`, () => (allJobs().some((j) => j.sysId === sysId) ? goJob(sysId) : (UI.notesQuery = n.number, api.call('show', 'notes'))), { keywords: n.text.slice(0, 300) });
  for (const hst of P.history) add('History', hst.title || hst.url, () => api.call('history:open', hst.env, hst.url), { hint: hst.env, keywords: hst.url });

  const best = out.filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 60);
  // Keep each kind together under one heading, kinds in order of their best match.
  const rank = new Map();
  best.forEach((x, i) => { if (!rank.has(x.group)) rank.set(x.group, i); });
  return best.map((x, i) => [x, i]).sort(([a, i], [b, j]) => rank.get(a.group) - rank.get(b.group) || i - j).map(([x]) => x);
}

function openPalette() {
  const d = $('palette');
  if (d.open) return;
  P.q = '';
  P.index = 0;
  P.history = [];
  const input = $('paletteinput');
  input.value = '';
  drawPalette();
  api.call('overlay', true);
  d.showModal();
  input.focus();
}

function drawPalette() {
  P.items = paletteItems(P.q);
  P.index = Math.min(P.index, Math.max(0, P.items.length - 1));
  const list = $('palettelist');
  let lastGroup = null;
  list.replaceChildren(...P.items.flatMap((it, i) => {
    const head = it.group !== lastGroup ? h('li', { class: 'pgroup', role: 'presentation' }, it.group) : null;
    lastGroup = it.group;
    return [head, h('li', { role: 'option', id: `pi-${i}`, 'aria-selected': String(i === P.index), class: i === P.index ? 'on' : '', onclick: () => runItem(i), onmousemove: () => { if (P.index !== i) { P.index = i; drawPalette(); } } },
      h('span', {}, it.label), it.hint ? h('span', { class: 'muted tiny' }, it.hint) : null)].filter(Boolean);
  }));
  $('paletteinput').setAttribute('aria-activedescendant', `pi-${P.index}`);
  const on = list.querySelector('.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
}

function runItem(i) {
  const it = P.items[i];
  if (!it) return;
  $('palette').close();
  Promise.resolve(it.run()).catch((e) => toast(errText(e), 'error'));
}

let historyTimer = null;
$('paletteinput').addEventListener('input', (e) => {
  P.q = e.target.value;
  P.index = 0;
  drawPalette();
  clearTimeout(historyTimer);
  if (P.q.trim().length >= 2) {
    historyTimer = setTimeout(async () => {
      P.history = await api.call('history', P.q.trim()).catch(() => []);
      if ($('palette').open) drawPalette();
    }, 120);
  }
});
$('paletteinput').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); P.index = Math.min(P.items.length - 1, P.index + 1); drawPalette(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); P.index = Math.max(0, P.index - 1); drawPalette(); }
  if (e.key === 'Enter') { e.preventDefault(); runItem(P.index); }
});
$('palette').addEventListener('close', () => api.call('overlay', false));
$('palette').addEventListener('click', (e) => { if (e.target === $('palette')) $('palette').close(); });
