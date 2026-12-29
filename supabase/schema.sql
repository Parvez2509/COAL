-- Haul · Supabase schema  (run once in Supabase → SQL Editor; safe to re-run)
-- Delta sync contract:
--   updated_at : set by the app on every local edit (last-write-wins)
--   server_ts  : set by Postgres on every write; the app pulls rows where
--                (server_ts, id) is greater than its stored cursor
--   deleted    : soft delete, so deletions travel as normal updates

create table if not exists public.parties (
  id          uuid primary key,
  name        text not null,
  address     text,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.trucks (
  id          uuid primary key,
  number      text not null,
  driver      text,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.accounts (
  id          uuid primary key,
  name        text not null,
  opening     numeric(14,2) not null default 0,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.expense_heads (
  id          uuid primary key,
  name        text not null,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.trips (
  id             uuid primary key,
  date           date not null,
  party_id       uuid,
  truck_id       uuid,
  driver         text,
  weight         numeric(12,3) not null default 0,
  freight        numeric(14,2) not null default 0,
  extra_expense  numeric(14,2) not null default 0,
  loading_to     text,
  unloading_from text,
  created_at     timestamptz,
  updated_at     timestamptz not null,
  deleted        boolean not null default false,
  server_ts      timestamptz not null default clock_timestamp()
);

create table if not exists public.trip_expenses (
  id          uuid primary key,
  trip_id     uuid not null,
  head_id     uuid,
  amount      numeric(14,2) not null default 0,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.vouchers (
  id          uuid primary key,
  date        date not null,
  kind        text not null check (kind in ('receipt','payment')),
  party_id    uuid,
  account_id  uuid,
  truck_id    uuid,
  amount      numeric(14,2) not null default 0,
  narration   text,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);

create table if not exists public.rules (
  id          uuid primary key,
  name        text not null,
  formula     text not null,
  active      smallint not null default 1,
  is_default  smallint not null default 0,
  created_at  timestamptz,
  updated_at  timestamptz not null,
  deleted     boolean not null default false,
  server_ts   timestamptz not null default clock_timestamp()
);
alter table public.trips add column if not exists formula text;
alter table public.parties add column if not exists opening numeric default 0;
alter table public.expense_heads add column if not exists billable smallint default 0;

create or replace function public.haul_touch_server_ts()
returns trigger language plpgsql as $$
begin
  new.server_ts := clock_timestamp();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['rules','parties','trucks','accounts','expense_heads','trips','trip_expenses','vouchers'] loop
    execute format('drop trigger if exists haul_touch on public.%I', t);
    execute format('create trigger haul_touch before insert or update on public.%I
                    for each row execute function public.haul_touch_server_ts()', t);
    execute format('create index if not exists %I on public.%I (server_ts, id)', t || '_delta_idx', t);
    -- Deny-all: RLS on, NO policies. Only the haul-sync Edge Function (service role) can touch these.
    execute format('drop policy if exists haul_all on public.%I', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Private bucket for daily snapshots (no policies = service role only)
insert into storage.buckets (id, name, public)
values ('snapshots', 'snapshots', false)
on conflict (id) do nothing;
