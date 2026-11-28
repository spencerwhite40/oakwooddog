-- 0004 Shifts and walks (D4)

create type public.shift_state as enum ('open', 'claimed', 'arrived', 'walking', 'dropping_off', 'complete', 'cancelled', 'no_show');
create type public.claim_source as enum ('board', 'auto_book', 'offer');
create type public.cancelled_by as enum ('owner', 'walker', 'admin', 'system');
create type public.offer_status as enum ('sent', 'accepted', 'ignored');
create type public.location_phase as enum ('pre_arrival_check', 'active');
create type public.walk_update_kind as enum ('halfway', 'dropoff');

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id),
  order_id uuid references public.orders (id),
  plan_visit_id uuid references public.plan_visits (id),
  service_id uuid not null references public.services (id),
  tier public.price_tier not null,
  scheduled_start timestamptz not null,
  duration_min integer not null check (duration_min > 0),
  walker_minutes integer not null check (walker_minutes >= duration_min),
  dog_ids uuid[] not null,
  dog_count integer not null,
  max_size_class public.size_class not null,
  customer_price_cents integer not null check (customer_price_cents >= 0),
  state public.shift_state not null default 'open',
  walker_id uuid references public.profiles (id),
  claimed_at timestamptz,
  claim_source public.claim_source,
  posted_pay_cents integer,
  posted_rate_cents_per_hr integer,
  locked_pay_cents integer,
  locked_rate_cents_per_hr integer,
  pay_override_cents integer,
  pay_override_reason text,
  arrived_at timestamptz,
  walk_started_at timestamptz,
  halfway_due_at timestamptz,
  halfway_done_at timestamptz,
  returned_at timestamptz,
  dropoff_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by public.cancelled_by,
  cancel_reason text,
  version integer not null default 1,
  route_option_id uuid,
  own_route boolean not null default false,
  owner_fee_cents integer not null default 0,
  same_day boolean not null default false,
  holiday boolean not null default false,
  out_of_area boolean not null default false,
  manual_arrival boolean not null default false,
  manual_start boolean not null default false,
  take_floor_applied boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.shifts enable row level security;

create table public.shift_events (
  id bigint generated always as identity primary key,
  shift_id uuid not null references public.shifts (id) on delete cascade,
  event text not null,
  from_state public.shift_state,
  to_state public.shift_state,
  actor_id uuid,
  actor_role text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.shift_events enable row level security;

create table public.offers (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts (id) on delete cascade,
  walker_id uuid not null references public.profiles (id),
  sent_by uuid references public.profiles (id),
  status public.offer_status not null default 'sent',
  responded_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.offers enable row level security;

create table public.route_options (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  option_index integer not null check (option_index between 0 and 5),
  polyline text not null,
  distance_m integer not null,
  duration_s integer not null,
  waypoints jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  unique (household_id, option_index)
);
alter table public.route_options enable row level security;
alter table public.shifts add constraint shifts_route_fk foreign key (route_option_id) references public.route_options (id) on delete set null;

create table public.location_points (
  id bigint generated always as identity primary key,
  shift_id uuid not null references public.shifts (id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy_m real,
  speed_mps real,
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  phase public.location_phase not null default 'active' check (phase = 'active'),
  created_at timestamptz not null default now()
);
alter table public.location_points enable row level security;

create table public.walk_summaries (
  shift_id uuid primary key references public.shifts (id) on delete cascade,
  distance_m integer not null default 0,
  duration_s integer not null default 0,
  polyline text,
  gps_gaps integer not null default 0,
  manual_arrival boolean not null default false,
  manual_start boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.walk_summaries enable row level security;

create table public.walk_updates (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.shifts (id) on delete cascade,
  kind public.walk_update_kind not null,
  photo_path text not null,
  note text not null,
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (shift_id, kind)
);
alter table public.walk_updates enable row level security;

alter table public.access_reveals add constraint access_reveals_shift_fk foreign key (shift_id) references public.shifts (id) on delete cascade;
alter table public.order_lines add constraint order_lines_shift_fk foreign key (shift_id) references public.shifts (id) on delete set null;
