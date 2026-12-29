import { useEffect, useMemo, useState } from "react";
import {
  Account, AccountSummary, LedgerLine, Party, RegisterRow, Trip, Truck, Voucher, accountBefore, accountsSummary, getAmountMode, listAccounts, listParties, listTrucks,
  TripExpense, listTripExpenses, partyRegister, partyStatement, tripsBetween, vouchersBetween,
} from "../lib/repo";
import { AmountMode, fmtMoney, fmtQty, isoToDisp, r2, todayISO, tripAmount } from "../lib/format";
import { exportCsv } from "../lib/csv";
import { Combo, ComboVal, DateInput, Field, Modal, Segmented, useKeys, useToast } from "../ui/kit";
import { Col, DataTable } from "../ui/DataTable";
import { Range, RangeFilter, ReportFrame, thisMonth } from "../ui/Report";

const sum = (a: number[]) => a.reduce((x, y) => x + Math.round(y * 100), 0) / 100; // whole paise, so totals never drift
const sumW = (a: number[]) => a.reduce((x, y) => x + Math.round(y * 1000), 0) / 1000; // weights keep 3 decimals
/** Remembers a filter between visits. A date range is only restored on the same day, so a stale month never greets you. */
function useSaved<T>(key: string, init: () => T, daily = false): [T, (v: T) => void] {
  const k = "haul.f." + key;
  const [v, set] = useState<T>(() => {
    try { const o = JSON.parse(localStorage.getItem(k) || "null"); if (o && (!daily || o.d === todayISO())) return o.v as T; } catch { /* ignore */ }
    return init();
  });
  return [v, (x: T) => { set(x); try { localStorage.setItem(k, JSON.stringify({ v: x, d: todayISO() })); } catch { /* ignore */ } }];
}
function useExport(onExport: () => void) {
  useKeys((e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); onExport(); }
  });
}

