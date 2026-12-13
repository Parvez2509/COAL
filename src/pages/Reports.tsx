import { useEffect, useMemo, useState } from "react";
import {
  Account, LedgerLine, RegisterRow, Trip, Truck, Voucher, accountBefore, getAmountMode, listAccounts, listTrucks,
  TripExpense, listTripExpenses, partyRegister, partyStatement, tripsBetween, vouchersBetween,
} from "../lib/repo";
import { AmountMode, fmtMoney, fmtQty, isoToDisp, r2, todayISO } from "../lib/format";
import { exportCsv } from "../lib/csv";
import { Combo, ComboVal, DateInput, Field, Modal, Segmented, useKeys, useToast } from "../ui/kit";
import { DataTable } from "../ui/DataTable";
import { Range, RangeFilter, ReportFrame, thisMonth } from "../ui/Report";

const sum = (a: number[]) => r2(a.reduce((x, y) => x + y, 0));
function useExport(onExport: () => void) {
  useKeys((e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); onExport(); }
  });
}

// ---------- Truck report ----------
type TDisp = { id: string; kind: "trip" | "exp"; trip?: Trip; label: string; amount: number };
export function TruckReport() {
  const toast = useToast();
  const [range, setRange] = useState<Range>(thisMonth());
  const [truck, setTruck] = useState<ComboVal>({ text: "" });
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [rows, setRows] = useState<Trip[]>([]);
  const [exps, setExps] = useState<Record<string, TripExpense[]>>({});
  useEffect(() => { listTrucks().then(setTrucks); }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const trips = await tripsBetween(range.from, range.to, truck.id);
      const lists = await Promise.all(trips.map((t) => listTripExpenses(t.id)));
      if (!live) return;
      const m: Record<string, TripExpense[]> = {};
      trips.forEach((t, i) => { m[t.id] = lists[i]; });
      setExps(m);
      setRows(trips);
    })();
    return () => { live = false; };
  }, [range, truck.id]);
  const amt = (t: Trip) => r2(t.freight + t.extra_expense);
  /** Expense categories of a trip: Freight, each expense head, and any un-itemised remainder. */
  const cats = (t: Trip): { id: string; head: string; amount: number }[] => {
    const ls = (exps[t.id] ?? []).filter((e) => e.amount).map((e) => ({ id: e.id, head: e.head || "(no head)", amount: e.amount }));
    const rest = r2(t.extra_expense - sum(ls.map((l) => l.amount)));
    return [
      ...(t.freight ? [{ id: "f" + t.id, head: "Freight", amount: t.freight }] : []),
      ...ls,
      ...(rest ? [{ id: "u" + t.id, head: "(unitemised)", amount: rest }] : []),
    ];
  };
  const tot = { w: sum(rows.map((r) => r.weight)), a: sum(rows.map(amt)) };
  const disp: TDisp[] = rows.flatMap((t) => [
    { id: "t" + t.id, kind: "trip" as const, trip: t, label: "Trip total", amount: amt(t) },
    ...cats(t).map((c) => ({ id: "e" + c.id, kind: "exp" as const, label: c.head, amount: c.amount })),
  ]);
  const doExport = async () => {
    const ok = await exportCsv(`truck-report-${range.from}_${range.to}.csv`, ["Date", "Truck", "Unloading from", "Loading to", "Weight", "Expenses", "Amount"],
      [
        ...disp.map((d) => {
          const t = d.trip;
          return t
            ? [isoToDisp(t.date), t.truck, t.unloading_from, t.loading_to, t.weight, d.label, d.amount]
            : ["", "", "", "", "", `    ${d.label}`, d.amount];
        }),
        ...(rows.length ? [["Total", "", "", "", tot.w, "", tot.a]] : []),
      ]);
    if (ok) toast("Exported");
  };
  useExport(doExport);
  return (
    <ReportFrame title="Truck report" sub="Trips per truck — weight and every expense category (freight, other heads) under each trip, with amount." onExport={doExport}
      filters={<>
        <Field label="Truck number" hint="blank = all trucks">
          <Combo first placeholder="All trucks" options={trucks.map((t) => ({ id: t.id, label: t.number, sub: t.driver }))} value={truck} onChange={setTruck} />
        </Field>
        <RangeFilter value={range} onChange={setRange} />
      </>}
      stats={[{ label: "Trips", value: String(rows.length) }, { label: "Weight (t)", value: fmtQty(tot.w) }, { label: "Amount", value: fmtMoney(tot.a), tone: "pos" }]}>
      <DataTable<TDisp> rows={disp} footer maxH="calc(100vh - 330px)" empty="No trips in this range"
        cols={[
          { key: "date", label: "Date", mono: true, width: "110px", foot: "Total", render: (r) => (r.trip ? isoToDisp(r.trip.date) : "") },
          { key: "truck", label: "Truck", mono: true, render: (r) => r.trip?.truck ?? "" },
          { key: "from", label: "Unloading from", render: (r) => r.trip?.unloading_from ?? "" },
          { key: "to", label: "Loading to", render: (r) => r.trip?.loading_to ?? "" },
          { key: "weight", label: "Weight (t)", align: "right" as const, mono: true, foot: fmtQty(tot.w), render: (r) => (r.trip ? fmtQty(r.trip.weight) : "") },
          { key: "exp", label: "Expenses", render: (r) => (r.trip ? <b>{r.label}</b> : <span className="muted" style={{ paddingLeft: 20 }}>{r.label}</span>) },
          { key: "amount", label: "Amount", align: "right" as const, mono: true, foot: fmtMoney(tot.a), render: (r) => (r.trip ? <b>{fmtMoney(r.amount)}</b> : <span className="muted">{fmtMoney(r.amount)}</span>) },
        ]} />
    </ReportFrame>
  );
}

