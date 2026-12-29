// Haul sync gateway (Supabase Edge Function).
// The desktop app sends ONE header, x-device-secret. No Supabase login, no JWT, no refresh.
// Deploy with "Verify JWT" OFF (dashboard toggle, or: supabase functions deploy haul-sync --no-verify-jwt)
// and set the secret:  DEVICE_SECRET = <long random string>
import { createClient } from "npm:@supabase/supabase-js@2";

const COLS: Record<string, string[]> = {
  rules: ["id", "name", "formula", "active", "is_default", "created_at", "updated_at", "deleted"],
  parties: ["id", "name", "address", "opening", "created_at", "updated_at", "deleted"],
  trucks: ["id", "number", "driver", "created_at", "updated_at", "deleted"],
  accounts: ["id", "name", "opening", "created_at", "updated_at", "deleted"],
  expense_heads: ["id", "name", "billable", "created_at", "updated_at", "deleted"],
  trip_expenses: ["id", "trip_id", "head_id", "amount", "created_at", "updated_at", "deleted"],
  trips: ["id", "date", "party_id", "truck_id", "driver", "weight", "freight", "extra_expense", "loading_to", "unloading_from", "formula", "created_at", "updated_at", "deleted"],
  vouchers: ["id", "date", "kind", "party_id", "account_id", "truck_id", "amount", "narration", "created_at", "updated_at", "deleted"],
};
const BUCKET = "snapshots";
const KEEP = 30;
const NAME_RE = /^haul-\d{4}-\d{2}-\d{2}T\d{4}\.json$/;
const TS_RE = /^[0-9T:.+\-Z]+$/;
const UUID_RE = /^[0-9a-fA-F-]{36}$/;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-device-secret, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const secret = Deno.env.get("DEVICE_SECRET") ?? "";
  const given = req.headers.get("x-device-secret") ?? "";
  if (!secret || !safeEqual(secret, given)) return json({ error: "Invalid device secret" }, 401);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400); }

  try {
    switch (body.action) {
      case "ping": {
        const { error } = await sb.from("parties").select("id").limit(1);
        if (error) throw error;
        return json({ ok: true });
      }
      case "push": {
        const cols = COLS[body.table];
        if (!cols) return json({ error: "Unknown table" }, 400);
        if (!Array.isArray(body.rows) || body.rows.length > 500) return json({ error: "rows must be an array (max 500)" }, 400);
        const rows = body.rows.map((r: Record<string, unknown>) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
        if (!rows.length) return json({ ok: true, n: 0 });
        const { error } = await sb.from(body.table).upsert(rows, { onConflict: "id" });
        if (error) throw error;
        return json({ ok: true, n: rows.length });
      }
      case "pull": {
        if (!COLS[body.table]) return json({ error: "Unknown table" }, 400);
        const limit = Math.min(Math.max(+body.limit || 500, 1), 1000);
        let q = sb.from(body.table).select("*").order("server_ts", { ascending: true }).order("id", { ascending: true }).limit(limit);
        if (body.cursor) {
          const [ts, id] = String(body.cursor).split("|");
          if (!TS_RE.test(ts) || !UUID_RE.test(id)) return json({ error: "Bad cursor" }, 400);
          q = q.or(`server_ts.gt.${ts},and(server_ts.eq.${ts},id.gt.${id})`);
        }
        const { data, error } = await q;
        if (error) throw error;
        return json({ rows: data });
      }
      case "snapshot_put": {
        if (!NAME_RE.test(body.name ?? "") || typeof body.content !== "string") return json({ error: "Bad snapshot" }, 400);
        const up = await sb.storage.from(BUCKET).upload(body.name, new Blob([body.content], { type: "application/json" }), {
          upsert: true, contentType: "application/json",
        });
        if (up.error) throw up.error;
        const ls = await sb.storage.from(BUCKET).list("", { limit: 1000, sortBy: { column: "name", order: "desc" } });
        if (ls.error) throw ls.error;
        const old = (ls.data ?? []).map((f) => f.name).filter((n) => NAME_RE.test(n)).slice(KEEP);
        if (old.length) await sb.storage.from(BUCKET).remove(old);
        return json({ ok: true, pruned: old.length });
      }
      case "snapshot_list": {
        const ls = await sb.storage.from(BUCKET).list("", { limit: 1000, sortBy: { column: "name", order: "desc" } });
        if (ls.error) throw ls.error;
        const files = (ls.data ?? []).filter((f) => NAME_RE.test(f.name))
          .map((f) => ({ name: f.name, created_at: f.created_at, size: (f.metadata as any)?.size ?? 0 }));
        return json({ files });
      }
      case "snapshot_get": {
        if (!NAME_RE.test(body.name ?? "")) return json({ error: "Bad name" }, 400);
        const dl = await sb.storage.from(BUCKET).download(body.name);
        if (dl.error) throw dl.error;
        return json({ content: await dl.data.text() });
      }
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: (e as { message?: string })?.message ?? String(e) }, 500);
  }
});
