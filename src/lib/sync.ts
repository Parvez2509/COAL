// Delta sync through the haul-sync Edge Function. One header (x-device-secret) — no JWT, no refresh.
//   push: rows with dirty=1 -> upsert by id
//   pull: rows after a stored (server_ts,id) cursor per table (recovery on a new PC)
import { openDb, Row, TABLES, TABLE_ORDER, TableName, upsertSql } from "./db";
import { getMeta, setMeta } from "./repo";

export type SyncCfg = { url: string; secret: string };
export type Log = (line: string) => void;

/** status 0 = could not reach the server (offline). */
export class SyncError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

export async function loadCfg(): Promise<SyncCfg> {
  return { url: await getMeta("fn_url"), secret: await getMeta("fn_secret") };
}
export async function saveCfg(c: SyncCfg) {
  await setMeta("fn_url", c.url.trim());
  await setMeta("fn_secret", c.secret.trim());
}

export async function call<T = any>(c: SyncCfg, body: Record<string, unknown>): Promise<T> {
  let r: Response;
  try {
    r = await fetch(c.url.trim(), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-device-secret": c.secret.trim() },
      body: JSON.stringify(body),
    });
  } catch {
    throw new SyncError(0, "No connection to the server");
  }
  if (!r.ok) {
    let m = "";
    try { const j = await r.json(); m = j.error || j.message || ""; } catch { /* not json */ }
    throw new SyncError(
      r.status,
      r.status === 401
        ? "Rejected (401) — check the device secret, and that Verify JWT is OFF for the function"
        : `Server error (${r.status})${m ? `: ${m}` : ""}`,
    );
  }
  return r.json();
}

export const testConnection = async (c: SyncCfg) => {
  if (!c.url || !c.secret) throw new SyncError(-1, "Function URL and device secret are required");
  await call(c, { action: "ping" });
  return "Connected";
};

export type Pending = Record<TableName, { dirty: number; total: number; cursor: string; oldest: string }>;
export async function pending(): Promise<Pending> {
  const d = await openDb();
  const out = {} as Pending;
  for (const t of TABLE_ORDER) {
    const [r] = await d.select(
      `SELECT COUNT(*) AS total, COALESCE(SUM(dirty),0) AS dirty, MIN(CASE WHEN dirty=1 THEN updated_at END) AS oldest FROM ${t}`,
    );
    out[t] = { total: r.total as number, dirty: r.dirty as number, oldest: (r.oldest as string) ?? "", cursor: await getMeta(`cursor_${t}`) };
  }
  return out;
}
export async function resetCursors() {
  for (const t of TABLE_ORDER) await setMeta(`cursor_${t}`, "");
}

const iso = (s: any) => (s ? new Date(s).toISOString() : null);

export async function push(c: SyncCfg, log?: Log): Promise<number> {
  const d = await openDb();
  let total = 0;
  // an out-of-date function would silently drop trip formulas; this call makes it fail instead
  await call(c, { action: "push", table: "rules", rows: [] });
  for (const t of TABLE_ORDER) {
    const rows = await d.select(`SELECT ${TABLES[t].join(",")} FROM ${t} WHERE dirty=1`);
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      await call(c, { action: "push", table: t, rows: chunk.map((x) => ({ ...x, deleted: !!x.deleted })) });
      // only clear the flag if the row was not edited again while the request was in flight
      for (const x of chunk) await d.execute(`UPDATE ${t} SET dirty=0 WHERE id=? AND updated_at=?`, [x.id, x.updated_at]);
    }
    if (rows.length) log?.(`↑ ${t.padEnd(9)} ${rows.length} sent`);
    total += rows.length;
  }
  if (!total) log?.("↑ nothing to push");
  return total;
}

export async function pull(c: SyncCfg, log?: Log): Promise<number> {
  const d = await openDb();
  const PAGE = 500;
  let total = 0;
  for (const t of TABLE_ORDER) {
    const cols = TABLES[t];
    const upsert = upsertSql(t, 0);
    let cursor = await getMeta(`cursor_${t}`);
    let got = 0, kept = 0;
    for (;;) {
      const { rows } = await call<{ rows: Row[] }>(c, { action: "pull", table: t, cursor, limit: PAGE });
      for (const x of rows) {
        const [loc] = await d.select(`SELECT updated_at,dirty FROM ${t} WHERE id=?`, [x.id]);
        if (loc && loc.dirty && Date.parse(loc.updated_at as string) >= Date.parse(x.updated_at)) { kept++; continue; }
        const row: Row = { ...x, created_at: iso(x.created_at), updated_at: iso(x.updated_at), deleted: x.deleted ? 1 : 0 };
        await d.execute(upsert, cols.map((k) => row[k] ?? null));
        got++;
      }
      if (rows.length) {
        const last = rows[rows.length - 1];
        cursor = `${last.server_ts}|${last.id}`;
        await setMeta(`cursor_${t}`, cursor);
      }
      if (rows.length < PAGE) break;
    }
    if (got || kept) log?.(`↓ ${t.padEnd(9)} ${got} applied${kept ? `, ${kept} local kept (newer)` : ""}`);
    total += got;
  }
  if (!total) log?.("↓ already up to date");
  return total;
}
