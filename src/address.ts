// What to do with whatever's typed in the address bar. Pure, so it can be unit tested.

export type Address = { url: string } | { sysId: string } | null;

export function resolveAddress(envUrl: string, raw: string): Address {
  const input = raw.trim();
  const base = envUrl.replace(/\/$/, '');
  if (!input) return null;
  if (/^https?:\/\//i.test(input)) return { url: input };
  if (input.startsWith('/')) return { url: base + input };
  if (/^[0-9a-f]{32}$/i.test(input)) return { sysId: input.toLowerCase() };
  // Filter-navigator style: incident.list, sys_script_include.do, sc_task.form, incident.config
  const nav = input.match(/^([a-z0-9_$]+)\.(list|do|form|config)$/i);
  if (nav) {
    const [, table, kind] = nav;
    const k = kind.toLowerCase();
    return { url: `${base}/${table}${k === 'list' ? '_list.do' : k === 'config' ? '.config' : '.do'}` };
  }
  // Ticket numbers go straight to the record; anything else becomes a ServiceNow search.
  return { url: `${base}/text_search_exact_match.do?sysparm_search=${encodeURIComponent(input)}` };
}

/** Chrome's tab group colours. */
export const GROUP_COLORS: Record<string, string> = {
  grey: '#9aa1ad', blue: '#60a5fa', red: '#f87171', yellow: '#fbbf24', green: '#3ecf8e', pink: '#f472b6', purple: '#a78bfa', cyan: '#22d3ee', orange: '#fb923c',
};
