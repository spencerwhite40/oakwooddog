-- 0005 Walkers: availability, auto-book, ratings, discipline, money (D5)

create type public.strike_kind as enum ('late_cancel', 'no_show');
create type public.payout_status as enum ('pending', 'paid', 'failed');

create table public.availability (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id) on delete cascade,
  weekday integer not null check (weekday between 0 and 6),
  start_local_time time not null,
  end_local_time time not null,
  created_at timestamptz not null default now(),
  check (end_local_time > start_local_time)
);
alter table public.availability enable row level security;
create index availability_walker_idx on public.availability (walker_id, weekday);

create table public.auto_book_rules (
  walker_id uuid primary key references public.profiles (id) on delete cascade,
  enabled boolean not null default false,
  service_codes text[] not null default '{walk30,walk60,checkin15}',
  min_rate_cents_per_hr integer not null default 2000,
  max_distance_miles numeric(5, 2) not null default 3,
  max_dogs integer not null default 2 check (max_dogs between 1 and 2),
  max_size_class public.size_class not null default 'giant',
  only_within_availability boolean not null default true,
  earliest_hours_ahead numeric(6, 2) not null default 2,
  max_shifts_per_day integer not null default 4 check (max_shifts_per_day between 1 and 12),
  created_at timestamptz not null default now()
);
alter table public.auto_book_rules enable row level security;

create table public.dog_ratings (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts (id) on delete cascade,
  dog_id uuid not null references public.dogs (id) on delete cascade,
  walker_id uuid not null references public.profiles (id),
  stars integer not null check (stars between 1 and 5),
  tags text[] not null default '{}',
  note text not null check (length(trim(note)) > 0),
  created_at timestamptz not null default now()
);
alter table public.dog_ratings enable row level security;

create table public.walker_ratings (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id),
  walker_id uuid not null references public.profiles (id),
  stars integer not null check (stars between 1 and 5),
  tags text[] not null default '{}',
  private_note text,
  created_at timestamptz not null default now()
);
alter table public.walker_ratings enable row level security;

create table public.strikes (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id),
  shift_id uuid references public.shifts (id),
  kind public.strike_kind not null,
  expires_at timestamptz not null default (now() + interval '60 days'),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text,
  created_at timestamptz not null default now(),
  check (voided_at is null or void_reason is not null)
);
alter table public.strikes enable row level security;

create table public.deductions (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id),
  shift_id uuid references public.shifts (id),
  amount_cents integer not null check (amount_cents > 0),
  reason text not null,
  waived_at timestamptz,
  waived_reason text,
  created_at timestamptz not null default now()
);
alter table public.deductions enable row level security;

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id),
  period_start date not null,
  period_end date not null,
  gross_cents integer not null default 0,
  deduction_cents integer not null default 0,
  net_cents integer not null default 0,
  status public.payout_status not null default 'pending',
  stripe_transfer_id text,
  paid_at timestamptz,
  failure_reason text,
  created_at timestamptz not null default now(),
  unique (walker_id, period_start)
);
alter table public.payouts enable row level security;

create table public.payout_lines (
  id uuid primary key default gen_random_uuid(),
  payout_id uuid references public.payouts (id) on delete cascade,
  walker_id uuid not null references public.profiles (id),
  shift_id uuid references public.shifts (id),
  pay_cents integer not null default 0,
  deduction_cents integer not null default 0,
  earned_on date not null default current_date,
  created_at timestamptz not null default now()
);
alter table public.payout_lines enable row level security;

create table public.walker_stats_daily (
  walker_id uuid not null references public.profiles (id) on delete cascade,
  date date not null,
  walks integer not null default 0,
  dogs integer not null default 0,
  miles numeric(8, 2) not null default 0,
  minutes integer not null default 0,
  earned_cents integer not null default 0,
  cancels integer not null default 0,
  no_shows integer not null default 0,
  avg_owner_rating numeric(3, 2),
  on_time_pct numeric(5, 2),
  created_at timestamptz not null default now(),
  primary key (walker_id, date)
);
alter table public.walker_stats_daily enable row level security;
