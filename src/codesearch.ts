// Code search: LIKE queries over the main script fields, via the Table API. Read-only.
import { SnClient, AuthError, dv, rv } from './servicenow';

const TARGETS: { table: string; label: string; fields: string[]; hasActive?: false }[] = [
  { table: 'sys_script_include', label: 'Script include', fields: ['script'] },
  { table: 'sys_script', label: 'Business rule', fields: ['script'] },
  { table: 'sys_script_client', label: 'Client script', fields: ['script'] },
  { table: 'catalog_script_client', label: 'Catalog client script', fields: ['script'] },
  { table: 'sys_ui_action', label: 'UI action', fields: ['script'] },
  { table: 'sys_ui_policy', label: 'UI policy', fields: ['script_true', 'script_false'] },
  { table: 'sp_widget', label: 'Widget', fields: ['script', 'client_script', 'template', 'css'], hasActive: false },
  { table: 'sys_ws_operation', label: 'Scripted REST', fields: ['operation_script'] },
];

export interface Hit {
  /** Which environment it came from (set by the app when searching one or all). */
  env?: string;
  table: string;
  label: string;
  sysId: string;
  name: string;
  field: string;
  line: number;
  text: string;
}

export interface SearchResult { hits: Hit[]; errors: string[]; method: 'api' | 'scan' }

/** ServiceNow's indexed code search first; if it's unavailable, a LIKE scan over the main script tables. */
export async function searchCode(sn: SnClient, term: string, includeInactive = false, useIndex = true): Promise<SearchResult> {
  const t = term.trim();
  if (t.length < 3) return { hits: [], errors: ['Type at least 3 characters'], method: 'scan' };
  if (useIndex) try {
    const hits = await apiSearch(sn, t);
    if (hits) return { hits, errors: [], method: 'api' };
  } catch (e) {
    if (e instanceof AuthError) throw e;
    // not installed or no access: fall through to the scan
  }
  return scanSearch(sn, t, includeInactive);
}

async function apiSearch(sn: SnClient, term: string): Promise<Hit[] | null> {
  const qs = new URLSearchParams({ term, limit: '500', search_all_scopes: 'true', search_group: 'sn_devstudio.Studio Search Group' });
  const res = await sn.json('GET', `/api/sn_codesearch/code_search/search?${qs}`);
  const groups = res?.result;
  if (!Array.isArray(groups)) return null; // unexpected shape: let the scan handle it
  const hits: Hit[] = [];
  for (const g of groups) {
    for (const rec of g.hits ?? []) {
      for (const m of rec.matches ?? []) {
        for (const lm of m.lineMatches ?? []) {
          hits.push({
            table: g.recordType ?? rec.className ?? '', label: g.tableLabel ?? g.recordType ?? '', sysId: rec.sysId ?? '', name: rec.name ?? '',
            field: m.field ?? '', line: Number(lm.line) || 0, text: String(lm.context ?? '').trim().slice(0, 200),
          });
        }
      }
    }
  }
  // If the response didn't have the fields we expect, don't show half-empty results: let the scan answer instead.
  if (groups.length && hits.every((h) => !h.sysId || !h.name)) return null;
  return sort(hits.filter((h) => h.sysId));
}

async function scanSearch(sn: SnClient, t: string, includeInactive: boolean): Promise<SearchResult> {
  const safe = t.replace(/\^/g, ''); // ^ would break the encoded query
  const hits: Hit[] = [];
  const errors: string[] = [];
  await Promise.all(TARGETS.map(async (tg) => {
    const query = tg.fields.map((f) => `${f}LIKE${safe}`).join('^OR') + (includeInactive || tg.hasActive === false ? '' : '^active=true');
    try {
      const rows = await sn.table(tg.table, query, ['sys_id', 'name', ...tg.fields], 50);
      for (const r of rows) {
        for (const f of tg.fields) {
          dv(r, f).split('\n').forEach((line, i) => {
            if (line.toLowerCase().includes(safe.toLowerCase())) {
              hits.push({ table: tg.table, label: tg.label, sysId: rv(r, 'sys_id'), name: dv(r, 'name'), field: f, line: i + 1, text: line.trim().slice(0, 200) });
            }
          });
        }
      }
    } catch (e) {
      if (e instanceof AuthError) throw e;
      errors.push(`${tg.label}: ${(e as Error).message}`);
    }
  }));
  return { hits: sort(hits), errors, method: 'scan' };
}

const sort = (hits: Hit[]) => hits.sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name) || a.line - b.line);
