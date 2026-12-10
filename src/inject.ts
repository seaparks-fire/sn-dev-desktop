// Scripts run inside instance pages. Values are JSON-encoded so nothing in them can break out of the string.

/** Fills the classic login.do form and submits it. Returns true if a login form was found. */
export function loginScript(username: string, password: string): string {
  return `(() => {
    const u = document.getElementById('user_name'), p = document.getElementById('user_password');
    if (!u || !p) return false;
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    set(u, ${JSON.stringify(username)});
    set(p, ${JSON.stringify(password)});
    const btn = document.getElementById('sysverb_login');
    if (btn) btn.click(); else (u.form && u.form.submit());
    return true;
  })()`;
}

/** On PROD: ask before any save/insert/delete through gsftSubmit (classic forms and lists). */
export const PROD_GUARD = `(() => {
  if (typeof window.gsftSubmit !== 'function' || window.gsftSubmit.__sndd) return !!(window.gsftSubmit && window.gsftSubmit.__sndd);
  const orig = window.gsftSubmit;
  const guarded = function (control, form, action) {
    const a = String(action || (control && control.id) || '');
    if (/sysverb_(update|insert|delete|insert_and_stay|update_and_stay)|save|submit/i.test(a)) {
      if (!window.confirm('PRODUCTION\\n\\nSave this change to PROD?')) return false;
    }
    return orig.apply(this, arguments);
  };
  guarded.__sndd = true;
  window.gsftSubmit = guarded;
  return true;
})()`;

/** Focuses the Claude composer. Returns true once it exists. */
export const FOCUS_COMPOSER = `(() => {
  const el = document.querySelector('div[contenteditable="true"]') || document.querySelector('textarea');
  if (!el) return false;
  el.focus();
  return true;
})()`;
