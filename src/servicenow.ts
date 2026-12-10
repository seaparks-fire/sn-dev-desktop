// Read-only ServiceNow Table API client. No Electron imports, so it can be unit tested.

/** A 401: the stored password is wrong or REST basic auth is blocked. Callers stop retrying on this. */
export class AuthError extends Error {}

export interface Creds {
  username: string;
  password: string;
}

export type Row = Record<string, { value: string; display_value: string } | string>;

export class SnClient {
  constructor(private baseUrl: string, private creds: Creds) {}

  private auth() {
    return 'Basic ' + Buffer.from(`${this.creds.username}:${this.creds.password}`).toString('base64');
  }

  /** Raw request, for the REST tester and CICD APIs. */
  async request(method: string, pathAndQuery: string, body?: string): Promise<{ status: number; ms: number; text: string }> {
    const started = Date.now();
    const res = await fetch(new URL(pathAndQuery, this.baseUrl), {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: this.auth() },
      body: body && method !== 'GET' ? body : undefined,
    });
    return { status: res.status, ms: Date.now() - started, text: await res.text() };
  }

  async json(method: string, pathAndQuery: string, body?: unknown): Promise<any> {
    const r = await this.request(method, pathAndQuery, body === undefined ? undefined : JSON.stringify(body));
    if (r.status === 401) throw new AuthError(`401 from ${new URL(this.baseUrl).host}: check the Bitwarden login, or basic auth may be disabled for your account`);
    if (r.status >= 400) throw new Error(`${r.status} from ${pathAndQuery.split('?')[0]}: ${r.text.slice(0, 200)}`);
    return JSON.parse(r.text);
  }

  async table(table: string, query: string, fields: string[], limit = 100, displayValue: 'all' | 'false' = 'all'): Promise<Row[]> {
    const qs = new URLSearchParams({
      sysparm_query: query,
      sysparm_fields: fields.join(','),
      sysparm_limit: String(limit),
      sysparm_display_value: displayValue,
      sysparm_exclude_reference_link: 'true',
    });
    return (await this.json('GET', `/api/now/table/${table}?${qs}`)).result;
  }
}

/** Display value of a field from a sysparm_display_value=all row. */
export function dv(row: Row, field: string): string {
  const f = row[field];
  if (f == null) return '';
  return typeof f === 'string' ? f : f.display_value ?? '';
}

/** Raw value (e.g. a sys_id) of a field from a sysparm_display_value=all row. */
export function rv(row: Row, field: string): string {
  const f = row[field];
  if (f == null) return '';
  return typeof f === 'string' ? f : f.value ?? '';
}
