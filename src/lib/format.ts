import { fallbackId } from "./db";
import { evalFormula, LEGACY } from "./formula";

export const uid = () => crypto.randomUUID?.() ?? fallbackId();
export const nowISO = () => new Date().toISOString();

const money = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 3 });
export const fmtMoney = (n: number) => money.format(n || 0);
export const fmtQty = (n: number) => qty.format(n || 0);
export const fmtDec = (n: number, d: number) =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n || 0);

/** "1,25,000.50" | "125000" -> number. Garbage -> 0. */
export const num = (s: string | number | null | undefined): number => {
  if (typeof s === "number") return isFinite(s) ? s : 0;
  const v = parseFloat(String(s ?? "").replace(/,/g, ""));
  return isFinite(v) ? v : 0;
};
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const pad = (n: number) => String(n).padStart(2, "0");
export const toISO = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => toISO(new Date());
export const isoToDisp = (iso: string) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : "");
export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISO(d);
};
export const monthStart = (iso = todayISO()) => `${iso.slice(0, 8)}01`;
export const monthEnd = (iso = todayISO()) => {
  const d = new Date(`${iso.slice(0, 8)}01T00:00:00`);
  d.setMonth(d.getMonth() + 1, 0);
  return toISO(d);
};
export const prevMonth = (iso = todayISO()) => {
  const d = new Date(`${iso.slice(0, 8)}01T00:00:00`);
  d.setMonth(d.getMonth() - 1);
  return toISO(d);
};
/** Indian financial year (Apr–Mar) containing `iso`. */
export const fyRange = (iso = todayISO()) => {
  const y = +iso.slice(0, 4);
  const start = +iso.slice(5, 7) >= 4 ? y : y - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31` };
};

/** Forgiving date entry: 5, 5/12, 05-12-26, 051226, 05122026, "t" for today. */
export function parseDateInput(raw: string, base = todayISO()): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (s === "t" || s === "today") return todayISO();
  let d: number, m: number, y: number;
  const by = +base.slice(0, 4), bm = +base.slice(5, 7);
  if (/^\d{1,2}$/.test(s)) {
    [d, m, y] = [+s, bm, by];
  } else if (/[-/. ]/.test(s)) {
    const p = s.split(/[-/. ]+/).filter(Boolean).map(Number);
    if (p.length < 2 || p.some(isNaN)) return null;
    d = p[0]; m = p[1]; y = p[2] ?? by;
  } else if (/^\d+$/.test(s) && [4, 6, 8].includes(s.length)) {
    d = +s.slice(0, 2); m = +s.slice(2, 4); y = s.length === 4 ? by : +s.slice(4);
  } else return null;
  if (y < 100) y += 2000;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return toISO(dt);
}

export type AmountMode = "rate" | "lump";
/** rate: freight is ₹ per tonne, amount = weight × freight. lump: freight is the trip total. */
export const tripAmount = (t: { weight: number; freight: number; formula?: string | null }, mode: AmountMode) => {
  try { return r2(evalFormula(t.formula || LEGACY[mode], t)); } catch { return 0; }
};