// ---------- Expense report ----------
type Exp = { id: string; date: string; truck: string; party: string; item: string; source: "Trip" | "Freight" | "Payment"; account: string; amount: number };
type HeadSum = { id: string; head: string; entries: number; amount: number };
type Disp = { id: string; kind: "head" | "line" | "pay"; date: string; truck: string; party: string; item: string; source: string; account: string; amount: number };
export function ExpenseReport() {
  const toast = useToast();
  const [range, setRange] = useState<Range>(thisMonth());
  const [view, setView] = useState<"detail" | "head">("detail");
  const [groups, setGroups] = useState<{ date: string; head?: Disp; items: Exp[] }[]>([]);
  useEffect(() => {
    (async () => {
      const [trips, pays] = await Promise.all([tripsBetween(range.from, range.to), vouchersBetween(range.from, range.to, undefined, "payment")]);
      const lists = await Promise.all(trips.map((t) => listTripExpenses(t.id)));
      const g: { date: string; head?: Disp; items: Exp[] }[] = [];
      trips.forEach((t, i) => {
        const base = { date: t.date, truck: t.truck, party: t.party, account: "—" };
        const items: Exp[] = [];
        if (t.freight) items.push({ ...base, id: "f" + t.id, item: "Freight", source: "Freight", amount: t.freight });
        const ex = lists[i].filter((e) => e.amount);
        ex.forEach((e) => items.push({ ...base, id: "e" + e.id, item: e.head || "(no head)", source: "Trip", amount: e.amount }));
        const rest = r2(t.extra_expense - sum(ex.map((e) => e.amount)));
        if (rest) items.push({ ...base, id: "u" + t.id, item: "(unitemised)", source: "Trip", amount: rest });
        if (!items.length) return;
        g.push({ date: t.date, items, head: { id: "h" + t.id, kind: "head", date: t.date, truck: t.truck, party: t.party, item: "Trip total", source: "Trip", account: "", amount: sum(items.map((x) => x.amount)) } });
      });
      pays.forEach((v) => g.push({ date: v.date, items: [{ id: "v" + v.id, date: v.date, truck: v.truck, party: v.party, item: v.narration || "Payment", source: "Payment", account: v.account, amount: v.amount }] }));
      g.sort((x, y) => x.date.localeCompare(y.date));
      setGroups(g);
    })();
  }, [range]);
  const rows: Exp[] = groups.flatMap((g) => g.items);
  const disp: Disp[] = groups.flatMap((g) => g.head
    ? [g.head, ...g.items.map((x) => ({ ...x, kind: "line" as const, date: "", truck: "", party: "", source: "", account: "" }))]
    : g.items.map((x) => ({ ...x, kind: "pay" as const })));
  const byHead: HeadSum[] = (() => {
    const m = new Map<string, HeadSum>();
    for (const l of rows.filter((r) => r.source !== "Payment")) { const r = m.get(l.item) ?? { id: l.item, head: l.item, entries: 0, amount: 0 }; r.entries++; r.amount = r2(r.amount + l.amount); m.set(l.item, r); }
    const pay = rows.filter((r) => r.source === "Payment");
    const out = [...m.values()].sort((a, b) => b.amount - a.amount);
    if (pay.length) out.push({ id: "~pay", head: "Payments (all)", entries: pay.length, amount: sum(pay.map((r) => r.amount)) });
    return out;
  })();
  const total = sum(rows.map((r) => r.amount));
  const doExport = async () => {
    const ok = view === "detail"
      ? await exportCsv(`expense-report-${range.from}_${range.to}.csv`, ["Date", "Truck", "Party", "Expense head / Narration", "Source", "Treasury account", "Amount"], rows.map((r) => [r.date, r.truck, r.party, r.item, r.source, r.account, r.amount]))
      : await exportCsv(`expense-by-head-${range.from}_${range.to}.csv`, ["Head", "Entries", "Amount"], byHead.map((r) => [r.head, r.entries, r.amount]));
    if (ok) toast("Exported");
  };
  useExport(doExport);
  return (
    <ReportFrame title="Expense report" sub="Each trip's freight and expenses grouped under the trip, plus every payment made from a treasury account." onExport={doExport}
      filters={<>
        <RangeFilter value={range} onChange={setRange} />
        <Field label="View" hint="← →"><Segmented<"detail" | "head"> value={view} onChange={setView} options={[{ id: "detail", label: "Detail" }, { id: "head", label: "By head" }]} /></Field>
      </>}
      stats={[{ label: "Entries", value: String(rows.length) }, { label: "Trip expenses", value: fmtMoney(sum(rows.filter((r) => r.source === "Trip").map((r) => r.amount))) }, { label: "Freight", value: fmtMoney(sum(rows.filter((r) => r.source === "Freight").map((r) => r.amount))) }, { label: "Payments", value: fmtMoney(sum(rows.filter((r) => r.source === "Payment").map((r) => r.amount))) }, { label: "Total", value: fmtMoney(total), tone: "neg" }]}>
      {view === "detail" ? (
        <DataTable<Disp> rows={disp} footer maxH="calc(100vh - 330px)" empty="No expenses in this range"
          cols={[
            { key: "date", label: "Date", mono: true, width: "110px", render: (r) => (r.kind === "line" ? "" : <b>{isoToDisp(r.date)}</b>), foot: "Total" },
            { key: "truck", label: "Truck", mono: true, render: (r) => (r.kind === "head" ? <b>{r.truck}</b> : r.truck) },
            { key: "party", label: "Party", render: (r) => (r.kind === "head" ? <b>{r.party}</b> : r.party) },
            { key: "item", label: "Expense head / Narration", render: (r) => (r.kind === "head" ? <b>{r.item}</b> : r.kind === "line" ? <span className="muted" style={{ paddingLeft: 20 }}>{r.item}</span> : r.item) },
            { key: "source", label: "Source", muted: true, width: "90px" },
            { key: "account", label: "Treasury account" },
            { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => (r.kind === "head" ? <b>{fmtMoney(r.amount)}</b> : r.kind === "line" ? <span className="muted">{fmtMoney(r.amount)}</span> : fmtMoney(r.amount)), foot: fmtMoney(total) },
          ]} />
      ) : (
        <DataTable<HeadSum> rows={byHead} footer maxH="calc(100vh - 330px)" empty="No expenses in this range"
          cols={[
            { key: "head", label: "Expense head", foot: "Total" },
            { key: "entries", label: "Entries", align: "right", mono: true, foot: String(byHead.reduce((n, r) => n + r.entries, 0)) },
            { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => fmtMoney(r.amount), foot: fmtMoney(total) },
          ]} />
      )}
    </ReportFrame>
  );
}

