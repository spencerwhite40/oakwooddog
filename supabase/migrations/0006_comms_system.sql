-- 0006 Communication and system (D6)

create type public.meet_greet_request_status as enum ('new', 'contacted', 'scheduled', 'done', 'declined');

create table public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null unique references public.shifts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id),
  walker_id uuid not null references public.profiles (id),
  opens_at timestamptz not null default now(),
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.chat_threads enable row level security;

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  sender_id uuid not null references public.profiles (id),
  body text not null check (length(body) between 1 and 2000),
  blocked boolean not null default false,
  block_reason text,
  created_at timestamptz not null default now()
);
alter table public.chat_messages enable row level security;
create index chat_messages_thread_idx on public.chat_messages (thread_id, created_at);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  push_status text,
  sms_status text,
  email_status text,
  created_at timestamptz not null default now()
);
alter table public.notifications enable row level security;
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token text not null unique,
  platform text not null check (platform in ('ios', 'android', 'web')),
  created_at timestamptz not null default now()
);
alter table public.push_tokens enable row level security;

create table public.config (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.config enable row level security;

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text,
  created_at timestamptz not null default now()
);
alter table public.audit_log enable row level security;

create table public.meet_greet_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  phone text not null,
  address text not null,
  in_service_area boolean,
  dogs_text text not null,
  preferred_times text,
  status public.meet_greet_request_status not null default 'new',
  household_id uuid references public.households (id),
  created_at timestamptz not null default now()
);
alter table public.meet_greet_requests enable row level security;

create table public.walker_interest (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  phone text not null,
  address text,
  is_oakwood_resident boolean not null default false,
  notes text,
  status text not null default 'new',
  created_at timestamptz not null default now()
);
alter table public.walker_interest enable row level security;

create table public.webhook_events (
  id text primary key,
  provider text not null,
  type text not null,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.webhook_events enable row level security;

-- Read one config value by path, e.g. public.cfg('pay', 'bandMinCentsPerHr').
create or replace function public.cfg(k text, variadic path text[] default '{}') returns jsonb
language sql stable security definer set search_path = public as $$
  select case when cardinality(path) = 0 then value else value #> path end from public.config where key = k
$$;
create or replace function public.cfg_int(k text, variadic path text[]) returns integer
language sql stable security definer set search_path = public as $$
  select (public.cfg(k, variadic path))::text::numeric::integer
$$;
create or replace function public.cfg_num(k text, variadic path text[]) returns numeric
language sql stable security definer set search_path = public as $$
  select (public.cfg(k, variadic path))::text::numeric
$$;

create or replace function public.write_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_reason text)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after, reason)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_before, p_after, p_reason)
$$;
