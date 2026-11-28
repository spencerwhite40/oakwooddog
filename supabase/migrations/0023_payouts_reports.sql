-- 0023 Phase 6: payouts, statements, walker metrics, margin, alerts, retention, hardening and account data
-- (WP-6.1 to WP-6.11, G6). Money moves through the web server and the Stripe adapter; this file holds the
-- tables, the batching and the checks so every path runs the same SQL.

-- ---------- 1. Stripe Connect (WP-6.1) ----------
-- Set only from Stripe: the account.updated webhook or a fresh read of the account after onboarding.
alter table public.walker_profiles
  add column stripe_details_submitted boolean not null default false,
  add column stripe_requirements_due text[] not null default '{}',
  add column payouts_enabled_at timestamptz,
  add column connect_updated_at timestamptz;

create or replace function public.protect_walker_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by
     or new.background_check_date is distinct from old.background_check_date
     or new.background_check_result is distinct from old.background_check_result
     or new.stripe_connect_id is distinct from old.stripe_connect_id
     or new.payouts_enabled is distinct from old.payouts_enabled
     or new.stripe_details_submitted is distinct from old.stripe_details_submitted
     or new.stripe_requirements_due is distinct from old.stripe_requirements_due
     or new.payouts_enabled_at is distinct from old.payouts_enabled_at
     or new.connect_updated_at is distinct from old.connect_updated_at
     or new.agreement_version is distinct from old.agreement_version
     or new.agreement_signed_at is distinct from old.agreement_signed_at
     or new.agreement_signed_name is distinct from old.agreement_signed_name
     or new.agreement_signed_ip is distinct from old.agreement_signed_ip
     or new.training_completed_at is distinct from old.training_completed_at
     or new.training_version is distinct from old.training_version
     or new.is_oakwood_resident is distinct from old.is_oakwood_resident
     or new.home_lat is distinct from old.home_lat or new.home_lng is distinct from old.home_lng
     or new.demo is distinct from old.demo then
    raise exception 'FORBIDDEN: approval, agreement, training and payout fields are set by the server' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------- 2. Weekly payouts (WP-6.2, WP-6.3) ----------
-- held: approved but the walker's payout account is not ready; it goes out once onboarding completes.
-- carried: nothing to send (net zero or below); a negative net carries into the next week.
-- The new values are only used at run time, never in this file (Postgres needs the commit first).
alter type public.payout_status add value if not exists 'held';
alter type public.payout_status add value if not exists 'carried';

alter table public.payouts
  add column carry_in_cents integer not null default 0 check (carry_in_cents <= 0),
  add column carry_out_cents integer not null default 0 check (carry_out_cents <= 0),
  add column attempts integer not null default 0 check (attempts >= 0),
  add column last_attempt_at timestamptz,
  add column next_retry_at timestamptz,
  add column approved_at timestamptz,
  add column approved_by uuid references public.profiles (id),
  add column marked_paid_by uuid references public.profiles (id),
  add column manual_reason text,
  add column failure_alerted_at timestamptz,
  add constraint payouts_net_nonnegative check (net_cents >= 0),
  add constraint payouts_balance check (net_cents + carry_out_cents = gross_cents - deduction_cents + carry_in_cents);
create unique index payouts_transfer_uidx on public.payouts (stripe_transfer_id) where stripe_transfer_id is not null;
create index payouts_period_idx on public.payouts (period_start, status);

-- Each deduction is taken from exactly one payout.
alter table public.deductions add column payout_id uuid references public.payouts (id);
create index payout_lines_unbatched_idx on public.payout_lines (walker_id, earned_on) where payout_id is null;
create index deductions_unbatched_idx on public.deductions (walker_id) where payout_id is null;

