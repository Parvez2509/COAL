import { openDb, Row, TABLES, TableName } from "./db";
import { emitWrite } from "./bus";
import { AmountMode, nowISO, r2, tripAmount, uid } from "./format";

// ---------- generic write helpers (every write marks the row dirty for sync) ----------
async function insert(table: TableName, values: Row): Promise<string> {
  const d = await openDb();
  const t = nowISO();
  const row: Row = { id: uid(), created_at: t, updated_at: t, deleted: 0, ...values };
  const cols = TABLES[table];
  await d.execute(
    `INSERT INTO ${table} (${cols.join(",")},dirty) VALUES (${cols.map(() => "?").join(",")},1)`,
    cols.map((c) => row[c] ?? null),
  );
  emitWrite();
  return row.id;
}
async function update(table: TableName, id: string, values: Row) {
  const d = await openDb();
  const keys = Object.keys(values);
  await d.execute(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(",")},updated_at=?,dirty=1 WHERE id=?`, [
    ...keys.map((k) => values[k]),
    nowISO(),
    id,
  ]);
  emitWrite();
}
export const remove = (table: TableName, id: string) => update(table, id, { deleted: 1 });

// ---------- settings ----------
export async function getMeta(key: string, def = ""): Promise<string> {
  const d = await openDb();
  const r = await d.select("SELECT value FROM meta WHERE key=?", [key]);
  return r.length ? (r[0].value as string) : def;
}
export async function setMeta(key: string, value: string) {
  const d = await openDb();
  await d.execute("INSERT INTO meta (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [key, value]);
}
export const getAmountMode = async () => (await getMeta("amount_mode", "rate")) as AmountMode;

// ---------- amount rules ----------
export type Rule = { id: string; name: string; formula: string; active: number; is_default: number };
export async function listRules(): Promise<Rule[]> {
  const d = await openDb();
  return (await d.select("SELECT id,name,formula,active,is_default FROM rules WHERE deleted=0 ORDER BY created_at,id")) as Rule[];
}
export const saveRule = (r: { id?: string; name: string; formula: string; active?: number }) => {
  const v = { name: r.name.trim(), formula: r.formula.trim().toLowerCase(), active: r.active ?? 1 };
  return r.id ? update("rules", r.id, v) : insert("rules", { ...v, is_default: 0 });
};
export async function setDefaultRule(id: string) {
  for (const r of await listRules()) {
    if (r.id === id) await update("rules", r.id, { is_default: 1, active: 1 });
    else if (r.is_default) await update("rules", r.id, { is_default: 0 });
  }
}

// ---------- masters ----------
export type Party = { id: string; name: string; address: string };
export type Truck = { id: string; number: string; driver: string };
export type Account = { id: string; name: string; opening: number };

export async function listParties(): Promise<Party[]> {
  const d = await openDb();
  return (await d.select(
    "SELECT id,name,COALESCE(address,'') AS address FROM parties WHERE deleted=0 ORDER BY name COLLATE NOCASE",
  )) as Party[];
}
export async function listTrucks(): Promise<Truck[]> {
  const d = await openDb();
  return (await d.select(
    "SELECT id,number,COALESCE(driver,'') AS driver FROM trucks WHERE deleted=0 ORDER BY number COLLATE NOCASE",
  )) as Truck[];
}
export async function listAccounts(): Promise<Account[]> {
  const d = await openDb();
  return (await d.select("SELECT id,name,opening FROM accounts WHERE deleted=0 ORDER BY name COLLATE NOCASE")) as Account[];
}

export type Head = { id: string; name: string };
export async function listHeads(): Promise<Head[]> {
  const d = await openDb();
  return (await d.select("SELECT id,name FROM expense_heads WHERE deleted=0 ORDER BY name COLLATE NOCASE")) as Head[];
}
export const saveHead = (h: { id?: string; name: string }) =>
  h.id ? update("expense_heads", h.id, { name: h.name.trim() }) : insert("expense_heads", { name: h.name.trim() });

export const saveParty = (p: { id?: string; name: string; address: string }) =>
  p.id ? update("parties", p.id, { name: p.name.trim(), address: p.address.trim() }) : insert("parties", { name: p.name.trim(), address: p.address.trim() });
export const saveTruck = (t: { id?: string; number: string; driver: string }) => {
  const v = { number: t.number.trim().toUpperCase(), driver: t.driver.trim() };
  return t.id ? update("trucks", t.id, v) : insert("trucks", v);
};
export const saveAccount = (a: { id?: string; name: string; opening: number }) =>
  a.id ? update("accounts", a.id, { name: a.name.trim(), opening: a.opening }) : insert("accounts", { name: a.name.trim(), opening: a.opening });

/** Resolve a typed/selected party to an id, creating it (and refreshing its address) if needed. */
export async function ensureParty(name: string, address: string, id?: string): Promise<string> {
  const list = await listParties();
  const hit = (id && list.find((p) => p.id === id)) || list.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
  if (hit) {
    if (address.trim() && address.trim() !== hit.address) await update("parties", hit.id, { address: address.trim() });
    return hit.id;
  }
  return insert("parties", { name: name.trim(), address: address.trim() });
}
export async function ensureTruck(number: string, driver: string, id?: string): Promise<string> {
  const n = number.trim().toUpperCase();
  const list = await listTrucks();
  const hit = (id && list.find((t) => t.id === id)) || list.find((t) => t.number === n);
  if (hit) {
    if (driver.trim() && driver.trim() !== hit.driver) await update("trucks", hit.id, { driver: driver.trim() });
    return hit.id;
  }
  return insert("trucks", { number: n, driver: driver.trim() });
}

// ---------- trips ----------
export type Trip = {
  id: string; date: string; party_id: string; truck_id: string; party: string; address: string; truck: string;
  driver: string; weight: number; freight: number; extra_expense: number; loading_to: string; unloading_from: string; formula: string;
};
const TRIP_SQL = `SELECT t.id,t.date,t.party_id,t.truck_id,COALESCE(p.name,'') AS party,COALESCE(p.address,'') AS address,
  COALESCE(k.number,'') AS truck,COALESCE(t.driver,'') AS driver,t.weight,t.freight,t.extra_expense,
  COALESCE(t.loading_to,'') AS loading_to,COALESCE(t.unloading_from,'') AS unloading_from,COALESCE(t.formula,'') AS formula
  FROM trips t LEFT JOIN parties p ON p.id=t.party_id LEFT JOIN trucks k ON k.id=t.truck_id WHERE t.deleted=0`;

export async function recentTrips(limit = 50): Promise<Trip[]> {
  const d = await openDb();
  return (await d.select(`${TRIP_SQL} ORDER BY t.date DESC,t.created_at DESC LIMIT ?`, [limit])) as Trip[];
}
export async function tripsBetween(from: string, to: string, truckId?: string): Promise<Trip[]> {
  const d = await openDb();
  return (await d.select(
    `${TRIP_SQL} AND t.date BETWEEN ? AND ? ${truckId ? "AND t.truck_id=?" : ""} ORDER BY t.date,t.created_at`,
    truckId ? [from, to, truckId] : [from, to],
  )) as Trip[];
}
export type ExpenseLine = { head_id: string; amount: number };
export type TripInput = {
  id?: string; date: string; party_id: string; truck_id: string; driver: string; weight: number; freight: number;
  loading_to: string; unloading_from: string; formula: string; expenses: ExpenseLine[];
};
export type TripExpense = { id: string; head_id: string; head: string; amount: number };
export async function listTripExpenses(tripId: string): Promise<TripExpense[]> {
  const d = await openDb();
  return (await d.select(
    `SELECT te.id,COALESCE(te.head_id,'') AS head_id,COALESCE(h.name,'') AS head,te.amount
     FROM trip_expenses te LEFT JOIN expense_heads h ON h.id=te.head_id
     WHERE te.deleted=0 AND te.trip_id=? ORDER BY te.created_at,te.rowid`, [tripId])) as TripExpense[];
}
/** Saves the trip and replaces its expense lines (the trip's extra_expense is the sum of its lines). */
export async function saveTrip(t: TripInput) {
  const { id, expenses, ...rest } = t;
  const v = {
    ...rest, driver: rest.driver.trim(), loading_to: rest.loading_to.trim(), unloading_from: rest.unloading_from.trim(),
    extra_expense: r2(expenses.reduce((n, e) => n + e.amount, 0)),
  };
  let tripId = id as string;
  if (id) await update("trips", id, v); else tripId = await insert("trips", v);
  const d = await openDb();
  const old = await d.select("SELECT id FROM trip_expenses WHERE trip_id=? AND deleted=0 ORDER BY created_at,rowid", [tripId]);
  for (let i = 0; i < expenses.length; i++) {
    const e = { head_id: expenses[i].head_id, amount: expenses[i].amount };
    if (old[i]) await update("trip_expenses", old[i].id as string, e); else await insert("trip_expenses", { trip_id: tripId, ...e });
  }
  for (const o of old.slice(expenses.length)) await remove("trip_expenses", o.id as string);
}
export async function removeTrip(id: string) {
  await remove("trips", id);
  const d = await openDb();
  for (const o of await d.select("SELECT id FROM trip_expenses WHERE trip_id=? AND deleted=0", [id])) await remove("trip_expenses", o.id as string);
}

export type ExpenseLineRow = { id: string; date: string; head: string; party: string; truck: string; amount: number };
export async function expenseLinesBetween(from: string, to: string): Promise<ExpenseLineRow[]> {
  const d = await openDb();
  return (await d.select(
    `SELECT te.id,t.date,COALESCE(h.name,'(no head)') AS head,COALESCE(p.name,'') AS party,COALESCE(k.number,'') AS truck,te.amount
     FROM trip_expenses te JOIN trips t ON t.id=te.trip_id AND t.deleted=0
     LEFT JOIN expense_heads h ON h.id=te.head_id LEFT JOIN parties p ON p.id=t.party_id LEFT JOIN trucks k ON k.id=t.truck_id
     WHERE te.deleted=0 AND t.date BETWEEN ? AND ? ORDER BY t.date,te.created_at`, [from, to])) as ExpenseLineRow[];
}

// ---------- vouchers (payment / receipt) ----------
export type Voucher = {
  id: string; date: string; kind: "receipt" | "payment"; party_id: string; account_id: string; truck_id: string;
  party: string; account: string; truck: string; amount: number; narration: string;
};
const VCH_SQL = `SELECT v.id,v.date,v.kind,COALESCE(v.party_id,'') AS party_id,COALESCE(v.account_id,'') AS account_id,
  COALESCE(v.truck_id,'') AS truck_id,COALESCE(p.name,'') AS party,COALESCE(a.name,'') AS account,
  COALESCE(k.number,'') AS truck,v.amount,COALESCE(v.narration,'') AS narration
  FROM vouchers v LEFT JOIN parties p ON p.id=v.party_id LEFT JOIN accounts a ON a.id=v.account_id
  LEFT JOIN trucks k ON k.id=v.truck_id WHERE v.deleted=0`;

export async function recentVouchers(limit = 50): Promise<Voucher[]> {
  const d = await openDb();
  return (await d.select(`${VCH_SQL} ORDER BY v.date DESC,v.created_at DESC LIMIT ?`, [limit])) as Voucher[];
}
export async function vouchersBetween(from: string, to: string, accountId?: string, kind?: string): Promise<Voucher[]> {
  const d = await openDb();
  const p: any[] = [from, to];
  let w = "";
  if (accountId) { w += " AND v.account_id=?"; p.push(accountId); }
  if (kind) { w += " AND v.kind=?"; p.push(kind); }
  return (await d.select(`${VCH_SQL} AND v.date BETWEEN ? AND ? ${w} ORDER BY v.date,v.created_at`, p)) as Voucher[];
}
export type VoucherInput = {
  id?: string; date: string; kind: "receipt" | "payment"; party_id: string; account_id: string; truck_id: string | null;
  amount: number; narration: string;
};
export async function saveVoucher(v: VoucherInput) {
  const { id, ...rest } = v;
  rest.narration = rest.narration.trim();
  if (id) await update("vouchers", id, rest);
  else await insert("vouchers", rest);
}

// ---------- reports ----------
/** Account balance just before `from` (opening + receipts − payments). */
export async function accountBefore(accountId: string, from: string): Promise<number> {
  const d = await openDb();
  const [a] = await d.select("SELECT opening FROM accounts WHERE id=?", [accountId]);
  const [s] = await d.select(
    `SELECT COALESCE(SUM(CASE WHEN kind='receipt' THEN amount ELSE -amount END),0) AS net
     FROM vouchers WHERE deleted=0 AND account_id=? AND date<?`,
    [accountId, from],
  );
  return r2(((a?.opening as number) ?? 0) + (s.net as number));
}

export type RegisterRow = { id: string; name: string; address: string; trips: number; billed: number; received: number; paid: number; balance: number };
/** balance > 0 ⇒ party owes us (Dr). billed + paid − received. */
export async function partyRegister(asOn: string, mode: AmountMode): Promise<RegisterRow[]> {
  const d = await openDb();
  const parties = await listParties();
  const trips = await d.select("SELECT party_id,weight,freight,formula FROM trips WHERE deleted=0 AND date<=?", [asOn]);
  const vch = await d.select("SELECT party_id,kind,amount FROM vouchers WHERE deleted=0 AND date<=?", [asOn]);
  const m = new Map<string, RegisterRow>(
    parties.map((p) => [p.id, { id: p.id, name: p.name, address: p.address, trips: 0, billed: 0, received: 0, paid: 0, balance: 0 }]),
  );
  for (const t of trips) {
    const r = m.get(t.party_id as string);
    if (r) { r.trips++; r.billed += tripAmount(t as any, mode); }
  }
  for (const v of vch) {
    const r = m.get(v.party_id as string);
    if (r) { if (v.kind === "receipt") r.received += v.amount as number; else r.paid += v.amount as number; }
  }
  return [...m.values()].map((r) => ({ ...r, billed: r2(r.billed), received: r2(r.received), paid: r2(r.paid), balance: r2(r.billed + r.paid - r.received) }));
}

export type LedgerLine = { date: string; ref: string; detail: string; debit: number; credit: number; balance: number };
export async function partyStatement(partyId: string, asOn: string, mode: AmountMode): Promise<LedgerLine[]> {
  const d = await openDb();
  const trips = (await d.select(`${TRIP_SQL} AND t.party_id=? AND t.date<=?`, [partyId, asOn])) as Trip[];
  const vch = (await d.select(`${VCH_SQL} AND v.party_id=? AND v.date<=?`, [partyId, asOn])) as Voucher[];
  const lines = [
    ...trips.map((t) => ({ date: t.date, ref: "Trip", detail: [t.truck, t.weight ? `${t.weight} t` : ""].filter(Boolean).join(" · "), debit: tripAmount(t, mode), credit: 0 })),
    ...vch.map((v) => ({
      date: v.date, ref: v.kind === "receipt" ? "Receipt" : "Payment",
      detail: [v.account, v.truck, v.narration].filter(Boolean).join(" · "),
      debit: v.kind === "payment" ? v.amount : 0, credit: v.kind === "receipt" ? v.amount : 0,
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  let bal = 0;
  return lines.map((l) => ({ ...l, balance: (bal = r2(bal + l.debit - l.credit)) }));
}
