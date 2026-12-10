// Boot: wire up events from the main process and draw the first frame. Loaded last.
'use strict';

api.on('state', (s) => {
  const first = !S;
  S = s;
  if (first && S.section === 'work' && !UI.selectedJob && S.jobs[0]) UI.selectedJob = S.jobs[0].sysId;
  render();
  if (first && !S.bw.unlocked && S.cfg.promptUnlockOnStart) setTimeout(() => { if (boot && !S.bw.unlocked) openUnlock(); }, 300);
});
api.on('shortcut', (s) => {
  if (s === 'palette') openPalette();
  else if (s === 'find') openFind();
  else if (s === 'focusAddress') focusAddress();
  else if (s === 'options:notify') { UI.optionsSection = 'notify'; UI.optionsQuery = ''; }
});
api.on('quickadd', () => { if (S) render(true); const i = $('todoinput'); if (i) { i.focus(); i.select(); } });
api.on('sound', (s) => playSound(s.name, s.volume));
api.call('init').then((b) => { boot = b; render(); });
