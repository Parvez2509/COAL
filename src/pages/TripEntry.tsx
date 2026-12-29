import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Account, Head, Party, Truck, ensureParty, ensureTruck, getAmountMode, listRules, Rule, listHeads, listParties, listTripExpenses, listTrucks, recentTrips, removeTrip, saveTrip, Trip, TripExpense } from "../lib/repo";
import { AmountMode, fmtDec, fmtMoney, fmtQty, isoToDisp, num, r2, todayISO, tripAmount } from "../lib/format";
import { Btn, Combo, ComboVal, Confirm, DateInput, Field, Kbd, Num, Text, formKeys, useToast } from "../ui/kit";
import { Plus, X } from "lucide-react";
import { useNewParty } from "../ui/useNewParty";
import { DataTable, TableHandle } from "../ui/DataTable";

/** An expense row on the form. `key` is the head id, or a unique key for a line already saved on the trip. */
type Line = { key: string; head_id: string; name: string };
const blank = (date = todayISO()) => ({
  id: undefined as string | undefined, date, party: { text: "" } as ComboVal, address: "", truck: { text: "" } as ComboVal,
  driver: "", weight: "", freight: "", formula: "",
  saved: [] as Line[], amounts: {} as Record<string, string>, removed: [] as string[], loadingTo: "", unloadingFrom: "",
});
type F = ReturnType<typeof blank>;
/** A row of the recent-trips table: the trip itself, or one of its expense categories shown beneath it. */
type TDisp = { id: string; kind: "trip" | "exp"; trip: Trip; label: string; amount: number };

