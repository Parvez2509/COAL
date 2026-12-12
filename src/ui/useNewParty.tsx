import { useState } from "react";
import { Party, ensureParty, listParties } from "../lib/repo";
import { ComboVal, Btn, Field, Kbd, Modal, Text, formKeys, useToast } from "./kit";

/** New-party popup for a party box: N when it is empty (Shift+N types the letter), or Alt+N with what is typed. */
export function useNewParty(value: ComboVal, onAdded: (party: Party, list: Party[]) => void, onCancel: () => void) {
  const toast = useToast();
  const [np, setNp] = useState<{ name: string; address: string } | null>(null);
  const keys = (e: React.KeyboardEvent) => {
    const alt = e.altKey && !e.ctrlKey && e.code === "KeyN";
    const plain = !value.text && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "n";
    if (!alt && !plain) return;
    e.preventDefault(); e.stopPropagation();
    setNp({ name: value.id ? "" : value.text, address: "" });
  };
  const close = () => { setNp(null); setTimeout(onCancel); };
  const add = async () => {
    if (!np) return;
    const name = np.name.trim();
    if (!name) return toast("Party name is required", "err");
    const before = await listParties();
    const exists = before.some((p) => p.name.toLowerCase() === name.toLowerCase());
    const id = await ensureParty(name, np.address);
    const list = await listParties();
    setNp(null);
    onAdded(list.find((p) => p.id === id)!, list);
    toast(exists ? "Party already exists — selected" : "Party added to Masters");
  };
  const modal = np && (
    <Modal title="New party" onClose={close}>
      <div className="modal-b" onKeyDown={formKeys(add)}>
        <Field label="Party name"><Text autoFocus value={np.name} onChange={(name) => setNp({ ...np, name })} /></Field>
        <Field label="Address" hint="optional"><Text value={np.address} onChange={(address) => setNp({ ...np, address })} /></Field>
      </div>
      <div className="modal-f"><Btn onClick={close}>Cancel <Kbd>Esc</Kbd></Btn><Btn variant="primary" onClick={add}>Save <Kbd>Enter</Kbd></Btn></div>
    </Modal>
  );
  return { keys, modal };
}
