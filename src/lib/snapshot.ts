// Point-in-time snapshots: every row of every table (deleted rows included) as one JSON file
// in the private `snapshots` bucket. Restore is done inside the app — no file swapping.
import { openDb, Row, TABLES, TABLE_ORDER, upsertSql } from "./db";
import { nowISO } from "./format";
import { getMeta, setMeta } from "./repo";
import { SyncCfg, call } from "./sync";

export type SnapshotFile = { name: string; created_at: string; size: number };

const nameFor = (d = new Date()) => `haul-${d.toISOString().slice(0, 16).replace(":", "")}.json`;

export async function buildSnapshot(): Promise<string> {
  const d = await openDb();
  const tables: Record<string, Row[]> = {};
  for (const t of TABLE_ORDER) tables[t] = await d.select(`SELECT ${TABLES[t].join(",")} FROM ${t}`);
  return JSON.stringify({ version: 1, created_at: nowISO(), meta: { amount_mode: await getMeta("amount_mode", "rate") }, tables });
}

export async function takeSnapshot(c: SyncCfg): Promise<string> {
  const name = nameFor();
  await call(c, { action: "snapshot_put", name, content: await buildSnapshot() });
  await setMeta("last_snapshot_at", nowISO());
  return name;
}

export async function listSnapshots(c: SyncCfg): Promise<SnapshotFile[]> {
  return (await call<{ files: SnapshotFile[] }>(c, { action: "snapshot_list" })).files;
}

/**
 * Make local data equal to the snapshot. Rows present now but absent from the snapshot are
 * soft-deleted (so the server mirror follows). Everything is marked dirty and auto-pushes.
 * The current state is snapshotted first; if that fails, nothing is touched.
 */
export async function restoreSnapshot(c: SyncCfg, name: string): Promise<number> {
  const { content } = await call<{ content: string }>(c, { action: "snapshot_get", name });
  const snap = JSON.parse(content);
  if (snap?.version !== 1 || !snap.tables) throw new Error("Not a FleetLine snapshot");
  await takeSnapshot(c); // safety net for the undo
  const d = await openDb();
  const now = nowISO();
  let n = 0;
  for (const t of TABLE_ORDER) {
    if (!(t in snap.tables)) continue; // older snapshot predates this table: leave current rows alone
    const rows: Row[] = snap.tables[t];
    const keep = new Set(rows.map((r) => r.id));
    const sql = upsertSql(t, 1);
    for (const r of rows) {
      await d.execute(sql, TABLES[t].map((k) => (k === "updated_at" ? now : k === "deleted" ? (r.deleted ? 1 : 0) : r[k] ?? null)));
      n++;
    }
    for (const l of await d.select(`SELECT id FROM ${t} WHERE deleted=0`)) {
      if (!keep.has(l.id)) await d.execute(`UPDATE ${t} SET deleted=1,updated_at=?,dirty=1 WHERE id=?`, [now, l.id]);
    }
  }
  if (snap.meta?.amount_mode) await setMeta("amount_mode", snap.meta.amount_mode);
  return n;
}
