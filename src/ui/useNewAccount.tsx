import { useState } from "react";
import { Account, listAccounts, saveAccount } from "../lib/repo";
import { num } from "../lib/format";
import { ComboVal, Btn, Field, Kbd, Modal, Num, Text, formKeys, useToast } from "./kit";

/** New-account popup: N when the box is empty or holds a picked account (Shift+N types the letter), or Alt+N. */
export function useNewAccount(value: ComboVal, onAdded: (account: Account, list: Account[]) => void, onCancel: () => void) {
  const toast = useToast();
  const [na, setNa] = useState<{ name: string; opening: string } | null>(null);
  const keys = (e: React.KeyboardEvent) => {
    const alt = e.altKey && !e.ctrlKey && e.code === "KeyN";
    const plain = (!value.text || !!value.id) && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === "n";
    if (!alt && !plain) return;
    e.preventDefault(); e.stopPropagation();
    setNa({ name: value.id ? "" : value.text, opening: "" });
  };
  const close = () => { setNa(null); setTimeout(onCancel); };
  const add = async () => {
    if (!na) return;
    const name = na.name.trim();
    if (!name) return toast("Account name is required", "err");
    const find = (l: Account[]) => l.find((a) => a.name.toLowerCase() === name.toLowerCase());
    const exists = !!find(await listAccounts());
    if (!exists) await saveAccount({ name, opening: num(na.opening) });
    const list = await listAccounts();
    setNa(null);
    onAdded(find(list)!, list);
    toast(exists ? "Account already exists — selected" : "Account added to Masters");
  };
  const modal = na && (
    <Modal title="New treasury account" onClose={close}>
      <div className="modal-b" onKeyDown={formKeys(add)}>
        <Field label="Account name"><Text autoFocus value={na.name} onChange={(name) => setNa({ ...na, name })} /></Field>
        <Field label="Opening balance (₹)" hint="optional"><Num value={na.opening} onChange={(opening) => setNa({ ...na, opening })} /></Field>
      </div>
      <div className="modal-f"><Btn onClick={close}>Cancel <Kbd>Esc</Kbd></Btn><Btn variant="primary" onClick={add}>Save <Kbd>Enter</Kbd></Btn></div>
    </Modal>
  );
  return { keys, modal };
}
