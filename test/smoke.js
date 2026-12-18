// End-to-end test: runs the real app against test/fake-sn.js and test/fake-bw.js, then checks what happened.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const fakeSn = require('./fake-sn');

fakeSn.start((server, base, log) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sndd-'));
  const fakeBw = path.resolve(__dirname, 'fake-bw.js');
  fs.chmodSync(fakeBw, 0o755);
  const config = {
    snUtilsPath: path.resolve(__dirname, 'fixtures/dummy-ext'),
    bwPath: fakeBw,
    workEnv: 'PROD',
    codeSearchEnv: 'DEV',
    timeTracking: true, // the timer checks need it; a later step turns it off
    claudeProjectUrl: `${base}/claude`,
    outlookUrl: `${base}/outlook`,
    teamsUrl: `${base}/teams`,
    startSection: 'today',
    promptUnlockOnStart: false,
    envs: [
      { id: 'DEV', url: `${base}/dev`, color: '#60a5fa', bitwardenItem: 'SN DEV' },
      { id: 'TEST', url: `${base}/test`, color: '#fbbf24', bitwardenItem: 'SN BAD' },
      { id: 'PROD', url: `${base}/prod`, color: '#f87171', prod: true, bitwardenItem: 'SN PROD' },
    ],
  };
  const cfgFile = path.join(tmp, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify(config));
  const out = path.join(tmp, 'out');
  const args = [require('electron'), '.', `--user-data-dir=${path.join(tmp, 'ud')}`];
  if (process.getuid && process.getuid() === 0) args.push('--no-sandbox'); // root CI containers only
  const env = { ...process.env, SNDD_CONFIG: cfgFile, SNDD_SMOKE: out, SNDD_FAKE_BASE: base };
  const [cmd, cargs] = process.platform === 'linux' && !process.env.DISPLAY
    ? ['xvfb-run', ['-a', '-s', '-screen 0 1440x900x24', ...args]]
    : [args[0], args.slice(1)];
  const child = spawn(cmd, cargs, { env, stdio: ['ignore', 'inherit', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; if (!/dbus|Fontconfig|NODE_OPTION|libva|viz_main|gpu/i.test(d)) process.stderr.write(d); });
  const killer = setTimeout(() => child.kill('SIGKILL'), 180000);

  child.on('exit', (status) => {
    clearTimeout(killer);
    server.close();
    let r;
    try { r = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8')); } catch { console.error('No results: the app crashed or hung.'); process.exit(1); }
    if (process.env.SNDD_VERBOSE) console.log(JSON.stringify(r, null, 2));
    // Opening a group queue ticket (q1) loads its own details on purpose: not part of a sync.
    const journalCalls = log.api.filter((a) => a.table === 'sys_journal_field' && !/q1/.test(a.query)).length;
    // Start my day (near the end) is a fresh, deliberate try, so only count automatic attempts before it.
    const testLogins = log.logins.filter((l) => l.env === 'test' && (!r.startDay || !r.startDay.at || l.at < r.startDay.at)).length;
    const ok = (name, cond, detail) => ({ name, ok: !!cond, detail });
    const checks = [
      ok('wrong master password rejected', /Invalid master password/.test(r.wrongPassword), r.wrongPassword),
      ok('unlock: type the master password, press Enter', r.unlock && r.unlock.unlockedByEnter && r.unlock.dialogClosed, r.unlock),
      ok('sync: tasks, incidents and requested items assigned to you, no error', r.sync && !r.sync.error && r.sync.jobs.length === 3 && r.sync.jobs[2].number === 'RITM6253911', r.sync),
      ok('sync: variables, notes, attachments matched to the right job', r.sync && r.sync.jobs[0].vars === 4 /* Cost centre, Editable by, Approver, Urgent */ && r.sync.jobs[0].notes === 1 && r.sync.jobs[0].atts[0] === 'requirements_v3.docx' && r.sync.jobs[1].notes === 1 && r.sync.jobs[1].atts.length === 0, r.sync),
      ok('sync details batched (1 journal query per sync)', journalCalls <= 2, `${journalCalls} journal queries over 2 syncs`),
      ok('sync uses PROD creds only', log.api.filter((a) => ['sc_task', 'incident'].includes(a.table) && a.query.includes('assigned_to')).every((a) => a.user === 'stephen:prodpass')),
      ok('DEV auto-login', typeof r.devLogin === 'string' && r.devLogin.endsWith('/dev/home'), r.devLogin),
      ok('DEV login used DEV creds', log.logins.some((l) => l.env === 'dev' && l.password === 'devpass')),
      ok('navigation to another site is blocked and sent to the browser', r.navLock && r.navLock.stayed && r.navLock.external, r.navLock),
      ok('failed login pauses auto-login after one attempt', r.loginFailurePauses && r.loginFailurePauses.paused && testLogins === 1, `${testLogins} attempts`),
      ok('PROD save guard installed', r.prodGuard === true),
      ok('401 pauses REST for that env (no repeat hits)', r.authGuard && /401/.test(r.authGuard.first) && /paused/.test(r.authGuard.second) && r.authGuard.blocked && log.unauthorised >= 2 && log.unauthorised <= 3 /* this check, the self-test's deliberate retry, and maybe the update set chip's one try */, { ...r.authGuard, hits: log.unauthorised }), // 1 from this check + 1 deliberate retry by the self-test later
      ok('tabs: group, pin first, reorder, close, reopen', r.tabs && r.tabs.grouped === 2 && r.tabs.order === 'acb' && r.tabs.afterReopen === r.tabs.afterClose + 1 && r.tabs.pinnedFirst, r.tabs),
      ok('address bar: table.list, ticket number, sys_id', r.address && r.address.list && r.address.num && r.address.sys, r.address),
      ok('bookmarks: added once, edited, every-env', JSON.stringify(r.bookmarks) === '["My scripts|*|Dev|true"]', r.bookmarks),
      ok('history recorded', r.history === true),
      ok('open this page in another env', !!r.openIn),
      ok('tabs saved for next start', r.session && r.session.tabs >= 4 && r.session.groups === 1, r.session),
      ok('idle tabs unload and reopen', r.unloadIdle && r.unloadIdle.unloaded >= 1 && r.unloadIdle.reloaded, r.unloadIdle),
      ok('code search: index API, then scan fallback', r.codeSearch && r.codeSearch.apiMethod === 'api' && r.codeSearch.apiHits === 1 && r.codeSearch.scanMethod === 'scan' && r.codeSearch.scanHits.includes('Script include:AllowanceUtils:3'), r.codeSearch),
      ok('Claude test-steps pasted, redacted', r.analyse && r.analyse.res === 'pasted' && /Task: draft test steps/.test(r.analyse.text) && /SCTASK0104821/.test(r.analyse.text) && !/Jane|Citizen|example\.gov|0412/.test(r.analyse.text), r.analyse),
      ok('Claude: never pastes into a different site', r.claudeWrongHost === 'copied', r.claudeWrongHost),
      ok('Outlook web notification → app alert + sound + badge', r.notifications && r.notifications.outlook && r.notifications.outlook.silent === true && r.notifications.sound && r.notifications.badge === 3, r.notifications),
      ok('notification click target opens panel', r.notificationClick === true),
      ok('Microsoft 365: Bitwarden fills email then password on the sign-in page and you land in Outlook', r.m365SignIn && r.m365SignIn.signedIn && r.m365SignIn.okAttempt === 'stephen@act.example|mspass', r.m365SignIn),
      ok('Microsoft 365: hand-over to the organisation\'s own sign-in page (ADFS) is filled too', r.m365SignIn && r.m365SignIn.adfs && r.m365SignIn.adfsAttempt === 'stephen@act.example|mspass', r.m365SignIn),
      ok('Microsoft 365: a wrong password is tried once, then paused until you press Sign in to Microsoft 365', r.m365SignIn && r.m365SignIn.paused && r.m365SignIn.triesWhileBad === 1 && r.m365SignIn.triesAfterPause === 1 && r.m365SignIn.resumed, r.m365SignIn),
      ok('Outlook: inbox and Inbox unread count read on a hidden page, even with an email open in the panel; badge shows it', r.outlookReader && r.outlookReader.unread === 7 && r.outlookReader.inboxRead && /7 unread/.test(r.outlookReader.badge), r.outlookReader),
      ok('Outlook: a Today email opens even when the panel was on another page', r.outlookReader && r.outlookReader.opened && r.outlookReader.mail === 'c2', r.outlookReader),
      ok('sidebar: during a meeting shows Now and Next', r.outlookReader && /Now: Stand-up/.test(r.outlookReader.side) && /Next: .*Sprint planning/.test(r.outlookReader.side), r.outlookReader),
      ok('clicking a meeting opens that event in Outlook', r.outlookReader && r.outlookReader.event === 'Sprint planning' && r.outlookReader.panelOutlook, r.outlookReader),
      ok('Join opens the Teams link in its own window; camera/mic allowed there only', r.outlookReader && r.outlookReader.separate && /\/l\/meetup-join\/Sprint/.test(r.outlookReader.joinUrl) && r.outlookReader.mediaInMeeting === 'granted' && r.outlookReader.mediaInOutlook === 'denied', r.outlookReader),
      ok('clicking a Teams alert opens Teams on that chat (not the folder it sits in)', r.openItems && r.openItems.teamsShown && r.openItems.teamsResult && r.openItems.teamsResult.pageHandler && r.openItems.teamsResult.opened === 'Sam Analyst', r.openItems),
      ok('clicking a Today email opens that email in Outlook (by id, or by subject)', r.openItems && r.openItems.mailOpened && r.openItems.mail === 'c2' && r.openItems.bySubject && r.openItems.mail2 === 'c1' && r.openItems.outlookShown, r.openItems),
      ok('Teams panel: docked right with badge', r.teamsPanel && r.teamsPanel.open && r.teamsPanel.app === 'teams' && r.teamsPanel.rightEdge && r.teamsPanel.badge === 3, r.teamsPanel),
      ok('panel resize and dock left', r.panelResizeSide && r.panelResizeSide.width === 700 && r.panelResizeSide.leftX === 200, r.panelResizeSide),
      ok('meetings read from Outlook\'s calendar (timed + all day)', r.calendar && r.calendar.source === 'outlook' && r.calendar.titles.includes('Sprint planning') && r.calendar.titles.includes('Leave cover (all day)'), r.calendar),
      ok('meeting reminder before it starts', Array.isArray(r.meetingReminder) && r.meetingReminder.includes('Sprint planning'), r.meetingReminder),
      ok('unread email read from Outlook\'s inbox list', Array.isArray(r.inbox) && r.inbox[0] === 'Sam Analyst|RE: allowance form|10:42 am|true' && r.inbox[1].endsWith('|false'), r.inbox),
      ok('messages feed keeps Teams and email alerts', Array.isArray(r.feed) && r.feed.some((f) => f.startsWith('teams:')) && r.feed.some((f) => f.startsWith('outlook:')), r.feed),
      ok('meeting pauses the timer and offers resume', r.meetingPausesTimer && r.meetingPausesTimer.paused && r.meetingPausesTimer.offered && r.meetingPausesTimer.cleared, r.meetingPausesTimer),
      ok('meetings still read when Outlook moves to a new address', r.calendarMoved && r.calendarMoved.source === 'outlook' && r.calendarMoved.count > 0, r.calendarMoved),
      ok('published .ics calendar with a recurring meeting', r.ics && r.ics.source === 'ics' && r.ics.titles.includes('Daily standup'), r.ics),
      ok('mute suppresses alerts; unmute restores', r.mute && r.mute.suppressed && r.mute.afterUnmute, r.mute),
      ok('focus session: timer on job, alerts silenced, ends cleanly', r.focusSession && r.focusSession.started && r.focusSession.job === 'SCTASK0104821' && r.focusSession.silenced && r.focusSession.ended, r.focusSession),
      ok('quiet hours silence alerts outside work hours', r.quietHours === true, r.quietHours),
      ok('Interface size keeps pages aligned with the strips', r.uiScale && r.uiScale.y === r.uiScale.expected && r.uiScale.x === r.uiScale.expectedX, r.uiScale),
      ok('to-dos: add, link, reorder, edit', r.todos && r.todos[0] === 'Book annual leave|' && r.todos[1].endsWith('|SCTASK0104821'), r.todos),
      ok('focus limit enforced', r.focus && r.focus.focus === 3 && r.focus.fourth === 'blocked', r.focus),
      ok('timer: switching jobs stops the old one', JSON.stringify(r.timer) === '["SCTASK0104821:stopped","INC0231455:running"]', r.timer),
      ok('job note saved', r.note === 'SCTASK0104821'),
      ok('standup / wrap / week texts', r.texts && /Today: .*SCTASK0104821/.test(r.texts.standup) && /Carried to tomorrow: .*annual leave/.test(r.texts.wrap) && /SCTASK0104821\t/.test(r.texts.week), r.texts),
      ok('closed job: logged, to-do done, timer stopped, unfocused', r.closedJob && r.closedJob.closed.includes('INC0231455') && r.closedJob.todo === true && r.closedJob.timerStopped && r.closedJob.focusDropped, r.closedJob),
      ok('what I changed: Default first', JSON.stringify(r.changes) === '["Default:true:1","STRY0042 Allowance:false:1"]', r.changes),
      ok('log tail: rows, then no duplicates', r.logs && JSON.stringify(r.logs.first) === '["Information","Error"]' && r.logs.next === 0, r.logs),
      ok('slow transactions', JSON.stringify(r.slow) === '[6400]', r.slow),
      ok('pre-flight: only the later change is a collision', r.preflight && r.preflight.count === 1 && JSON.stringify(r.preflight.collisions) === '["alex"]' && r.preflight.inDefault === 1, r.preflight),
      ok('REST: PROD GET ok, POST blocked', r.rest && r.rest.status === 200 && r.rest.pretty && /GET requests only/.test(r.rest.post), r.rest),
      ok('accessibility check runs', Array.isArray(r.a11y) && r.a11y.includes('html-has-lang'), r.a11y),
      ok('ATF: completes with counts; PROD blocked', r.atf && r.atf.done && r.atf.done.passed === 7 && r.atf.done.failed === 1 && r.atf.prodBlocked, r.atf),
      ok('compare: script differs DEV vs PROD', JSON.stringify(r.compare) === '["script"]', r.compare),
      ok('snippets edit in place, releases, clones', r.snippetsReleasesClones && JSON.stringify(r.snippetsReleasesClones.snippets) === '["GlideAjax call"]' && r.snippetsReleasesClones.releases === 1, r.snippetsReleasesClones),
      ok('what runs on save: parent rules, server order', r.execMap && JSON.stringify(r.execMap.chain) === '["incident","task"]' && JSON.stringify(r.execMap.server) === '["before:50:Task: set number","before:100:Incident: validate","async:100:Incident: notify caller"]', r.execMap),
      ok('catalog inspector: variables, sets, markdown spec', r.catalogInspector && JSON.stringify(r.catalogInspector.vars) === '["requested_for","cost_centre"]' && r.catalogInspector.sets.includes('Multi-Row') && r.catalogInspector.md && r.catalogInspector.flow === 'Allowance fulfilment', r.catalogInspector),
      ok('catalog item → Claude ATF draft', r.catalogAtf && r.catalogAtf.res === 'pasted' && r.catalogAtf.mentions, r.catalogAtf),
      ok('widget usage: pages, embeds, dependencies', r.widgetUsage && JSON.stringify(r.widgetUsage.pages) === '["allowancex2","indexx1"]' && r.widgetUsage.embedded[0] === 'allowance-dash' && r.widgetUsage.deps[0] === 'Chart.js', r.widgetUsage),
      ok('encoded query: count, plain English, GlideRecord both ways', r.queryTool && r.queryTool.count === 42 && /priority is at most 2\s+OR\s+urgency is 1/.test(r.queryTool.explain) && /Sorted by sys_updated_on \(descending\)/.test(r.queryTool.explain) && r.queryTool.glide && r.queryTool.back === 'incident|active=true^priority<=2^ORDERBYDESCsys_updated_on', r.queryTool),
      ok('record history across environments', r.recordHistory && JSON.stringify(r.recordHistory.DEV) === '["priority:3>2"]' && Array.isArray(r.recordHistory.PROD), r.recordHistory),
      ok('ACL viewer: inherited ACLs, user role check', Array.isArray(r.aclViewer) && r.aclViewer.includes('read:incident:itil:true') && r.aclViewer.includes('write:task:sn_incident_write:false'), r.aclViewer),
      ok('update set tracker: status per env, fills checklist', r.updateSetTracker && r.updateSetTracker.DEV === 'in progress here' && r.updateSetTracker.PROD === 'committed' && r.updateSetTracker.ticked === 'DEV,PROD', r.updateSetTracker),
      ok('update set backup downloads XML through the signed-in tab', r.updateSetBackup && r.updateSetBackup.n === 1 && r.updateSetBackup.ok && log.xmlExports === 1, { ...r.updateSetBackup, exports: log.xmlExports }),
      ok('email & event tracer', r.emailTrace && r.emailTrace.emails[0] === 'send-ignored:No recipients' && r.emailTrace.events[0] === 'incident.updated' && r.emailTrace.rules[0] === 'Incident updated:record updated', r.emailTrace),
      ok('property compare hides secrets, flags differences', Array.isArray(r.propCompare) && r.propCompare.includes('x_allow.max_amount:1000:500:false') && r.propCompare.includes('x_allow.api_key:(hidden):(hidden):true'), r.propCompare),
      ok('script review pasted into Claude', r.scriptReview && r.scriptReview.res === 'pasted' && r.scriptReview.ok, r.scriptReview),
      ok('job detail: four buttons, Focus and Claude grouped', JSON.stringify(r.jobButtons) === '["Open in PROD","▶ Timer","Focus ▾","Claude ▾"]', r.jobButtons),
      ok('job menus: focus lengths and three Claude actions; menu item pastes', r.jobMenus && r.jobMenus.focus.length === 2 && r.jobMenus.claude.join('|') === 'Analyse requirements|Draft test steps|Draft a work note update' && r.jobMenus.tests, r.jobMenus),
      ok('pinned panel docks beside the page on a narrow window and stays open when you click the page', r.panelFloat && r.panelFloat.pinnedFloats === false && r.panelFloat.pinnedSideBySide && r.panelFloat.pinnedStaysOpen, r.panelFloat),
      ok('narrow window: panel floats over a full-width page, page click closes it', r.panelFloat && r.panelFloat.narrow && r.panelFloat.mainX === 200 && r.panelFloat.mainW === 1080 && r.panelFloat.onTop && r.panelFloat.floatClass && r.panelFloat.closedByClick, r.panelFloat),
      ok('Options never scroll sideways under a floating panel', r.panelFloat && r.panelFloat.optionsScrollsSideways === false, r.panelFloat),
      ok('wide window: panel docks beside the page', r.panelFloat && r.panelFloat.wide === false && r.panelFloat.mainWide === 1800 - 200 - 480, r.panelFloat),
      ok('collapsed sidebar: 56px, pages move over, names kept for screen readers', r.sidebarSlim && r.sidebarSlim.x === 56 && Math.round(r.sidebarSlim.width) === 56 && r.sidebarSlim.named >= 5 /* Today, My work, Dev tools, Notes, Options: apps moved to the header */ && r.sidebarSlim.back === 200 && r.sidebarSlim.saved === false, r.sidebarSlim),
      ok('toast sits on top, bottom right beside the panel, wraps, click dismisses', r.toastView && r.toastView.text === 'Saved.' && r.toastView.bottom && r.toastView.besidePanel && r.toastView.top && r.toastView.wraps && r.toastView.hidden, r.toastView),
      ok('Today header only shows what\'s due and the next meeting', Array.isArray(r.todayHeader) && r.todayHeader.length <= 3 && !r.todayHeader.some((t) => /unread|job|to-do|unassigned|dev time/.test(t)), r.todayHeader),
      ok('email card count matches Outlook\'s badge', r.inboxCard === 'Unread email (4)|3 more unread in Outlook|4' /* Outlook's own Inbox count (fake: 4), not alerts */, r.inboxCard),
      ok('undo puts a deleted to-do back where it was', r.undoDelete && r.undoDelete.label === 'Undo' && r.undoDelete.restored && r.undoDelete.toastGone, r.undoDelete),
      ok('away check: asks on return, removes the away time, keeps timing', r.awayCheck && r.awayCheck.minutes === 20 && Array.isArray(r.awayCheck.choices) && r.awayCheck.choices[0] === 'Keep the time' && r.awayCheck.ended && r.awayCheck.running && r.awayCheck.removedMin === 20, r.awayCheck),
      ok('running timer shows in the sidebar, expanded and collapsed', r.timerPill && /INC0231455/.test(r.timerPill.text) && r.timerPill.slim, r.timerPill),
      ok('wrap-up: one nudge at finishing time, Today card stops the timer', r.wrapUp && JSON.stringify(r.wrapUp.notified) === '["Time to wrap up?"]' && /Time to wrap up/.test(r.wrapUp.card) && r.wrapUp.stopped && r.wrapUp.cleared, r.wrapUp),
      ok('morning: where you left off, with your last note', r.leftOff && r.leftOff.startButton && /Yesterday you were on/.test(r.leftOff.text) && /Last note: Decided: reference qualifier/.test(r.leftOff.text) && /Pick up SCTASK0104821/.test(r.leftOff.text), r.leftOff),
      ok('Start my day: syncs and signs in to every environment, PROD included', r.startDay && r.startDay.signedIn.every((x) => x.endsWith(':true')) && r.startDay.signedIn.length === 3 && r.startDay.started && r.startDay.synced && r.startDay.buttonGone, r.startDay),
      ok('API key form: a real click saves even when updates arrive while typing, and says so on the page', r.apiKeyForm && (r.apiKeyForm.saved || /encryption/i.test(r.apiKeyForm.status)) && r.apiKeyForm.status.length > 0, r.apiKeyForm),
      ok('ServiceNow links in Teams (even in Safe Links) open in that env\'s tabs; other links go to your browser', r.teamsLinks && r.teamsLinks.opened && r.teamsLinks.shown && r.teamsLinks.otherExternal && !r.teamsLinks.snExternal, r.teamsLinks),
      ok('sidebar: no Browser, Code search or app items; Outlook/Teams/Claude are header buttons that open and close the panel', r.sidebarHeader && !/\bBrowser\b|Code search|\bOutlook\b|\bTeams\b/.test(r.sidebarHeader.navText) && r.sidebarHeader.headerApps.length === 3 && r.sidebarHeader.openedByHeader && r.sidebarHeader.closedByHeader, r.sidebarHeader),
      ok('code search is a Dev tool with an environment dropdown (incl. All); All searches every env', r.sidebarHeader && r.sidebarHeader.codeInTools === 'Code search' && r.sidebarHeader.envChoices.includes('ALL') && r.sidebarHeader.envChoices.includes('PROD') && r.sidebarHeader.allEnvs.length >= 2, r.sidebarHeader),
      ok('tools pin to the sidebar, reorder, and open from there', r.sidebarHeader && JSON.stringify(r.sidebarHeader.pinnedOrder) === JSON.stringify(['Log tail', 'Code search']) && r.sidebarHeader.openedPinned, r.sidebarHeader),
      ok('time tracking off: no timer card, timer button or week timesheet', r.sidebarHeader && !r.sidebarHeader.timerButton && !r.sidebarHeader.timerCardShown && !r.sidebarHeader.weekTimesheet, r.sidebarHeader),
      ok('variables show display values (choice label, reference name, Yes for a checkbox), plain text unchanged', r.snData && r.snData.vars['Editable by'] === 'HR team only' && r.snData.vars['Approver'] === 'Jane Citizen' && r.snData.vars['Urgent'] === 'Yes' && r.snData.vars['Cost centre'] === 'From HR profile', r.snData && r.snData.vars),
      ok('multi-row variable sets show as a table', r.snData && r.snData.mrvs && r.snData.mrvs.title === 'Testers' && r.snData.mrvs.rows.length === 2 && r.snData.mrvs.columns.join() === 'Name,Environment', r.snData && r.snData.mrvs),
      ok('SLA on a job, with a heads-up before it breaches', r.snData && r.snData.sla && r.snData.sla.name === 'Resolution 4h' && r.snData.slaAlerted, r.snData && r.snData.sla),
      ok('group queue: details load when you open a ticket (variables via its RITM)', r.snData && !r.snData.before && r.snData.queueVars.includes('Page=Site footer'), r.snData && r.snData.queueVars),
      ok('update set + scope chip on the env tab bar; amber in Default', r.snData && r.snData.info && r.snData.info.updateSet === 'STRY0042 Allowance' && r.snData.info.scope === 'Allowance HR' && /STRY0042 Allowance.*Allowance HR/.test(r.snData.chip) && r.snData.amber, r.snData && { info: r.snData.info, chip: r.snData.chip, amber: r.snData.amber }),
      ok('clone warning from PROD clone history on that env, dismissible', r.snData && r.snData.cloned && r.snData.cloned.DEV && /Cloned 3 days ago/.test(r.snData.cloneChip) && r.snData.dismissed, r.snData && { cloned: r.snData.cloned, chip: r.snData.cloneChip, dismissed: r.snData.dismissed }),
      ok('a link to a whole new page (native → portal) is redrawn when it loads, and actually painted', r.browserBits && r.browserBits.repainted && r.browserBits.drawn, r.browserBits),
      ok('signed in: no MFA code button; SN Utils button is compact', r.browserBits && !r.browserBits.mfaWhenSignedIn && r.browserBits.snUtilsLabel === 'SN Utils ▾', r.browserBits && { mfa: r.browserBits.mfaWhenSignedIn, sn: r.browserBits.snUtilsLabel }),
      ok('split view: two tabs side by side, button to close it', r.browserBits && r.browserBits.splitBounds.length === 2 && r.browserBits.splitBounds[0].x + r.browserBits.splitBounds[0].width < r.browserBits.splitBounds[1].x && Math.abs(r.browserBits.splitBounds[0].width - r.browserBits.splitBounds[1].width) <= 2 && r.browserBits.splitBtn && r.browserBits.unsplit, r.browserBits && r.browserBits.splitBounds),
      ok('PROD: page framed in red (sits inside), tab bar tinted', r.browserBits && r.browserBits.prodX > r.browserBits.devX && r.browserBits.prodClass, r.browserBits),
      ok('tab titles readable from the address when the page title isn\'t, with a page-type icon', r.browserBits && r.browserBits.labels.some((l) => /^Incident \(list\)\|.*ico-pg-list/.test(l) || /\|.*ico-pg-portal/.test(l)), r.browserBits && r.browserBits.labels),
      ok('History: visits recorded (never sign-in pages), listed by day, deletable', r.browserBits && r.browserBits.portalVisit && !r.browserBits.loginInHistory && r.browserBits.histRows > 0 && !r.browserBits.afterDelete, r.browserBits),
      ok('job notes are formatted (bold, checklist) and keep a plain-text copy', r.notesRich && /<b>getCostCentre<\/b>/.test(r.notesRich.jobHtml) && /class="check"/.test(r.notesRich.jobHtml) && /getCostCentre/.test(r.notesRich.jobText) && !/</.test(r.notesRich.jobText), r.notesRich),
      ok('pasted formatting is cleaned: no scripts, images, handlers, javascript: links or stray classes', r.notesRich && !/script|img|onclick|javascript|evil/.test(r.notesRich.cleaned) && /<b class="check">B<\/b>/.test(r.notesRich.cleaned) && /https:\/\/ok\.example/.test(r.notesRich.cleaned), r.notesRich && r.notesRich.cleaned),
      ok('copy for a work note wraps the note in [code] tags', r.notesRich && r.notesRich.workNote === '[code]<p><b>x</b></p>[/code]', r.notesRich && r.notesRich.workNote),
      ok('standalone notes: create, list, archive, restore, delete', r.notesRich && r.notesRich.listed.includes('Meeting prep') && r.notesRich.archivedFlag && r.notesRich.archivedList.includes('Meeting prep') && r.notesRich.restored && r.notesRich.deleted, r.notesRich),
      ok('archive notes for closed jobs (and only those)', r.notesRich && r.notesRich.closedArchived, r.notesRich),
      ok('do not disturb: alerts during Focus are held, then summarised when it ends', r.notesRich && r.notesRich.duringFocus === 0 && /While you focused: 1 Teams message/.test(r.notesRich.summary), r.notesRich && r.notesRich.summary),
      ok('SN Utils-style extension: chrome.tabs.create opens an app tab in the same env, made active', r.extTabs && r.extTabs.contentScript === 'content-script-ran' && r.extTabs.opened && r.extTabs.openedActive, r.extTabs),
      ok('extension tabs may visit snutils.com; normal tabs may not; only the env\'s own extension pages open', r.extTabs && r.extTabs.hosts.extTabSnutils && !r.extTabs.hosts.extTabOther && !r.extTabs.hosts.normalTabSnutils && r.extTabs.hosts.ownExtPage && !r.extTabs.hosts.otherExtPage, r.extTabs && r.extTabs.hosts),
      ok('unloading an idle tab keeps it; chrome.tabs.remove closes it', r.extTabs && r.extTabs.keptAfterUnload && r.extTabs.closedByExt, r.extTabs),
      ok('SN Utils menu opens the extension popup and its Manage page', r.extTabs && r.extTabs.popupShown && r.extTabs.popupLoaded && r.extTabs.menuOpened && r.extTabs.pages >= 1, r.extTabs),
      ok('single sign-on hand-off goes to login.do, signs in, then opens the page asked for', r.ssoToLoginDo && r.ssoToLoginDo.arrived && r.ssoToLoginDo.seen.includes('/dev/login.do') && r.ssoToLoginDo.toIdp === 0, r.ssoToLoginDo),
      ok('with a passkey MFA step, the page you asked for opens only after MFA is done', r.ssoToLoginDo && r.ssoToLoginDo.arrivedMfa, r.ssoToLoginDo),
      ok('if login.do also goes to single sign-on, auto-login stops instead of looping', r.ssoToLoginDo && r.ssoToLoginDo.paused && (log.strictLoginDo || 0) <= 2, { ...r.ssoToLoginDo, strictLoginDo: log.strictLoginDo }),
      ok('Bitwarden: finds the login by web address when the name differs, and says what it tried when it can\'t', r.bwLookup && r.bwLookup.byUrl === 'SN DEV:devpass' && r.bwLookup.noName === 'SN PROD' && /no login called "ServiceNow UAT", and none saved for/.test(r.bwLookup.none) && /Bitwarden items match "SN TWIN"/.test(r.bwLookup.twins) && r.bwLookup.totp === '123456' && r.bwLookup.sharedPassword === 'SHARED' && r.bwLookup.passkeyFrom.includes('pkonly'), r.bwLookup),
      ok('Teams sees a plain Chrome browser (no "Electron"), so it loads', typeof r.teamsUserAgent === 'string' && /Chrome\//.test(r.teamsUserAgent) && !/Electron|sn-dev-desktop/i.test(r.teamsUserAgent), r.teamsUserAgent),
      ok('passkey: auto-login presses the passkey button and signs in with the Bitwarden passkey (signature checked)', r.passkeyAuto && r.passkeyAuto.ok, r.passkeyAuto),
      ok('passkey: your click signs in; a page script on its own gets no passkey', r.passkeyManual && r.passkeyManual.ok && r.passkeyManual.scriptOnly === '/dev/passkey-login' && !!r.passkeyManual.scriptOnly, { ...r.passkeyManual, passkeyLogins: log.passkeyLogins }),
      ok('password box keeps the keyboard while pages load out of sight', r.focusGuard && r.focusGuard.had && r.focusGuard.kept && r.focusGuard.field === 'pw', r.focusGuard),
      ok('passkey MFA right after password auto-login is answered without a click; three passkey sign-ins in total', r.passkeyAfterPassword && r.passkeyAfterPassword.ok, { ...r.passkeyAfterPassword, passkeyLogins: log.passkeyLogins }),
      ok('MFA starting on an email code: auto-login takes Try another way, picks Biometric/FIDO2, continues, presses the key button', r.passkeyFromEmailMfa && r.passkeyFromEmailMfa.ok && r.passkeyFromEmailMfa.seen.includes('/dev/mfa-key') && log.passkeyLogins === 5 /* 5th: the MFA check in ssoToLoginDo */, { ...r.passkeyFromEmailMfa, passkeyLogins: log.passkeyLogins }),
      ok('auto-login works on the newer login page (presses Log in, so ServiceNow\'s own submit runs)', r.newLoginPage && r.newLoginPage.ok, r.newLoginPage),
      ok('palette recognises a ticket number', Array.isArray(r.palette) && r.palette[0] === 'INC0231455 in My work' || (Array.isArray(r.palette) && r.palette.some((l) => /^INC0231455 in /.test(l))), r.palette),
      ok('settings: saved, validated, clamped, shortcuts checked', r.settings && r.settings.theme === 'light' && r.settings.bad && r.settings.clamped === 60 && r.settings.palette === 'Ctrl+Shift+P' && r.settings.badShortcut && r.settings.saved, r.settings),
      ok('environment editor validates', typeof r.envValidation === 'string' && /name must be/.test(r.envValidation), r.envValidation),
      ok('self-test: DEV and PROD pass, TEST fails login', Array.isArray(r.selftest) && r.selftest.includes('DEV:0') && r.selftest.includes('PROD:0') && r.selftest.some((x) => /^TEST:[1-9]/.test(x)), r.selftest),
      ok('backup round-trip merges without duplicates', r.backup && r.backup.after === r.backup.before && r.backup.added >= 1 && r.backup.again === 0, r.backup),
      ok('lock clears the vault session', r.lock === false),
      ok('no uncaught errors in the app', !/Uncaught|UnhandledPromiseRejection|TypeError|ReferenceError/.test(stderr), (stderr.match(/.*(Uncaught|UnhandledPromiseRejection|TypeError|ReferenceError).*/g) || []).slice(0, 5)),
      ok('app exited cleanly', status === 0, status),
    ];
    let failed = 0;
    for (const c of checks) {
      console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}`);
      if (!c.ok) { failed++; console.log('      ' + JSON.stringify(c.detail)); }
    }
    console.log(`\n${checks.length - failed}/${checks.length} passed · screenshots: ${out}`);
    process.exit(failed ? 1 : 0);
  });
});
