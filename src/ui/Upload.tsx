import { useRef, useState } from "react";
import { COLUMNS, Kind, Plan, applyImport, planImport } from "../lib/importer";
import { exportCsv } from "../lib/csv";
import { Btn, Kbd, Modal, useKeys, useToast } from "./kit";

/** Template download (T) and CSV / Excel upload (I) for the open master tab. */
export default function Upload({ kind, reload }: { kind: Kind; reload: () => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const template = async () => { if (await exportCsv(`haul-${kind}-template.csv`, COLUMNS[kind], [])) toast("Template saved"); };
  useKeys((e) => {
    if (e.ctrlKey || e.altKey || e.metaKey || ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName) || document.querySelector(".modal")) return;
    if (e.key.toLowerCase() === "t") { e.preventDefault(); template(); }
    if (e.key.toLowerCase() === "i") { e.preventDefault(); input.current?.click(); }
  });
  const pick = async (file?: File) => {
    if (!file) return;
    try { setPlan(await planImport(kind, file)); } catch (e) { toast((e as Error).message, "err"); }
  };
  const run = async () => {
    if (!plan || busy) return;
    setBusy(true);
    try { await applyImport(plan); toast(`${plan.changes.length} saved`); setPlan(null); }
    catch (e) { toast((e as Error).message, "err"); }
    finally { setBusy(false); reload(); }
  };
  const added = plan?.changes.filter((c) => !c.id).length ?? 0;
  return (
    <div className="row" style={{ marginLeft: "auto" }}>
      <Btn onClick={template}>Template <Kbd>T</Kbd></Btn>
      <Btn onClick={() => input.current?.click()}>Upload CSV / Excel <Kbd>I</Kbd></Btn>
      <input ref={input} type="file" accept=".csv,.xlsx" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
      {plan && (
        <Modal title="Check before importing" onClose={() => setPlan(null)}>
          <p className="modal-p">{added} new · {plan.changes.length - added} updated · {plan.unchanged} unchanged · {plan.skipped.length} skipped</p>
          {plan.skipped.slice(0, 6).map((s) => <p className="modal-p neg" key={s}>{s}</p>)}
          <div className="modal-f">
            <Btn onClick={() => setPlan(null)}>Cancel <Kbd>Esc</Kbd></Btn>
            <Btn variant="primary" autoFocus disabled={busy || !plan.changes.length} onClick={run}>Import <Kbd>Enter</Kbd></Btn>
          </div>
        </Modal>
      )}
    </div>
  );
}
