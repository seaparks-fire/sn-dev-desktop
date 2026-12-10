'use strict';
// Driven by the main process: show() fills the toast and returns the height the view needs. Any click dismisses it.
function show({ text, kind, dark }) {
  const t = document.getElementById('t');
  t.className = (kind === 'error' ? 'error' : '') + (dark ? '' : ' light');
  document.getElementById('msg').textContent = text;
  return Math.ceil(t.getBoundingClientRect().bottom) + 14; // + bottom margin for the shadow
}
