import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUpFromLine, Camera } from "lucide-react";
import { Pending, SyncCfg, loadCfg, pending, pull, resetCursors, saveCfg, testConnection } from "../lib/sync";
import { SnapshotFile, listSnapshots, restoreSnapshot, takeSnapshot } from "../lib/snapshot";
import { refreshStatus, runSync, useSyncState, badge } from "../lib/autosync";
import { TABLE_ORDER } from "../lib/db";
import { Btn, Confirm, Field, Kbd, Text, useKeys, useToast } from "../ui/kit";
import { DataTable } from "../ui/DataTable";
import schemaSql from "../../supabase/schema.sql?raw";
import fnCode from "../../supabase/functions/haul-sync/index.ts?raw";

type Snap = SnapshotFile & { id: string };

export default function Sync() {
  const toast = useToast();
  const st = useSyncState();
  const b = badge(st);
  const [cfg, setCfg] = useState<SyncCfg>({ url: "", secret: "" });
  const [stat, setStat] = useState<Pending | null>(null);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [restore, setRestore] = useState<Snap | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const logEnd = useRef<HTMLDivElement>(null);
  const say = (l: string) => setLog((x) => [...x, `${new Date().toLocaleTimeString("en-GB")}  ${l}`]);
  const refresh = useCallback(async () => setStat(await pending()), []);
  useEffect(() => { loadCfg().then(setCfg); refresh(); }, [refresh]);
  useEffect(() => { refresh(); }, [st.pending, st.lastPush, refresh]);
  useEffect(() => { logEnd.current?.scrollIntoView({ block: "end" }); }, [log]);

  const loadSnaps = useCallback(async (c: SyncCfg) => {
    if (!c.url || !c.secret) return;
    try { setSnaps((await listSnapshots(c)).map((f) => ({ ...f, id: f.name }))); } catch (e: any) { say(`✗ ${e.message}`); }
  }, []);
  useEffect(() => { loadCfg().then(loadSnaps); }, [loadSnaps]);

  const guard = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await saveCfg(cfg); await fn(); } catch (e: any) { say(`✗ ${e?.message ?? e}`); toast("Failed — see log", "err"); }
    finally { setBusy(false); refresh(); refreshStatus(); }
  };
  const test = () => guard(async () => { say(await testConnection(cfg)); await loadSnaps(cfg); });
  const doPush = () => guard(async () => { if (await runSync("manual", say)) toast("Pushed"); });
  const doPull = () => guard(async () => { await pull(cfg, say); toast("Pulled"); });
  const doSnap = () => guard(async () => { say(`◎ snapshot ${await takeSnapshot(cfg)}`); await loadSnaps(cfg); toast("Snapshot saved"); });
  const doRestore = (s: Snap) => guard(async () => {
    const n = await restoreSnapshot(cfg, s.name);
    say(`↺ restored ${n} rows from ${s.name}; pushing to server…`);
    await runSync("manual", say);
    await loadSnaps(cfg);
    toast("Restored");
  });

  useKeys((e) => {
    if (restore || (e.target as HTMLElement).tagName === "INPUT" || e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === "u") doPush(); else if (k === "d") doPull(); else if (k === "n") doSnap();
  });

  const when = (iso: string) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "never");
  return (
    <>
      <header className="ph">
        <div>
          <h1>Sync &amp; backup</h1>
          <p>Saves push to Supabase automatically a few seconds after you save. A daily snapshot lets you go back in time.</p>
        </div>
        <div className="row">
          <Btn onClick={doPull} disabled={busy}><ArrowDownToLine size={14} /> Pull <Kbd>D</Kbd></Btn>
          <Btn onClick={doSnap} disabled={busy}><Camera size={14} /> Snapshot <Kbd>N</Kbd></Btn>
          <Btn variant="primary" onClick={doPush} disabled={busy}><ArrowUpFromLine size={14} /> Push now <Kbd>U</Kbd></Btn>
        </div>
      </header>

      <div className={`statusline ${b.tone}`}><i />{b.label}<span>{b.title}</span><em>Last push: {when(st.lastPush)} · Last snapshot: {when(st.lastSnapshot)}</em></div>

      <div className="two">
        <section className="card">
          <h3>Connection</h3>
          <div className="stack">
            <Field label="Edge function URL"><Text placeholder="https://xxxx.supabase.co/functions/v1/haul-sync" value={cfg.url} onChange={(url) => setCfg({ ...cfg, url })} /></Field>
            <Field label="Device secret" hint="same value as the DEVICE_SECRET function secret"><Text type="password" value={cfg.secret} onChange={(secret) => setCfg({ ...cfg, secret })} /></Field>
          </div>
          <div className="row wrap" style={{ marginTop: 14 }}>
            <Btn onClick={test} disabled={busy}>Save &amp; test</Btn>
            <Btn onClick={async () => { await navigator.clipboard.writeText(schemaSql); toast("schema.sql copied"); }}>Copy schema.sql</Btn>
            <Btn onClick={async () => { await navigator.clipboard.writeText(fnCode); toast("Function code copied"); }}>Copy function code</Btn>
          </div>
        </section>

        <section className="card">
          <h3>Delta <span className="hint">{st.pending ? `${st.pending} change${st.pending > 1 ? "s" : ""} waiting` : "nothing waiting"}</span></h3>
          <table className="mini">
            <thead><tr><th>Table</th><th className="r">Rows</th><th className="r">To push</th><th>Pulled up to</th></tr></thead>
            <tbody>
              {TABLE_ORDER.map((t) => (
                <tr key={t}>
                  <td>{t}</td><td className="r mono">{stat?.[t].total ?? "–"}</td>
                  <td className={`r mono ${stat?.[t].dirty ? "warnc" : "muted"}`}>{stat?.[t].dirty ?? "–"}</td>
                  <td className="mono muted">{stat?.[t].cursor ? stat[t].cursor.slice(0, 19).replace("T", " ") : "never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 12 }}>
            <Btn onClick={async () => { await resetCursors(); say("pull cursors reset — next Pull re-reads everything"); refresh(); }}>Reset pull cursors</Btn>
          </div>
        </section>
      </div>

      <div className="sec-h">Snapshots <span className="hint">newest first · last 30 kept · ↑↓ select · <Kbd>Enter</Kbd> restore</span></div>
      <DataTable<Snap> rows={snaps} maxH="220px" empty="No snapshots yet — press N, or one is taken daily" onOpen={setRestore}
        cols={[
          { key: "name", label: "Snapshot", mono: true },
          { key: "created_at", label: "Taken", render: (r) => when(r.created_at) },
          { key: "size", label: "Size", align: "right", mono: true, render: (r) => `${(r.size / 1024).toFixed(1)} KB` },
        ]} />

      <section className="card log">
        {log.length === 0 && <span className="muted">Activity appears here.</span>}
        {log.map((l, i) => <div key={i} className={l.includes("✗") ? "neg" : ""}>{l}</div>)}
        <div ref={logEnd} />
      </section>

      {restore && (
        <Confirm
          title="Restore this snapshot?" action="Restore"
          body={`Local data becomes exactly what it was in ${restore.name}. Entries made since then are removed. Your current state is snapshotted first, so this can be undone by restoring that newer snapshot.`}
          onNo={() => setRestore(null)} onYes={() => { const s = restore; setRestore(null); doRestore(s); }}
        />
      )}
    </>
  );
}
