// Encoded queries: explain them in plain English and convert to/from GlideRecord code. Pure, unit tested.

const OPS: [string, string][] = [
  // Longest first, so e.g. "!=" wins over "=".
  ['NOT LIKE', 'does not contain'], ['NOTLIKE', 'does not contain'], ['STARTSWITH', 'starts with'], ['ENDSWITH', 'ends with'],
  ['NOT IN', 'is not one of'], ['NOTIN', 'is not one of'], ['ISNOTEMPTY', 'is not empty'], ['ISEMPTY', 'is empty'],
  ['ANYTHING', 'is anything'], ['SAMEAS', 'is the same as'], ['NSAMEAS', 'is different from'],
  ['DYNAMIC', 'matches dynamic filter'], ['ONToday', 'is today'], ['ON', 'is on'], ['BETWEEN', 'is between'], ['RELATIVEGT', 'is after (relative)'], ['RELATIVELT', 'is before (relative)'],
  ['VALCHANGES', 'value changes'], ['CHANGESFROM', 'changes from'], ['CHANGESTO', 'changes to'],
  ['LIKE', 'contains'], ['IN', 'is one of'], ['!=', 'is not'], ['>=', 'is at least'], ['<=', 'is at most'], ['>', 'is greater than'], ['<', 'is less than'], ['=', 'is'],
];

export interface Term { field: string; op: string; value: string; text: string }
export interface Explained { groups: { or: Term[][] }[]; orderBy: string[] } // groups joined by ^NQ (OR of whole conditions)

function parseTerm(raw: string): Term {
  if (/^ORDERBY(DESC)?/.test(raw)) return { field: raw, op: 'ORDER', value: '', text: raw };
  // Operators can be letters (LIKE, ISEMPTY, IN), so take the earliest operator that follows a valid field name;
  // on a tie, the longest operator ("<=" over "<", "ISNOTEMPTY" over "IN").
  let best: { i: number; op: string; words: string } | null = null;
  for (const [op, words] of OPS) {
    for (let i = 1; i < raw.length; i++) {
      if (!/^[a-zA-Z0-9_.$]+$/.test(raw.slice(0, i))) break;
      if (raw.startsWith(op, i)) {
        if (!best || i < best.i || (i === best.i && op.length > best.op.length)) best = { i, op, words };
        break;
      }
    }
  }
  if (!best) return { field: raw, op: '?', value: '', text: raw };
  const field = raw.slice(0, best.i);
  const value = raw.slice(best.i + best.op.length);
  const shown = value.startsWith('javascript:') ? `(script) ${value.slice(11)}` : value;
  return { field, op: best.op, value, text: `${field} ${best.words}${value && !['ISEMPTY', 'ISNOTEMPTY', 'ANYTHING', 'VALCHANGES'].includes(best.op) ? ` ${shown}` : ''}` };
}

export function explainQuery(q: string): Explained {
  const orderBy: string[] = [];
  const groups = q.split('^NQ').filter(Boolean).map((part) => {
    // ^OR binds tighter than ^: "a^ORb^c" = (a OR b) AND c. ^ORDERBY is ordering, not an OR.
    const and = part.split(/\^(?!OR(?!DERBY))/).filter(Boolean);
    const or: Term[][] = [];
    for (const piece of and) {
      const alts = piece.split(/\^OR(?!DERBY)/).filter(Boolean);
      const terms = alts.map(parseTerm).filter((t) => {
        if (t.op === 'ORDER') { orderBy.push(t.field.replace(/^ORDERBYDESC/, '').replace(/^ORDERBY/, '') + (t.field.startsWith('ORDERBYDESC') ? ' (descending)' : '')); return false; }
        return true;
      });
      if (terms.length) or.push(terms);
    }
    return { or };
  });
  return { groups, orderBy };
}

export function explainText(q: string): string {
  const e = explainQuery(q);
  const lines = e.groups.map((g, i) => (e.groups.length > 1 ? `${i ? 'OR (new query)' : 'Records where'}:\n` : 'Records where:\n') + g.or.map((alts) => '  • ' + alts.map((t) => t.text).join('  OR  ')).join('\n'));
  if (e.orderBy.length) lines.push('Sorted by ' + e.orderBy.join(', then '));
  return lines.join('\n');
}

export function toGlideRecord(table: string, q: string): string {
  const t = table.replace(/[^a-zA-Z0-9_]/g, '') || 'incident';
  const esc = q.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return [
    `var gr = new GlideRecord('${t}');`,
    `gr.addEncodedQuery('${esc}');`,
    'gr.setLimit(100); // remove when you\'re sure of the query',
    'gr.query();',
    'gs.info(gr.getRowCount() + \' records\');',
    'while (gr.next()) {',
    '  gs.info(gr.getDisplayValue() + \' (\' + gr.getUniqueValue() + \')\');',
    '}',
  ].join('\n');
}

const JS_OP: Record<string, string> = { '=': '=', '!=': '!=', '>': '>', '<': '<', '>=': '>=', '<=': '<=', CONTAINS: 'LIKE', LIKE: 'LIKE', STARTSWITH: 'STARTSWITH', ENDSWITH: 'ENDSWITH', IN: 'IN', 'NOT IN': 'NOT IN', 'DOES NOT CONTAIN': 'NOT LIKE' };

/** The common GlideRecord calls back to an encoded query. Returns what it understood plus anything it skipped. */
export function fromGlideRecord(code: string): { table: string; query: string; skipped: string[] } {
  const table = (code.match(/new\s+GlideRecord\(\s*['"]([^'"]+)['"]/) || [])[1] || '';
  const parts: string[] = [];
  const skipped: string[] = [];
  const re = /\.(addQuery|addEncodedQuery|addActiveQuery|addInactiveQuery|addNullQuery|addNotNullQuery|orderBy|orderByDesc)\s*\(([^;]*?)\)\s*;?/g;
  let m: RegExpExecArray | null;
  const args = (s: string) => [...s.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(\d+(?:\.\d+)?|true|false)/g)].map((x) => x[1] ?? x[2] ?? x[3]);
  while ((m = re.exec(code))) {
    const [, fn, raw] = m;
    const a = args(raw);
    if (fn === 'addActiveQuery') parts.push('active=true');
    else if (fn === 'addInactiveQuery') parts.push('active=false');
    else if (fn === 'addNullQuery' && a[0]) parts.push(`${a[0]}ISEMPTY`);
    else if (fn === 'addNotNullQuery' && a[0]) parts.push(`${a[0]}ISNOTEMPTY`);
    else if (fn === 'addEncodedQuery' && a[0]) parts.push(a[0]);
    else if (fn === 'orderBy' && a[0]) parts.push(`ORDERBY${a[0]}`);
    else if (fn === 'orderByDesc' && a[0]) parts.push(`ORDERBYDESC${a[0]}`);
    else if (fn === 'addQuery' && a.length === 2) parts.push(`${a[0]}=${a[1]}`);
    else if (fn === 'addQuery' && a.length === 3 && JS_OP[a[1].toUpperCase()]) parts.push(`${a[0]}${JS_OP[a[1].toUpperCase()]}${a[2]}`);
    else skipped.push(m[0].trim());
  }
  if (/addOrCondition/.test(code)) skipped.push('addOrCondition(...) — add it by hand with ^OR');
  return { table, query: parts.join('^'), skipped };
}