// ---------- Truck report ----------
type TDisp = { id: string; kind: "trip" | "exp" | "pay"; trip?: Trip; pay?: Voucher; label: string; fr: number; ex: number; net: number };
type TSum = { id: string; truck: string; trips: number; weight: number; fr: number; ex: number; pay: number; net: number; perT: number };
export function TruckReport() {
  const toast = useToast();
  const [range, setRange] = useSaved<Range>("truck.range", thisMonth, true);
  const [truck, setTruck] = useSaved<ComboVal>("truck.truck", () => ({ text: "" }));
  const [party, setParty] = useSaved<ComboVal>("truck.party", () => ({ text: "" }));
  const [view, setView] = useSaved<"trips" | "summary">("truck.view", () => "trips");
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [rows, setRows] = useState<Trip[]>([]);
  const [pays, setPays] = useState<Voucher[]>([]);
  const [exps, setExps] = useState<Record<string, TripExpense[]>>({});
  const [mode, setMode] = useState<AmountMode>("rate");
  // a saved filter whose truck/party was deleted is cleared, otherwise the report would look empty
  useEffect(() => {
    listTrucks().then((t) => { setTrucks(t); if (truck.id && !t.some((x) => x.id === truck.id)) setTruck({ text: "" }); });
    listParties().then((p) => { setParties(p); if (party.id && !p.some((x) => x.id === party.id)) setParty({ text: "" }); });
    getAmountMode().then(setMode);
  }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const [all, vs] = await Promise.all([tripsBetween(range.from, range.to, truck.id), vouchersBetween(range.from, range.to, undefined, "payment")]);
      const trips = party.id ? all.filter((t) => t.party_id === party.id) : all;
      const lists = await Promise.all(trips.map((t) => listTripExpenses(t.id)));
      if (!live) return;
      const m: Record<string, TripExpense[]> = {};
      trips.forEach((t, i) => { m[t.id] = lists[i]; });
      setExps(m);
      setRows(trips);
      // payments tagged to a truck are truck cost
      setPays(vs.filter((v) => v.truck_id && (!truck.id || v.truck_id === truck.id) && (!party.id || v.party_id === party.id)));
    })();
    return () => { live = false; };
  }, [range, truck.id, party.id]);
  const fAmt = (t: Trip) => tripAmount(t, mode); // freight amount = weight × rate (or the trip's formula)
  /** Expense categories of a trip: Freight, each expense head, and any un-itemised remainder. */
  const cats = (t: Trip): { id: string; head: string; amount: number }[] => {
    const ls = (exps[t.id] ?? []).filter((e) => e.amount).map((e) => ({ id: e.id, head: e.head || "(no head)", amount: e.amount }));
    const rest = r2(t.extra_expense - sum(ls.map((l) => l.amount)));
    return [
      ...(fAmt(t) ? [{ id: "f" + t.id, head: "Freight", amount: fAmt(t) }] : []),
      ...ls,
      ...(rest ? [{ id: "u" + t.id, head: "(unitemised)", amount: rest }] : []),
    ];
  };
  const fr = sum(rows.map(fAmt)), exT = sum(rows.map((r) => r.extra_expense)), payT = sum(pays.map((p) => p.amount));
  const w = sumW(rows.map((r) => r.weight)), cost = r2(exT + payT), net = r2(fr - cost), perT = w ? r2(net / w) : 0;
  const disp: TDisp[] = [
    ...rows.flatMap((t) => [
      { id: "t" + t.id, kind: "trip" as const, trip: t, label: "Trip total", fr: fAmt(t), ex: t.extra_expense, net: r2(fAmt(t) - t.extra_expense) },
      ...cats(t).map((c) => ({ id: "e" + c.id, kind: "exp" as const, label: c.head, fr: c.id[0] === "f" ? c.amount : 0, ex: c.id[0] === "f" ? 0 : c.amount, net: 0 })),
    ]),
    ...pays.map((v) => ({ id: "p" + v.id, kind: "pay" as const, pay: v, label: ["Payment", v.party, v.narration].filter(Boolean).join(" · "), fr: 0, ex: v.amount, net: 0 })),
  ];
  const summary: TSum[] = (() => {
    const m = new Map<string, TSum>();
    const g = (id: string, name: string) => { let r = m.get(id); if (!r) m.set(id, (r = { id, truck: name, trips: 0, weight: 0, fr: 0, ex: 0, pay: 0, net: 0, perT: 0 })); return r; };
    rows.forEach((t) => { const r = g(t.truck_id || "~", t.truck || "(no truck)"); r.trips++; r.weight += t.weight; r.fr += fAmt(t); r.ex += t.extra_expense; });
    pays.forEach((v) => { g(v.truck_id, v.truck).pay += v.amount; });
    return [...m.values()].map((r) => {
      const f = r2(r.fr), e = r2(r.ex), p = r2(r.pay), n = r2(f - e - p), wt = Math.round(r.weight * 1000) / 1000;
      return { ...r, weight: wt, fr: f, ex: e, pay: p, net: n, perT: wt ? r2(n / wt) : 0 };
    }).sort((a, b) => b.net - a.net);
  })();
  const doExport = async () => {
    const ok = view === "summary"
      ? await exportCsv(`truck-summary-${range.from}_${range.to}.csv`, ["Truck", "Trips", "Weight", "Freight", "Trip expenses", "Truck payments", "Net", "Net per tonne"],
        [...summary.map((r) => [r.truck, r.trips, r.weight, r.fr, r.ex, r.pay, r.net, r.perT]), ...(summary.length ? [["Total", rows.length, w, fr, exT, payT, net, perT]] : [])])
      : await exportCsv(`truck-report-${range.from}_${range.to}.csv`, ["Date", "Truck", "Unloading from", "Loading to", "Weight", "Particulars", "Freight", "Expenses", "Net"],
        [
          ...disp.map((d) => (d.trip
            ? [isoToDisp(d.trip.date), d.trip.truck, d.trip.unloading_from, d.trip.loading_to, d.trip.weight, d.label, d.fr, d.ex, d.net]
            : d.pay ? [isoToDisp(d.pay.date), d.pay.truck, "", "", "", d.label, "", d.ex, ""]
            : ["", "", "", "", "", `    ${d.label}`, d.fr || "", d.ex || "", ""])),
          ...(disp.length ? [["Total", "", "", "", w, "", fr, cost, net]] : []),
        ]);
    if (ok) toast("Exported");
  };
  useExport(doExport);
  const cn = (n: number) => (n < 0 ? "neg" : "pos");
  return (
    <ReportFrame title="Truck report" sub="Trips per truck: freight (weight × rate) against trip expenses and payments tagged to the truck. Net = freight − expenses − payments." onExport={doExport}
      filters={<>
        <Field label="Truck number" hint="blank = all trucks">
          <Combo first placeholder="All trucks" options={trucks.map((t) => ({ id: t.id, label: t.number, sub: t.driver }))} value={truck} onChange={setTruck} />
        </Field>
        <Field label="Party" hint="blank = all">
          <Combo placeholder="All parties" options={parties.map((p) => ({ id: p.id, label: p.name, sub: p.address }))} value={party} onChange={setParty} />
        </Field>
        <RangeFilter value={range} onChange={setRange} />
        <Field label="View" hint="T · S"><Segmented<"trips" | "summary"> hotkeys value={view} onChange={setView} options={[{ id: "trips", label: "Trips", key: "t" }, { id: "summary", label: "Truck summary", key: "s" }]} /></Field>
      </>}
      stats={[{ label: "Trips", value: String(rows.length) }, { label: "Weight (t)", value: fmtQty(w) }, { label: "Freight", value: fmtMoney(fr), tone: "pos" }, { label: "Expenses", value: fmtMoney(cost), tone: "neg" }, { label: "Net", value: fmtMoney(net) }, { label: "Net / tonne", value: fmtMoney(perT) }]}>
      {view === "summary" ? (
        <DataTable<TSum> rows={summary} footer maxH="calc(100vh - 330px)" empty="No trips in this range"
          cols={[
            { key: "truck", label: "Truck", mono: true, foot: "Total" },
            { key: "trips", label: "Trips", align: "right", mono: true, foot: String(rows.length) },
            { key: "weight", label: "Weight (t)", align: "right", mono: true, foot: fmtQty(w), render: (r) => fmtQty(r.weight) },
            { key: "fr", label: "Freight", align: "right", mono: true, foot: fmtMoney(fr), render: (r) => fmtMoney(r.fr) },
            { key: "ex", label: "Trip expenses", align: "right", mono: true, foot: fmtMoney(exT), render: (r) => fmtMoney(r.ex) },
            { key: "pay", label: "Payments", align: "right", mono: true, foot: fmtMoney(payT), render: (r) => fmtMoney(r.pay) },
            { key: "net", label: "Net", align: "right", mono: true, foot: fmtMoney(net), render: (r) => <b className={cn(r.net)}>{fmtMoney(r.net)}</b> },
            { key: "perT", label: "Net / tonne", align: "right", mono: true, foot: fmtMoney(perT), render: (r) => fmtMoney(r.perT) },
          ]} />
      ) : (
        <DataTable<TDisp> rows={disp} footer maxH="calc(100vh - 330px)" empty="No trips in this range"
          cols={[
            { key: "date", label: "Date", mono: true, width: "110px", foot: "Total", render: (r) => { const d = r.trip?.date ?? r.pay?.date; return d ? isoToDisp(d) : ""; } },
            { key: "truck", label: "Truck", mono: true, render: (r) => r.trip?.truck ?? r.pay?.truck ?? "" },
            { key: "from", label: "Unloading from", render: (r) => r.trip?.unloading_from ?? "" },
            { key: "to", label: "Loading to", render: (r) => r.trip?.loading_to ?? "" },
            { key: "weight", label: "Weight (t)", align: "right", mono: true, foot: fmtQty(w), render: (r) => (r.trip ? fmtQty(r.trip.weight) : "") },
            { key: "exp", label: "Particulars", render: (r) => (r.trip ? <b>{r.label}</b> : <span className="muted" style={{ paddingLeft: 20 }}>{r.label}</span>) },
            { key: "fr", label: "Freight", align: "right", mono: true, foot: fmtMoney(fr), render: (r) => (r.trip ? <b>{fmtMoney(r.fr)}</b> : <span className="muted">{r.fr ? fmtMoney(r.fr) : ""}</span>) },
            { key: "ex", label: "Expenses", align: "right", mono: true, foot: fmtMoney(cost), render: (r) => (r.trip ? <b>{fmtMoney(r.ex)}</b> : <span className="muted">{r.ex ? fmtMoney(r.ex) : ""}</span>) },
            { key: "net", label: "Net", align: "right", mono: true, foot: fmtMoney(net), render: (r) => (r.trip ? <b className={cn(r.net)}>{fmtMoney(r.net)}</b> : "") },
          ]} />
      )}
    </ReportFrame>
  );
}

