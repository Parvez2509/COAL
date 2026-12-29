// SQLite access. Inside Tauri it goes through tauri-plugin-sql (a real file in
// the app data dir). In a plain browser (npm run dev) it falls back to sql.js
// persisted in localStorage so the UI can be developed without Rust.

export type Row = Record<string, any>;
export interface Db {
  select(sql: string, params?: any[]): Promise<Row[]>;
  execute(sql: string, params?: any[]): Promise<void>;
}

export const isTauri = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Synced columns per table (the local-only `dirty` flag is added separately). */
export const TABLES = {
  rules: ["id", "name", "formula", "active", "is_default", "created_at", "updated_at", "deleted"],
  parties: ["id", "name", "address", "opening", "created_at", "updated_at", "deleted"],
  trucks: ["id", "number", "driver", "created_at", "updated_at", "deleted"],
  accounts: ["id", "name", "opening", "created_at", "updated_at", "deleted"],
  expense_heads: ["id", "name", "billable", "created_at", "updated_at", "deleted"],
  trips: [
    "id", "date", "party_id", "truck_id", "driver", "weight", "freight",
    "extra_expense", "loading_to", "unloading_from", "formula", "created_at", "updated_at", "deleted",
  ],
  trip_expenses: ["id", "trip_id", "head_id", "amount", "created_at", "updated_at", "deleted"],
  vouchers: [
    "id", "date", "kind", "party_id", "account_id", "truck_id", "amount",
    "narration", "created_at", "updated_at", "deleted",
  ],
} as const;
export type TableName = keyof typeof TABLES;
/** Parents first, so a pull/push never references a row that is not there yet. */
export const TABLE_ORDER: TableName[] = ["rules", "parties", "trucks", "accounts", "expense_heads", "trips", "trip_expenses", "vouchers"];

