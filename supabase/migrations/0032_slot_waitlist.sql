-- 0032 A waitlist for a preferred time that is already taken.
--
-- An owner who wants a time that is full can ask to be told if it opens. Every few minutes the server
-- re-checks each waiting request with the same booking guard the booking page uses; when the time (or a
-- time within the owner's chosen flexibility) can be booked, the owner gets a message with a link that
-- opens the booking page on that time. Nothing is held or charged: the first to book it gets it.

create table if not exists public.slot_waitlist (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  service text not null check (service in ('walk30', 'walk60', 'checkin15')),
  dog_ids uuid[] not null check (cardinality(dog_ids) between 1 and 4),
  starts_at timestamptz not null,
  flex_minutes integer not null default 0 check (flex_minutes in (0, 30, 60, 120)),
  status text not null default 'waiting' check (status in ('waiting', 'notified', 'booked', 'cancelled', 'expired')),
  notified_at timestamptz,
  opened_start timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists slot_waitlist_waiting on public.slot_waitlist (starts_at) where status = 'waiting';
create index if not exists slot_waitlist_household on public.slot_waitlist (household_id, created_at desc);
-- One live request per household, service and time.
create unique index if not exists slot_waitlist_one_live on public.slot_waitlist (household_id, service, starts_at) where status in ('waiting', 'notified');

alter table public.slot_waitlist enable row level security;
create policy slot_waitlist_own on public.slot_waitlist for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
grant select on public.slot_waitlist to authenticated;
grant all on public.slot_waitlist to service_role;
