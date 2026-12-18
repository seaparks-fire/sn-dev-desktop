// Core helpers shared by every part of the UI. Plain JS, no framework.
// Everything that comes from ServiceNow or the web is untrusted, so text goes in via textContent only (see h()).
'use strict';

const api = {
  call: (ch, ...a) => window.sndd.call(ch, ...a),
  on: (ev, cb) => window.sndd.on(ev, cb),
};
let boot = null; // static info from main: schema, defaults, shortcut names
let S = null; // latest state from main
const UI = { selectedJob: null, workFilter: 'all', codeTerm: '', codeResult: null, codeInactive: null, notesQuery: '', todayText: null, optionsSection: 'general', optionsQuery: '' };

// h('div', {class: 'x', onclick: fn}, 'text', child, [more], null)
/** A line icon from styles.css (decorative: the button carries the label). */
function ic(name) {
  return h('span', { class: 'ico sm ico-' + name, 'aria-hidden': 'true' });
}

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
}
const $ = (id) => document.getElementById(id);
const errText = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const envById = (id) => S.cfg.envs.find((e) => e.id === id);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const ago = (iso) => {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
// ServiceNow raw datetimes are UTC "YYYY-MM-DD HH:mm:ss".
const snDate = (raw) => (raw ? new Date(raw.replace(' ', 'T') + 'Z') : null);
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const fmtDur = (ms) => { const m = Math.floor(ms / 60000); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const fmtWhen = (raw) => { const d = snDate(raw); return d && !isNaN(d) ? d.toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''; };

async function act(fn) {
  try { return await fn(); } catch (e) { toast(errText(e), 'error'); }
}

// ---------- toasts (drawn by the main process, above web pages) ----------

function toast(text, kind = 'info') {
  api.call('toast', text || '', kind);
}

// ---------- theme ----------

function applyTheme() {
  const c = S.cfg;
  const dark = c.theme === 'dark' || (c.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.body.classList.toggle('light', !dark);
  document.body.classList.toggle('compact', c.density === 'compact');
  document.body.classList.toggle('panel-left', S.store.panel.side === 'left');
  document.documentElement.style.setProperty('--accent', c.accent);
  document.documentElement.style.setProperty('--on-accent', contrastText(c.accent));
}
function contrastText(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#0b1f16' : '#ffffff';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => S && applyTheme());

// ---------- keyboard shortcuts (same rules as the main process, for when the app UI has focus) ----------

const KEY_ALIASES = { plus: '=', left: 'arrowleft', right: 'arrowright', up: 'arrowup', down: 'arrowdown', esc: 'escape', del: 'delete', return: 'enter' };
function parseAccel(s) {
  if (!s) return null;
  const parts = s.split('+').map((p) => p.trim()).filter(Boolean);
  if (s.endsWith('++')) parts.push('=');
  const a = { ctrl: false, shift: false, alt: false, key: '' };
  for (const p of parts) {
    const l = p.toLowerCase();
    if (['ctrl', 'control', 'cmdorctrl', 'commandorcontrol', 'cmd', 'command'].includes(l)) a.ctrl = true;
    else if (l === 'shift') a.shift = true;
    else if (l === 'alt' || l === 'option') a.alt = true;
    else if (a.key) return null;
    else a.key = KEY_ALIASES[l] || l;
  }
  return a.key ? a : null;
}
function keyOf(code, key) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (code === 'Equal' || code === 'NumpadAdd') return '=';
  if (code === 'Minus' || code === 'NumpadSubtract') return '-';
  if (code === 'Space') return 'space';
  return key.toLowerCase();
}
/** "Ctrl+Shift+K" from a keydown, for the shortcut recorder. */
function accelFromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null;
  const k = keyOf(e.code, e.key);
  const name = k === 'space' ? 'Space' : k.startsWith('arrow') ? k.slice(5).replace(/^./, (c) => c.toUpperCase()) : k.length === 1 ? k.toUpperCase() : k.replace(/^./, (c) => c.toUpperCase());
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', name].filter(Boolean).join('+');
}

document.addEventListener('keydown', (e) => {
  if (!S || document.querySelector('dialog[open]')) return;
  if (e.target.closest && e.target.closest('.recorder')) return;
  const ev = { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey, code: e.code, key: e.key };
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
  if (typing && !ev.ctrl && !ev.alt && !/^F\d+$/.test(e.key)) return;
  let action = null;
  for (const [name, acc] of Object.entries(S.cfg.shortcuts)) {
    const a = parseAccel(acc);
    if (a && a.ctrl === ev.ctrl && a.shift === ev.shift && a.alt === ev.alt && a.key === keyOf(ev.code, ev.key)) { action = name; break; }
  }
  if (!action && ev.ctrl && !ev.shift && !ev.alt && /^Digit[1-9]$/.test(e.code)) action = 'tab';
  if (!action && e.key === 'F5') action = 'reload';
  if (!action) return;
  // Copy/paste/select-all in a text box beat app shortcuts.
  if (typing && ev.ctrl && !ev.shift && ['c', 'v', 'x', 'a', 'z', 'y'].includes(keyOf(ev.code, ev.key))) return;
  e.preventDefault();
  if (action === 'palette') return openPalette();
  if (action === 'find') return openFind();
  if (action === 'focusAddress') return focusAddress();
  api.call('key', ev);
});

// ---------- sounds ----------

const sounds = {};
function playSound(name, volume = 0.8) {
  if (!name || name === 'none' || name === 'system') return;
  const a = sounds[name] || (sounds[name] = new Audio(`sounds/${name}.wav`));
  a.volume = Math.max(0, Math.min(1, volume));
  a.currentTime = 0;
  a.play().catch(() => undefined);
}

// ---------- render loop ----------

// Re-rendering while you type would wipe the box, so a region re-renders only once focus leaves its fields.
const pendingRegions = new Set();
function typingIn(el) {
  const a = document.activeElement;
  return a && el.contains(a) && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable) && a.type !== 'checkbox';
}
function region(el, build, force) {
  if (!force && typingIn(el)) { pendingRegions.add(el.id); return; }
  pendingRegions.delete(el.id);
  el.replaceChildren(...[build()].flat(Infinity).filter((x) => x != null && x !== false));
}
document.addEventListener('focusout', () => setTimeout(() => { if (pendingRegions.size) render(); }));

// Replacing a button between mouse-down and mouse-up swallows the click, so updates wait until the mouse is released.
let mouseHeld = false;
let renderWaiting = false;
const releaseMouse = () => { mouseHeld = false; if (renderWaiting) setTimeout(() => { renderWaiting = false; render(); }); };
document.addEventListener('mousedown', () => { mouseHeld = true; }, true);
document.addEventListener('mouseup', releaseMouse, true);
window.addEventListener('blur', releaseMouse);

const PAGES = {}; // filled in by pages.js, tools.js, options.js

function render(force) {
  if (!S || !boot) return;
  if (mouseHeld && !force) { renderWaiting = true; return; }
  applyTheme();
  renderChrome(force);
  const page = $('page');
  const web = ['browser', 'outlook', 'teams', 'claude'].includes(S.section);
  page.hidden = web;
  if (!web) region(page, () => (PAGES[S.section] ? PAGES[S.section]() : []), force);
  document.body.classList.toggle('dragging', !!S.dragging);
}

// Ticking clocks (timer, elapsed) without full re-renders.
/** "12m" or "1h05", for tight spots like the collapsed sidebar. */
const shortDur = (ms) => { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };
const fmtLeft = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
setInterval(() => {
  for (const el of document.querySelectorAll('[data-start]')) el.textContent = fmtDur(Date.now() - new Date(el.dataset.start));
  for (const el of document.querySelectorAll('[data-until]')) el.textContent = fmtLeft(new Date(el.dataset.until) - Date.now());
  for (const el of document.querySelectorAll('[data-since]')) el.textContent = shortDur(Date.now() - new Date(el.dataset.since));
}, 1000);
