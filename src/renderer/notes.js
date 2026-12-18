// Rich-text notes: the editor (formatting toolbar, clean pasting, checklists) and its helpers.
'use strict';

/** Only plain formatting survives: no scripts, styles, event handlers, images or forms. */
const NOTE_TAGS = ['p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'a', 'pre', 'code', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr'];
function cleanHtml(html) {
  const out = DOMPurify.sanitize(String(html || ''), { ALLOWED_TAGS: NOTE_TAGS, ALLOWED_ATTR: ['href', 'class', 'colspan', 'rowspan'], ALLOWED_URI_REGEXP: /^(https?:|mailto:)/i });
  // Classes: only the checklist's own.
  const box = document.createElement('div');
  box.innerHTML = out;
  for (const el of box.querySelectorAll('[class]')) {
    const keep = [...el.classList].filter((c) => c === 'check' || c === 'done');
    if (keep.length) el.className = keep.join(' '); else el.removeAttribute('class');
  }
  for (const a of box.querySelectorAll('a')) { a.setAttribute('rel', 'noopener'); }
  return box.innerHTML;
}

/** Old plain-text notes, shown as paragraphs. */
function htmlFromText(text) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return String(text || '').split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}

/** The note's text (for search, Today and Claude). */
function textOf(html) {
  const box = document.createElement('div');
  box.innerHTML = html;
  for (const br of box.querySelectorAll('br')) br.replaceWith('\n');
  for (const b of box.querySelectorAll('p, div, li, h1, h2, h3, pre, tr')) b.append('\n');
  return box.textContent.replace(/\n{3,}/g, '\n\n').trim();
}

/** ServiceNow work notes render HTML wrapped in [code]…[/code] (where the instance allows it, the default). */
const forWorkNote = (html) => `[code]${cleanHtml(html)}[/code]`;

/**
 * A note editor. onChange(html, text) fires as you type (debounced by the caller).
 * Ctrl+B / Ctrl+I / Ctrl+U as usual, Ctrl+K for a link; paste keeps formatting (cleaned), Ctrl+Shift+V pastes plain text.
 */
function noteEditor({ html, label, placeholder, onChange, id }) {
  const area = h('div', { class: 'noteedit', id, contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, 'data-placeholder': placeholder || '' });
  area.innerHTML = cleanHtml(html);
  const changed = () => onChange(area.innerHTML, textOf(area.innerHTML));
  const cmd = (name, value) => { area.focus(); document.execCommand(name, false, value); changed(); };
  const block = (tag) => cmd('formatBlock', tag);
  const link = async () => {
    const r = await askForm('Add a link', [{ name: 'url', label: 'Address', value: 'https://' }]);
    if (r && /^https?:\/\//i.test(r.url)) cmd('createLink', r.url);
  };
  const checklist = () => {
    cmd('insertUnorderedList');
    const sel = getSelection();
    const ul = sel && sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('ul');
    if (ul && area.contains(ul)) { ul.classList.add('check'); changed(); }
  };
  const table = () => cmd('insertHTML', '<table><tbody><tr><td>&nbsp;</td><td>&nbsp;</td></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></tbody></table><p><br></p>');
  let plainNext = false;
  area.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'v' || e.key === 'V')) plainNext = true;
    if (e.ctrlKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); void link(); }
  });
  area.addEventListener('paste', (e) => {
    e.preventDefault();
    const dt = e.clipboardData;
    const rich = !plainNext && dt.getData('text/html');
    plainNext = false;
    if (rich) document.execCommand('insertHTML', false, cleanHtml(rich));
    else document.execCommand('insertText', false, dt.getData('text/plain'));
    changed();
  });
  area.addEventListener('input', changed);
  // Checklist items tick on a click at their box (the left edge).
  area.addEventListener('click', (e) => {
    const li = e.target.closest && e.target.closest('ul.check > li');
    if (li && e.offsetX < 22) { li.classList.toggle('done'); changed(); }
  });
  area.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); api.call('openExternal', a.href); }
  });
  const b = (icon, title, fn) => h('button', { type: 'button', class: 'icon', title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: fn }, icon);
  const bar = h('div', { class: 'notebar', role: 'toolbar', 'aria-label': `Formatting for ${label}` },
    b(h('b', {}, 'B'), 'Bold (Ctrl+B)', () => cmd('bold')),
    b(h('i', {}, 'I'), 'Italic (Ctrl+I)', () => cmd('italic')),
    b('H', 'Heading', () => block('h3')),
    b('¶', 'Normal text', () => block('p')),
    b('•', 'Bullet list', () => cmd('insertUnorderedList')),
    b('1.', 'Numbered list', () => cmd('insertOrderedList')),
    b('☑', 'Checklist', checklist),
    b('Link', 'Link (Ctrl+K)', () => void link()),
    b('{ }', 'Code block (for scripts)', () => block('pre')),
    b('▦', 'Table', table),
    b('✕', 'Clear formatting', () => cmd('removeFormat')));
  return h('div', { class: 'notebox' }, bar, area);
}

// Ctrl+N on the Notes page: a new note.
document.addEventListener('keydown', (e) => {
  if (S && S.section === 'notes' && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'n' || e.key === 'N')) { e.preventDefault(); void newNote(); }
});
