import { useEffect, useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { Btn, Kbd, Modal, useToast } from "./kit";
import { checkForUpdate, installUpdate } from "../lib/updater";

/** Event the sidebar button / command bar fire to run a manual check. */
export const CHECK_UPDATE = "haul:check-update";

/** Checks for a new app version shortly after launch (silently), and on demand. Never installs without a click. */
export default function Updater() {
  const toast = useToast();
  const [update, setUpdate] = useState<Update | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [fail, setFail] = useState("");

  const run = async (manual: boolean) => {
    const { update: u, error } = await checkForUpdate();
    if (u) setUpdate(u);
    else if (manual) toast(error ? "Couldn't check for updates — are you online?" : "You're on the latest version", error ? "err" : undefined);
  };
  useEffect(() => {
    const t = setTimeout(() => run(false), 4000);
    const f = () => run(true);
    window.addEventListener(CHECK_UPDATE, f);
    return () => { clearTimeout(t); window.removeEventListener(CHECK_UPDATE, f); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!update) return null;
  const go = async () => {
    setBusy(true); setFail("");
    try { await installUpdate(update, setPct); } catch (e) { setBusy(false); setFail(String(e)); }
  };
  return (
    <Modal title="Update available" onClose={() => { if (!busy) setUpdate(null); }} width={440}>
      <p className="modal-p">
        FleetLine <b>{update.version}</b> is ready (you have {update.currentVersion}). Your data stays as it is; the app restarts to finish.
      </p>
      {update.body && <p className="modal-p" style={{ whiteSpace: "pre-wrap", opacity: 0.8 }}>{update.body}</p>}
      {busy && <p className="modal-p">Downloading… {pct}%</p>}
      {fail && <p className="modal-p">Update failed: {fail}</p>}
      <div className="modal-f">
        <Btn disabled={busy} onClick={() => setUpdate(null)}>Later <Kbd>Esc</Kbd></Btn>
        <Btn variant="primary" disabled={busy} onClick={go}>{busy ? "Installing…" : "Install & restart"}</Btn>
      </div>
    </Modal>
  );
}