// ---------- Expense report ----------
type Exp = { id: string; date: string; truck: string; party: string; item: string; source: "Trip" | "Freight" | "Payment"; account: string; amount: number };
type HeadSum = { id: string; head: string; entries: number; amount: number };
type Disp = { id: string; kind: "head" | "line" | "pay"; date: string; truck: string; party: string; item: string; source: string; account: string; amount: number };
export function ExpenseReport() {
  const toast = useToast();
  const [range, setRange] = useSaved<Range>("exp.range", thisMonth, true);
  const [view, setView] = useSaved<"detail" | "head">("exp.view", () => "detail");
  const [groups, setGroups] = useState<{ date: string; head?: Disp; items: Exp[] }[]>([]);
  const [mode, setMode] = useState<AmountMode>("rate");
  useEffect(() => { getAmountMode().then(setMode); }, []);
  useEffect(() => {
    (async () => {
      const [trips, pays] = await Promise.all([tripsBetween(range.from, range.to), vouchersBetween(range.from, range.to, undefined, "payment")]);
      const lists = await Promise.all(trips.map((t) => listTripExpenses(t.id)));
      const g: { date: string; head?: Disp; items: Exp[] }[] = [];
      trips.forEach((t, i) => {
        const base = { date: t.date, truck: t.truck, party: t.party, account: "—" };
        const items: Exp[] = [];
        const fa = tripAmount(t, mode);
        if (fa) items.push({ ...base, id: "f" + t.id, item: "Freight", source: "Freight", amount: fa });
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
  }, [range, mode]);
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
        <Field label="View" hint="D · H"><Segmented<"detail" | "head"> hotkeys value={view} onChange={setView} options={[{ id: "detail", label: "Detail", key: "d" }, { id: "head", label: "By head", key: "h" }]} /></Field>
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
type VRow = Voucher & { bal?: number };
export function TreasuryReport() {
  const toast = useToast();
  const [range, setRange] = useSaved<Range>("tre.range", thisMonth, true);
  const [acc, setAcc] = useSaved<ComboVal>("tre.acc", () => ({ text: "" }));
  const [view, setView] = useSaved<"statement" | "accounts">("tre.view", () => "statement");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [rows, setRows] = useState<Voucher[]>([]);
  const [summary, setSummary] = useState<AccountSummary[]>([]);
  const [opening, setOpening] = useState<number | null>(null);
  useEffect(() => { listAccounts().then((a) => { setAccounts(a); if (acc.id && !a.some((x) => x.id === acc.id)) setAcc({ text: "" }); }); }, []);
  useEffect(() => {
    vouchersBetween(range.from, range.to, acc.id).then(setRows);
    accountsSummary(range.from, range.to).then(setSummary);
    if (acc.id) accountBefore(acc.id, range.from).then(setOpening); else setOpening(null);
  }, [range, acc.id]);
  const rec = sum(rows.filter((r) => r.kind === "receipt").map((r) => r.amount));
  const pay = sum(rows.filter((r) => r.kind === "payment").map((r) => r.amount));
  // running balance after every entry (single account only: opening + receipts − payments)
  const disp: VRow[] = (() => {
    if (opening === null) return rows;
    let b = Math.round(opening * 100);
    return rows.map((v) => ({ ...v, bal: (b += Math.round(v.amount * 100) * (v.kind === "receipt" ? 1 : -1)) / 100 }));
  })();
  const st = { o: sum(summary.map((s) => s.opening)), r: sum(summary.map((s) => s.receipts)), p: sum(summary.map((s) => s.payments)), c: sum(summary.map((s) => s.closing)) };
  const stats = view === "accounts"
    ? [{ label: "Opening", value: fmtMoney(st.o) }, { label: "Receipts", value: fmtMoney(st.r), tone: "pos" as const }, { label: "Payments", value: fmtMoney(st.p), tone: "neg" as const }, { label: "Closing", value: fmtMoney(st.c) }]
    : opening !== null
      ? [{ label: "Opening", value: fmtMoney(opening) }, { label: "Receipts", value: fmtMoney(rec), tone: "pos" as const }, { label: "Payments", value: fmtMoney(pay), tone: "neg" as const }, { label: "Closing", value: fmtMoney(r2(opening + rec - pay)) }]
      : [{ label: "Entries", value: String(rows.length) }, { label: "Receipts", value: fmtMoney(rec), tone: "pos" as const }, { label: "Payments", value: fmtMoney(pay), tone: "neg" as const }, { label: "Net", value: fmtMoney(r2(rec - pay)) }];
  const receiver = (v: Voucher) => (v.kind === "receipt" ? v.account : v.party);
  const payer = (v: Voucher) => (v.kind === "receipt" ? v.party : v.account);
  const doExport = async () => {
    const ok = view === "accounts"
      ? await exportCsv(`treasury-accounts-${range.from}_${range.to}.csv`, ["Account", "Opening", "Receipts", "Payments", "Closing"], summary.map((s) => [s.name, s.opening, s.receipts, s.payments, s.closing]))
      : await exportCsv(`treasury-${range.from}_${range.to}.csv`, ["Date", "Party name", "Receiver", "Payer", "Amount", "Type", ...(opening !== null ? ["Balance"] : [])],
        disp.map((v) => [v.date, v.party, receiver(v), payer(v), v.amount, v.kind, ...(opening !== null ? [v.bal ?? ""] : [])]));
    if (ok) toast("Exported");
  };
  useExport(doExport);
  return (
    <ReportFrame title="Treasury report" sub="Cash and bank movements. Receipt: party → account. Payment: account → party. Pick one account for a running balance." onExport={doExport}
      filters={<>
        <Field label="Treasury account" hint="blank = all"><Combo first placeholder="All accounts" options={accounts.map((a) => ({ id: a.id, label: a.name }))} value={acc} onChange={setAcc} /></Field>
        <RangeFilter value={range} onChange={setRange} />
        <Field label="View" hint="S · A"><Segmented<"statement" | "accounts"> hotkeys value={view} onChange={setView} options={[{ id: "statement", label: "Statement", key: "s" }, { id: "accounts", label: "All accounts", key: "a" }]} /></Field>
      </>}
      stats={stats}>
      {view === "accounts" ? (
        <DataTable<AccountSummary> rows={summary} footer maxH="calc(100vh - 330px)" empty="No accounts"
          cols={[
            { key: "name", label: "Account", foot: "Total" },
            { key: "opening", label: "Opening", align: "right", mono: true, foot: fmtMoney(st.o), render: (r) => fmtMoney(r.opening) },
            { key: "receipts", label: "Receipts", align: "right", mono: true, foot: fmtMoney(st.r), render: (r) => <span className="pos">{fmtMoney(r.receipts)}</span> },
            { key: "payments", label: "Payments", align: "right", mono: true, foot: fmtMoney(st.p), render: (r) => <span className="neg">{fmtMoney(r.payments)}</span> },
            { key: "closing", label: "Closing", align: "right", mono: true, foot: fmtMoney(st.c), render: (r) => <b>{fmtMoney(r.closing)}</b> },
          ]} />
      ) : (
        <DataTable<VRow> rows={disp} maxH="calc(100vh - 330px)" empty="No movements in this range"
          cols={[
            { key: "date", label: "Date", mono: true, width: "110px", render: (r) => isoToDisp(r.date) },
            { key: "party", label: "Party name" },
            { key: "receiver", label: "Receiver", render: receiver },
            { key: "payer", label: "Payer", render: payer },
            { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => <span className={r.kind === "receipt" ? "pos" : "neg"}>{r.kind === "receipt" ? "+" : "−"} {fmtMoney(r.amount)}</span> },
            ...(opening !== null ? [{ key: "bal", label: "Balance", align: "right" as const, mono: true, render: (r: VRow) => fmtMoney(r.bal ?? 0) }] : []),
          ]} />
      )}
    </ReportFrame>
  );
}

// ---------- Party register ----------
type Show = "nonzero" | "all" | "dr" | "cr";
export function PartyRegisterReport() {
  const toast = useToast();
  const [asOn, setAsOn] = useState(todayISO());
  const [q, setQ] = useState("");
  const [show, setShow] = useSaved<Show>("party.show", () => "nonzero");
  const [view, setView] = useSaved<"balance" | "ageing">("party.view", () => "balance");
  const [mode, setMode] = useState<AmountMode>("rate");
  const [all, setAll] = useState<RegisterRow[]>([]);
  const [unmapped, setUnmapped] = useState(0);
  const [open, setOpen] = useState<RegisterRow | null>(null);
  const [lines, setLines] = useState<LedgerLine[]>([]);
  useEffect(() => { getAmountMode().then(setMode); }, []);
  useEffect(() => { partyRegister(asOn, mode).then((x) => { setAll(x.rows); setUnmapped(x.unmapped); }); }, [asOn, mode]);
  useEffect(() => { if (open) partyStatement(open.id, asOn, mode).then(setLines); }, [open, asOn, mode]);
  const rows = useMemo(() => all.filter((r) =>
    r.name.toLowerCase().includes(q.trim().toLowerCase()) &&
    (show === "all" || (show === "nonzero" ? r.balance !== 0 : show === "dr" ? r.balance > 0 : r.balance < 0))), [all, q, show]);
  const bal = (n: number) => (n === 0 ? "0.00" : `${fmtMoney(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`);
  const T = (k: (r: RegisterRow) => number) => sum(rows.map(k));
  const dr = sum(rows.filter((r) => r.balance > 0).map((r) => r.balance)), cr = Math.abs(sum(rows.filter((r) => r.balance < 0).map((r) => r.balance)));
  const doExport = async () => {
    if (await exportCsv(`party-register-${asOn}.csv`, ["Party", "Address", "Trips", "Opening", "Billed", "Received", "Paid", "Balance (+Dr/−Cr)", "0-30 days", "31-60 days", "61-90 days", "90+ days"],
      rows.map((r) => [r.name, r.address, r.trips, r.opening, r.billed, r.received, r.paid, r.balance, r.b0, r.b1, r.b2, r.b3]))) toast("Exported");
  };
  useExport(doExport);
  const m = (k: keyof RegisterRow): Col<RegisterRow> => ({ key: k, label: "", align: "right", mono: true });
  const cols: Col<RegisterRow>[] = view === "ageing"
    ? [
      { key: "name", label: "Party", foot: "Total" },
      { ...m("b0"), label: "0–30 days", foot: fmtMoney(T((r) => r.b0)), render: (r) => (r.b0 ? fmtMoney(r.b0) : "") },
      { ...m("b1"), label: "31–60", foot: fmtMoney(T((r) => r.b1)), render: (r) => (r.b1 ? fmtMoney(r.b1) : "") },
      { ...m("b2"), label: "61–90", foot: fmtMoney(T((r) => r.b2)), render: (r) => (r.b2 ? fmtMoney(r.b2) : "") },
      { ...m("b3"), label: "90+ days", foot: fmtMoney(T((r) => r.b3)), render: (r) => (r.b3 ? <b className="neg">{fmtMoney(r.b3)}</b> : "") },
      { ...m("balance"), label: "Balance", foot: bal(T((r) => r.balance)), render: (r) => <b className={r.balance > 0 ? "pos" : r.balance < 0 ? "neg" : ""}>{bal(r.balance)}</b> },
    ]
    : [
      { key: "name", label: "Party", foot: "Total" },
      { key: "address", label: "Address", muted: true },
      { ...m("trips"), label: "Trips", foot: String(rows.reduce((n, r) => n + r.trips, 0)) },
      { ...m("opening"), label: "Opening", foot: fmtMoney(T((r) => r.opening)), render: (r) => (r.opening ? bal(r.opening) : "") },
      { ...m("billed"), label: "Billed", foot: fmtMoney(T((r) => r.billed)), render: (r) => fmtMoney(r.billed) },
      { ...m("received"), label: "Received", foot: fmtMoney(T((r) => r.received)), render: (r) => fmtMoney(r.received) },
      { ...m("paid"), label: "Paid out", foot: fmtMoney(T((r) => r.paid)), render: (r) => fmtMoney(r.paid) },
      { ...m("balance"), label: "Balance", foot: bal(T((r) => r.balance)), render: (r) => <b className={r.balance > 0 ? "pos" : r.balance < 0 ? "neg" : ""}>{bal(r.balance)}</b> },
    ];
  return (
    <ReportFrame title="Party register" sub="Opening + billed (freight and billable expenses) + paid out − received. Dr = party owes you; Cr = you owe the party. Enter opens the statement." onExport={doExport}
      filters={<>
        <Field label="Search party"><input className="inp" data-nav autoFocus placeholder="Type to filter" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); (e.currentTarget.closest(".page")?.querySelector(".tbl") as HTMLElement)?.focus(); } }} /></Field>
        <Field label="As on"><DateInput value={asOn} onChange={setAsOn} /></Field>
        <Field label="Show" hint="U · L · D · C"><Segmented<Show> hotkeys value={show} onChange={setShow} options={[{ id: "nonzero", label: "Due", key: "u" }, { id: "all", label: "All", key: "l" }, { id: "dr", label: "Dr", key: "d" }, { id: "cr", label: "Cr", key: "c" }]} /></Field>
        <Field label="View" hint="B · A"><Segmented<"balance" | "ageing"> hotkeys value={view} onChange={setView} options={[{ id: "balance", label: "Balances", key: "b" }, { id: "ageing", label: "Ageing", key: "a" }]} /></Field>
      </>}
      stats={[
        { label: "Parties", value: String(rows.length) },
        { label: "Receivable (Dr)", value: fmtMoney(dr), tone: "pos" },
        { label: "Payable (Cr)", value: fmtMoney(cr), tone: "neg" },
        ...(unmapped ? [{ label: "⚠ Entries with no party", value: fmtMoney(Math.abs(unmapped)), tone: "neg" as const }] : []),
      ]}>
      <DataTable<RegisterRow> rows={rows} footer maxH="calc(100vh - 330px)" empty="No parties match" onOpen={setOpen} onEscape={() => (document.querySelector(".filters input") as HTMLElement)?.focus()} cols={cols} />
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
