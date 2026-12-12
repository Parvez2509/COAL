# Haul — truck freight, payments & party ledger

Tauri 2 + React + SQLite (local-first) with delta push/pull to Supabase.
Built from `CLIENT_REQUIREMENT_TRUCK.xlsx` (2 forms, 4 reports).

## Run
```bash
npm install
npm run tauri dev      # desktop app (needs Rust + platform deps: https://tauri.app/start/prerequisites/)
npm run dev            # UI only in a browser (sql.js fallback, data in localStorage)
npm run tauri build    # installer
```

## Supabase setup (once)
1. **SQL Editor** → run `supabase/schema.sql` (tables, delta triggers, deny-all security, private `snapshots` bucket).
2. **Edge Functions** → create function `haul-sync`, paste `supabase/functions/haul-sync/index.ts`,
   turn **Verify JWT OFF**, deploy. (CLI alternative: `supabase functions deploy haul-sync --no-verify-jwt`)
3. **Edge Functions → Secrets** → add `DEVICE_SECRET` = a long random string (e.g. 40+ characters).
4. In Haul → **Sync**: paste the function URL (`https://<ref>.supabase.co/functions/v1/haul-sync`) and the same secret → *Save & test*.

No Supabase login, JWT or refresh token is involved. The tables are unreachable without the function
(row-level security with no policies); the service key never leaves Supabase.
Lost or stolen PC? Change `DEVICE_SECRET` in Supabase — the old copy of the app stops working.

## How backup works (single device)
- Every save marks rows `dirty`; ~5 s later they push automatically. Also on app start, every minute while anything is waiting,
  and instantly when the internet returns. Failures retry after 30 s → 1 m → 2 m → 5 m. Entry is never blocked.
- Sidebar badge: Backed up / Syncing / n waiting / Offline / Sync error / **Backup overdue** (unsynced > 24 h) / Snapshot overdue (> 48 h).
- A snapshot (all rows as one JSON file) is taken daily after a successful push; the newest 30 are kept.
- **Restore a snapshot:** Sync → select it → Enter. Current state is snapshotted first, so a restore can itself be undone.
- **New PC / disaster:** install Haul, enter URL + secret, press **Pull** (rows) — or restore the latest snapshot.
- Delta pull uses a `(server_ts, id)` cursor per table. Deletes are soft deletes. One device ⇒ no conflict handling.

## Keys
Alt 1–8 pages · Alt T theme & colours · Ctrl K command bar · Ctrl / all shortcuts · Enter/Shift+Enter next/prev field ·
Ctrl S save · Esc clear · Ctrl ↓ to recent list · ↑↓ Enter Del in lists · T in dates · R/P receipt/payment ·
N new master · Ctrl E export CSV · Ctrl P print · U/D/N (push/pull/snapshot) on Sync.

## Updating an existing install
When a release adds tables (e.g. expense heads): re-run `supabase/schema.sql`, **redeploy the `haul-sync` function** (its table allow-list changed), then replace `src` and `supabase`. Local data migrates on first launch.

## Theme
Alt T (or Theme in the sidebar): Light/Dark, a palette for the **main screen**, a palette for the **side panel**, and
**Apply to both** (B) in either section. 8 palettes: Forest, Ocean, Indigo, Plum, Rose, Sand, Graphite, Midnight. Saved locally and applied instantly.

## Interpretations of the Excel (confirm with the client)
- Name/Address = party; parties and trucks auto-create. Truck number is placed before Driver so driver autofills.
- Amount = Weight × Freight (Masters → Rules switches to Amount = Freight). Sheet left this blank.
- Receipt: party → account. Payment: account → party (drives Receiver/Payer in Treasury report).
- Every expense head in Masters → Expense heads is shown on the trip form. Alt+E goes to the expenses, ↑↓ moves by row, and − (or Ctrl+Backspace) removes that item from the trip; Ctrl+E goes to the removed items (←→, Enter adds back). Blank or zero amounts are not saved. The trip's extra expense is the sum of its lines.
- Expense report = trip expense lines (Detail or By head) + all Payments. Sheet gave no source.
- Party register: Dr = billed + paid out − received.
- Not built: anything beyond the sheet (invoices/LR numbers, GST, users/roles).
