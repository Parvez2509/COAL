// Single-device backup engine: debounced push after saves, periodic retry, reconnect handling,
// exponential backoff, daily snapshot, and a status the sidebar badge reads.
import { useSyncExternalStore } from "react";
import { onWrite } from "./bus";
import { openDb } from "./db";
import { nowISO } from "./format";
import { getMeta, setMeta } from "./repo";
import { SyncError, Log, loadCfg, pending, push } from "./sync";
import { takeSnapshot } from "./snapshot";

export type SyncState = {
  configured: boolean; phase: "idle" | "syncing" | "offline" | "error";
  pending: number; oldestDirty: string; lastPush: string; lastSnapshot: string; hasData: boolean; message: string;
};
let state: SyncState = { configured: false, phase: "idle", pending: 0, oldestDirty: "", lastPush: "", lastSnapshot: "", hasData: false, message: "" };
const subs = new Set<() => void>();
const set = (p: Partial<SyncState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useSyncState = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => state);

const HOUR = 3600_000;
const BACKOFF = [30_000, 60_000, 120_000, 300_000];
let started = false, running = false, queued = false, retryAt = 0, failIdx = 0;
let debounce: number | undefined, retryTimer: number | undefined;

export type Tone = "ok" | "warn" | "bad" | "busy";
export function badge(s: SyncState): { label: string; tone: Tone; title: string } {
  if (!s.configured) return { label: "Backup not set up", tone: "warn", title: "Open Sync and connect Supabase" };
  const dirtyAge = s.oldestDirty ? (Date.now() - Date.parse(s.oldestDirty)) / HOUR : 0;
  const snapAge = s.lastSnapshot ? (Date.now() - Date.parse(s.lastSnapshot)) / HOUR : Infinity;
  if (s.phase === "syncing") return { label: "Syncing…", tone: "busy", title: "" };
  if (s.phase === "error") return { label: `Sync error · ${s.pending} waiting`, tone: "bad", title: s.message };
  if (dirtyAge > 24) return { label: `Backup overdue · ${s.pending} waiting`, tone: "bad", title: "Changes have not reached Supabase for over 24 hours" };
  if (s.phase === "offline") return { label: s.pending ? `Offline · ${s.pending} waiting` : "Offline", tone: "warn", title: "Will sync when the connection returns" };
  if (s.pending > 0) return { label: `${s.pending} waiting`, tone: "warn", title: "Syncs a few seconds after saving" };
  if (s.hasData && snapAge > 48) return { label: "Snapshot overdue", tone: "bad", title: s.message || "No snapshot in over 48 hours" };
  return { label: s.lastPush ? `Backed up · ${new Date(s.lastPush).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : "Backed up", tone: "ok", title: "" };
}

export async function refreshStatus() {
  const cfg = await loadCfg();
  const p = await pending();
  const rows = Object.values(p);
  const olds = rows.map((r) => r.oldest).filter(Boolean).sort();
  const d = await openDb();
  const [h] = await d.select("SELECT (SELECT COUNT(*) FROM trips)+(SELECT COUNT(*) FROM vouchers) AS n");
  set({
    configured: !!(cfg.url && cfg.secret),
    pending: rows.reduce((n, r) => n + r.dirty, 0), oldestDirty: olds[0] ?? "",
    lastPush: await getMeta("last_push_ok"), lastSnapshot: await getMeta("last_snapshot_at"), hasData: (h.n as number) > 0,
  });
}

async function snapshotDue() {
  const last = await getMeta("last_snapshot_at");
  if (last && Date.now() - Date.parse(last) < 24 * HOUR) return false;
  return state.hasData;
}

/** reason 'manual' | 'online' skip the backoff wait; everything else respects it. */
export async function runSync(reason: string, log?: Log): Promise<boolean> {
  if (running) { queued = true; return false; }
  if (Date.now() < retryAt && reason !== "manual" && reason !== "online") return false;
  const cfg = await loadCfg();
  if (!cfg.url || !cfg.secret) { await refreshStatus(); log?.("Set the function URL and device secret first"); return false; }
  if (!navigator.onLine) { set({ phase: "offline" }); await refreshStatus(); log?.("✗ offline"); return false; }
  running = true;
  set({ phase: "syncing", message: "" });
  let ok = false;
  try {
    await push(cfg, log);
    await setMeta("last_push_ok", nowISO());
    failIdx = 0; retryAt = 0; window.clearTimeout(retryTimer);
    set({ phase: "idle", message: "" });
    await refreshStatus();
    if (await snapshotDue()) {
      try { const name = await takeSnapshot(cfg); log?.(`◎ snapshot ${name}`); }
      catch (e) { set({ message: `Snapshot failed: ${(e as Error).message}` }); log?.(`✗ snapshot: ${(e as Error).message}`); }
    }
    ok = true;
  } catch (e) {
    const err = e as SyncError;
    const delay = BACKOFF[Math.min(failIdx++, BACKOFF.length - 1)];
    retryAt = Date.now() + delay;
    window.clearTimeout(retryTimer);
    retryTimer = window.setTimeout(() => runSync("retry"), delay + 50);
    set({ phase: err.status === 0 ? "offline" : "error", message: err.message });
    log?.(`✗ ${err.message} — retrying in ${Math.round(delay / 1000)}s`);
  } finally {
    running = false;
    await refreshStatus();
    if (queued) { queued = false; runSync("queued", log); }
  }
  return ok;
}

export function requestSync(ms = 5000) {
  refreshStatus();
  window.clearTimeout(debounce);
  debounce = window.setTimeout(() => runSync("save"), ms);
}

export async function startAutoSync() {
  if (started) return;
  started = true;
  // earlier builds kept a Supabase login here; the device secret replaces it
  const d = await openDb();
  await d.execute("DELETE FROM meta WHERE key IN ('sb_url','sb_key','sb_email','sb_password')");
  onWrite(() => requestSync());
  window.addEventListener("online", () => { retryAt = 0; runSync("online"); });
  window.addEventListener("offline", () => { set({ phase: "offline" }); refreshStatus(); });
  window.setInterval(async () => {
    await refreshStatus();
    if (state.configured && (state.pending > 0 || (await snapshotDue()))) runSync("tick");
  }, 60_000);
  await refreshStatus();
  runSync("start");
}