const common = "created_at TEXT, updated_at TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, dirty INTEGER NOT NULL DEFAULT 1";
const DDL = [
  `CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, name TEXT NOT NULL, formula TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, is_default INTEGER NOT NULL DEFAULT 0, ${common})`,
  `CREATE TABLE IF NOT EXISTS parties (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT, ${common})`,
  `CREATE TABLE IF NOT EXISTS trucks (id TEXT PRIMARY KEY, number TEXT NOT NULL, driver TEXT, ${common})`,
  `CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL, opening REAL NOT NULL DEFAULT 0, ${common})`,
  `CREATE TABLE IF NOT EXISTS trips (id TEXT PRIMARY KEY, date TEXT NOT NULL, party_id TEXT, truck_id TEXT, driver TEXT,
     weight REAL NOT NULL DEFAULT 0, freight REAL NOT NULL DEFAULT 0, extra_expense REAL NOT NULL DEFAULT 0,
     loading_to TEXT, unloading_from TEXT, ${common})`,
  `CREATE TABLE IF NOT EXISTS vouchers (id TEXT PRIMARY KEY, date TEXT NOT NULL, kind TEXT NOT NULL, party_id TEXT,
     account_id TEXT, truck_id TEXT, amount REAL NOT NULL DEFAULT 0, narration TEXT, ${common})`,
  `CREATE TABLE IF NOT EXISTS expense_heads (id TEXT PRIMARY KEY, name TEXT NOT NULL, ${common})`,
  `CREATE TABLE IF NOT EXISTS trip_expenses (id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, head_id TEXT, amount REAL NOT NULL DEFAULT 0, ${common})`,
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE INDEX IF NOT EXISTS idx_trip_exp_trip ON trip_expenses(trip_id)`,
  `CREATE INDEX IF NOT EXISTS idx_trips_date ON trips(date)`,
  `CREATE INDEX IF NOT EXISTS idx_vouchers_date ON vouchers(date)`,
  `CREATE INDEX IF NOT EXISTS idx_trips_dirty ON trips(dirty)`,
  `CREATE INDEX IF NOT EXISTS idx_vouchers_dirty ON vouchers(dirty)`,
];

/** INSERT … ON CONFLICT(id) DO UPDATE for a synced table; `dirty` is the flag value to store. */
export const upsertSql = (t: TableName, dirty: 0 | 1) => {
  const cols = TABLES[t];
  return `INSERT INTO ${t} (${cols.join(",")},dirty) VALUES (${cols.map(() => "?").join(",")},${dirty})
    ON CONFLICT(id) DO UPDATE SET ${cols.filter((x) => x !== "id").map((x) => `${x}=excluded.${x}`).join(",")},dirty=${dirty}`;
};

let ready: Promise<Db> | null = null;
export function openDb(): Promise<Db> {
  if (!ready) ready = init();
  return ready;
}

async function init(): Promise<Db> {
  let db: Db;
  if (isTauri()) {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    const conn = await Database.load("sqlite:haul.db");
    db = {
      select: (s, p) => conn.select<Row[]>(s, p ?? []),
      execute: async (s, p) => {
        await conn.execute(s, p ?? []);
      },
    };
  } else {
    db = await browserDb();
  }
  for (const stmt of DDL) await db.execute(stmt);
  // Fixed id so a re-created default is never duplicated; real timestamps so it does not look like an old unsynced change.
  const epoch = new Date().toISOString();
  const [{ n }] = await db.select("SELECT COUNT(*) AS n FROM accounts");
  if (!n) {
    await db.execute(
      "INSERT OR IGNORE INTO accounts (id,name,opening,created_at,updated_at,deleted,dirty) VALUES (?,?,?,?,?,0,1)",
      ["00000000-0000-4000-8000-000000000001", "Cash", 0, epoch, epoch],
    );
  }
  await migrateExpenses(db);
  await migrateRules(db);
  await migrateCols(db);
  return db;
}

/** One-time: the old single "Extra expense" amount per trip becomes one line under an "Extra expense" head. */
async function migrateExpenses(db: Db) {
  const done = await db.select("SELECT value FROM meta WHERE key='exp_migrated'");
  if (done.length) return;
  const trips = await db.select("SELECT id,extra_expense FROM trips WHERE deleted=0 AND extra_expense>0");
  if (trips.length) {
    const t = new Date().toISOString();
    const head = crypto.randomUUID?.() ?? fallbackId();
    await db.execute("INSERT INTO expense_heads (id,name,created_at,updated_at,deleted,dirty) VALUES (?,?,?,?,0,1)", [head, "Extra expense", t, t]);
    for (const r of trips) {
      await db.execute(
        "INSERT INTO trip_expenses (id,trip_id,head_id,amount,created_at,updated_at,deleted,dirty) VALUES (?,?,?,?,?,?,0,1)",
        [crypto.randomUUID?.() ?? fallbackId(), r.id, head, r.extra_expense, t, t],
      );
    }
  }
  await db.execute("INSERT INTO meta (key,value) VALUES ('exp_migrated','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
}

/** Adds the two built-in rules and stamps existing trips with the formula they were using. */
/** Party opening balance (+Dr / −Cr) and "billable to party" flag on expense heads. */
async function migrateCols(db: Db) {
  const add = async (t: string, c: string, ddl: string) => {
    if (!(await db.select(`PRAGMA table_info(${t})`)).some((x) => x.name === c)) await db.execute(`ALTER TABLE ${t} ADD COLUMN ${c} ${ddl}`);
  };
  await add("parties", "opening", "REAL DEFAULT 0");
  await add("expense_heads", "billable", "INTEGER DEFAULT 0");
}

async function migrateRules(db: Db) {
  const cols = await db.select("PRAGMA table_info(trips)");
  if (!cols.some((c) => c.name === "formula")) await db.execute("ALTER TABLE trips ADD COLUMN formula TEXT");
  if ((await db.select("SELECT value FROM meta WHERE key='rules_migrated'")).length) return;
  const [m] = await db.select("SELECT value FROM meta WHERE key='amount_mode'");
  const lump = m?.value === "lump";
  const [{ n }] = await db.select("SELECT COUNT(*) AS n FROM trips");
  const t = new Date().toISOString();
  // A fresh install keeps these clean, so they never overwrite the server's copies before a Pull.
  const dirty = n || m ? 1 : 0;
  const seed = [["00000000-0000-4000-8000-000000000011", "Per tonne", "weight * freight", lump ? 0 : 1],
    ["00000000-0000-4000-8000-000000000012", "Per trip", "freight", lump ? 1 : 0]];
  for (const [id, name, formula, def] of seed) {
    await db.execute("INSERT OR IGNORE INTO rules (id,name,formula,active,is_default,created_at,updated_at,deleted,dirty) VALUES (?,?,?,1,?,?,?,0,?)",
      [id, name, formula, def, t, t, dirty]);
  }
  await db.execute("UPDATE trips SET formula=?,updated_at=?,dirty=1 WHERE formula IS NULL", [lump ? "freight" : "weight * freight", t]);
  await db.execute("INSERT INTO meta (key,value) VALUES ('rules_migrated','1')");
}

export function fallbackId() {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

async function browserDb(): Promise<Db> {
  const initSqlJs = (await import("sql.js")).default;
  const wasmUrl = (await import("sql.js/dist/sql-wasm.wasm?url")).default;
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const saved = localStorage.getItem("haul.devdb");
  const d = new SQL.Database(saved ? Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)) : undefined);
  let timer: number | undefined;
  const persist = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      let s = "";
      d.export().forEach((b) => (s += String.fromCharCode(b)));
      localStorage.setItem("haul.devdb", btoa(s));
    }, 300);
  };
  return {
    async select(sql, params = []) {
      const st = d.prepare(sql);
      st.bind(params);
      const out: Row[] = [];
      while (st.step()) out.push(st.getAsObject());
      st.free();
      return out;
    },
    async execute(sql, params = []) {
      d.run(sql, params);
      persist();
    },
  };
}