// ---------- Treasury report ----------
export function TreasuryReport() {
  const toast = useToast();
  const [range, setRange] = useState<Range>(thisMonth());
  const [acc, setAcc] = useState<ComboVal>({ text: "" });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [rows, setRows] = useState<Voucher[]>([]);
  const [opening, setOpening] = useState<number | null>(null);
  useEffect(() => { listAccounts().then(setAccounts); }, []);
  useEffect(() => {
    vouchersBetween(range.from, range.to, acc.id).then(setRows);
    if (acc.id) accountBefore(acc.id, range.from).then(setOpening); else setOpening(null);
  }, [range, acc.id]);
  const rec = sum(rows.filter((r) => r.kind === "receipt").map((r) => r.amount));
  const pay = sum(rows.filter((r) => r.kind === "payment").map((r) => r.amount));
  const stats = opening !== null
    ? [{ label: "Opening", value: fmtMoney(opening) }, { label: "Receipts", value: fmtMoney(rec), tone: "pos" as const }, { label: "Payments", value: fmtMoney(pay), tone: "neg" as const }, { label: "Closing", value: fmtMoney(r2(opening + rec - pay)) }]
    : [{ label: "Entries", value: String(rows.length) }, { label: "Receipts", value: fmtMoney(rec), tone: "pos" as const }, { label: "Payments", value: fmtMoney(pay), tone: "neg" as const }, { label: "Net", value: fmtMoney(r2(rec - pay)) }];
  const receiver = (v: Voucher) => (v.kind === "receipt" ? v.account : v.party);
  const payer = (v: Voucher) => (v.kind === "receipt" ? v.party : v.account);
  const doExport = async () => {
    if (await exportCsv(`treasury-${range.from}_${range.to}.csv`, ["Date", "Party name", "Receiver", "Payer", "Amount", "Type"], rows.map((v) => [v.date, v.party, receiver(v), payer(v), v.amount, v.kind]))) toast("Exported");
  };
  useExport(doExport);
  return (
    <ReportFrame title="Treasury report" sub="Cash and bank movements. Receipt: party → account. Payment: account → party." onExport={doExport}
      filters={<>
        <Field label="Treasury account" hint="blank = all"><Combo first placeholder="All accounts" options={accounts.map((a) => ({ id: a.id, label: a.name }))} value={acc} onChange={setAcc} /></Field>
        <RangeFilter value={range} onChange={setRange} />
      </>}
      stats={stats}>
      <DataTable<Voucher> rows={rows} maxH="calc(100vh - 330px)" empty="No movements in this range"
        cols={[
          { key: "date", label: "Date", mono: true, width: "110px", render: (r) => isoToDisp(r.date) },
          { key: "party", label: "Party name" },
          { key: "receiver", label: "Receiver", render: receiver },
          { key: "payer", label: "Payer", render: payer },
          { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => <span className={r.kind === "receipt" ? "pos" : "neg"}>{r.kind === "receipt" ? "+" : "−"} {fmtMoney(r.amount)}</span> },
        ]} />
    </ReportFrame>
  );
}

