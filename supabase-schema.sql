-- Bovada Earns — Supabase schema
-- Run this in: Supabase Dashboard → SQL Editor → New query → Run
-- Project: avcuffedqhmwugulgwbs

-- Generic JSON document tables (flexible; matches app APP_DATA keys)

create table if not exists public.users (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.transactions (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.rentals (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.messages (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.support_messages (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.referrals (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.pending_withdrawals (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.pending_deposits (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.deposit_history (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.withdraw_history (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

create table if not exists public.products (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.vip_codes (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz default now()
);

create table if not exists public.vip_redemptions (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  phone text,
  updated_at timestamptz default now()
);

-- Indexes for common lookups
create index if not exists idx_users_phone on public.users (phone);
create index if not exists idx_transactions_phone on public.transactions (phone);
create index if not exists idx_rentals_phone on public.rentals (phone);

-- Enable Realtime (optional)
alter publication supabase_realtime add table public.users;
alter publication supabase_realtime add table public.transactions;

-- RLS: allow anon key full access for this app model (tighten later for production)
alter table public.users enable row level security;
alter table public.transactions enable row level security;
alter table public.rentals enable row level security;
alter table public.messages enable row level security;
alter table public.support_messages enable row level security;
alter table public.referrals enable row level security;
alter table public.pending_withdrawals enable row level security;
alter table public.pending_deposits enable row level security;
alter table public.deposit_history enable row level security;
alter table public.withdraw_history enable row level security;
alter table public.products enable row level security;
alter table public.vip_codes enable row level security;
alter table public.vip_redemptions enable row level security;

-- Policies: open for publishable/anon key (app already has server + local DB)
do $$
declare
  t text;
begin
  foreach t in array array[
    'users','transactions','rentals','messages','support_messages','referrals',
    'pending_withdrawals','pending_deposits','deposit_history','withdraw_history',
    'products','vip_codes','vip_redemptions'
  ]
  loop
    execute format('drop policy if exists "anon_all_%s" on public.%I', t, t);
    execute format(
      'create policy "anon_all_%s" on public.%I for all using (true) with check (true)',
      t, t
    );
  end loop;
end $$;
