// Master upload from CSV or .xlsx. No extra libraries: .xlsx is a zip of XML files.
import { listAccounts, listHeads, listParties, listTrucks, saveAccount, saveHead, saveParty, saveTruck } from "./repo";
import { num, r2 } from "./format";

export type Kind = "parties" | "trucks" | "accounts" | "heads";
/** First column is required and identifies the record; the second is optional. */
export const COLUMNS: Record<Kind, string[]> = {
  parties: ["Party name", "Address (optional)"],
  trucks: ["Truck number", "Default driver (optional)"],
  accounts: ["Account name", "Opening balance (optional)"],
  heads: ["Expense head"],
};
const ALIASES: Record<Kind, string[][]> = {
  parties: [["partyname", "party", "name"], ["address"]],
  trucks: [["trucknumber", "truckno", "truck", "number"], ["defaultdriver", "driver", "drivername"]],
  accounts: [["accountname", "account", "name"], ["openingbalance", "opening", "balance"]],
  heads: [["expensehead", "head", "expense", "name"]],
};

function parseCsv(text: string): string[][] {
  const s = text.replace(/^\ufeff/, "");
  const first = s.split(/\r?\n/, 1)[0];
  const sep = first.includes("\t") ? "\t" : !first.includes(",") && first.includes(";") ? ";" : ",";
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows[rows.length - 1].push(cell); cell = ""; }
    else if (c === "\n") { rows[rows.length - 1].push(cell); rows.push([]); cell = ""; }
    else if (c !== "\r") cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}

async function readXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const v = new DataView(buf), bytes = new Uint8Array(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a valid .xlsx file");
  const files = new Map<string, { method: number; size: number; at: number }>();
  for (let i = 0, p = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const len = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + len));
    files.set(name, { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
    p += 46 + len + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  const xml = async (name: string) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    let data = new Blob([bytes.subarray(start, start + f.size)]).stream();
    if (f.method === 8) data = data.pipeThrough(new DecompressionStream("deflate-raw"));
    return new DOMParser().parseFromString(await new Response(data).text(), "application/xml");
  };
  const all = (el: Document | Element, tag: string) => [...el.getElementsByTagNameNS("*", tag)];
  const sst = await xml("xl/sharedStrings.xml");
  const shared = sst ? all(sst, "si").map((si) => all(si, "t").map((t) => t.textContent).join("")) : [];
  const sheet = await xml("xl/worksheets/sheet1.xml");
  if (!sheet) throw new Error("No sheet found in the file");
  return all(sheet, "row").map((row) => {
    const out: string[] = [];
    for (const c of all(row, "c")) {
      const col = [...(c.getAttribute("r") ?? "A").replace(/\d/g, "")].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const type = c.getAttribute("t");
      const val = all(c, "v")[0]?.textContent ?? "";
      out[col] = type === "s" ? shared[+val] : type === "inlineStr" ? all(c, "t").map((t) => t.textContent).join("") : val;
    }
    return Array.from(out, (x) => x ?? "");
  });
}

const existing = async (kind: Kind): Promise<{ id: string; key: string; extra: string }[]> =>
  kind === "parties" ? (await listParties()).map((p) => ({ id: p.id, key: p.name, extra: p.address }))
  : kind === "trucks" ? (await listTrucks()).map((t) => ({ id: t.id, key: t.number, extra: t.driver }))
  : kind === "accounts" ? (await listAccounts()).map((a) => ({ id: a.id, key: a.name, extra: String(a.opening) }))
  : (await listHeads()).map((h) => ({ id: h.id, key: h.name, extra: "" }));

export type Change = { id?: string; key: string; extra: string };
export type Plan = { kind: Kind; changes: Change[]; unchanged: number; skipped: string[] };

/** Reads the file and works out what would change. Nothing is written. */
export async function planImport(kind: Kind, file: File): Promise<Plan> {
  if (/\.xls$/i.test(file.name)) throw new Error("Old .xls format: save it as .xlsx or CSV");
  const rows = /\.xlsx$/i.test(file.name) ? await readXlsx(await file.arrayBuffer()) : parseCsv(await file.text());
  const head = (rows[0] ?? []).map((h) => h.replace(/\(.*?\)/g, "").toLowerCase().replace(/[^a-z]/g, ""));
  const [k, x] = ALIASES[kind].map((names) => head.findIndex((h) => names.includes(h)));
  if (k < 0) throw new Error(`Column “${COLUMNS[kind][0]}” not found. Use the template.`);

  const norm = (s: string) => s.trim().toLowerCase();
  const old = new Map((await existing(kind)).map((r) => [norm(r.key), r]));
  const next = new Map<string, Change>();
  const skipped: string[] = [];
  let unchanged = 0;
  rows.slice(1).forEach((r, i) => {
    if (r.every((c) => !c.trim())) return;
    const key = (r[k] ?? "").trim();
    let extra = (x >= 0 ? r[x] ?? "" : "").trim();
    if (!key) return skipped.push(`Row ${i + 2}: ${COLUMNS[kind][0]} is blank`);
    if (kind === "accounts" && extra) {
      const n = extra.replace(/[₹,\s]/g, "");
      if (!/^-?\d*\.?\d+$/.test(n)) return skipped.push(`Row ${i + 2}: opening balance is not a number`);
      extra = String(r2(num(n)));
    }
    const was = old.get(norm(key)), seen = next.get(norm(key));
    const value = extra || seen?.extra || was?.extra || ""; // blank keeps what is already there
    if (was && value === was.extra) unchanged++;
    else next.set(norm(key), { id: was?.id, key: was?.key ?? key, extra: value });
  });
  return { kind, changes: [...next.values()], unchanged, skipped };
}

export async function applyImport({ kind, changes }: Plan) {
  for (const { id, key, extra } of changes) {
    if (kind === "parties") await saveParty({ id, name: key, address: extra });
    else if (kind === "trucks") await saveTruck({ id, number: key, driver: extra });
    else if (kind === "accounts") await saveAccount({ id, name: key, opening: num(extra) });
    else await saveHead({ id, name: key });
  }
}
