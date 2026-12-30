type Bindings = Record<string, unknown>;
type Props = Record<string, string | number | boolean>;

type Database = {
  prepare(sql: string): {
    first(): Promise<unknown>;
    bind(...values: string[]): {
      run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
    };
  };
};

const serverOnly = new Set([
  'purchase', 'refund', 'checkout_started', 'checkout_completed', 'checkout_error',
]);
const codeKeys = new Set([
  'reason', 'where', 'offer_id', 'plan_id', 'plan', 'format', 'capability',
  'operation', 'outcome', 'next', 'lane', 'use', 'lang', 'locale', 'os',
  'goal_name', 'source_event', 'copy_method', 'copy_surface', 'intended_event',
]);
const numberKeys = new Set([
  'ms', 'duration', 'duration_ms', 'dur_s', 'kbps', 'tempo_gap_pct',
  'key_dist_st', 'megapixels', 'depth', 'day',
]);
const moments = new Set(['wait', 'limit', 'result', 'export', 'return', 'page']);
const shortCode = /^[a-z0-9][a-z0-9_.-]{0,63}$/i;
const maxBody = 8192;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDatabase(value: unknown): value is Database {
  return isObject(value) && typeof value.prepare === 'function';
}

async function eventDatabase(env: Bindings): Promise<Database | undefined> {
  const databases = Object.values(env).filter(isDatabase);
  if (databases.length <= 1) return databases[0];

  // With several bindings, only use an unambiguous existing events table.
  let match: Database | undefined;
  for (const db of databases) {
    try {
      await db.prepare('SELECT id, name, path, props, occurred_at, sid FROM shipsite_events LIMIT 0').first();
    } catch {
      continue;
    }
    if (match) return undefined;
    match = db;
  }
  return match;
}

// Per-isolate, short-lived counters only; visitor addresses never enter D1.
const counts = new Map<string, number>();
let minute = 0;
function rateLimited(headers: Headers): boolean {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) {
    counts.clear();
    minute = now;
  }
  const visit = headers.get('x-shipsite-qa-visit');
  const key = visit ? `qa:${visit.slice(0, 128)}` : `ip:${headers.get('cf-connecting-ip') ?? 'local'}`;
  const count = counts.get(key) ?? 0;
  if (count >= 120 || (count === 0 && counts.size >= 8192)) return true;
  counts.set(key, count + 1);
  return false;
}

function cleanProps(name: string, raw: Record<string, unknown>, headers: Headers): Props {
  // This site uses aggregate measurement. Never copy arbitrary text or identifiers.
  const props: Props = {};
  for (const [key, value] of Object.entries(raw)) {
    if (codeKeys.has(key) && typeof value === 'string' && shortCode.test(value)) {
      props[key] = value;
    } else if (numberKeys.has(key) && typeof value === 'number' && Number.isFinite(value)) {
      props[key] = value;
    } else if ((key === 'retry' || key === 'copy_success' || key === 'outbound') && typeof value === 'boolean') {
      props[key] = value;
    }
  }
  if (typeof raw.moment === 'string' && moments.has(raw.moment)) props.moment = raw.moment;
  if (typeof raw.variant === 'string' && raw.variant.length <= 160 && /^[a-z0-9_.-]+(?::[a-z0-9_.-]+)?(?:,[a-z0-9_.-]+:[a-z0-9_.-]+)*$/i.test(raw.variant)) {
    props.variant = raw.variant;
  }
  if (typeof raw.fmt === 'string' && /^[a-z0-9]{1,10}(?:\+[a-z0-9]{1,10}){0,7}$/.test(raw.fmt)) {
    props.fmt = raw.fmt;
  }
  if (name === 'page_view' && raw.entrance === true) {
    props.entrance = true;
    if (typeof raw.referrer === 'string' && /^[a-z0-9][a-z0-9.-]{0,252}$/i.test(raw.referrer)) {
      props.referrer = raw.referrer;
    }
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
      const value = raw[key];
      if (typeof value === 'string' && shortCode.test(value)) props[key] = value;
    }
  }
  if (raw.probe === 1 || raw.probe === true || headers.get('x-shipsite-probe') === '1' || headers.has('x-shipsite-qa-visit')) {
    props.probe = 1;
  }
  return props;
}

function eventId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'evt_' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function error(status: number): Response {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestPost({ request, env }: { request: Request; env: Bindings }): Promise<Response> {
  if (rateLimited(request.headers)) return error(429);
  if (Number(request.headers.get('content-length')) > maxBody) return error(413);

  let body: unknown;
  try {
    // sendBeacon may use text/plain for a JSON string.
    const text = await request.text();
    if (text.length > maxBody) return error(413);
    body = JSON.parse(text);
  } catch {
    return error(400);
  }
  if (!isObject(body)) return error(400);
  const { name, path, props = {}, sid = '' } = body;
  if (typeof name !== 'string' || !/^[a-z][a-z0-9_]{1,39}$/.test(name) || serverOnly.has(name)) {
    return error(400);
  }
  if (typeof path !== 'string' || !isObject(props) || typeof sid !== 'string') return error(400);
  const page = path.split(/[?#]/, 1)[0];
  if (!/^\/(?!\/)[a-z0-9_./~-]{0,511}$/i.test(page)) return error(400);
  const safeProps = cleanProps(name, props, request.headers);
  if (name === 'task_error' && !safeProps.reason) return error(400);

  try {
    const db = await eventDatabase(env);
    if (!db) return error(503);
    const result = await db.prepare(
      'INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(eventId(), name, page, JSON.stringify(safeProps), new Date().toISOString(), '').run();
    if (!result.success || result.meta?.changes === 0) return error(503);
  } catch {
    // Missing bindings, unapplied migrations and unavailable D1 must not look like success.
    return error(503);
  }
  return new Response(null, { status: 204 });
}
