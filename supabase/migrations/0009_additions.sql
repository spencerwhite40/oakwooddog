-- 0009 Credits, safety, support, accounts (D8)

create type public.credit_reason as enum (
  'walker_no_show', 'unclaimed_cancel', 'weather_hold', 'outage', 'short_walk', 'owner_cancel_remainder', 'goodwill',
  'admin_adjust', 'applied_to_order', 'refunded_to_card', 'account_close_refund', 'reversal'
);
create type public.incident_severity as enum ('info', 'urgent', 'emergency');
create type public.incident_status as enum ('open', 'acknowledged', 'resolved');
create type public.ticket_status as enum ('open', 'waiting', 'resolved');
create type public.payout_line_kind as enum ('shift', 'cancellation_pay', 'deduction');

create table public.credit_ledger (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id),
  delta_cents integer not null check (delta_cents <> 0),
  reason public.credit_reason not null,
  shift_id uuid references public.shifts (id),
  order_id uuid references public.orders (id),
  note text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.credit_ledger enable row level security;
create index credit_ledger_household_idx on public.credit_ledger (household_id, created_at);
create trigger credit_ledger_append_only before update or delete on public.credit_ledger for each row execute function public.block_mutation();

-- The balance never goes below zero. Inserts lock the household's rows first (see apply_credits).
create or replace function public.credit_balance(p_household uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(delta_cents), 0)::integer from public.credit_ledger where household_id = p_household
$$;
create or replace function public.check_credit_balance() returns trigger language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('credit:' || new.household_id::text, 0));
  if public.credit_balance(new.household_id) + new.delta_cents < 0 then
    raise exception 'INVALID_INPUT: credit balance cannot go below zero' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger credit_ledger_nonnegative before insert on public.credit_ledger for each row execute function public.check_credit_balance();

create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid references public.shifts (id),
  reporter_id uuid not null references public.profiles (id),
  type text not null,
  severity public.incident_severity not null,
  note text not null,
  photo_paths text[] not null default '{}',
  status public.incident_status not null default 'open',
  acknowledged_at timestamptz,
  acknowledged_by uuid references public.profiles (id),
  escalated_at timestamptz,
  resolved_at timestamptz,
  resolution_note text,
  owner_notified_at timestamptz,
  follow_up_needed boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.incidents enable row level security;
create or replace function public.incident_immutable_after_resolve() returns trigger language plpgsql as $$
begin
  if old.status = 'resolved' then raise exception 'RESOLVED_IMMUTABLE: incident is resolved' using errcode = '42501'; end if;
  return new;
end $$;
create trigger incidents_immutable before update or delete on public.incidents for each row execute function public.incident_immutable_after_resolve();

create table public.weather_holds (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null,
  created_by uuid references public.profiles (id),
  lifted_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
alter table public.weather_holds enable row level security;

create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id),
  name text,
  email text not null,
  role text,
  topic text not null,
  subject text not null,
  shift_id uuid references public.shifts (id),
  status public.ticket_status not null default 'open',
  assigned_to uuid references public.profiles (id),
  first_reply_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.support_tickets enable row level security;

create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  sender text not null check (sender in ('user', 'admin', 'internal_note')),
  sender_id uuid references public.profiles (id),
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.support_messages enable row level security;

create table public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  requested_at timestamptz not null default now(),
  confirm_token_hash text,
  confirmed_at timestamptz,
  erase_after timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.deletion_requests enable row level security;

create table public.pay_history (
  shift_id uuid not null references public.shifts (id) on delete cascade,
  rate_cents_per_hr integer not null,
  pay_cents integer not null,
  computed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (shift_id, computed_at)
);
alter table public.pay_history enable row level security;

create table public.admin_tasks (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  shift_id uuid references public.shifts (id),
  household_id uuid references public.households (id),
  status text not null default 'open' check (status in ('open', 'done', 'dismissed')),
  note text,
  created_by uuid references public.profiles (id),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.admin_tasks enable row level security;

create table public.shift_favorites (
  walker_id uuid not null references public.profiles (id) on delete cascade,
  shift_id uuid not null references public.shifts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (walker_id, shift_id)
);
alter table public.shift_favorites enable row level security;

create table public.notification_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  push_enabled boolean not null default true,
  sms_enabled boolean not null default true,
  email_enabled boolean not null default true,
  muted_kinds text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.notification_settings enable row level security;

-- Blocks from the wireframe skeleton (owner "block walker"; walkers block households via G1). Recorded in decisions.md.
create table public.household_walker_blocks (
  household_id uuid not null references public.households (id) on delete cascade,
  walker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_by text not null check (blocked_by in ('owner', 'walker', 'admin')),
  note text,
  created_at timestamptz not null default now(),
  primary key (household_id, walker_id)
);
alter table public.household_walker_blocks enable row level security;

-- Columns added to existing tables
alter table public.walker_profiles
  add column training_completed_at timestamptz,
  add column training_version integer,
  add column demo boolean not null default false,
  add column paused boolean not null default false;
alter table public.shifts
  add column cancel_fee_cents integer not null default 0,
  add column cancel_credit_cents integer not null default 0,
  add column cancel_refund_cents integer not null default 0,
  add column rescheduled_from uuid references public.shifts (id),
  add column weather_hold_id uuid references public.weather_holds (id),
  add column admin_alerted_at timestamptz,
  add column owner_noticed_at timestamptz,
  add column reminder_24h_at timestamptz,
  add column reminder_2h_at timestamptz;
alter table public.payout_lines add column kind public.payout_line_kind not null default 'shift';
alter table public.profiles add column demo boolean not null default false, add column deleted_at timestamptz;

-- RLS
create policy credit_ledger_read on public.credit_ledger for select to authenticated using (household_id = public.my_household_id() or public.is_admin());
create policy incidents_read on public.incidents for select to authenticated using (reporter_id = auth.uid() or public.is_admin());
create policy incidents_admin_update on public.incidents for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy weather_holds_read on public.weather_holds for select to authenticated using (true);
create policy weather_holds_admin on public.weather_holds for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy tickets_read on public.support_tickets for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy tickets_admin on public.support_tickets for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy ticket_messages_read on public.support_messages for select to authenticated using (
  public.is_admin() or (sender <> 'internal_note' and exists (select 1 from public.support_tickets t where t.id = ticket_id and t.user_id = auth.uid()))
);
create policy deletion_requests_read on public.deletion_requests for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy pay_history_admin on public.pay_history for select to authenticated using (public.is_admin());
create policy admin_tasks_admin on public.admin_tasks for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy shift_favorites_own on public.shift_favorites for all to authenticated using (walker_id = auth.uid()) with check (walker_id = auth.uid() and public.my_role() = 'walker');
create policy notification_settings_own on public.notification_settings for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy blocks_read on public.household_walker_blocks for select to authenticated using (
  public.is_admin() or household_id = public.my_household_id() or walker_id = auth.uid()
);