-- Builds one pay period's payouts (Monday to Sunday, local dates). Takes every pay line earned on or before the
-- Sunday that no payout holds yet, and every unwaived deduction made by then, so nothing is lost if a week was
-- skipped. Idempotent: the (walker_id, period_start) key means a second run for the same period makes nothing.
create or replace function public.system_build_payouts(p_period_start date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p_end date := p_period_start + 6;
  tz text := coalesce(public.cfg('timezone') #>> '{}', 'America/New_York');
  w record;
  pid uuid;
  gross integer; ded integer; carry integer; total integer;
  made integer := 0; existing integer := 0;
begin
  if extract(isodow from p_period_start) <> 1 then return public.r_err('INVALID_INPUT', 'A pay period starts on a Monday'); end if;
  perform pg_advisory_xact_lock(hashtextextended('payouts:' || p_period_start::text, 0));
  for w in
    select walker_id from public.payout_lines
     where payout_id is null and kind in ('shift', 'cancellation_pay') and earned_on <= p_end
    union
    select walker_id from public.deductions
     where payout_id is null and waived_at is null and (created_at at time zone tz)::date <= p_end
  loop
    if exists (select 1 from public.payouts where walker_id = w.walker_id and period_start = p_period_start) then
      existing := existing + 1;
      continue;
    end if;
    insert into public.payouts (walker_id, period_start, period_end, status) values (w.walker_id, p_period_start, p_end, 'pending')
    returning id into pid;
    update public.payout_lines set payout_id = pid
     where walker_id = w.walker_id and payout_id is null and kind in ('shift', 'cancellation_pay') and earned_on <= p_end;
    with taken as (
      update public.deductions set payout_id = pid
       where walker_id = w.walker_id and payout_id is null and waived_at is null and (created_at at time zone tz)::date <= p_end
      returning shift_id, amount_cents
    )
    insert into public.payout_lines (payout_id, walker_id, shift_id, pay_cents, deduction_cents, kind, earned_on)
    select pid, w.walker_id, shift_id, 0, amount_cents, 'deduction', p_end from taken;
    select coalesce(sum(pay_cents), 0)::integer, coalesce(sum(deduction_cents), 0)::integer into gross, ded
      from public.payout_lines where payout_id = pid;
    carry := coalesce((select carry_out_cents from public.payouts where walker_id = w.walker_id and period_start < p_period_start
                        order by period_start desc limit 1), 0);
    total := gross - ded + carry;
    update public.payouts set gross_cents = gross, deduction_cents = ded, carry_in_cents = carry,
      net_cents = greatest(total, 0), carry_out_cents = least(total, 0),
      status = (case when total <= 0 then 'carried' else 'pending' end)::public.payout_status
    where id = pid;
    made := made + 1;
  end loop;
  return public.r_ok(jsonb_build_object('period_start', p_period_start, 'created', made, 'existing', existing));
end $$;

-- D-09 "Approve payout batch": the period's waiting payouts may now be sent. Audited.
create or replace function public.admin_approve_payouts(p_period_start date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  update public.payouts set approved_at = now(), approved_by = auth.uid()
   where period_start = p_period_start and approved_at is null and status::text in ('pending', 'held', 'failed');
  get diagnostics n = row_count;
  if n = 0 then return public.r_err('ILLEGAL_TRANSITION', 'Nothing in this batch is waiting for approval'); end if;
  perform public.write_audit('payout_batch_approve', 'payout_batch', p_period_start::text, null, jsonb_build_object('payouts', n), null);
  return public.r_ok(jsonb_build_object('approved', n));
end $$;

-- An exception paid outside Stripe (for example by check). The reason is required and audited.
create or replace function public.admin_mark_payout_paid(p_payout uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.payouts;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Say how this payout was paid'); end if;
  select * into p from public.payouts where id = p_payout for update;
  if not found then return public.r_err('NOT_FOUND', 'Payout not found'); end if;
  if p.status::text not in ('pending', 'held', 'failed') then return public.r_err('ILLEGAL_TRANSITION', 'Only an unpaid payout can be marked paid'); end if;
  update public.payouts set status = 'paid', paid_at = now(), marked_paid_by = auth.uid(), manual_reason = left(trim(p_reason), 500),
    approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, auth.uid()), next_retry_at = null
  where id = p_payout;
  perform public.write_audit('payout_mark_paid', 'payout', p_payout::text, jsonb_build_object('status', p.status),
    jsonb_build_object('status', 'paid', 'net_cents', p.net_cents), trim(p_reason));
  return public.r_ok();
end $$;

-- "Failed payout retry": the next run (or the admin's own press) tries again now instead of tomorrow.
create or replace function public.admin_retry_payout(p_payout uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.payouts;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into p from public.payouts where id = p_payout for update;
  if not found then return public.r_err('NOT_FOUND', 'Payout not found'); end if;
  if p.status::text not in ('failed', 'held') then return public.r_err('ILLEGAL_TRANSITION', 'Only a failed or held payout can be retried'); end if;
  update public.payouts set next_retry_at = now(), approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, auth.uid())
  where id = p_payout;
  perform public.write_audit('payout_retry', 'payout', p_payout::text, null, jsonb_build_object('attempts', p.attempts), null);
  return public.r_ok();
end $$;

-- ---------- 3. Walker metrics (WP-6.4) and scorecard inputs (WP-6.5) ----------
-- One definition of each number, used by the walker screen, the admin scorecard and the nightly rollup.
-- Ranges are local dates, inclusive. GPS complete means the walk has a tracked distance and no gap over 60 s.
create or replace function public.walker_metrics(p_walker uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tz text := coalesce(public.cfg('timezone') #>> '{}', 'America/New_York');
  out jsonb;
begin
  if auth.uid() is not null and auth.uid() is distinct from p_walker and not public.is_admin() then
    return public.r_err('FORBIDDEN', 'These numbers are private to the walker');
  end if;
  with done as (
    select s.id, s.dog_ids, s.dog_count, s.duration_min, s.walker_minutes, s.scheduled_start, s.arrived_at, s.manual_arrival,
           coalesce(ws.distance_m, 0) as distance_m, coalesce(ws.duration_s, 0) as duration_s, coalesce(ws.gps_gaps, 0) as gps_gaps,
           ws.shift_id is not null as has_summary
      from public.shifts s left join public.walk_summaries ws on ws.shift_id = s.id
     where s.walker_id = p_walker and s.state = 'complete' and (s.completed_at at time zone tz)::date between p_from and p_to
  ),
  rated as (select r.stars, r.tags from public.walker_ratings r join done on done.id = r.shift_id),
  agg as (
    select count(*)::integer as walks, coalesce(sum(walker_minutes), 0)::integer as paid_minutes,
           coalesce(sum(dog_count), 0)::integer as dog_visits,
           coalesce(sum(distance_m), 0)::bigint as distance_m, coalesce(sum(duration_s), 0)::bigint as duration_s,
           count(*) filter (where arrived_at is not null)::integer as arrivals,
           count(*) filter (where arrived_at <= scheduled_start + interval '5 minutes')::integer as on_time,
           count(*) filter (where has_summary and distance_m > 0 and gps_gaps = 0)::integer as gps_complete,
           count(*) filter (where manual_arrival)::integer as manual_arrivals,
           count(*) filter (where has_summary and duration_s < duration_min * 60 * 0.8)::integer as short_walks
      from done
  ),
  money as (
    select (select coalesce(sum(pay_cents), 0)::integer from public.payout_lines
             where walker_id = p_walker and kind in ('shift', 'cancellation_pay') and earned_on between p_from and p_to) as earned,
           (select coalesce(sum(amount_cents), 0)::integer from public.deductions
             where walker_id = p_walker and waived_at is null and (created_at at time zone tz)::date between p_from and p_to) as deducted
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'volume', jsonb_build_object(
      'walks', a.walks,
      'dog_visits', a.dog_visits,
      'dogs_cared_for', (select count(distinct d) from done, unnest(done.dog_ids) d),
      'miles', round(a.distance_m / 1609.344, 2),
      'hours', round(a.duration_s / 3600.0, 2)),
    'reliability', jsonb_build_object(
      'arrivals', a.arrivals,
      'on_time', a.on_time,
      'on_time_pct', case when a.arrivals = 0 then null else round(100.0 * a.on_time / a.arrivals, 1) end,
      'cancellations', (select count(*) from public.shift_events e where e.event = 'released' and e.actor_id = p_walker
                          and (e.created_at at time zone tz)::date between p_from and p_to),
      'no_shows', (select count(*) from public.shifts s where s.walker_id = p_walker and s.state = 'no_show'
                     and (s.scheduled_start at time zone tz)::date between p_from and p_to),
      'strikes', (select count(*) from public.strikes st where st.walker_id = p_walker and st.voided_at is null
                    and (st.created_at at time zone tz)::date between p_from and p_to)),
    'quality', jsonb_build_object(
      'ratings', (select count(*) from rated),
      'avg_rating', (select round(avg(stars)::numeric, 2) from rated),
      'distribution', (select jsonb_build_object('1', count(*) filter (where stars = 1), '2', count(*) filter (where stars = 2),
          '3', count(*) filter (where stars = 3), '4', count(*) filter (where stars = 4), '5', count(*) filter (where stars = 5)) from rated),
      'top_tags', coalesce((select jsonb_agg(t.tag order by t.n desc, t.tag) from (
          select tg as tag, count(*) as n from rated, unnest(rated.tags) tg group by tg order by count(*) desc, tg limit 3) t), '[]'::jsonb)),
    'integrity', jsonb_build_object(
      'gps_complete', a.gps_complete,
      'gps_complete_pct', case when a.walks = 0 then null else round(100.0 * a.gps_complete / a.walks, 1) end,
      'manual_arrivals', a.manual_arrivals,
      'short_walks', a.short_walks),
    'earnings', jsonb_build_object(
      'earned_cents', m.earned,
      'deduction_cents', m.deducted,
      'net_cents', m.earned - m.deducted,
      'per_hour_cents', case when a.paid_minutes = 0 then null else round(m.earned * 60.0 / a.paid_minutes)::integer end,
      'per_shift_cents', case when a.walks = 0 then null else round(m.earned::numeric / a.walks)::integer end),
    'tenure', coalesce((select jsonb_build_object('approved_at', w.approved_at,
        'days', case when w.approved_at is null then null else greatest(0, now()::date - (w.approved_at at time zone tz)::date) end)
      from public.walker_profiles w where w.user_id = p_walker), '{}'::jsonb))
  into out
  from agg a, money m;
  return public.r_ok(out);
end $$;

-- The windows the WP-6.5 flags look at, newest walks first. The flag rules themselves live in packages/core.
create or replace function public.walker_scorecard_inputs(p_walker uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() and auth.uid() is not null then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  return public.r_ok(jsonb_build_object(
    'last_rated_avg', (select round(avg(stars)::numeric, 2) from (
        select r.stars from public.walker_ratings r join public.shifts s on s.id = r.shift_id
         where r.walker_id = p_walker order by s.completed_at desc nulls last, r.created_at desc limit 10) x),
    'last_rated_count', (select count(*) from (select 1 from public.walker_ratings r where r.walker_id = p_walker limit 10) x),
    'cancellations_14d', (select count(*) from public.shift_events e where e.event = 'released' and e.actor_id = p_walker
                           and e.created_at > now() - interval '14 days'),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object('manual_arrival', x.manual_arrival, 'short', x.short, 'gps_complete', x.gps_complete)
                 order by x.completed_at desc), '[]'::jsonb) from (
        select s.completed_at, s.manual_arrival,
               (ws.shift_id is not null and ws.duration_s < s.duration_min * 60 * 0.8) as short,
               (ws.shift_id is not null and ws.distance_m > 0 and ws.gps_gaps = 0) as gps_complete
          from public.shifts s left join public.walk_summaries ws on ws.shift_id = s.id
         where s.walker_id = p_walker and s.state = 'complete' order by s.completed_at desc limit 20) x)
  ));
end $$;

-- Nightly rollup into walker_stats_daily for one local date. Re-running a date replaces its rows.
create or replace function public.system_fill_walker_stats(p_date date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  tz text := coalesce(public.cfg('timezone') #>> '{}', 'America/New_York');
  w record; m jsonb; n integer := 0;
begin
  for w in
    select walker_id from public.shifts where walker_id is not null and (
        (state = 'complete' and (completed_at at time zone tz)::date = p_date)
        or (state = 'no_show' and (scheduled_start at time zone tz)::date = p_date))
    union select actor_id from public.shift_events where event = 'released' and actor_id is not null and (created_at at time zone tz)::date = p_date
    union select walker_id from public.payout_lines where earned_on = p_date
  loop
    if not exists (select 1 from public.profiles where id = w.walker_id and role = 'walker') then continue; end if;
    m := (public.walker_metrics(w.walker_id, p_date, p_date)) -> 'data';
    insert into public.walker_stats_daily (walker_id, date, walks, dogs, miles, minutes, earned_cents, cancels, no_shows, avg_owner_rating, on_time_pct)
    values (w.walker_id, p_date, (m #>> '{volume,walks}')::integer, (m #>> '{volume,dog_visits}')::integer, (m #>> '{volume,miles}')::numeric,
      round((m #>> '{volume,hours}')::numeric * 60)::integer, (m #>> '{earnings,earned_cents}')::integer,
      (m #>> '{reliability,cancellations}')::integer, (m #>> '{reliability,no_shows}')::integer,
      (m #>> '{quality,avg_rating}')::numeric, (m #>> '{reliability,on_time_pct}')::numeric)
    on conflict (walker_id, date) do update set walks = excluded.walks, dogs = excluded.dogs, miles = excluded.miles, minutes = excluded.minutes,
      earned_cents = excluded.earned_cents, cancels = excluded.cancels, no_shows = excluded.no_shows,
      avg_owner_rating = excluded.avg_owner_rating, on_time_pct = excluded.on_time_pct;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------- 4. Margin rows (WP-6.6) ----------
-- Admins read completed walks with price and pay. Walkers cannot read customer prices (section 9), so this
-- runs as definer and checks the caller.
create or replace function public.admin_margin_rows(p_from timestamptz, p_to timestamptz)
returns table (id uuid, service_code text, scheduled_start timestamptz, claimed_at timestamptz, completed_at timestamptz,
  price_cents integer, pay_cents integer, walker_minutes integer, locked_rate_cents_per_hr integer, take_floor_applied boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() then raise exception 'FORBIDDEN: admins only' using errcode = '42501'; end if;
  return query
    select s.id, sv.code, s.scheduled_start, s.claimed_at, s.completed_at, s.customer_price_cents,
           coalesce(s.pay_override_cents, s.locked_pay_cents, s.posted_pay_cents, 0), s.walker_minutes, s.locked_rate_cents_per_hr, s.take_floor_applied
      from public.shifts s join public.services sv on sv.id = s.service_id
     where s.state = 'complete' and s.scheduled_start >= p_from and s.scheduled_start < p_to
     order by s.scheduled_start;
end $$;

-- ---------- 5. Alerts (WP-6.7) ----------
create table public.admin_alerts (
  id uuid primary key default gen_random_uuid(),
  rule text not null,
  dedupe_key text not null unique,
  title text not null,
  body text not null,
  entity text,
  entity_id text,
  data jsonb not null default '{}'::jsonb,
  emailed_at timestamptz,
  email_error text,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.admin_alerts enable row level security;
create index admin_alerts_open_idx on public.admin_alerts (created_at desc) where resolved_at is null;
create policy admin_alerts_admin_read on public.admin_alerts for select to authenticated using (public.is_admin());

create or replace function public.admin_resolve_alert(p_alert uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  update public.admin_alerts set resolved_at = now(), resolved_by = auth.uid() where id = p_alert and resolved_at is null;
  if not found then return public.r_err('ILLEGAL_TRANSITION', 'Alert already resolved'); end if;
  return public.r_ok();
end $$;

-- ---------- 6. Retention (WP-6.9) ----------
create table public.retention_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null,
  counts jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.retention_runs enable row level security;
create policy retention_runs_admin_read on public.retention_runs for select to authenticated using (public.is_admin());

create or replace function public.system_retention(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  route_m integer := coalesce(public.cfg_int('retention', 'routeMonths'), 12);
  chat_m integer := coalesce(public.cfg_int('retention', 'chatMonths'), 12);
  reveal_m constant integer := 24;
  n_points integer; n_poly integer; n_chat integer; n_reveals integer; counts jsonb;
begin
  delete from public.location_points where recorded_at < p_now - make_interval(months => route_m);
  get diagnostics n_points = row_count;
  update public.walk_summaries set polyline = null where polyline is not null and created_at < p_now - make_interval(months => route_m);
  get diagnostics n_poly = row_count;
  delete from public.chat_messages where created_at < p_now - make_interval(months => chat_m);
  get diagnostics n_chat = row_count;
  delete from public.access_reveals where revealed_at < p_now - make_interval(months => reveal_m);
  get diagnostics n_reveals = row_count;
  counts := jsonb_build_object('location_points', n_points, 'polylines', n_poly, 'chat_messages', n_chat, 'access_reveals', n_reveals);
  insert into public.retention_runs (ran_at, counts) values (p_now, counts);
  perform public.write_audit('retention_run', 'system', null, null, counts, 'nightly retention');
  return public.r_ok(counts);
end $$;

-- ---------- 7. Hardening (WP-6.10) ----------
-- 7a. Walkers could select customer_price_cents from their own shift rows (decisions.md). Column privileges
-- cannot depend on the row, so the column is closed to every signed-in role and read through
-- shift_price_cents(), which answers the household's owner, an admin, or a trusted server step.
-- A later migration that adds a column to shifts must grant select on it to anon and authenticated.
revoke select on public.shifts from anon, authenticated;
do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'shifts' and column_name <> 'customer_price_cents';
  execute format('grant select (%s) on public.shifts to anon, authenticated', cols);
end $$;

create or replace function public.shift_price_cents(p_shift uuid) returns integer
language sql stable security definer set search_path = public as $$
  select s.customer_price_cents from public.shifts s join public.households h on h.id = s.household_id
   where s.id = p_shift and (auth.uid() is null or h.owner_id = auth.uid() or public.is_admin())
$$;

-- 7b. write_audit: admins and trusted server steps may write any action; owners and walkers only the actions
-- listed for their role. Another phase that needs a new owner or walker action adds a row here.
create table public.audit_action_roles (
  action text not null,
  role public.user_role not null,
  primary key (action, role)
);
alter table public.audit_action_roles enable row level security;
create policy audit_action_roles_admin_read on public.audit_action_roles for select to authenticated using (public.is_admin());
insert into public.audit_action_roles (action, role) values
  ('home_access_update', 'owner'), ('home_access_view', 'owner'),
  ('data_export_request', 'owner'), ('data_export_request', 'walker'),
  ('account_deletion_request', 'owner'), ('account_deletion_request', 'walker'),
  ('payout_account_create', 'walker');

create or replace function public.write_audit(p_action text, p_entity text, p_entity_id text, p_before jsonb, p_after jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin()
     and not exists (select 1 from public.audit_action_roles a where a.action = p_action and a.role = public.my_role()) then
    raise exception 'FORBIDDEN: this role may not write audit action %', p_action using errcode = '42501';
  end if;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after, reason)
  values (auth.uid(), p_action, p_entity, p_entity_id, p_before, p_after, p_reason);
end $$;

-- ---------- 8. Account deletion and data export (WP-6.11, G6) ----------
alter table public.profiles add column last_sign_in_at timestamptz;

alter table public.deletion_requests
  add column role public.user_role,
  add column reason text,
  add column refund_cents integer not null default 0,
  add column hold_reason text,
  add column held_by uuid references public.profiles (id),
  add column held_at timestamptz,
  add column completed_by uuid references public.profiles (id),
  add column erased jsonb;
create unique index deletion_requests_open_uidx on public.deletion_requests (user_id) where completed_at is null;

create table public.data_export_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  status text not null default 'requested' check (status in ('requested', 'ready', 'downloaded', 'expired')),
  requested_at timestamptz not null default now(),
  identity_checked_by uuid references public.profiles (id),
  processed_at timestamptz,
  expires_at timestamptz,
  downloaded_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.data_export_requests enable row level security;
create unique index data_export_requests_open_uidx on public.data_export_requests (user_id) where status in ('requested', 'ready');
create policy data_export_requests_read on public.data_export_requests for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- Erasure is the one exception to the append-only tables: the erase step (a security definer function owned by
-- the migration role) may update, never delete, rows to replace names. Anyone else is still refused.
create or replace function public.block_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.erasure', true) = 'on' and current_user in ('postgres', 'supabase_admin') then return new; end if;
  raise exception '% is append only', tg_table_name using errcode = '42501';
end $$;
create or replace function public.incident_immutable_after_resolve() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.erasure', true) = 'on' and current_user in ('postgres', 'supabase_admin') then return new; end if;
  if old.status = 'resolved' then raise exception 'RESOLVED_IMMUTABLE: incident is resolved' using errcode = '42501'; end if;
  return new;
end $$;

-- What stops someone closing their account right now (G6). Codes, shown on P-18 and D-12.
create or replace function public.account_deletion_blockers(p_user uuid) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare
  r public.user_role;
  hh uuid;
  out text[] := '{}';
begin
  if auth.uid() is not null and auth.uid() is distinct from p_user and not public.is_admin() then
    raise exception 'FORBIDDEN: not your account' using errcode = '42501';
  end if;
  select role into r from public.profiles where id = p_user;
  if r is null then return array['not_found']; end if;
  if r = 'admin' then return array['admin_account']; end if;
  if r = 'owner' then
    select id into hh from public.households where owner_id = p_user;
    if exists (select 1 from public.shifts where household_id = hh and state in ('arrived', 'walking', 'dropping_off')) then out := array_append(out, 'walk_in_progress'); end if;
    if exists (select 1 from public.shifts where household_id = hh and state in ('open', 'claimed') and scheduled_start > now()) then out := array_append(out, 'upcoming_walks'); end if;
    if exists (select 1 from public.plans where household_id = hh and (status in ('active', 'paused') or (status = 'cancelling' and coalesce(ends_at, now()) > now()))) then
      out := array_append(out, 'active_plan');
    end if;
    if exists (select 1 from public.orders where household_id = hh and status in ('pending', 'failed')) then out := array_append(out, 'money_owed'); end if;
  else
    if exists (select 1 from public.shifts where walker_id = p_user and state in ('claimed', 'arrived', 'walking', 'dropping_off')) then out := array_append(out, 'claimed_shifts'); end if;
    if exists (select 1 from public.payout_lines where walker_id = p_user and payout_id is null and pay_cents > 0)
       or exists (select 1 from public.payouts where walker_id = p_user and status::text in ('pending', 'held', 'failed') and net_cents > 0) then
      out := array_append(out, 'pending_pay');
    end if;
  end if;
  return out;
end $$;

-- Step one, at confirmation: the account closes at once, home access details and dog photos go at once, and
-- personal fields are erased after deletion.eraseAfterDays (system_erase_account). Service role only: the web
-- server checks the typed confirmation and a recent sign-in first. Returns the photo paths to remove from storage.
create or replace function public.system_close_account(p_user uuid, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  p public.profiles;
  hh uuid;
  blockers text[];
  req uuid;
  paths text[] := '{}';
  erase_days integer := coalesce(public.cfg_int('deletion', 'eraseAfterDays'), 30);
begin
  select * into p from public.profiles where id = p_user for update;
  if not found or p.deleted_at is not null then return public.r_err('NOT_FOUND', 'Account not found'); end if;
  blockers := public.account_deletion_blockers(p_user);
  if cardinality(blockers) > 0 then return public.r_err('BLOCKED', array_to_string(blockers, ',')); end if;
  insert into public.deletion_requests (user_id, role, reason, confirmed_at, erase_after)
  values (p_user, p.role, left(nullif(trim(p_reason), ''), 500), now(), now() + make_interval(days => erase_days))
  returning id into req;
  update public.profiles set status = 'deactivated', deactivated_at = now(), deactivation_reason = 'account_deleted', deleted_at = now() where id = p_user;
  if p.role = 'owner' then
    select id into hh from public.households where owner_id = p_user;
    delete from public.home_access where household_id = hh;
    with gone as (
      delete from public.dog_files f using public.dogs d where d.id = f.dog_id and d.household_id = hh and f.kind = 'photo' returning f.path
    ) select coalesce(array_agg(path), '{}') into paths from gone;
    update public.households set access_test_passed = false where id = hh;
  else
    delete from public.availability where walker_id = p_user;
    update public.auto_book_rules set enabled = false where walker_id = p_user;
    update public.walker_profiles set paused = true where user_id = p_user;
    delete from public.shift_favorites where walker_id = p_user;
  end if;
  delete from public.push_tokens where user_id = p_user;
  delete from public.notification_outbox where user_id = p_user and processed_at is null;
  update public.data_export_requests set status = 'expired' where user_id = p_user and status in ('requested', 'ready');
  perform public.write_audit('account_deletion_request', 'profile', p_user::text, null,
    jsonb_build_object('role', p.role, 'erase_after', now() + make_interval(days => erase_days)), 'account closed by its owner');
  return public.r_ok(jsonb_build_object('request_id', req, 'photo_paths', to_jsonb(paths), 'household_id', hh));
end $$;

-- Replace each name in a text with a label. Tokens are matched whole, case blind, longest first.
create or replace function public.scrub_names(p_text text, p_tokens text[], p_label text) returns text
language plpgsql immutable set search_path = public as $$
declare t text; out text := p_text;
begin
  if out is null then return null; end if;
  for t in select x from unnest(p_tokens) x where x is not null and length(trim(x)) >= 2 order by length(x) desc loop
    out := regexp_replace(out, '(?<![[:alnum:]])' || regexp_replace(trim(t), '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '(?![[:alnum:]])', p_label, 'gi');
  end loop;
  return out;
end $$;

create or replace function public.scrub_jsonb(p_doc jsonb, p_tokens text[], p_label text) returns jsonb
language plpgsql immutable set search_path = public as $$
begin
  if p_doc is null then return null; end if;
  return public.scrub_names(p_doc::text, p_tokens, p_label)::jsonb;
exception when others then
  return jsonb_build_object('removed', 'personal details erased');
end $$;

-- Step two, after the waiting period: personal fields are erased and kept records (orders, refunds, credits,
-- incidents, payouts, strikes, the audit log) keep only the household or walker id. Returns file paths to remove.
create or replace function public.system_erase_account(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.deletion_requests;
  p public.profiles;
  hh uuid;
  label text;
  tokens text[];
  paths text[] := '{}';
  shift_ids uuid[];
  counts jsonb;
begin
  select * into r from public.deletion_requests where id = p_request for update;
  if not found then return public.r_err('NOT_FOUND', 'Request not found'); end if;
  if r.completed_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'Already erased'); end if;
  if r.confirmed_at is null then return public.r_err('ILLEGAL_TRANSITION', 'Not confirmed'); end if;
  if r.hold_reason is not null then return public.r_err('HELD', 'A retention hold is on this request'); end if;
  if r.erase_after > now() then return public.r_err('TOO_EARLY', 'The waiting period has not ended'); end if;
  select * into p from public.profiles where id = r.user_id for update;
  select id into hh from public.households where owner_id = p.id;
  label := case when p.role = 'owner' and hh is not null then 'household ' || left(hh::text, 8) else 'walker ' || left(p.id::text, 8) end;
  tokens := array[p.first_name, p.last_name, nullif(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''), p.email, p.phone]
    || coalesce((select array_agg(name) from public.dogs where household_id = hh), '{}')
    || coalesce((select array[address1, emergency_contact_name, emergency_contact_phone] from public.households where id = hh), '{}')
    || coalesce((select array[agreement_signed_name] from public.walker_profiles where user_id = p.id), '{}');
  perform set_config('app.erasure', 'on', true);

  -- kept records: names out, ids stay
  if hh is not null then
    update public.orders set description = public.scrub_names(description, tokens, label) where household_id = hh and description is not null;
    update public.order_lines l set description = public.scrub_names(l.description, tokens, label) from public.orders o where o.id = l.order_id and o.household_id = hh;
    update public.refunds f set reason = public.scrub_names(f.reason, tokens, label) from public.orders o where o.id = f.order_id and o.household_id = hh;
    update public.credit_ledger set note = public.scrub_names(note, tokens, label) where household_id = hh and note is not null;
    select coalesce(array_agg(id), '{}') into shift_ids from public.shifts where household_id = hh;
    update public.shifts set owner_note = null, cancel_reason = public.scrub_names(cancel_reason, tokens, label) where household_id = hh;
  else
    select coalesce(array_agg(id), '{}') into shift_ids from public.shifts where walker_id = p.id;
  end if;
  update public.incidents set note = public.scrub_names(note, tokens, label), resolution_note = public.scrub_names(resolution_note, tokens, label)
   where reporter_id = p.id or shift_id = any (shift_ids);
  update public.audit_log set before = public.scrub_jsonb(before, tokens, label), after = public.scrub_jsonb(after, tokens, label),
         reason = public.scrub_names(reason, tokens, label)
   where actor_id = p.id or entity_id in (p.id::text, coalesce(hh::text, '-'));
  update public.walk_updates set note = public.scrub_names(note, tokens, label) where shift_id = any (shift_ids);
  update public.dog_ratings set note = public.scrub_names(note, tokens, label) where walker_id = p.id or shift_id = any (shift_ids);
  update public.chat_messages set body = 'Message removed' where sender_id = p.id;
  update public.walker_ratings set private_note = null where owner_id = p.id;
  update public.support_messages m set body = public.scrub_names(m.body, tokens, label) from public.support_tickets t where t.id = m.ticket_id and t.user_id = p.id;
  update public.support_tickets set name = null, email = 'erased-' || left(id::text, 8) || '@deleted.invalid', subject = public.scrub_names(subject, tokens, label) where user_id = p.id;
  if p.email is not null then
    update public.meet_greet_requests set name = label, email = 'erased@deleted.invalid', phone = '', address = '', dogs_text = '', preferred_times = null, notes = null
     where lower(email) = lower(p.email);
    update public.walker_interest set name = label, email = 'erased@deleted.invalid', phone = '', address = null, notes = null where lower(email) = lower(p.email);
  end if;

  -- routes and home location
  delete from public.location_points where shift_id = any (shift_ids);
  update public.walk_summaries set polyline = null where shift_id = any (shift_ids);

  -- personal fields
  if hh is not null then
    delete from public.route_options where household_id = hh;
    with gone as (delete from public.dog_files f using public.dogs d where d.id = f.dog_id and d.household_id = hh returning f.path)
    select coalesce(array_agg(path), '{}') into paths from gone;
    update public.dogs set name = 'Dog', breed = null, color_markings = null, microchip = null, vet_name = null, vet_phone = null, medications = null,
      allergies = null, feeding_instructions = null, health_conditions = null, mobility_notes = null, bite_details = null, fears_triggers = null,
      walk_pace = null, potty_notes = null, special_instructions = null, birth_date = null, archived = true
     where household_id = hh;
    update public.households set address1 = null, address2 = null, city = null, state = null, zip = null, lat = null, lng = null,
      emergency_contact_name = null, emergency_contact_phone = null, admin_notes = null where id = hh;
  end if;
  update public.walker_profiles set bio = null, home_lat = null, home_lng = null, agreement_signed_name = null, agreement_signed_ip = null where user_id = p.id;
  delete from public.notifications where user_id = p.id;
  delete from public.notification_settings where user_id = p.id;
  update public.profiles set first_name = null, last_name = null, email = null, phone = null, avatar_path = null where id = p.id;
  update auth.users set email = 'erased-' || p.id::text || '@deleted.invalid', phone = null, raw_user_meta_data = '{}'::jsonb where id = p.id;

  counts := jsonb_build_object('files', cardinality(paths), 'shifts', cardinality(shift_ids));
  update public.deletion_requests set completed_at = now(), erased = counts where id = r.id;
  perform set_config('app.erasure', 'off', true);
  perform public.write_audit('account_erased', 'profile', p.id::text, null, counts, 'personal fields erased after the waiting period');
  return public.r_ok(jsonb_build_object('file_paths', to_jsonb(paths), 'label', label));
end $$;

-- D-12 retention exception: an admin pauses erasure with a reason (for example an open dispute). Audited.
create or replace function public.admin_hold_deletion(p_request uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Say why the records are kept'); end if;
  update public.deletion_requests set hold_reason = left(trim(p_reason), 500), held_by = auth.uid(), held_at = now()
   where id = p_request and completed_at is null;
  if not found then return public.r_err('NOT_FOUND', 'Request not found or already erased'); end if;
  perform public.write_audit('deletion_hold', 'deletion_request', p_request::text, null, jsonb_build_object('held', true), trim(p_reason));
  return public.r_ok();
end $$;

create or replace function public.admin_release_deletion_hold(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  update public.deletion_requests set hold_reason = null, held_by = null, held_at = null
   where id = p_request and completed_at is null and hold_reason is not null;
  if not found then return public.r_err('ILLEGAL_TRANSITION', 'No hold to release'); end if;
  perform public.write_audit('deletion_hold_release', 'deletion_request', p_request::text, null, jsonb_build_object('held', false), null);
  return public.r_ok();
end $$;

-- D-12: an admin confirms the request came from the account's own signed-in session and readies the download.
create or replace function public.admin_process_export(p_request uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e public.data_export_requests;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into e from public.data_export_requests where id = p_request for update;
  if not found then return public.r_err('NOT_FOUND', 'Request not found'); end if;
  if e.status <> 'requested' then return public.r_err('ILLEGAL_TRANSITION', 'This request is already processed'); end if;
  update public.data_export_requests set status = 'ready', identity_checked_by = auth.uid(), processed_at = now(), expires_at = now() + interval '7 days'
   where id = p_request;
  perform public.outbox(e.user_id, 'data_export_ready', jsonb_build_object('request_id', e.id), now(), 'export-ready:' || e.id);
  perform public.write_audit('data_export_process', 'data_export_request', p_request::text, null, jsonb_build_object('status', 'ready'), null);
  return public.r_ok();
end $$;

-- ---------- grants ----------
revoke execute on function
  public.system_build_payouts(date), public.admin_approve_payouts(date), public.admin_mark_payout_paid(uuid, text), public.admin_retry_payout(uuid),
  public.walker_metrics(uuid, date, date), public.walker_scorecard_inputs(uuid), public.system_fill_walker_stats(date),
  public.admin_margin_rows(timestamptz, timestamptz), public.admin_resolve_alert(uuid), public.system_retention(timestamptz),
  public.shift_price_cents(uuid), public.write_audit(text, text, text, jsonb, jsonb, text),
  public.account_deletion_blockers(uuid), public.system_close_account(uuid, text), public.scrub_names(text, text[], text),
  public.scrub_jsonb(jsonb, text[], text), public.system_erase_account(uuid), public.admin_hold_deletion(uuid, text),
  public.admin_release_deletion_hold(uuid), public.admin_process_export(uuid)
from public, anon;
grant execute on function
  public.admin_approve_payouts(date), public.admin_mark_payout_paid(uuid, text), public.admin_retry_payout(uuid),
  public.walker_metrics(uuid, date, date), public.walker_scorecard_inputs(uuid), public.admin_margin_rows(timestamptz, timestamptz),
  public.admin_resolve_alert(uuid), public.shift_price_cents(uuid), public.write_audit(text, text, text, jsonb, jsonb, text),
  public.account_deletion_blockers(uuid), public.admin_hold_deletion(uuid, text), public.admin_release_deletion_hold(uuid),
  public.admin_process_export(uuid)
to authenticated;
grant execute on function
  public.system_build_payouts(date), public.system_fill_walker_stats(date), public.system_retention(timestamptz),
  public.system_close_account(uuid, text), public.system_erase_account(uuid), public.scrub_names(text, text[], text), public.scrub_jsonb(jsonb, text[], text),
  public.walker_metrics(uuid, date, date), public.walker_scorecard_inputs(uuid), public.admin_margin_rows(timestamptz, timestamptz),
  public.account_deletion_blockers(uuid), public.shift_price_cents(uuid)
to service_role;
revoke execute on function
  public.system_build_payouts(date), public.system_fill_walker_stats(date), public.system_retention(timestamptz),
  public.system_close_account(uuid, text), public.system_erase_account(uuid)
from authenticated;
