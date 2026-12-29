import { useCallback, useEffect, useState } from "react";
import { Account, Head, Party, Truck, listAccounts, listHeads, listParties, listTrucks, remove, saveAccount, saveHead, saveParty, saveTruck } from "../lib/repo";
import { fmtDec, fmtMoney, num } from "../lib/format";
import { Btn, Confirm, Field, Kbd, Modal, Num, Segmented, Text, formKeys, useKeys, useToast } from "../ui/kit";
import Upload from "../ui/Upload";
import { DataTable } from "../ui/DataTable";

type Tab = "parties" | "trucks" | "accounts" | "heads";
type Draft = { id?: string; a: string; b: string; c?: string };

export default function Masters() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("parties");
  const [parties, setParties] = useState<Party[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [heads, setHeads] = useState<Head[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [del, setDel] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    setParties(await listParties()); setTrucks(await listTrucks()); setAccounts(await listAccounts()); setHeads(await listHeads());
  }, []);
  useEffect(() => { load(); }, [load]);
  useKeys((e) => {
    const typing = ["INPUT", "TEXTAREA"].includes((e.target as HTMLElement).tagName);
    if (!draft && !del && !typing && e.key.toLowerCase() === "n") { e.preventDefault(); setDraft({ a: "", b: "" }); }
  });

  const labels = {
    parties: ["Party name", "Address"], // + opening (draft.c)
    trucks: ["Truck number", "Default driver"], accounts: ["Account name", "Opening balance (₹)"], heads: ["Expense head", ""],
  }[tab];
  const commit = async () => {
    if (!draft) return;
    if (!draft.a.trim()) { toast(`${labels[0]} is required`, "err"); return; }
    if (tab === "parties") await saveParty({ id: draft.id, name: draft.a, address: draft.b, opening: num(draft.c) });
    if (tab === "trucks") await saveTruck({ id: draft.id, number: draft.a, driver: draft.b });
    if (tab === "heads") await saveHead({ id: draft.id, name: draft.a, billable: draft.c === "1" ? 1 : 0 });
    if (tab === "accounts") await saveAccount({ id: draft.id, name: draft.a, opening: num(draft.b) });
    setDraft(null); toast("Saved"); load();
  };
  const table = { parties: "parties", trucks: "trucks", accounts: "accounts", heads: "expense_heads" } as const;

  return (
    <>
      <header className="ph">
        <div><h1>Masters</h1><p>Parties, trucks, treasury accounts, expense heads.</p></div>
        <Btn variant="primary" onClick={() => setDraft({ a: "", b: "" })}>New <Kbd>N</Kbd></Btn>
      </header>
      <div className="filters">
        <Segmented<Tab> nav={false} value={tab} onChange={setTab} options={[{ id: "parties", label: "Parties" }, { id: "trucks", label: "Trucks" }, { id: "accounts", label: "Accounts" }, { id: "heads", label: "Expense heads" }]} />
        <span className="hint">←→ switch tab</span>
        <Upload key={tab} kind={tab} reload={load} />
      </div>

      {tab === "parties" && (
        <DataTable<Party> rows={parties} maxH="calc(100vh - 230px)" empty="No parties — they are also created from Trip entry"
          onOpen={(r) => setDraft({ id: r.id, a: r.name, b: r.address, c: r.opening ? fmtDec(r.opening, 2) : "" })} onDelete={(r) => setDel({ id: r.id, name: r.name })}
          cols={[{ key: "name", label: "Party" }, { key: "address", label: "Address", muted: true }, { key: "opening", label: "Opening (+Dr / −Cr)", align: "right", mono: true, render: (r) => (r.opening ? fmtMoney(r.opening) : "") }]} />
      )}
      {tab === "trucks" && (
        <DataTable<Truck> rows={trucks} maxH="calc(100vh - 230px)" empty="No trucks yet"
          onOpen={(r) => setDraft({ id: r.id, a: r.number, b: r.driver })} onDelete={(r) => setDel({ id: r.id, name: r.number })}
          cols={[{ key: "number", label: "Truck number", mono: true }, { key: "driver", label: "Default driver", muted: true }]} />
      )}
      {tab === "accounts" && (
        <DataTable<Account> rows={accounts} maxH="calc(100vh - 230px)" empty="No accounts"
          onOpen={(r) => setDraft({ id: r.id, a: r.name, b: fmtDec(r.opening, 2) })} onDelete={(r) => setDel({ id: r.id, name: r.name })}
          cols={[{ key: "name", label: "Treasury account" }, { key: "opening", label: "Opening balance", align: "right", mono: true, render: (r) => fmtMoney(r.opening) }]} />
      )}
      {tab === "heads" && (
        <DataTable<Head> rows={heads} maxH="calc(100vh - 230px)" empty="No expense heads yet — press N to add Diesel, Toll, …"
          onOpen={(r) => setDraft({ id: r.id, a: r.name, b: "", c: r.billable ? "1" : "0" })} onDelete={(r) => setDel({ id: r.id, name: r.name })}
          cols={[{ key: "name", label: "Expense head" }, { key: "billable", label: "Billed to party", render: (r) => (r.billable ? "Yes" : "") }]} />
      )}

      {draft && (
        <Modal title={`${draft.id ? "Edit" : "New"} ${tab === "parties" ? "party" : tab === "trucks" ? "truck" : tab === "heads" ? "expense head" : "account"}`} onClose={() => setDraft(null)}>
          <div className="modal-b" onKeyDown={formKeys(commit)}>
            <Field label={labels[0]}><Text autoFocus value={draft.a} onChange={(a) => setDraft({ ...draft, a })} /></Field>
            {tab !== "heads" && <Field label={labels[1]}>
              {tab === "accounts" ? <Num value={draft.b} onChange={(b) => setDraft({ ...draft, b })} /> : <Text value={draft.b} onChange={(b) => setDraft({ ...draft, b })} />}
            </Field>}
            {tab === "parties" && <Field label="Opening balance (₹)" hint="+ party owes you · − you owe party"><Num value={draft.c ?? ""} onChange={(c) => setDraft({ ...draft, c })} /></Field>}
            {tab === "heads" && <label className="chk" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={draft.c === "1"} onChange={(e) => setDraft({ ...draft, c: e.target.checked ? "1" : "0" })} /> Bill this expense to the party</label>}
          </div>
          <div className="modal-f"><Btn onClick={() => setDraft(null)}>Cancel <Kbd>Esc</Kbd></Btn><Btn variant="primary" onClick={commit}>Save <Kbd>Enter</Kbd></Btn></div>
        </Modal>
      )}
      {del && (
        <Confirm title="Delete?" body={`“${del.name}” will disappear from lists. Existing trips and entries keep its name.`} onNo={() => setDel(null)}
          onYes={async () => { await remove(table[tab as keyof typeof table], del.id); setDel(null); toast("Deleted"); load(); }} />
      )}
    </>
  );
}
