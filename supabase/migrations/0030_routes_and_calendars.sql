-- 0030 Logistics and calendar sync.
--
-- 1. A walker's home base: where their day starts and ends. home_lat/home_lng already exist (server-set,
--    see protect_walker_fields); home_label keeps the address they typed so the app can show it back.
alter table public.walker_profiles add column if not exists home_label text;

-- 2. Calendar subscription feeds. One secret token per account; the feed URL works in Google Calendar,
--    Apple Calendar, Outlook and anything else that reads iCalendar. Rotating the token kills old links.
create table if not exists public.calendar_feeds (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  rotated_at timestamptz,
  last_fetched_at timestamptz
);
alter table public.calendar_feeds enable row level security;
create policy calendar_feeds_own on public.calendar_feeds for select to authenticated using (user_id = auth.uid());

-- 3. Busy calendars a walker imports (a Google, Apple or Outlook iCal address). Their events block booking
--    times, so personal plans never collide with walks. The URL is a secret: only the owner reads it.
create table if not exists public.external_calendars (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id) on delete cascade,
  label text not null default 'My calendar',
  url text not null,
  last_synced_at timestamptz,
  last_error text,
  event_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists external_calendars_walker on public.external_calendars (walker_id);
alter table public.external_calendars enable row level security;
create policy external_calendars_own on public.external_calendars for select to authenticated
  using (walker_id = auth.uid() or public.is_admin());

create table if not exists public.external_busy (
  id bigint generated always as identity primary key,
  calendar_id uuid not null references public.external_calendars (id) on delete cascade,
  walker_id uuid not null references public.profiles (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (ends_at > starts_at)
);
create index if not exists external_busy_walker_time on public.external_busy (walker_id, starts_at);
alter table public.external_busy enable row level security;
create policy external_busy_own on public.external_busy for select to authenticated
  using (walker_id = auth.uid() or public.is_admin());

grant select on public.calendar_feeds, public.external_calendars, public.external_busy to authenticated;
grant all on public.calendar_feeds, public.external_calendars, public.external_busy to service_role;
