-- 0003 Catalog, pricing, billing (D3)

create type public.price_tier as enum ('one_off', 'recurring');
create type public.promotion_kind as enum ('percent', 'amount_cents');
create type public.plan_status as enum ('active', 'paused', 'cancelling', 'ended');
create type public.order_kind as enum ('one_off', 'plan_week', 'fee');
create type public.order_status as enum ('pending', 'paid', 'failed', 'refunded', 'partially_refunded');

create table public.services (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code in ('walk30', 'walk60', 'checkin15')),
  name text not null,
  minutes integer not null check (minutes > 0),
  max_dogs integer not null default 2,
  per_dog_pricing boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.services enable row level security;

create table public.price_tiers (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services (id),
  tier public.price_tier not null,
  base_cents integer not null check (base_cents >= 0),
  extra_dog_cents integer not null check (extra_dog_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (service_id, tier)
);
alter table public.price_tiers enable row level security;

create table public.surcharge_rules (
  code text primary key check (code in ('same_day', 'holiday', 'out_of_area')),
  amount_cents integer not null check (amount_cents >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.surcharge_rules enable row level security;

create table public.holidays (
  date date primary key,
  name text not null,
  created_at timestamptz not null default now()
);
alter table public.holidays enable row level security;

create table public.promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  kind public.promotion_kind not null,
  value integer not null check (value >= 0),
  service_ids uuid[] not null default '{}',
  tiers text[] not null default '{}',
  starts_at timestamptz,
  ends_at timestamptz,
  max_redemptions integer,
  redeemed_count integer not null default 0,
  new_customers_only boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100)
);
alter table public.promotions enable row level security;

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  status public.plan_status not null default 'active',
  stripe_subscription_id text, -- unused: plans bill with one-off PaymentIntents (E7), kept for D3 parity
  started_at timestamptz not null default now(),
  min_end_at timestamptz not null,
  paused_until timestamptz,
  cancelled_at timestamptz,
  ends_at timestamptz,
  paid_through date,
  created_at timestamptz not null default now()
);
alter table public.plans enable row level security;

create table public.plan_visits (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  service_id uuid not null references public.services (id),
  weekday integer not null check (weekday between 0 and 6),
  start_local_time time not null,
  dog_ids uuid[] not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.plan_visits enable row level security;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id),
  plan_id uuid references public.plans (id),
  kind public.order_kind not null,
  period_start date,
  amount_cents integer not null check (amount_cents >= 0),
  discount_cents integer not null default 0,
  surcharge_cents integer not null default 0,
  credit_applied_cents integer not null default 0,
  card_cents integer not null default 0,
  stripe_payment_intent_id text,
  status public.order_status not null default 'pending',
  promotion_id uuid references public.promotions (id),
  failure_count integer not null default 0,
  last_failed_at timestamptz,
  next_retry_at timestamptz,
  created_at timestamptz not null default now(),
  check (credit_applied_cents + card_cents <= amount_cents)
);
alter table public.orders enable row level security;
create unique index orders_plan_period_uidx on public.orders (plan_id, period_start) where kind = 'plan_week';

create table public.order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  shift_id uuid,
  description text not null,
  amount_cents integer not null,
  created_at timestamptz not null default now()
);
alter table public.order_lines enable row level security;

create table public.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  amount_cents integer not null check (amount_cents > 0),
  reason text not null,
  issued_by uuid references public.profiles (id),
  stripe_refund_id text,
  created_at timestamptz not null default now()
);
alter table public.refunds enable row level security;
