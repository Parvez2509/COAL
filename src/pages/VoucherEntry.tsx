import { useCallback, useEffect, useRef, useState } from "react";
import { Account, Party, Truck, ensureParty, ensureTruck, listAccounts, listParties, listTrucks, recentVouchers, remove, saveVoucher, Voucher } from "../lib/repo";
import { fmtDec, fmtMoney, isoToDisp, num, todayISO } from "../lib/format";
import { Btn, Combo, ComboVal, Confirm, DateInput, Field, Kbd, Num, Text, formKeys, useToast } from "../ui/kit";
import { useNewParty } from "../ui/useNewParty";
import { useNewAccount } from "../ui/useNewAccount";
import { DataTable, TableHandle } from "../ui/DataTable";

const blank = (date = todayISO(), kind: "receipt" | "payment" = "receipt", account?: ComboVal) => ({
  id: undefined as string | undefined, date, kind, party: { text: "" } as ComboVal,
  account: account ?? ({ text: "" } as ComboVal), truck: { text: "" } as ComboVal, amount: "", narration: "",
});
type F = ReturnType<typeof blank>;

export default function VoucherEntry() {
  const toast = useToast();
  const [f, setF] = useState<F>(blank());
  const [parties, setParties] = useState<Party[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [rows, setRows] = useState<Voucher[]>([]);
  const [bad, setBad] = useState("");
  const [del, setDel] = useState<Voucher | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const table = useRef<TableHandle>(null);
  const set = (p: Partial<F>) => setF((s) => ({ ...s, ...p }));
  const focusFirst = () => form.current?.querySelector<HTMLElement>("[data-first]")?.focus();

  const load = useCallback(async () => {
    setParties(await listParties()); setTrucks(await listTrucks()); setAccounts(await listAccounts()); setRows(await recentVouchers(60));
  }, []);
  useEffect(() => { load(); focusFirst(); }, [load]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.ctrlKey && e.key === "ArrowDown") { e.preventDefault(); table.current?.focus(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  const reset = () => { setF(blank(f.date, f.kind, f.account)); setBad(""); focusFirst(); };
  const save = async () => {
    const err = (k: string, m: string) => { setBad(k); toast(m, "err"); };
    if (!f.party.text.trim()) return err("party", "Party name is required");
    const acc = accounts.find((a) => a.id === f.account.id);
    if (!acc) return err("account", "Pick a treasury account from the list");
    const amount = num(f.amount);
    if (amount <= 0) return err("amount", "Enter an amount");
    setBad("");
    const party_id = await ensureParty(f.party.text, "", f.party.id);
    const truck_id = f.truck.text.trim() ? await ensureTruck(f.truck.text, "", f.truck.id) : null;
    await saveVoucher({ id: f.id, date: f.date, kind: f.kind, party_id, account_id: acc.id, truck_id, amount, narration: f.narration });
    toast(f.id ? "Entry updated" : f.kind === "receipt" ? "Receipt saved" : "Payment saved");
    setF(blank(f.date, f.kind, f.account));
    await load();
    focusFirst();
  };
  const newParty = useNewParty(f.party, (p, list) => {
    setParties(list); set({ party: { id: p.id, text: p.name } }); setBad("");
    setTimeout(() => form.current?.querySelector<HTMLElement>("[data-account] input")?.focus());
  }, focusFirst);
  const focusIn = (sel: string) => setTimeout(() => form.current?.querySelector<HTMLElement>(`${sel} input`)?.focus());
  const newAccount = useNewAccount(f.account, (a, list) => {
    setAccounts(list); set({ account: { id: a.id, text: a.name } }); setBad(""); focusIn("[data-vtruck]");
  }, () => focusIn("[data-account]"));
  const edit = (v: Voucher) => {
    setF({
      id: v.id, date: v.date, kind: v.kind, party: { id: v.party_id, text: v.party }, account: { id: v.account_id, text: v.account },
      truck: v.truck_id ? { id: v.truck_id, text: v.truck } : { text: "" }, amount: fmtDec(v.amount, 2), narration: v.narration,
    });
    focusFirst();
  };

  return (
    <>
      <header className="ph">
        <div><h1>Payment / Receipt</h1><p>Money in from a party, or out to one — always against a treasury account.</p></div>
        {f.id && <span className="chip warn">Editing saved entry · <Kbd>Esc</Kbd> to cancel</span>}
      </header>
      <form ref={form} className="card form" onSubmit={(e) => e.preventDefault()} onKeyDown={formKeys(save, reset)}>
        <div className="grid g4">
          <Field label="Type" hint="R / P or ↑↓">
            <select className="inp" data-nav data-first value={f.kind} onChange={(e) => set({ kind: e.target.value as F["kind"] })}>
              <option value="receipt">Receipt</option>
              <option value="payment">Payment</option>
            </select>
          </Field>
          <Field label="Date" hint="T = today"><DateInput value={f.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Party name" hint="N = new party (Alt+N after typing)" span={2}>
            <div onKeyDownCapture={newParty.keys}><Combo invalid={bad === "party"} allowCreate placeholder="Type to search or create" options={parties.map((p) => ({ id: p.id, label: p.name, sub: p.address }))} value={f.party} onChange={(party) => set({ party })} /></div>
          </Field>
          <Field label="Treasury account" hint="N = new account (Alt+N after typing)" span={2}>
            <div data-account onKeyDownCapture={newAccount.keys}><Combo invalid={bad === "account"} placeholder="Select account" options={accounts.map((a) => ({ id: a.id, label: a.name }))} value={f.account} onChange={(account) => set({ account })} /></div>
          </Field>
          <Field label="Truck number" hint="optional">
            <div data-vtruck><Combo allowCreate options={trucks.map((t) => ({ id: t.id, label: t.number, sub: t.driver }))} value={f.truck} onChange={(truck) => set({ truck })} /></div>
          </Field>
          <Field label="Total amount" hint="₹"><Num className={`inp num ${bad === "amount" ? "bad" : ""}`} value={f.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Narration" hint="optional · shows in Expense report" span={4}><Text value={f.narration} onChange={(narration) => set({ narration })} /></Field>
        </div>
        <div className="form-f">
          <span className="hint"><Kbd>Enter</Kbd> next field · <Kbd>Ctrl+↓</Kbd> recent entries</span>
          <div className="row">
            <Btn onClick={reset}>Clear <Kbd>Esc</Kbd></Btn>
            <Btn variant="primary" onClick={save}>{f.id ? "Update" : f.kind === "receipt" ? "Save receipt" : "Save payment"} <Kbd>Ctrl+S</Kbd></Btn>
          </div>
        </div>
      </form>
      <div className="sec-h">Recent entries <span className="hint">↑↓ select · <Kbd>Enter</Kbd> edit · <Kbd>Del</Kbd> delete</span></div>
      <DataTable<Voucher>
        ref={table} rows={rows} maxH="calc(100vh - 520px)" onOpen={edit} onDelete={setDel} onEscape={focusFirst} empty="No entries yet"
        cols={[
          { key: "date", label: "Date", mono: true, width: "110px", render: (r) => isoToDisp(r.date) },
          { key: "truck", label: "Truck", mono: true, muted: true },
          { key: "party", label: "Party" },
          { key: "kind", label: "Type", width: "100px", render: (r) => <span className={`pill ${r.kind}`}>{r.kind === "receipt" ? "Receipt" : "Payment"}</span> },
          { key: "account", label: "Treasury account" },
          { key: "narration", label: "Narration", muted: true },
          { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => fmtMoney(r.amount) },
        ]}
      />
      {newParty.modal}
      {newAccount.modal}
      {del && (
        <Confirm title="Delete entry?" body={`${isoToDisp(del.date)} · ${del.party} · ₹${fmtMoney(del.amount)}`} onNo={() => setDel(null)}
          onYes={async () => { await remove("vouchers", del.id); setDel(null); toast("Entry deleted"); load(); }} />
      )}
    </>
  );
}
