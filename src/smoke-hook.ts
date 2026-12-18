// Test-only: loaded when SNDD_SMOKE is set (a folder for results). Drives the app end to end against test/fake-sn.js.
// Not shipped in the installer (excluded in package.json).
import fs from 'fs';
import path from 'path';
import { app, session } from 'electron';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(fn: () => Promise<T> | T, ms = 10000): Promise<T | null> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch { /* not ready */ }
    await sleep(150);
  }
  return null;
}

export async function run(ctx: any) {
  const out = process.env.SNDD_SMOKE!;
  const base = process.env.SNDD_FAKE_BASE!;
  fs.mkdirSync(out, { recursive: true });
  const r: Record<string, unknown> = {};
  const ui = (js: string) => ctx.win.webContents.executeJavaScript(js);
  // Calls a main-process handler through the app UI's own bridge, exactly as a click would.
  const call = (ch: string, ...args: unknown[]) => ui(`sndd.call(${JSON.stringify(ch)}, ...${JSON.stringify(args)})`);
  const tryCall = (ch: string, ...args: unknown[]) => ui(`sndd.call(${JSON.stringify(ch)}, ...${JSON.stringify(args)}).then((v) => ({ ok: v }), (e) => ({ error: String(e.message) }))`);
  // Screenshots are diagnostics only: the compositor can refuse a capture on a virtual display, so retry once and never fail the run.
  const shot = async (name: string, wc = ctx.win.webContents) => {
    for (let i = 0; i < 2; i++) {
      try { fs.writeFileSync(path.join(out, `${name}.png`), (await wc.capturePage()).toPNG()); return; } catch (e) {
        if (i) console.warn(`screenshot ${name} skipped: ${(e as Error).message}`);
        await sleep(500);
      }
    }
  };
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { r[name] = await fn(); } catch (e) { r[name] = { error: (e as Error).message }; }
  };
  const wcOf = (env: string) => ctx.tabs.activeWc(env);

  await sleep(600);
  await shot('01-today-locked');

  // ----- Bitwarden + sync -----
  await step('wrongPassword', async () => {
    try { await ctx.bw.unlock('nope'); return 'unlocked?!'; } catch (e) { return (e as Error).message; }
  });
  // Unlock the way a person does: type the master password, press Enter.
  await step('unlock', async () => {
    await ui(`openUnlock(); true`);
    await sleep(300);
    const wc = ctx.win.webContents;
    await ui(`document.getElementById('pw').focus(); true`);
    for (const ch of 'master') { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(10); }
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    const unlockedByEnter = !!(await until(() => ctx.bw.unlocked, 8000));
    const dialogClosed = !(await ui(`document.getElementById('unlock').open`));
    if (!ctx.bw.unlocked) { await ui(`document.getElementById('unlock').close(); true`); await call('bw:unlock', 'master'); } // so the rest of the run can carry on
    return { unlockedByEnter, dialogClosed };
  });
  // While the password box is up, pages loading out of sight (Outlook, Teams, ServiceNow) mustn't take the keyboard.
  await step('focusGuard', async () => {
    await ui(`openUnlock(); true`);
    await sleep(200);
    await ui(`document.getElementById('pw').focus(); true`);
    ctx.win.webContents.focus();
    const hidden = (await ctx.tabs.ensure('DEV')).view?.webContents; // a ServiceNow tab loading behind the dialog
    hidden?.focus(); // a background page grabbing focus, as Teams or a login form does
    await sleep(300);
    const kept = ctx.win.webContents.isFocused() && !hidden?.isFocused();
    const field = await ui(`document.activeElement && document.activeElement.id`);
    await ui(`document.getElementById('unlock').close(); true`);
    return { had: !!hidden, kept, field };
  });
  await until(() => ctx.state.lastSync && !ctx.state.syncing);
  await step('sync', async () => ({ error: ctx.state.syncError, jobs: ctx.state.jobs.map((j: any) => ({ number: j.number, vars: j.vars.length, notes: j.notes.length, atts: j.attachments })) }));
  await ctx.show('today');
  await sleep(400);
  await shot('02-today-synced');
  await ctx.show('work');
  await sleep(300);
  await shot('03-work');
  await step('jobButtons', () => ui(`[...document.querySelectorAll('#page .card .toolbar button')].map((b) => b.textContent).filter((t) => /Open in|timer|Focus|Claude|Draft|Analyse/i.test(t))`));

  // ----- browser: login, navigation lock, PROD guard -----
  await step('devLogin', async () => {
    await call('show', 'browser', 'DEV');
    return until(() => wcOf('DEV')?.getURL().endsWith('/dev/home') && wcOf('DEV').getURL());
  });
  await step('navLock', async () => {
    const wc = wcOf('DEV');
    await wc.executeJavaScript(`document.getElementById('ext').click()`);
    await sleep(800);
    return { stayed: wc.getURL().startsWith(base), external: ctx.smoke.external.some((u: string) => u.includes('localhost') && u.includes('/evil/')) };
  });
  await step('loginFailurePauses', async () => {
    await call('show', 'browser', 'TEST');
    await until(() => ctx.tabs.autofillPaused.has('TEST'), 8000);
    await sleep(1500); // make sure it doesn't try again
    return { paused: ctx.tabs.autofillPaused.has('TEST') };
  });
  await step('prodGuard', async () => {
    await call('show', 'browser', 'PROD');
    return until(() => wcOf('PROD')?.executeJavaScript('!!(window.gsftSubmit && window.gsftSubmit.__sndd)'));
  });
  await shot('04-browser-prod');

  // ----- 401 guard -----
  await step('authGuard', async () => {
    ctx.authBlocked.delete('TEST'); // viewing TEST may already have tried (the update set chip) and paused it: start clean
    const first = await tryCall('tools:changes', 'TEST', 7);
    const second = await tryCall('tools:changes', 'TEST', 7);
    return { first: first.error, second: second.error, blocked: ctx.authBlocked.has('TEST') };
  });

  // ----- tabs, groups, address bar, bookmarks, history -----
  await step('tabs', async () => {
    await call('show', 'browser', 'DEV');
    await call('tab:new', 'DEV', `${base}/dev/incident_list.do`);
    await call('tab:new', 'DEV', `${base}/dev/sys_script_include_list.do`);
    const list = () => ctx.tabs.forEnv('DEV');
    const [a, b, c] = list();
    ctx.tabs.newGroup(b.id, 'Allowance');
    ctx.tabs.setGroup(c.id, b.groupId);
    ctx.tabs.pin(a.id, true);
    const grouped = list().filter((t: any) => t.groupId).length;
    ctx.tabs.move(c.id, b.id);
    const order = list().map((t: any) => t.id === c.id ? 'c' : t.id === b.id ? 'b' : 'a').join('');
    await call('tab:close', c.id);
    const afterClose = list().length;
    await call('tab:reopen');
    return { grouped, order, afterClose, afterReopen: list().length, pinnedFirst: list()[0].pinned, groupKept: list().some((t: any) => t.url.includes('sys_script_include_list')) };
  });
  await step('address', async () => {
    await call('address', 'incident.list');
    const list = await until(() => wcOf('DEV').getURL().includes('/incident_list.do') && wcOf('DEV').getURL());
    await call('address', 'INC0231455');
    const num = await until(() => wcOf('DEV').getURL().includes('text_search_exact_match.do?sysparm_search=INC0231455') && wcOf('DEV').getURL());
    await call('address', '0123456789abcdef0123456789abcdef');
    const sys = await until(() => wcOf('DEV').getURL().includes('sys_script_include.do?sys_id=0123456789abcdef0123456789abcdef') && wcOf('DEV').getURL());
    return { list: !!list, num: !!num, sys: !!sys };
  });
  await step('bookmarks', async () => {
    await call('bm:add');
    await call('bm:add'); // second time is a no-op
    const b = ctx.store.data.bookmarks[0];
    await call('bm:update', { ...b, title: 'My scripts', folder: 'Dev' });
    return ctx.store.data.bookmarks.map((x: any) => `${x.title}|${x.env}|${x.folder}|${x.path.startsWith('/')}`);
  });
  await step('history', async () => (await call('history', 'Fake')).length > 0 || (await call('history', 'dev')).length > 0);
  await step('openIn', async () => {
    await call('openIn', 'PROD');
    return until(() => wcOf('PROD')?.getURL().includes('/prod/'));
  });
  await call('show', 'browser', 'DEV');
  await sleep(500);
  await shot('05-browser-tabs');
  await step('session', async () => {
    await sleep(1300); // debounced save
    const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'local.json'), 'utf8')).session;
    return { tabs: saved.tabs.length, groups: saved.groups.length };
  });
  await step('unloadIdle', async () => {
    const n = ctx.tabs.unloadIdle(1e-9, ctx.tabs.activeView('DEV'));
    const asleep = ctx.tabs.tabs.filter((t: any) => !t.view).length;
    const t = ctx.tabs.tabs.find((x: any) => !x.view && x.env === 'DEV');
    if (t) await call('tab:select', t.id);
    return { unloaded: n, asleep, reloaded: !!(t && t.view) };
  });

  // ----- code search, Claude, panel, notifications -----
  await step('codeSearch', async () => {
    const api = await call('code:search', 'getCostCentre');
    await fetch(`${base}/test-no-codesearch`);
    const scan = await call('code:search', 'getCostCentre');
    return { apiMethod: api.method, apiHits: api.hits.length, scanMethod: scan.method, scanHits: scan.hits.map((h: any) => `${h.label}:${h.name}:${h.line}`) };
  });
  await step('analyse', async () => {
    const res = await call('work:analyse', 't1', 'tests');
    const wc = ctx.appViews.get('claude').webContents;
    const text = await until(() => wc.executeJavaScript(`document.getElementById('composer').innerText`), 5000);
    return { res, text };
  });
  await sleep(300);
  await shot('06-claude-panel');
  await step('claudeWrongHost', async () => {
    ctx.cfg.claudeProjectUrl = `${base}/claude-redirect?to=${encodeURIComponent(base.replace('127.0.0.1', 'localhost') + '/claude')}`;
    const res = await call('work:analyse', 't1', 'analyse');
    ctx.cfg.claudeProjectUrl = `${base}/claude`;
    return res;
  });
  await step('notifications', async () => {
    await call('panel:close');
    ctx.appView('outlook'); // loaded in the background, not visible
    await until(() => ctx.smoke.notifications.some((n: any) => n.kind === 'outlook'), 5000);
    const outlook = ctx.smoke.notifications.find((n: any) => n.kind === 'outlook');
    const badge = await until(() => ctx.unread.outlook === 3 && 3, 3000);
    return { outlook, sound: ctx.smoke.sounds.includes('chime'), badge };
  });
  await step('notificationClick', async () => {
    // Clicking the alert opens Outlook in the panel and passes the click to the page.
    await ctx.setPanel({ open: true, app: 'outlook' });
    const wc = ctx.appViews.get('outlook').webContents;
    const id = await wc.executeJavaScript(`[...(window.__snddLive||[])].length`).catch(() => 0);
    void id;
    wc.send('webapp:click', 'nonexistent'); // must not throw
    return ctx.store.data.panel.open && ctx.store.data.panel.app === 'outlook';
  });
  await step('teamsPanel', async () => {
    await call('panel:toggle', 'teams');
    await until(() => ctx.unread.teams === 3, 4000);
    const v = ctx.appViews.get('teams');
    const b = v.getBounds();
    const [w] = ctx.win.getContentSize();
    return { open: ctx.store.data.panel.open, app: ctx.store.data.panel.app, rightEdge: b.x + b.width === w, width: b.width, badge: ctx.unread.teams };
  });
  await call('show', 'today');
  await sleep(400);
  await shot('07-today-with-teams-panel');
  // Microsoft 365: Bitwarden fills Microsoft's sign-in page once; a failure pauses it until you press Sign in.
  await step('m365SignIn', async () => {
    const log = async () => (await fetch(`${base}/ms-log`)).json() as Promise<{ msAttempts: number; msLast: string }>;
    const wc = ctx.appView('outlook').webContents;
    await wc.loadURL(`${base}/ms-login`);
    const signedIn = !!(await until(() => wc.getURL().endsWith('/outlook?signedin=1'), 12000));
    const okAttempt = (await log()).msLast;
    await fetch(`${base}/test-ms?mode=bad`);
    const before = (await log()).msAttempts;
    await wc.loadURL(`${base}/ms-login`);
    const paused = !!(await until(() => /paused/.test(ctx.state.m365Status), 12000));
    await sleep(1500);
    const triesWhileBad = (await log()).msAttempts - before;
    await wc.loadURL(`${base}/ms-login`); // paused: nothing typed
    await sleep(2500);
    const triesAfterPause = (await log()).msAttempts - before;
    await fetch(`${base}/test-ms?mode=ok`);
    await call('m365:signin'); // the Today button clears the pause
    await wc.loadURL(`${base}/ms-login`);
    const resumed = !!(await until(() => wc.getURL().endsWith('/outlook?signedin=1'), 12000));
    // Federated: Microsoft hands over to the organisation's ADFS page (an allowed extra sign-in page).
    await fetch(`${base}/test-ms?mode=adfs`);
    await call('m365:signin');
    await wc.loadURL(`${base}/ms-login`);
    const adfs = !!(await until(() => wc.getURL().endsWith('/outlook?signedin=1'), 15000));
    const adfsAttempt = (await log()).msLast;
    await fetch(`${base}/test-ms?mode=ok`);
    await wc.loadURL(`${base}/outlook`);
    await call('panel:close');
    return { signedIn, okAttempt, paused, triesWhileBad, triesAfterPause, resumed, adfs, adfsAttempt, status: ctx.state.m365Status };
  });
  // Clicking an alert or a Today row goes to that chat or email.
  // Outlook: a hidden page reads the inbox (even with an email open in the panel) and the Inbox unread count;
  // meetings show Now + Next, open their event, and join in their own window with Teams-only camera/mic.
  await step('outlookReader', async () => {
    const { BrowserWindow } = await import('electron');
    await fetch(`${base}/test-unread?n=7`);
    const outlook = ctx.appView('outlook').webContents;
    await outlook.loadURL(`${base}/dev/some_email_open`); // the panel shows something other than the list
    await call('inbox:refresh');
    const unread = ctx.unread.outlook;
    const inboxRead = ctx.state.inbox.length > 0 && !ctx.state.inboxStatus;
    await sleep(200);
    const badge = await ui(`[...document.querySelectorAll('.appbtn')].find((b) => /Outlook/.test(b.getAttribute('aria-label'))).getAttribute('aria-label')`);
    const opened = await call('mail:open', 'c2', 'Contractor access');
    const mail = await outlook.executeJavaScript(`window.opened || ''`).catch(() => '');
    // Meeting now + next.
    await fetch(`${base}/test-cal?now=1`);
    await call('cal:refresh');
    await sleep(300);
    const side = await ui(`document.getElementById('nav').innerText`);
    const sprint = ctx.state.meetings.find((m: any) => m.title === 'Sprint planning');
    await call('meeting:open', sprint.id);
    const event = await outlook.executeJavaScript(`window.openedEvent || ''`).catch(() => '');
    const panelOutlook = ctx.store.data.panel.open && ctx.store.data.panel.app === 'outlook';
    await call('meeting:join', sprint.id);
    const mw = await until(() => BrowserWindow.getAllWindows().find((w) => /meetup-join/.test(w.webContents.getURL())), 15000);
    const joinUrl = mw ? mw.webContents.getURL().replace(base, '') : '';
    const separate = !!mw && mw !== ctx.win;
    // Permission state, not getUserMedia: the test machine has no microphone at all.
    const mediaInMeeting = mw ? await mw.webContents.executeJavaScript(`navigator.permissions.query({ name: 'microphone' }).then((p) => p.state)`) : '';
    const mediaInOutlook = await outlook.executeJavaScript(`navigator.permissions.query({ name: 'microphone' }).then((p) => p.state)`).catch((e: Error) => e.message);
    mw?.close();
    await fetch(`${base}/test-cal?now=0`);
    await fetch(`${base}/test-unread?n=4`);
    await call('cal:refresh');
    await outlook.loadURL(`${base}/outlook`);
    await ctx.setPanel({ open: true, app: 'teams' });
    return { unread, inboxRead, badge, opened, mail, side, event, panelOutlook, joinUrl, separate, mediaInMeeting, mediaInOutlook };
  });
  await step('openItems', async () => {
    const teamsNote = await until(() => ctx.state.feed.find((f: any) => f.app === 'teams'), 6000);
    if (!teamsNote) return { teamsNote: false };
    await call('feed:open', teamsNote.id);
    const teams = ctx.appViews.get('teams').webContents;
    const teamsResult = await teams.executeJavaScript(`({ pageHandler: !!window.clicked, opened: window.opened || '' })`);
    const teamsShown = ctx.store.data.panel.open && ctx.store.data.panel.app === 'teams';
    const mailOpened = await call('mail:open', 'c2', 'Contractor access');
    const outlook = ctx.appViews.get('outlook').webContents;
    const mail = await outlook.executeJavaScript(`window.opened || ''`);
    const bySubject = await call('mail:open', '', 'RE: allowance form');
    const mail2 = await outlook.executeJavaScript(`window.opened || ''`);
    const outlookShown = ctx.store.data.panel.open && ctx.store.data.panel.app === 'outlook';
    await ctx.setPanel({ open: true, app: 'teams' }); // as the next steps expect
    return { teamsNote: true, teamsResult, teamsShown, mailOpened, mail, bySubject, mail2, outlookShown };
  });
  await step('panelResizeSide', async () => {
    await call('panel:drag', true);
    await call('panel:resize', 700);
    await call('panel:drag', false);
    ctx.store.data.panel.side = 'left';
    ctx.layout();
    const b = ctx.appViews.get('teams').getBounds();
    ctx.store.data.panel.side = 'right';
    ctx.layout();
    return { width: ctx.store.data.panel.width, leftX: b.x };
  });
  // ----- narrow windows: floating panel, collapsed sidebar, toasts -----
  await step('panelFloat', async () => {
    const [w0, h0] = ctx.win.getContentSize();
    await call('show', 'browser', 'DEV');
    ctx.store.data.panel.width = 480;
    ctx.win.setContentSize(1280, 900);
    await sleep(300);
    const narrow = ctx.panelFloats();
    const main = ctx.tabs.activeView('DEV').getBounds();
    const kids = ctx.win.contentView.children;
    const onTop = kids.slice(-2).includes(ctx.appViews.get('teams'));
    const floatClass = await ui(`document.body.classList.contains('panel-float')`);
    await call('show', 'settings');
    await sleep(400);
    await shot('07c-options-floating-panel');
    const optionsScrollsSideways = await ui(`(() => { const p = document.getElementById('page'); return p.scrollWidth > p.clientWidth + 2; })()`);
    await call('show', 'browser', 'DEV');
    await sleep(200);
    const page = ctx.tabs.activeView('DEV').webContents;
    page.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 });
    page.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 });
    const closedByClick = !!(await until(() => !ctx.store.data.panel.open, 3000));
    // Pinned: same narrow window, but the panel docks beside the page and a page click leaves it open.
    await call('panel:toggle', 'teams');
    await call('panel:pin');
    await sleep(300);
    const pinnedFloats = ctx.panelFloats();
    const pinnedMain = ctx.tabs.activeView('DEV').getBounds();
    const pinnedPanel = ctx.appViews.get('teams').getBounds();
    const pinnedSideBySide = pinnedMain.x + pinnedMain.width <= pinnedPanel.x + 1;
    page.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 });
    page.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 });
    await sleep(500);
    const pinnedStaysOpen = ctx.store.data.panel.open;
    await shot('07d-pinned-panel');
    await call('panel:pin');
    await call('panel:close');
    ctx.win.setContentSize(1800, 900);
    await sleep(300);
    await call('panel:toggle', 'teams');
    const wide = ctx.panelFloats();
    const mainWide = ctx.tabs.activeView('DEV').getBounds().width;
    ctx.win.setContentSize(w0, h0);
    await sleep(300);
    return { narrow, mainX: main.x, mainW: main.width, onTop, floatClass, optionsScrollsSideways, closedByClick, pinnedFloats, pinnedSideBySide, pinnedStaysOpen, wide, mainWide };
  });
  await step('sidebarSlim', async () => {
    await call('sidebar:toggle');
    await sleep(300);
    const x = ctx.tabs.activeView('DEV').getBounds().x;
    const width = await ui(`document.getElementById('side').getBoundingClientRect().width`);
    const named = await ui(`[...document.querySelectorAll('#nav .navbtn[aria-label]')].length`);
    await shot('05b-browser-slim-sidebar');
    await call('sidebar:toggle');
    await sleep(200);
    return { x, width, named, back: ctx.tabs.activeView('DEV').getBounds().x, saved: ctx.store.data.sidebarCollapsed };
  });
  await step('toastView', async () => {
    await ui(`toast('Saved. This one is long enough that it has to wrap onto a second line in the toast.')`);
    await until(() => ctx.toast().shown && ctx.toast().text.startsWith('Saved.'), 3000);
    await sleep(100);
    const t = ctx.toast();
    const [w, h] = ctx.win.getContentSize();
    const panelLeft = ctx.appViews.get('teams').getBounds().x - 6;
    const kids = ctx.win.contentView.children;
    const top = kids[kids.length - 1] === ctx.toastView();
    await shot('05c-toast', ctx.toastView().webContents); // window captures don't include child views
    ctx.toastView().webContents.sendInputEvent({ type: 'mouseDown', x: 60, y: 20, button: 'left', clickCount: 1 });
    const hidden = !!(await until(() => !ctx.toast().shown, 3000));
    return { text: t.text.slice(0, 6), bottom: t.bounds.y + t.bounds.height === h, besidePanel: t.bounds.x + t.bounds.width === panelLeft, top, wraps: t.bounds.height > 70, hidden, bounds: t.bounds, w, h, panelLeft };
  });
  await call('show', 'today');
  await step('mute', async () => {
    const before = ctx.smoke.notifications.length;
    await call('notify:mute', 'hour');
    await call('notify:test', 'jobs');
    const suppressed = ctx.smoke.notifications.length === before;
    await call('notify:mute', null);
    await call('notify:test', 'jobs');
    return { suppressed, afterUnmute: ctx.smoke.notifications.length === before + 1 };
  });
  await step('focusSession', async () => {
    await call('focus:start', 1, 't1');
    const started = !!ctx.state.focusSession;
    const job = ctx.state.focusSession?.jobNumber;
    const before = ctx.smoke.notifications.length;
    await call('notify:test', 'jobs');
    const silenced = ctx.smoke.notifications.length === before;
    await call('focus:end');
    await call('timer:stop');
    return { started, job, silenced, ended: ctx.state.focusSession === null };
  });
  await step('quietHours', async () => {
    const h = new Date().getHours();
    ctx.cfg.quietOutsideHours = true;
    ctx.cfg.workStartHour = (h + 2) % 24; // "now" is outside work hours
    ctx.cfg.workEndHour = (h + 3) % 24 || 24;
    const before = ctx.smoke.notifications.length;
    await call('notify:test', 'jobs');
    const quiet = ctx.smoke.notifications.length === before;
    ctx.cfg.quietOutsideHours = false;
    ctx.cfg.workStartHour = 8;
    ctx.cfg.workEndHour = 17;
    return quiet;
  });
  // ----- meetings, email, messages -----
  await step('calendar', async () => {
    await ctx.refreshCalendar();
    return { source: ctx.state.calendar.source, titles: ctx.state.meetings.map((m: any) => `${m.title}${m.allDay ? ' (all day)' : ''}`), status: ctx.state.calendar.status };
  });
  await step('calendarMoved', async () => {
    await fetch(`${base}/test-outlook-moved?on=1`);
    await ctx.refreshCalendar();
    await fetch(`${base}/test-outlook-moved?on=0`);
    return { source: ctx.state.calendar.source, count: ctx.state.meetings.length, status: ctx.state.calendar.status };
  });
  await step('meetingReminder', async () => {
    ctx.meetingTick();
    return ctx.smoke.notifications.filter((n: any) => n.kind === 'meetings').map((n: any) => n.title.split(' at ')[0]);
  });
  await step('inbox', async () => {
    await ctx.readInbox();
    return ctx.state.inbox.map((m: any) => `${m.from}|${m.subject}|${m.when}|${m.unread}`);
  });
  await step('feed', async () => ctx.state.feed.map((f: any) => `${f.app}:${f.title}`));
  await step('meetingPausesTimer', async () => {
    await call('timer:start', 't1');
    const now = Date.now();
    ctx.state.meetings = [{ id: 'm-now', title: 'Quick sync', start: new Date(now - 60e3).toISOString(), end: new Date(now + 60e3).toISOString(), allDay: false, online: true }];
    ctx.meetingTick();
    const paused = !!ctx.state.pausedForMeeting && ctx.store.data.time.every((e: any) => e.end);
    ctx.meetingTick(new Date(now + 120e3)); // after it ends
    const offered = ctx.smoke.notifications.some((n: any) => n.kind === 'meetings' && /Quick sync is over/.test(n.title));
    return { paused, offered, cleared: ctx.state.pausedForMeeting === null };
  });
  await step('ics', async () => {
    ctx.cfg.calendarIcsUrl = `${base}/cal.ics`;
    await ctx.refreshCalendar();
    const out = { source: ctx.state.calendar.source, titles: ctx.state.meetings.map((m: any) => m.title) };
    ctx.cfg.calendarIcsUrl = '';
    await ctx.refreshCalendar();
    return out;
  });
  await call('show', 'today');
  await sleep(500);
  await shot('07b-today-meetings-email');
  await step('inboxCard', () => ui(`(() => {
    const head = [...document.querySelectorAll('.card .section-label')].map((x) => x.textContent).find((t) => /email/i.test(t));
    const more = [...document.querySelectorAll('.card button.link')].map((b) => b.textContent).find((t) => /more unread/.test(t)) || '';
    return head + '|' + more + '|' + S.unread.outlook;
  })()`));
  await call('panel:close');

  // ----- Today, to-dos, timer, notes, closed jobs -----
  await step('todos', async () => {
    await call('todo:add', 'Chase analyst about cost centre', 't1');
    await call('todo:add', 'Retest contractor visibility', 'i1');
    await call('todo:add', 'Book leave');
    const ids = ctx.store.data.todos.map((t: any) => t.id);
    await call('todo:move', ids[2], ids[0]);
    await call('todo:edit', ids[2], 'Book annual leave');
    return ctx.store.data.todos.map((t: any) => `${t.text}|${t.jobNumber ?? ''}`);
  });
  await step('undoDelete', async () => {
    const before = ctx.store.data.todos.map((t: any) => t.id);
    await call('todo:delete', before[1]);
    const afterDelete = ctx.store.data.todos.length;
    await until(() => ctx.toast().shown && ctx.toast().text === 'To-do deleted', 3000);
    const tv = ctx.toastView().webContents;
    const b = await tv.executeJavaScript(`(() => { const a = document.getElementById('act'); const r = a.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: a.hidden ? '' : a.textContent }; })()`);
    const z = tv.getZoomFactor();
    tv.sendInputEvent({ type: 'mouseDown', x: Math.round(b.x * z), y: Math.round(b.y * z), button: 'left', clickCount: 1 });
    await until(() => ctx.store.data.todos.length === before.length, 3000);
    return { afterDelete, label: b.label, restored: JSON.stringify(ctx.store.data.todos.map((t: any) => t.id)) === JSON.stringify(before), toastGone: !ctx.toast().shown };
  });
  await step('focus', async () => {
    const t = ctx.store.data.todos[0].id;
    await call('focus:toggle', 'job:t1');
    await call('focus:toggle', `todo:${t}`);
    await call('focus:toggle', 'job:i1');
    const fourth = (await tryCall('focus:toggle', 'job:q1')).error ? 'blocked' : 'allowed';
    return { focus: ctx.store.data.focus.length, fourth };
  });
  await step('timer', async () => {
    await call('timer:start', 't1');
    await sleep(1100);
    await call('timer:start', 'i1');
    await sleep(200);
    return ctx.store.data.time.slice(-2).map((e: any) => `${e.jobNumber}:${e.end ? 'stopped' : 'running'}`);
  });
  await step('note', async () => { await call('note:set', 't1', 'Decided: reference qualifier on HR profile.'); return ctx.store.data.notes.t1?.number; });
  await step('texts', async () => ({ standup: await call('text', 'standup'), wrap: await call('text', 'wrap'), week: await call('text', 'week') }));
  await step('awayCheck', async () => {
    const run = ctx.store.data.time.find((e: any) => !e.end);
    run.start = new Date(Date.now() - 30 * 60000).toISOString(); // started half an hour ago
    ctx.checkAway(20 * 60); // idle for 20 min...
    ctx.checkAway(0); // ...and back
    const minutes = ctx.state.away?.minutes;
    await sleep(400);
    const choices = await ui(`(() => { const d = document.getElementById('askdialog'); return d.open ? [...d.querySelectorAll('button')].map((b) => b.textContent) : null; })()`);
    await shot('08a-away-check');
    await ui(`[...document.querySelectorAll('#askdialog button')].find((b) => b.textContent === 'Remove 20 min').click()`);
    await until(() => !ctx.state.away, 3000);
    const [ended, now] = ctx.store.data.time.slice(-2);
    const awayMs = new Date(now.start).getTime() - new Date(ended.end).getTime();
    return { minutes, choices, ended: !!ended.end, running: !now.end && now.jobNumber === ended.jobNumber, removedMin: Math.round(awayMs / 60000) };
  });
  await step('timerPill', async () => {
    const text = await ui(`document.querySelector('#nav .timerpill')?.textContent || ''`);
    await call('sidebar:toggle');
    await sleep(200);
    const slim = await ui(`!!document.querySelector('#nav .timerslim')`);
    await call('sidebar:toggle');
    return { text, slim };
  });
  await step('wrapUp', async () => {
    ctx.cfg.quietWeekends = false; // so it runs any day of the week
    await call('notify:mute', null);
    const n = ctx.smoke.notifications.length;
    const at = new Date();
    at.setHours(ctx.cfg.workEndHour, 5, 0, 0);
    for (const k of Object.keys(ctx.store.data.alerted)) if (k.startsWith('wrap:')) delete ctx.store.data.alerted[k];
    ctx.wrapTick(at);
    ctx.wrapTick(at); // only once a day
    const notified = ctx.smoke.notifications.slice(n).map((x: any) => x.title);
    await call('show', 'today');
    await sleep(400);
    const card = await ui(`[...document.querySelectorAll('.card.warn .section-label')].map((x) => x.textContent).join('|')`);
    await shot('08b-today-wrap-up');
    await ui(`[...document.querySelectorAll('.card.warn button')].find((b) => /Stop timer and finish/.test(b.textContent)).click()`);
    await until(() => !ctx.state.wrapUp, 3000);
    ctx.cfg.quietWeekends = true;
    return { notified, card, stopped: !ctx.store.data.time.some((e: any) => !e.end), cleared: !ctx.state.wrapUp };
  });
  await call('show', 'today');
  await sleep(400);
  await shot('08-today-full');
  await step('todayHeader', () => ui(`[...document.querySelectorAll('.hero .toolbar .pill')].map((p) => p.textContent)`));
  await step('closedJob', async () => {
    await fetch(`${base}/test-drop-incident`);
    await ctx.sync();
    return {
      closed: ctx.store.data.closed.map((c: any) => c.number),
      todo: ctx.store.data.todos.find((t: any) => t.jobSysId === 'i1')?.done,
      timerStopped: ctx.store.data.time.every((e: any) => e.end),
      focusDropped: !ctx.store.data.focus.includes('job:i1'),
    };
  });

  // ----- dev tools -----
  await step('changes', async () => (await call('tools:changes', 'DEV', 7)).map((g: any) => `${g.updateSet}:${g.isDefault}:${g.items.length}`));
  await step('logs', async () => {
    const first = await call('tools:logs', 'DEV', true, '');
    const next = await call('tools:logs', 'DEV', false, '');
    return { first: first.rows.map((x: any) => x.level), next: next.rows.length };
  });
  await step('slow', async () => (await call('tools:slow', 'DEV')).map((x: any) => x.ms));
  await step('preflight', async () => {
    const sets = await call('tools:sets', 'DEV');
    const pf = await call('tools:preflight', 'DEV', 'us1');
    return { sets: sets.map((x: any) => x.name), count: pf.count, collisions: pf.collisions.map((c: any) => c.by), inDefault: pf.inDefault.length };
  });
  await step('rest', async () => {
    const get = await call('tools:rest', 'PROD', 'GET', '/api/now/table/incident?sysparm_limit=1', '');
    const post = await tryCall('tools:rest', 'PROD', 'POST', '/api/now/table/incident', '{}');
    return { status: get.status, pretty: get.body.includes('\n  '), post: post.error };
  });
  await step('a11y', async () => { await call('show', 'browser', 'DEV'); return (await call('tools:a11y')).violations.map((v: any) => v.id); });
  await step('atf', async () => {
    ctx.cfg.atfPollSeconds = 0.1;
    await call('tools:atf', 'DEV', 'Allowance suite');
    const prod = await tryCall('tools:atf', 'PROD', 'x');
    const done = await until(() => ctx.state.atf?.result, 5000);
    return { done, prodBlocked: !!prod.error };
  });
  await step('compare', async () => (await call('tools:compare', 'sys_script_include', 'AllowanceUtils', 'DEV', 'PROD')).fields.filter((f: any) => !f.same).map((f: any) => f.field));
  await step('snippetsReleasesClones', async () => {
    await call('snip:save', { id: '', name: 'GlideAjax', code: "var ga = new GlideAjax('X');" });
    await call('snip:save', { ...ctx.store.data.snippets[0], name: 'GlideAjax call' });
    await call('rel:save', { id: '', updateSet: 'STRY0042 Allowance', envs: {}, checks: {} });
    await call('clone:set', 'DEV', new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10), '');
    return { snippets: ctx.store.data.snippets.map((x: any) => x.name), releases: ctx.store.data.releases.length };
  });
  // ----- dev tools set 2 -----
  await step('execMap', async () => {
    const r = await call('tools:execMap', 'DEV', 'incident');
    return { chain: r.chain, server: r.server.map((b: any) => `${b.when}:${b.order}:${b.name}`), client: r.client.length, policies: r.policies.length };
  });
  await step('catalogInspector', async () => {
    const r = await call('tools:catalog', 'DEV', 'Allowance request');
    return { vars: r.variables.map((v: any) => v.name), sets: r.sets.map((x: any) => x.type), md: /\| 100 \| Cost centre \| cost_centre \| Reference → Cost Center \| Yes/.test(r.markdown), flow: r.item.flow };
  });
  await step('catalogAtf', async () => {
    const res = await call('tools:catalogAtf', 'DEV', 'Allowance request');
    const text = await until(() => ctx.appViews.get('claude').webContents.executeJavaScript(`document.getElementById('composer').innerText`), 5000);
    return { res, mentions: /draft ATF tests/.test(String(text)) && /Cost centre/.test(String(text)) };
  });
  await step('widgetUsage', async () => {
    const r = await call('tools:widget', 'DEV', 'allowance-form');
    return { pages: r.pages.map((p: any) => `${p.id}x${p.instances}`), embedded: r.embeddedIn.map((w: any) => w.id), deps: r.dependencies };
  });
  await step('queryTool', async () => {
    const r = await call('tools:query', 'DEV', 'incident', 'active=true^priority<=2^ORurgency=1^ORDERBYDESCsys_updated_on');
    const g = await call('tools:fromGlide', "var gr = new GlideRecord('incident');\ngr.addActiveQuery();\ngr.addQuery('priority', '<=', 2);\ngr.orderByDesc('sys_updated_on');");
    return { count: r.count, explain: r.explain, glide: r.glide.includes("addEncodedQuery('active=true^priority<=2"), back: `${g.table}|${g.query}` };
  });
  await step('recordHistory', async () => {
    const r = await call('tools:history', ['DEV', 'PROD'], 'incident', 'INC0231455');
    return Object.fromEntries(Object.entries(r).map(([k, x]: any) => [k, x.error || x.changes.map((c: any) => `${c.field}:${c.from}>${c.to}`)]));
  });
  await step('aclViewer', async () => {
    const r = await call('tools:acl', 'DEV', 'incident', '', 'itiluser');
    return r.acls.map((a: any) => `${a.operation}:${a.name}:${a.roles.join('/')}:${a.userHasRole}`);
  });
  await step('updateSetTracker', async () => {
    const r = await call('tools:usStatus', 'STRY0042 Allowance');
    await call('tools:usFillRelease', 'STRY0042 Allowance', ['DEV', 'PROD']);
    const rel = ctx.store.data.releases.find((x: any) => x.updateSet === 'STRY0042 Allowance');
    return { DEV: r.DEV.status, PROD: r.PROD.status, TEST: r.TEST.status, ticked: Object.keys(rel.envs).sort().join(',') };
  });
  await step('updateSetBackup', async () => {
    const before = ctx.tabs.downloads.length;
    const n = await call('tools:usBackup', 'DEV');
    await until(() => ctx.tabs.downloads.length > before && ctx.tabs.downloads[0].state === 'completed', 8000);
    const d = ctx.tabs.downloads[0];
    const ok = d && fs.existsSync(d.path) && fs.readFileSync(d.path, 'utf8').includes('sys_update_xml');
    if (d && fs.existsSync(d.path)) fs.unlinkSync(d.path);
    return { n, ok };
  });
  await step('emailTrace', async () => {
    const r = await call('tools:email', 'DEV', 'incident', 'INC0231455');
    return { emails: r.emails.map((m: any) => `${m.type}:${m.error}`), events: r.events.map((e: any) => e.name), rules: r.notifications.map((n: any) => `${n.name}:${n.trigger}`) };
  });
  await step('propCompare', async () => (await call('tools:props', 'DEV', 'PROD', 'x_allow')).map((x: any) => `${x.name}:${x.a}:${x.b}:${x.same}`));
  await step('scriptReview', async () => {
    const res = await call('tools:review', 'DEV', 'sp_widget', 'w1');
    const text = await until(() => ctx.appViews.get('claude').webContents.executeJavaScript(`document.getElementById('composer').innerText`), 5000);
    return { res, ok: /review this ServiceNow widget html "Allowance form"/i.test(String(text)) && /Widget CSS/.test(String(text)) };
  });
  await step('jobMenus', async () => {
    await call('job:menu', 'focus', 't1');
    const focus = ctx.smoke.lastMenu.items.map((i: any) => i.label);
    await call('job:menu', 'claude', 't1');
    const claude = ctx.smoke.lastMenu.items.map((i: any) => i.label);
    await ctx.appViews.get('claude').webContents.executeJavaScript(`document.getElementById('composer').innerText = ''`);
    ctx.smoke.lastMenu.items[1].click();
    const text = await until(async () => { const t = await ctx.appViews.get('claude').webContents.executeJavaScript(`document.getElementById('composer').innerText`); return /draft test steps/i.test(t) && t; }, 5000);
    ctx.smoke.lastMenu = null; // results get JSON-stringified, and menus are circular
    return { focus, claude, tests: !!text };
  });
  await call('show', 'tools');
  await ui(`TOOLS_UI.tool = 'execmap'; TOOLS_UI.env = 'DEV'; TOOLS_UI.execTable = 'incident'; render(true); runTool('execmap', () => sndd.call('tools:execMap', 'DEV', 'incident'))`);
  await sleep(700);
  await shot('13-tools-execmap');
  await ui(`TOOLS_UI.tool = 'catalog'; TOOLS_UI.catKey = 'Allowance request'; render(true); runTool('catalog', () => sndd.call('tools:catalog', 'DEV', 'Allowance request'))`);
  await sleep(700);
  await shot('14-tools-catalog');

  await step('leftOff', async () => {
    const saved = ctx.store.data.time;
    const savedNote = ctx.store.data.notes.t1;
    const y = new Date();
    y.setDate(y.getDate() - 1);
    y.setHours(15, 0, 0, 0);
    ctx.store.data.time = [{ jobSysId: 't1', jobNumber: 'SCTASK0104821', start: y.toISOString(), end: new Date(y.getTime() + 3600e3).toISOString() }];
    ctx.store.data.notes.t1 = { number: 'SCTASK0104821', title: 'Add cost centre lookup', text: 'First idea\nDecided: reference qualifier on HR profile.', updated: y.toISOString() };
    ctx.store.data.dayStarted = '';
    const endHour = ctx.cfg.workEndHour;
    ctx.cfg.workEndHour = 24; // the button hides after finishing time, and CI runs at any hour
    await call('show', 'today');
    await sleep(400);
    const text = await ui(`document.querySelector('.leftoff')?.textContent || ''`);
    const startButton = await ui(`[...document.querySelectorAll('.hero button')].some((b) => /Start my day/.test(b.textContent))`);
    await shot('01b-today-morning');
    ctx.store.data.time = saved;
    ctx.store.data.notes.t1 = savedNote;
    ctx.cfg.workEndHour = endHour;
    return { text, startButton };
  });
  await step('startDay', async () => {
    if (!ctx.bw.unlocked) await ctx.bw.unlock('master');
    const lastSync = ctx.state.lastSync;
    const at = Date.now();
    await call('day:start');
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await sleep(400);
    return {
      signedIn: ctx.cfg.envs.map((e: any) => `${e.id}:${!!ctx.tabs.activeWc(e.id)}`),
      started: ctx.store.data.dayStarted === today,
      synced: ctx.state.lastSync !== lastSync,
      buttonGone: await ui(`![...document.querySelectorAll('.hero button')].some((b) => /Start my day/.test(b.textContent))`),
      at,
    };
  });
  // Gov instances send signed-out pages to single sign-on, which can't work here: the tab goes to login.do, signs in, then opens the page.
  // SN Utils opens its own pages and snutils.com in new tabs (chrome.tabs.create), which Electron alone can't do.
  // ServiceNow links in Teams (even wrapped in Safe Links) open in that env's tabs; other links still go to your browser.
  await step('teamsLinks', async () => {
    const teams = ctx.appViews.get('teams') ?? (await call('panel:toggle', 'teams'), ctx.appViews.get('teams'));
    await until(() => !teams.webContents.isLoading(), 8000);
    const target = `${base}/dev/incident.do?sys_id=abc123`;
    const wrapped = `https://aus01.safelinks.protection.outlook.com/?url=${encodeURIComponent(target)}&data=x`;
    const before = ctx.smoke.external.length;
    await teams.webContents.executeJavaScript(`window.open(${JSON.stringify(wrapped)}, '_blank')`, true);
    const opened = await until(() => ctx.tabs.tabs.find((t: any) => t.env === 'DEV' && t.view?.webContents.getURL() === target), 8000);
    const shown = ctx.state.section === 'browser' && ctx.state.env === 'DEV';
    await teams.webContents.executeJavaScript(`window.open('https://example.com/page', '_blank')`, true);
    await sleep(300);
    const otherExternal = ctx.smoke.external.slice(before).includes('https://example.com/page');
    const snExternal = ctx.smoke.external.slice(before).some((u: string) => u.includes('incident.do'));
    if (opened) ctx.tabs.close(opened.id);
    await call('panel:close');
    return { opened: !!opened, shown, otherExternal, snExternal };
  });
  // Sidebar and header: apps in the header, no Browser or Code search items, tools pinnable; time tracking can be off.
  await step('sidebarHeader', async () => {
    await call('show', 'today');
    await sleep(200);
    const navText = await ui(`document.getElementById('nav').innerText`);
    const headerApps = await ui(`[...document.querySelectorAll('.appbtn')].map((b) => b.getAttribute('aria-label'))`);
    await ui(`document.querySelector('.appbtn').click()`);
    await sleep(400);
    const openedByHeader = ctx.store.data.panel.open && ctx.store.data.panel.app === ctx.cfg.panelApps[0];
    await ui(`document.querySelector('.appbtn').click()`);
    await sleep(400);
    const closedByHeader = !ctx.store.data.panel.open;
    // Code search is a Dev tool; pin it and another, reorder, open from the sidebar.
    await call('show', 'code');
    await sleep(200);
    const codeInTools = await ui(`document.querySelector('.toolgroups [role=tab][aria-selected=true]')?.textContent || ''`);
    const envChoices = await ui(`[...document.querySelectorAll('select[aria-label=Environment] option')].map((o) => o.value)`);
    await call('tools:pin', 'code');
    await call('tools:pin', 'logs');
    await call('tools:pinMove', 'logs', 'code');
    await sleep(200);
    const pinnedOrder = await ui(`[...document.querySelectorAll('#nav .navbtn.pinned')].map((b) => b.textContent)`);
    await call('show', 'today');
    await sleep(200);
    await ui(`[...document.querySelectorAll('#nav .navbtn.pinned')].find((b) => b.textContent === 'Code search').click()`);
    await sleep(300);
    const openedPinned = ctx.state.section === 'tools' && (await ui(`document.querySelector('.toolgroups [role=tab][aria-selected=true]')?.textContent || ''`)) === 'Code search';
    const all = await call('code:search', 'getCostCentre', false, 'ALL');
    const allEnvs = [...new Set((all?.hits || []).map((x: any) => x.env))];
    await call('tools:pin', 'code');
    await call('tools:pin', 'logs');
    // Time tracking off: no timer anywhere.
    await call('settings:set', 'timeTracking', false);
    await call('show', 'work');
    await sleep(300);
    const workText = await ui(`document.getElementById('page').innerText`);
    await call('show', 'today');
    await sleep(300);
    const timerCardShown = await ui(`[...document.querySelectorAll('.timeonly')].some((e) => e.offsetParent !== null)`);
    const todayText = await ui(`document.getElementById('page').innerText`);
    await call('settings:set', 'timeTracking', true);
    return { navText, headerApps, openedByHeader, closedByHeader, codeInTools, envChoices, pinnedOrder, openedPinned, allEnvs,
      timerButton: /▶ Timer/.test(workText), timerCardShown, weekTimesheet: /Week timesheet/.test(todayText) };
  });
  // ServiceNow data: variable display values and multi-row sets, SLAs, group queue details on open,
  // update set + scope chip (amber in Default), clone warning from PROD's clone history.
  await step('snData', async () => {
    await call('work:sync');
    await until(() => !ctx.state.syncing, 15000);
    const t1 = ctx.state.jobs.find((j: any) => j.sysId === 't1');
    const vars = Object.fromEntries((t1?.vars || []).map((v: any) => [v.label, v.value]));
    const mrvs = t1?.mrvs?.[0];
    const sla = t1?.slas?.[0];
    const slaAlerted = Object.keys(ctx.store.data.alerted).some((k) => k.startsWith('t1-slasoon'));
    await call('settings:set', 'showGroupQueue', true);
    await call('work:sync');
    await until(() => !ctx.state.syncing && ctx.state.queue.length, 15000);
    const q1 = ctx.state.queue.find((j: any) => j.sysId === 'q1');
    const before = !!q1?.detailsLoaded;
    await call('work:details', 'q1');
    const q1After = ctx.state.queue.find((j: any) => j.sysId === 'q1');
    const queueVars = (q1After?.vars || []).map((v: any) => `${v.label}=${v.value}`);
    await call('show', 'browser', 'DEV');
    await call('env:info', 'DEV');
    const info = ctx.state.envInfo.DEV;
    await sleep(200);
    const chip = await ui(`document.querySelector('.usinfo')?.textContent || ''`);
    await fetch(`${base}/test-us?default=1`);
    await call('env:info', 'DEV');
    await sleep(200);
    const amber = await ui(`!!document.querySelector('.usinfo.warnbtn')`);
    await fetch(`${base}/test-us?default=0`);
    await call('env:info', 'DEV');
    await call('clones:read');
    const cloned = ctx.state.cloned;
    await sleep(200);
    const cloneChip = await ui(`document.querySelector('.clonechip')?.textContent || ''`);
    await ui(`document.querySelector('.clonechip button')?.click()`);
    await sleep(300);
    const dismissed = !(await ui(`!!document.querySelector('.clonechip')`));
    await call('show', 'browser', 'DEV');
    return { vars, mrvs, sla, slaAlerted, before, queueVars, info, chip, amber, cloned, cloneChip, dismissed };
  });
  // Browser: redraw after a full page change (native → portal), split view, PROD frame, readable tab titles + icons, History.
  await step('browserBits', async () => {
    await call('show', 'browser', 'DEV');
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/incident_list.do`);
    await until(() => !t.view.webContents.isLoading(), 8000);
    ctx.layout();
    const before = ctx.tabs.repaints;
    await t.view.webContents.executeJavaScript(`document.getElementById('portal').click()`);
    await until(() => t.view.webContents.getURL().includes('/dev/sp?id=index') && !t.view.webContents.isLoading(), 8000);
    await sleep(300);
    const repainted = ctx.tabs.repaints > before;
    const img = await t.view.webContents.capturePage();
    const bmp = img.toBitmap();
    let dark = 0;
    for (let i = 0; i < bmp.length; i += 4 * 7) if (bmp[i] < 128 && bmp[i + 1] < 128 && bmp[i + 2] < 128) dark++;
    const drawn = !img.isEmpty() && dark > 20; // page text actually painted
    // Split view: this tab beside the one before it.
    await call('tabs:split', 'DEV');
    await sleep(300);
    const pair = ctx.tabs.splitViews('DEV');
    const splitBounds = pair ? pair.map((v: any) => v.getBounds()) : [];
    const splitBtn = await ui(`!!document.querySelector('button[aria-label="Close split view"]')`);
    await call('tabs:split', 'DEV');
    await sleep(200);
    const unsplit = !ctx.tabs.splitViews('DEV');
    // PROD frame: the page sits 3px inside, the app shows red around it.
    const devX = ctx.tabs.activeView('DEV').getBounds().x;
    await call('show', 'browser', 'PROD');
    await sleep(300);
    const prodX = ctx.tabs.activeView('PROD').getBounds().x;
    const prodClass = await ui(`document.body.classList.contains('on-prod')`);
    await shot('05c-prod-frame');
    await call('show', 'browser', 'DEV');
    await call('tab:select', t.id);
    await sleep(300);
    const mfaWhenSignedIn = await ui(`[...document.querySelectorAll('#header button')].some((b) => b.textContent === 'MFA code')`);
    const snUtilsLabel = await ui(`document.querySelector('button[aria-label="SN Utils menu"]')?.textContent || ''`);
    const labels = await ui(`[...document.querySelectorAll('.ptab')].map((x) => (x.querySelector('.ttl') || {}).textContent + '|' + ((x.querySelector('.tabico') || {}).className || ''))`);
    // History: titles recorded, no sign-in pages; the page lists and deletes.
    const hist = await call('history:list', '', '', 2000);
    const loginInHistory = hist.some((x: any) => /login\.do|mfa|ms-login/.test(x.url));
    const portalVisit = hist.find((x: any) => x.url.includes('/dev/sp?id=index'));
    await call('show', 'history');
    await sleep(600);
    const histRows = await ui(`document.querySelectorAll('.histrow').length`);
    await shot('09b-history');
    if (portalVisit) await call('history:delete', portalVisit.at);
    const afterDelete = (await call('history:list', '', '', 2000)).some((x: any) => x.at === portalVisit?.at);
    ctx.tabs.close(t.id);
    await call('show', 'browser', 'DEV');
    return { mfaWhenSignedIn, snUtilsLabel, repainted, drawn, splitBounds, splitBtn, unsplit, devX, prodX, prodClass, labels, loginInHistory, portalVisit: !!portalVisit, histRows, afterDelete };
  });
  // Notes: formatted job notes, clean pasting, standalone notes, archive/restore/delete, copy for a work note; DND during Focus.
  await step('notesRich', async () => {
    await call('show', 'work');
    await ui(`UI.workFilter = 'all'; UI.selectedJob = 't1'; render(true)`);
    await sleep(200);
    await ui(`(() => { const e = document.getElementById('jobnote-t1'); e.focus(); e.innerHTML = '<p>Use <b>getCostCentre</b></p><ul class="check"><li>Test in DEV</li></ul>'; e.dispatchEvent(new Event('input', { bubbles: true })); e.blur(); })()`);
    await sleep(900);
    const jobHtml = ctx.store.data.notes.t1?.html || '';
    const jobText = ctx.store.data.notes.t1?.text || '';
    const cleaned = await ui(`cleanHtml('<p onclick="x()">Hi<script>bad()</script><img src="https://t.example/p.gif"><b class="evil check">B</b><a href="javascript:alert(1)">j</a><a href="https://ok.example/">ok</a></p>')`);
    const workNote = await ui(`forWorkNote('<p><b>x</b></p>')`);
    // A note of your own: create, title, text, archive, restore, delete.
    const id = await call('note:new');
    await call('note:save', id, { title: 'Meeting prep', html: '<p>Ask about <i>MRVS</i></p>', text: 'Ask about MRVS' });
    await call('show', 'notes');
    await sleep(300);
    const listed = await ui(`[...document.querySelectorAll('.noteitem .ntitle')].map((x) => x.textContent.trim())`);
    await call('note:archive', id, true);
    const archivedFlag = !!ctx.store.data.freeNotes.find((n: any) => n.id === id)?.archived;
    await ui(`NOTES.archived = true; render(true)`);
    await sleep(200);
    const archivedList = await ui(`[...document.querySelectorAll('.noteitem .ntitle')].map((x) => x.textContent.trim())`);
    await call('note:archive', id, false);
    const restored = !ctx.store.data.freeNotes.find((n: any) => n.id === id)?.archived;
    await call('note:delete', id);
    const deleted = !ctx.store.data.freeNotes.some((n: any) => n.id === id);
    await ui(`NOTES.archived = false; render(true)`);
    ctx.store.data.notes.zclosed = { number: 'INC0000001', title: 'Old closed job', text: 'done', updated: new Date().toISOString() };
    const n = await call('notes:archiveClosed');
    const closedArchived = !!ctx.store.data.notes.zclosed?.archived && !ctx.store.data.notes.t1?.archived;
    delete ctx.store.data.notes.zclosed;
    await shot('11-notes');
    // Do not disturb: an alert during Focus is held, then summarised when it ends.
    await call('focus:start', 25);
    const before = ctx.smoke.notifications.length;
    const teams = ctx.appView('teams').webContents;
    await teams.executeJavaScript(`new Notification('Pat Caller', { body: 'quick question' }); true`);
    await sleep(600);
    const duringFocus = ctx.smoke.notifications.slice(before).filter((x: any) => x.kind === 'teams').length;
    await call('focus:end');
    await sleep(200);
    const summary = ctx.smoke.notifications.slice(before).map((x: any) => x.body).join(' | ');
    return { jobHtml, jobText, cleaned, workNote, listed, archivedFlag, archivedList, restored, deleted, n, closedArchived, duringFocus, summary };
  });
  await step('extTabs', async () => {
    const { webContents } = await import('electron');
    const env = ctx.cfg.envs.find((e: any) => e.id === 'DEV');
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/home`);
    const wc = t.view.webContents;
    await until(() => wc.executeJavaScript(`document.documentElement.dataset.snddExt === 'content-script-ran'`).catch(() => false), 10000);
    const contentScript = await wc.executeJavaScript(`document.documentElement.dataset.snddExt || ''`).catch(() => '');
    await wc.executeJavaScript(`window.postMessage({ sndd: { open: 'manage.html' } }, '*')`);
    const opened = await until(() => ctx.tabs.tabs.find((x: any) => /manage\.html$/.test(x.view?.webContents.getURL() || '')), 10000);
    const openedActive = !!opened && ctx.tabs.activeTab('DEV')?.id === opened.id;
    const extId = ctx.tabs.extIds.get('DEV');
    const hosts = {
      extTabSnutils: !!opened && ctx.tabs.allowedHost(env, 'https://snutils.com/connect?mode=extension', opened),
      extTabOther: !!opened && ctx.tabs.allowedHost(env, 'https://example.com/', opened),
      normalTabSnutils: ctx.tabs.allowedHost(env, 'https://snutils.com/connect', t),
      ownExtPage: ctx.tabs.allowedHost(env, `chrome-extension://${extId}/manage.html`, t),
      otherExtPage: ctx.tabs.allowedHost(env, 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/x.html', t),
    };
    // An idle tab unloaded to save memory stays a tab (the extension library reports it as removed).
    await sleep(20);
    ctx.tabs.unloadIdle(0.0001, opened?.view);
    const keptAfterUnload = ctx.tabs.tabs.includes(t) && t.view === null;
    // The extension closing a tab closes it here.
    await ctx.tabs.select(t.id);
    await until(() => t.view?.webContents.executeJavaScript(`document.documentElement.dataset.snddExt === 'content-script-ran'`).catch(() => false), 10000);
    await t.view.webContents.executeJavaScript(`window.postMessage({ sndd: { close: true } }, '*')`);
    const closedByExt = !!(await until(() => !ctx.tabs.tabs.includes(t), 8000));
    // The popup from the SN Utils menu.
    const popupShown = await ctx.tabs.extPopup('DEV', { x: 10, y: 10, width: 20, height: 20 });
    const popupLoaded = !!(await until(() => webContents.getAllWebContents().some((w) => /popup\.html$/.test(w.getURL())), 8000));
    const menuOpened = await ctx.tabs.openExtPage('DEV', 'manage.html');
    const pages = ctx.tabs.tabs.filter((x: any) => /manage\.html$/.test(x.url)).length;
    for (const x of [...ctx.tabs.tabs]) if (/manage\.html$/.test(x.url)) ctx.tabs.close(x.id);
    return { contentScript, opened: !!opened, openedActive, hosts, keptAfterUnload, closedByExt, popupShown, popupLoaded, menuOpened, pages };
  });
  await step('ssoToLoginDo', async () => {
    await session.fromPartition('persist:env-dev').clearStorageData({ storages: ['cookies'] });
    await fetch(`${base}/test-sso?mode=on`);
    const external = ctx.smoke.external.length;
    const wantedUrl = `${base}/dev/incident.do?sys_id=i1`;
    const t = await ctx.tabs.newTab('DEV', wantedUrl);
    const seen: string[] = [];
    t.view.webContents.on('did-navigate', (_e: unknown, u: string) => seen.push(u.replace(base, '')));
    const arrived = !!(await until(() => t.view.webContents.getURL() === wantedUrl && seen.length > 1, 10000));
    const toIdp = ctx.smoke.external.slice(external).filter((u: string) => /idp/.test(u)).length;
    ctx.tabs.close(t.id);

    // If login.do itself goes to single sign-on, stop rather than loop.
    await session.fromPartition('persist:env-dev').clearStorageData({ storages: ['cookies'] });
    await fetch(`${base}/test-sso?mode=strict`);
    const t2 = await ctx.tabs.newTab('DEV', wantedUrl);
    const paused = !!(await until(() => ctx.tabs.autofillPaused.has('DEV'), 6000));
    await sleep(1500);
    const loginDoTries = await (await fetch(`${base}/test-sso?mode=off`)).text().then(() => null);
    ctx.tabs.close(t2.id);
    ctx.tabs.autofillPaused.delete('DEV');

    // Same, with a passkey MFA step after the password: the page must wait until MFA is done.
    await session.fromPartition('persist:env-dev').clearStorageData({ storages: ['cookies'] });
    await fetch(`${base}/test-sso?mode=on`);
    await fetch(`${base}/test-mfa?on=1`);
    const t3 = await ctx.tabs.newTab('DEV', wantedUrl);
    const seenMfa: string[] = [];
    t3.view.webContents.on('did-navigate', (_e: unknown, u: string) => seenMfa.push(u.replace(base, '')));
    const arrivedMfa = !!(await until(() => t3.view.webContents.getURL() === wantedUrl && seenMfa.some((u) => /mfa|multifactor/.test(u)), 15000));
    await fetch(`${base}/test-mfa?on=0`);
    await fetch(`${base}/test-sso?mode=off`);
    ctx.tabs.close(t3.id);
    ctx.tabs.autofillPaused.delete('DEV');
    return { arrived, seen, toIdp, paused, loginDoTries, arrivedMfa, seenMfa };
  });
  // Vault item names rarely match: fall back to the login saved for the instance's address, and say what was tried.
  await step('bwLookup', async () => {
    const byUrl = await ctx.bw.item('ServiceNow DEV', `${base}/dev`).then((c: any) => `${c.name}:${c.password}`, (e: Error) => e.message);
    const noName = await ctx.bw.item(undefined, `${base}/prod`).then((c: any) => c.name, (e: Error) => e.message);
    const none = await ctx.bw.item('ServiceNow UAT', `${base}/uat`).then(() => 'found?!', (e: Error) => e.message);
    const twins = await ctx.bw.item('SN TWIN', `${base}/uat`).then(() => 'found?!', (e: Error) => e.message);
    const totp = await ctx.bw.totp(undefined, `${base}/prod`).catch((e: Error) => e.message);
    const sharedPassword = await ctx.bw.item('ServiceNow PK', `${base}/pkx`).then((c: any) => c.name, (e: Error) => e.message);
    const passkeyFrom = (await ctx.bw.passkeys('ServiceNow PK', `${base}/pkx`)).map((p: any) => p.itemName);
    return { byUrl, noName, none, twins, totp, sharedPassword, passkeyFrom };
  });
  await step('teamsUserAgent', () => ctx.appViews.get('teams').webContents.executeJavaScript('navigator.userAgent'));
  // Passkeys from Bitwarden: auto-login presses the passkey button; your click works too; a page script alone gets nothing.
  await step('passkeyAuto', async () => {
    if (!ctx.bw.unlocked) await ctx.bw.unlock('master');
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/passkey-login`);
    const ok = !!(await until(() => t.view.webContents.getURL().endsWith('/dev/home?passkey=ok'), 10000));
    const err = ok ? '' : await t.view.webContents.executeJavaScript(`document.getElementById('err')?.textContent || location.href`).catch(() => '?');
    ctx.tabs.close(t.id);
    return { ok, err };
  });
  await step('passkeyManual', async () => {
    ctx.cfg.autoLogin = false;
    await call('show', 'browser', 'DEV');
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/passkey-login`);
    ctx.tabs.select(t.id);
    ctx.layout();
    const wc = t.view.webContents;
    await until(() => wc.getURL().endsWith('/passkey-login') && !wc.isLoading(), 5000);
    await sleep(300);
    await wc.executeJavaScript(`document.getElementById('go').click()`); // a script, no click from you
    await sleep(1500);
    const scriptOnly = wc.getURL().replace(base, '');
    const p = await wc.executeJavaScript(`(() => { const b = document.getElementById('go').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()`);
    wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await sleep(60);
    wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
    const ok = !!(await until(() => wc.getURL().endsWith('/dev/home?passkey=ok'), 10000));
    const err = ok ? '' : await wc.executeJavaScript(`document.getElementById('err')?.textContent || location.href`).catch(() => '?');
    ctx.cfg.autoLogin = true;
    ctx.tabs.close(t.id);
    await call('show', 'today');
    return { scriptOnly, ok, err };
  });
  // Password, then an MFA page that asks for the passkey as it loads (no button): answered because the app just signed in.
  await step('passkeyAfterPassword', async () => {
    await fetch(`${base}/test-mfa?on=1`);
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/login.do`);
    const ok = !!(await until(() => t.view.webContents.getURL().endsWith('/dev/home?passkey=ok'), 12000));
    const err = ok ? '' : await t.view.webContents.executeJavaScript(`document.getElementById('err')?.textContent || location.href`).catch(() => '?');
    await fetch(`${base}/test-mfa?on=0`);
    ctx.tabs.close(t.id);
    return { ok, err };
  });
  // MFA that starts on an email code, like PROD: Try another way, Biometric/FIDO2, Continue, then the key button (drawn late).
  await step('passkeyFromEmailMfa', async () => {
    await fetch(`${base}/test-mfa?on=email`);
    const t = await ctx.tabs.newTab('DEV', `${base}/dev/login.do`);
    const seen: string[] = [];
    t.view.webContents.on('did-navigate', (_e: unknown, u: string) => seen.push(u.replace(base, '')));
    const ok = !!(await until(() => t.view.webContents.getURL().endsWith('/dev/home?passkey=ok'), 20000));
    const err = ok ? '' : await t.view.webContents.executeJavaScript(`(document.getElementById('err')?.textContent || '') + ' @ ' + location.pathname + ' ' + document.body.innerText.slice(0, 120)`).catch(() => '?');
    await fetch(`${base}/test-mfa?on=0`);
    ctx.tabs.close(t.id);
    return { ok, err, seen };
  });
  // The newer ServiceNow login page (no sysverb_login button; its submit handler adds a field): auto-login must still work.
  await step('newLoginPage', async () => {
    ctx.tabs.autofillPaused.delete('PROD');
    const t = await ctx.tabs.newTab('PROD', `${base}/prod/login.do`);
    const ok = !!(await until(() => t.view.webContents.getURL().endsWith('/prod/home'), 10000));
    const at = t.view.webContents.getURL().replace(base, '');
    ctx.tabs.close(t.id);
    return { ok, at };
  });
  await step('palette', async () => {
    await call('show', 'today');
    return ui(`paletteItems('INC0231455').map((i) => i.label).slice(0, 4)`);
  });
  await ui('openPalette()');
  await ui(`(() => { const i = document.getElementById('paletteinput'); i.value = 'allow'; i.dispatchEvent(new Event('input')); })()`);
  await sleep(400);
  await shot('09-palette');
  await ui(`document.getElementById('palette').close()`);

  // ----- API key form, used like a person would: typing, with updates arriving meanwhile, then a real click -----
  await step('apiKeyForm', async () => {
    await call('show', 'settings');
    await ui(`UI.optionsSection = 'apikey'; render(true)`);
    await sleep(300);
    const wc = ctx.win.webContents;
    const z = ctx.cfg.uiScale / 100;
    const at = async (sel: string) => ui(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const click = async (sel: string) => {
      const p = await at(sel);
      const x = Math.round(p.x * z), y = Math.round(p.y * z);
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      await sleep(120); // a person's click takes a moment
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      await sleep(50);
    };
    const type = async (text: string) => { for (const ch of text) { wc.sendInputEvent({ type: 'char', keyCode: ch }); await sleep(5); } };
    await click('input[aria-label="client_id"]');
    await type('user.1234');
    ctx.push(); // an update arrives while you type (a Teams message, a sync...)
    await sleep(150);
    await click('input[aria-label="client_secret"]');
    await type('s3cret');
    ctx.push();
    await sleep(150);
    await click('#savekey');
    await sleep(800);
    const status = await ui(`document.getElementById('keystatus')?.textContent || ''`);
    return { saved: ctx.bw.hasApiKey(), status };
  });

  // ----- options, self-test, backup -----
  await step('settings', async () => {
    await call('settings:set', 'theme', 'light');
    const bad = await tryCall('settings:set', 'syncMinutes', 'lots');
    await call('settings:set', 'syncMinutes', 999); // clamped to the max
    await call('settings:set', 'shortcuts', { ...ctx.cfg.shortcuts, palette: 'Ctrl+Shift+P' });
    const badShortcut = await tryCall('settings:set', 'shortcuts', { ...ctx.cfg.shortcuts, palette: 'P' });
    const file = JSON.parse(fs.readFileSync(process.env.SNDD_CONFIG!, 'utf8'));
    return { theme: ctx.cfg.theme, bad: bad.error, clamped: ctx.cfg.syncMinutes, palette: ctx.cfg.shortcuts.palette, badShortcut: !!badShortcut.error, saved: file.theme === 'light' && file.syncMinutes === 60 };
  });
  await step('envValidation', async () => (await tryCall('envs:save', [{ id: 'bad id!', url: 'nope', color: 'red' }])).error);
  await call('show', 'settings');
  await sleep(500);
  await shot('10-options-light');
  await ui(`UI.optionsSection = 'shortcuts'; render(true)`);
  await sleep(300);
  await shot('11-options-shortcuts');
  await step('uiScale', async () => {
    await call('settings:set', 'uiScale', 120);
    await call('show', 'browser', 'DEV');
    await sleep(300);
    const b = ctx.tabs.activeView('DEV').getBounds();
    const bar = ctx.store.data.bookmarksBar ? 30 : 0;
    return { y: b.y, expected: Math.round((44 + 34 + 38 + bar) * 1.2), x: b.x, expectedX: Math.round(200 * 1.2) };
  });
  await call('settings:reset', ['theme', 'syncMinutes', 'shortcuts', 'uiScale']);
  await step('selftest', async () => {
    await ctx.runSelfTest();
    return ctx.state.selfTest.results.map((x: any) => `${x.env}:${x.checks.filter((c: any) => c.ok === false).length}`);
  });
  await ui(`UI.optionsSection = 'selftest'; render(true)`);
  await sleep(300);
  await shot('12-selftest');
  await step('backup', async () => {
    const file = path.join(out, 'backup.json');
    ctx.exportBackup(file);
    const before = ctx.store.data.todos.length;
    ctx.store.data.todos = ctx.store.data.todos.slice(1);
    const added = ctx.importBackup(file);
    const again = ctx.importBackup(file); // nothing new the second time
    return { before, after: ctx.store.data.todos.length, added, again };
  });

  await step('lock', async () => { await call('bw:lock'); return ctx.bw.unlocked; });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ ...r, smoke: ctx.smoke }, null, 2));
  app.quit();
}
