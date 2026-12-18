import { contextBridge, ipcRenderer } from 'electron';

// The app UI may only call these main-process handlers.
const CHANNELS = new Set([
  'init', 'show', 'overlay', 'toast', 'key', 'sidebar:toggle', 'job:menu', 'away:resolve', 'wrap:done', 'wrap:dismiss', 'day:start',
  'bw:unlock', 'bw:lock', 'bw:saveKey', 'bw:totp',
  'tab:new', 'tab:select', 'tab:close', 'tab:menu', 'tab:move', 'tab:reopen', 'group:menu', 'group:update',
  'nav', 'address', 'zoom', 'print', 'find', 'find:stop', 'downloads:menu', 'snutils:menu', 'openIn', 'retryLogin', 'copyUrl',
  'bm:add', 'bm:update', 'bm:open', 'bm:menu', 'bm:folder', 'history', 'history:open', 'history:clear',
  'panel:toggle', 'panel:close', 'panel:full', 'panel:drag', 'panel:resize', 'panel:menu', 'panel:pin', 'feed:open', 'mail:open', 'm365:signin', 'meeting:open', 'meeting:join', 'tools:pin', 'tools:pinMove', 'tools:pinMenu', 'work:details', 'env:info', 'clone:dismiss', 'clones:read', 'tabs:split', 'history:delete', 'history:clearDay', 'history:list', 'app:nav',
  'notify:mute', 'notify:test', 'notify:menu', 'focus:start', 'focus:end', 'cal:refresh', 'inbox:refresh', 'feed:clear', 'resume:paused',
  'work:sync', 'work:open', 'work:analyse', 'code:search', 'code:open',
  'todo:add', 'todo:toggle', 'todo:edit', 'todo:move', 'todo:delete', 'todo:clearDone', 'focus:toggle',
  'timer:start', 'timer:stop', 'note:set', 'note:new', 'note:save', 'note:archive', 'note:delete', 'notes:archiveClosed', 'openExternal', 'text', 'copy',
  'tools:changes', 'tools:logs', 'tools:sets', 'tools:preflight', 'tools:releaseNotes', 'tools:rest', 'tools:a11y',
  'tools:atf', 'tools:slow', 'tools:catalog', 'tools:catalogAtf', 'tools:execMap', 'tools:widget', 'tools:query', 'tools:fromGlide',
  'tools:history', 'tools:acl', 'tools:usStatus', 'tools:usFillRelease', 'tools:usBackup', 'tools:email', 'tools:props', 'tools:review', 'tools:compare', 'env:open', 'palette:sysid', 'palette:number',
  'snip:save', 'snip:delete', 'req:save', 'req:delete', 'rel:save', 'rel:delete', 'clone:set',
  'settings:set', 'settings:reset', 'envs:save', 'selftest', 'backup:export', 'backup:import',
  'update:install', 'update:check', 'presence:set', 'open-config', 'pick-path',
]);
const EVENTS = new Set(['state', 'found', 'shortcut', 'quickadd', 'sound', 'panel-width', 'group-rename', 'bm-edit', 'select-job', 'envs']);

contextBridge.exposeInMainWorld('sndd', {
  call: (channel: string, ...args: unknown[]) => {
    if (!CHANNELS.has(channel)) return Promise.reject(new Error(`Not allowed: ${channel}`));
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (event: string, cb: (payload: unknown) => void) => {
    if (EVENTS.has(event)) ipcRenderer.on(event, (_e, payload) => cb(payload));
  },
});