export default function TripEntry() {
  const toast = useToast();
  const [f, setF] = useState<F>(blank());
  const [parties, setParties] = useState<Party[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [heads, setHeads] = useState<Head[]>([]);
  const [rows, setRows] = useState<Trip[]>([]);
  const [exps, setExps] = useState<Record<string, TripExpense[]>>({});
  const [mode, setMode] = useState<AmountMode>("rate");
  const [rules, setRules] = useState<Rule[]>([]);
  const [bad, setBad] = useState<string>("");
  const [del, setDel] = useState<Trip | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const table = useRef<TableHandle>(null);
  const set = (p: Partial<F>) => setF((s) => ({ ...s, ...p }));
  const focusFirst = () => form.current?.querySelector<HTMLElement>("[data-first]")?.focus();
  const focusParty = () => form.current?.querySelector<HTMLElement>("[data-party] input")?.focus();

  const load = useCallback(async () => {
    setParties(await listParties()); setTrucks(await listTrucks()); setHeads(await listHeads()); await (async () => {
      const trips = await recentTrips(60);
      const lists = await Promise.all(trips.map((t) => listTripExpenses(t.id)));
      const m: Record<string, TripExpense[]> = {};
      trips.forEach((t, i) => { m[t.id] = lists[i]; });
      setExps(m); setRows(trips);
    })(); setMode(await getAmountMode()); setRules(await listRules());
  }, []);
  useEffect(() => { load(); focusFirst(); }, [load]);

  // every head in Masters is on the form; lines already saved on a trip being edited take their head's place
  const all: Line[] = [
    ...heads.flatMap((h) => {
      const mine = f.saved.filter((l) => l.head_id === h.id);
      return mine.length ? mine : [{ key: h.id, head_id: h.id, name: h.name }];
    }),
    ...f.saved.filter((l) => !heads.some((h) => h.id === l.head_id)), // head since deleted from Masters
  ];
  const lines = all.filter((l) => !f.removed.includes(l.key));
  const removed = all.filter((l) => f.removed.includes(l.key));
  // one amount rule for everything: the default rule (a saved trip being edited keeps the formula it was saved with)
  const defRule = rules.find((r) => r.is_default) ?? rules.find((r) => r.active) ?? rules[0];
  const formula = f.formula || defRule?.formula || "";
  const amount = tripAmount({ weight: num(f.weight), freight: num(f.freight), formula }, mode);
  const expTotal = r2(lines.reduce((n, l) => n + num(f.amounts[l.key] ?? ""), 0));
  const net = r2(amount - expTotal); // freight amount − expenses entered below
  // recent-trips table: each trip followed by its expense categories (freight, each head, any un-itemised remainder)
  const fAmt = (t: Trip) => tripAmount(t, mode); // weight × rate (or the trip's saved formula)
  const tripTotal = (t: Trip) => r2(fAmt(t) - t.extra_expense); // net
  const disp: TDisp[] = rows.flatMap((t) => {
    const ls = (exps[t.id] ?? []).filter((e) => e.amount).map((e) => ({ id: e.id, head: e.head || "(no head)", amount: e.amount }));
    const rest = r2(t.extra_expense - r2(ls.reduce((n, l) => n + l.amount, 0)));
    const cats = [...(fAmt(t) ? [{ id: "f" + t.id, head: "Freight", amount: fAmt(t) }] : []), ...ls, ...(rest ? [{ id: "u" + t.id, head: "(unitemised)", amount: rest }] : [])];
    return [{ id: "t" + t.id, kind: "trip" as const, trip: t, label: "Trip net (freight − expenses)", amount: tripTotal(t) }, ...cats.map((c) => ({ id: "e" + c.id, kind: "exp" as const, trip: t, label: c.head, amount: c.amount }))];
  });
  const setAmount = (key: string, v: string) => setF((s) => ({ ...s, amounts: { ...s.amounts, [key]: v } }));
  // focus is applied in a layout effect, i.e. before the browser handles the next keystroke
  const want = useRef<string>("");
  useLayoutEffect(() => {
    if (!want.current) return;
    form.current?.querySelector<HTMLElement>(want.current)?.focus();
    want.current = "";
  });
  const focusLine = (key: string) => { want.current = `[data-line="${key}"] input`; };
  const dropLine = (key: string) => {
    const i = lines.findIndex((l) => l.key === key);
    const next = lines[i + 1] ?? lines[i - 1];
    if (next) focusLine(next.key); else want.current = "[data-restore]";
    setF((s) => ({ ...s, removed: [...s.removed, key] }));
  };
  // the typed amount is kept while a line is removed, so putting it back is a full undo
  const restoreLine = (key: string) => { focusLine(key); setF((s) => ({ ...s, removed: s.removed.filter((k) => k !== key) })); };
  const toRemoved = () => {
    const chip = form.current?.querySelector<HTMLElement>("[data-restore]");
    if (chip) chip.focus(); else toast("No removed expense items to add back");
  };
  /** Keys on an expense box: "−" removes that item, ↑↓ move to the item above / below. */
  const lineKeys = (e: React.KeyboardEvent<HTMLElement>, key: string) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "-" || e.key === "Subtract") { e.preventDefault(); dropLine(key); return; }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const tiles = [...(form.current?.querySelectorAll<HTMLElement>("[data-line]") ?? [])];
    const cols = tiles.filter((t) => t.offsetTop === tiles[0].offsetTop).length;
    const i = tiles.findIndex((t) => t.dataset.line === key);
    tiles[i + (e.key === "ArrowUp" ? -cols : cols)]?.querySelector("input")?.focus();
  };
  const toExpenses = () => form.current?.querySelector<HTMLElement>("[data-line] input, [data-restore]")?.focus();
  const chipKeys = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      e.preventDefault();
      const chips = [...(form.current?.querySelectorAll<HTMLElement>("[data-restore]") ?? [])];
      chips[(chips.indexOf(e.currentTarget) + step + chips.length) % chips.length]?.focus();
    } else if (e.key === "Escape") { // leave the chips without clearing the form
      e.preventDefault(); e.stopPropagation();
      form.current?.querySelector<HTMLElement>("[data-line] input, [data-after-exp] input")?.focus();
    }
  };

  const newParty = useNewParty(f.party, (p, list) => {
    setParties(list); set({ party: { id: p.id, text: p.name }, address: p.address }); setBad("");
    setTimeout(() => form.current?.querySelector<HTMLElement>("[data-truck] input")?.focus());
  }, focusParty);

  const save = async () => {
    if (!f.party.text.trim()) { setBad("party"); toast("Party name is required", "err"); focusParty(); return; }
    if (!f.truck.text.trim()) { setBad("truck"); toast("Truck number is required", "err"); form.current?.querySelector<HTMLElement>("[data-truck] input")?.focus(); return; }
    const expenses = lines.map((l) => ({ head_id: l.head_id, amount: num(f.amounts[l.key] ?? "") })).filter((e) => e.amount > 0);
    setBad("");
    const party_id = await ensureParty(f.party.text, f.address, f.party.id);
    const truck_id = await ensureTruck(f.truck.text, f.driver, f.truck.id);
    await saveTrip({
      id: f.id, date: f.date, party_id, truck_id, driver: f.driver, weight: num(f.weight), freight: num(f.freight),
      loading_to: f.loadingTo, unloading_from: f.unloadingFrom, formula, expenses,
    });
    toast(f.id ? "Trip updated" : "Trip saved");
    setF(blank(f.date));
    await load();
    focusFirst();
  };
  const edit = async (t: Trip) => {
    const ex = await listTripExpenses(t.id);
    setF({
      id: t.id, date: t.date, party: { id: t.party_id, text: t.party }, address: t.address, truck: { id: t.truck_id, text: t.truck },
      formula: t.formula,
      driver: t.driver, weight: t.weight ? fmtDec(t.weight, 3) : "", freight: t.freight ? fmtDec(t.freight, 2) : "",
      saved: ex.map((e) => ({ key: e.id, head_id: e.head_id, name: e.head || "(no head)" })),
      amounts: Object.fromEntries(ex.map((e) => [e.id, fmtDec(e.amount, 2)])), removed: [],
      loadingTo: t.loading_to, unloadingFrom: t.unloading_from,
    });
    focusFirst();
  };

  return (
    <>
      <header className="ph">
        <div><h1>Trip entry</h1><p>One row per load. New parties and trucks are created as you type them.</p></div>
        {f.id && <span className="chip warn">Editing saved trip · <Kbd>Esc</Kbd> to cancel</span>}
      </header>

      <form
        ref={form} className="card form" onSubmit={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.altKey && !e.ctrlKey && e.code === "KeyE") { e.preventDefault(); toExpenses(); return; }
          if (e.ctrlKey && e.key.toLowerCase() === "e") { e.preventDefault(); toRemoved(); return; }
          if (e.ctrlKey && e.key === "Backspace") { const k = (e.target as HTMLElement).closest("[data-line]")?.getAttribute("data-line"); if (k) { e.preventDefault(); dropLine(k); return; } }
          formKeys(save, () => { setF(blank(f.date)); setBad(""); focusFirst(); })(e);
        }}
      >
        <div className="grid g4">
          <Field label="Date" hint="T = today · ↑↓ ±1 day"><DateInput first value={f.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Name (party)" hint="N = new party (Alt+N after typing)" span={3}>
            <div data-party onKeyDownCapture={newParty.keys}><Combo
              invalid={bad === "party"} allowCreate placeholder="Type to search or create"
              options={parties.map((p) => ({ id: p.id, label: p.name, sub: p.address }))} value={f.party}
              onChange={(v) => { const p = parties.find((x) => x.id === v.id); set({ party: v, ...(p ? { address: p.address } : {}) }); }}
            /></div>
          </Field>
          <Field label="Address" span={4}><Text value={f.address} onChange={(address) => set({ address })} /></Field>
          <Field label="Truck number" span={2}>
            <div data-truck>
              <Combo
                invalid={bad === "truck"} allowCreate placeholder="e.g. AS01 AB 1234"
                options={trucks.map((t) => ({ id: t.id, label: t.number, sub: t.driver }))} value={f.truck}
                onChange={(v) => { const t = trucks.find((x) => x.id === v.id); set({ truck: v, ...(t?.driver ? { driver: t.driver } : {}) }); }}
              />
            </div>
          </Field>
          <Field label="Truck driver" span={2}><Text value={f.driver} onChange={(driver) => set({ driver })} /></Field>
          <div data-after-exp style={{ gridColumn: "span 2" }}><Field label="Loading to"><Text value={f.loadingTo} onChange={(loadingTo) => set({ loadingTo })} /></Field></div>
          <Field label="Unloading from" span={2}><Text value={f.unloadingFrom} onChange={(unloadingFrom) => set({ unloadingFrom })} /></Field>
          <Field label="Weight" hint="tonnes"><Num decimals={3} value={f.weight} onChange={(weight) => set({ weight })} /></Field>
          <Field label="Freight" hint="₹"><Num value={f.freight} onChange={(freight) => set({ freight })} /></Field>
          <div className="exp" style={{ gridColumn: "span 4" }}>
            <div className="exp-h">
              <span className="fld-l">Expenses<em>{all.length === 0 ? "no heads yet — add them in Masters (Alt 7)" : `${lines.length} of ${all.length} items`}</em></span>
              {all.length > 0 && <span className="hint"><Kbd>Alt+E</Kbd> go to expenses · <Kbd>↑↓</Kbd> row · <Kbd>−</Kbd> remove item</span>}
            </div>
            {lines.length > 0 && (
              <div className="exp-grid">
                {lines.map((l) => (
                  <div className="exp-item" key={l.key} data-line={l.key} onKeyDown={(e) => lineKeys(e, l.key)}>
                    <label className="fld-l" htmlFor={`exp-${l.key}`} title={l.name}>{l.name}</label>
                    <div className="exp-box">
                      <Num id={`exp-${l.key}`} value={f.amounts[l.key] ?? ""} onChange={(v) => setAmount(l.key, v)} placeholder="0.00" />
                      <button type="button" className="icon-btn" tabIndex={-1} title="Remove (press − in the box)" aria-label={`Remove ${l.name}`} onClick={() => dropLine(l.key)}><X size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {removed.length > 0 && (
              <div className="exp-removed">
                <span className="hint">Removed · <Kbd>Ctrl+E</Kbd> then <Kbd>Enter</Kbd> adds back</span>
                {removed.map((l) => (
                  <button type="button" className="chip btn-chip" key={l.key} data-restore onKeyDown={chipKeys} onClick={() => restoreLine(l.key)}><Plus size={12} /> {l.name}</button>
                ))}
              </div>
            )}
          </div>
          <div className="calc total" style={{ gridColumn: "span 4" }}>
            <span><em>Freight {fmtMoney(amount)} − Expenses {fmtMoney(expTotal)} = Net</em></span>
            <b className="mono">{fmtMoney(net)}</b>
          </div>
        </div>
        <div className="form-f">
          <span className="hint"><Kbd>Enter</Kbd> next · <Kbd>Shift+Enter</Kbd> back · <Kbd>Ctrl+↓</Kbd> recent trips</span>
          <div className="row">
            <Btn onClick={() => { setF(blank(f.date)); setBad(""); focusFirst(); }}>Clear <Kbd>Esc</Kbd></Btn>
            <Btn variant="primary" onClick={save}>{f.id ? "Update trip" : "Save trip"} <Kbd>Ctrl+S</Kbd></Btn>
          </div>
        </div>
      </form>

      <div className="sec-h">Recent trips <span className="hint">↑↓ select · <Kbd>Enter</Kbd> edit · <Kbd>Del</Kbd> delete</span></div>
      <DataTable<TDisp>
        ref={table} rows={disp} maxH="max(220px, calc(100vh - 560px))" onOpen={(r) => edit(r.trip)} onDelete={(r) => setDel(r.trip)} onEscape={focusFirst}
        empty="No trips yet — the first one you save appears here"
        cols={[
          { key: "date", label: "Date", mono: true, width: "110px", render: (r) => (r.kind === "trip" ? isoToDisp(r.trip.date) : "") },
          { key: "truck", label: "Truck", mono: true, render: (r) => (r.kind === "trip" ? r.trip.truck : "") },
          { key: "party", label: "Party", render: (r) => (r.kind === "trip" ? r.trip.party : "") },
          { key: "from", label: "Unloading from", render: (r) => (r.kind === "trip" ? r.trip.unloading_from : "") },
          { key: "to", label: "Loading to", render: (r) => (r.kind === "trip" ? r.trip.loading_to : "") },
          { key: "weight", label: "Weight (t)", align: "right", mono: true, render: (r) => (r.kind === "trip" ? fmtQty(r.trip.weight) : "") },
          { key: "exp", label: "Expenses", render: (r) => (r.kind === "trip" ? <b>{r.label}</b> : <span className="muted" style={{ paddingLeft: 20 }}>{r.label}</span>) },
          { key: "amount", label: "Amount", align: "right", mono: true, render: (r) => (r.kind === "trip" ? <b>{fmtMoney(r.amount)}</b> : <span className="muted">{fmtMoney(r.amount)}</span>) },
        ]}
      />
      <GlobalDown onDown={() => table.current?.focus()} />
      {newParty.modal}
      {del && (
        <Confirm
          title="Delete trip?" body={`${isoToDisp(del.date)} · ${del.party} · ${del.truck}. It will also be removed from synced devices.`}
          onNo={() => setDel(null)} onYes={async () => { await removeTrip(del.id); setDel(null); toast("Trip deleted"); load(); }}
        />
      )}
    </>
  );
}

function GlobalDown({ onDown }: { onDown: () => void }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.ctrlKey && e.key === "ArrowDown") { e.preventDefault(); onDown(); } };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onDown]);
  return null;
}
export type { Account };