// ---------- Party register ----------
export function PartyRegisterReport() {
  const toast = useToast();
  const [asOn, setAsOn] = useState(todayISO());
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<AmountMode>("rate");
  const [all, setAll] = useState<RegisterRow[]>([]);
  const [open, setOpen] = useState<RegisterRow | null>(null);
  const [lines, setLines] = useState<LedgerLine[]>([]);
  useEffect(() => { getAmountMode().then(setMode); }, []);
  useEffect(() => { if (mode) partyRegister(asOn, mode).then(setAll); }, [asOn, mode]);
  useEffect(() => { if (open) partyStatement(open.id, asOn, mode).then(setLines); }, [open, asOn, mode]);
  const rows = useMemo(() => all.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase())), [all, q]);
  const bal = (n: number) => (n === 0 ? "0.00" : `${fmtMoney(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`);
  const doExport = async () => {
    if (await exportCsv(`party-register-${asOn}.csv`, ["Party", "Address", "Trips", "Billed", "Received", "Paid", "Balance (+Dr/−Cr)"], rows.map((r) => [r.name, r.address, r.trips, r.billed, r.received, r.paid, r.balance]))) toast("Exported");
  };
  useExport(doExport);
  return (
    <ReportFrame title="Party register" sub="Balance per party. Dr = party owes you; Cr = you owe the party. Enter opens the statement." onExport={doExport}
      filters={<>
        <Field label="Search party"><input className="inp" data-nav autoFocus placeholder="Type to filter" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); (e.currentTarget.closest(".page")?.querySelector(".tbl") as HTMLElement)?.focus(); } }} /></Field>
        <Field label="As on"><DateInput value={asOn} onChange={setAsOn} /></Field>
      </>}
      stats={[
        { label: "Parties", value: String(rows.length) },
        { label: "Receivable (Dr)", value: fmtMoney(sum(rows.filter((r) => r.balance > 0).map((r) => r.balance))), tone: "pos" },
        { label: "Payable (Cr)", value: fmtMoney(Math.abs(sum(rows.filter((r) => r.balance < 0).map((r) => r.balance)))), tone: "neg" },
      ]}>
      <DataTable<RegisterRow> rows={rows} maxH="calc(100vh - 330px)" empty="No parties yet" onOpen={setOpen} onEscape={() => (document.querySelector(".filters input") as HTMLElement)?.focus()}
        cols={[
          { key: "name", label: "Party" },
          { key: "address", label: "Address", muted: true },
          { key: "trips", label: "Trips", align: "right", mono: true },
          { key: "billed", label: "Billed", align: "right", mono: true, render: (r) => fmtMoney(r.billed) },
          { key: "received", label: "Received", align: "right", mono: true, render: (r) => fmtMoney(r.received) },
          { key: "paid", label: "Paid out", align: "right", mono: true, render: (r) => fmtMoney(r.paid) },
          { key: "balance", label: "Balance", align: "right", mono: true, render: (r) => <b className={r.balance > 0 ? "pos" : r.balance < 0 ? "neg" : ""}>{bal(r.balance)}</b> },
        ]} />
      {open && (
        <Modal title={`${open.name} — statement as on ${isoToDisp(asOn)}`} onClose={() => setOpen(null)} width={760}>
          <DataTable<LedgerLine & { id?: string }> rows={lines} maxH="55vh" empty="No transactions"
            cols={[
              { key: "date", label: "Date", mono: true, width: "110px", render: (r) => isoToDisp(r.date) },
              { key: "ref", label: "Type", width: "90px" },
              { key: "detail", label: "Detail", muted: true },
              { key: "debit", label: "Debit", align: "right", mono: true, render: (r) => (r.debit ? fmtMoney(r.debit) : "") },
              { key: "credit", label: "Credit", align: "right", mono: true, render: (r) => (r.credit ? fmtMoney(r.credit) : "") },
              { key: "balance", label: "Balance", align: "right", mono: true, render: (r) => bal(r.balance) },
            ]} />
        </Modal>
      )}
    </ReportFrame>
  );
}
