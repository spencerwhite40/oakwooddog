-- 0019 Admin operations (WP-3.9, WP-3.13, WP-4.12 server side, WP-4.13, D-11).
-- Schedule boost pay (P-22) and offers (P-23), weather holds (G3, D-04, O-18), incidents (G2, D-03, P-24)
-- and the admin task board (D-11). Every admin write checks is_admin(), needs a reason where the plan says
-- so, and writes an audit row (D-16).

-- =====================================================================================================
-- 1. Admin tasks (D-11): due date, assignee, snooze, and links to the incident or weather hold that made them.
-- =====================================================================================================
alter table public.admin_tasks
  add column title text check (title is null or length(title) <= 200),
  add column due_at timestamptz not null default now(),
  add column assigned_to uuid references public.profiles (id),
  add column snoozed_until timestamptz,
  add column incident_id uuid references public.incidents (id),
  add column weather_hold_id uuid references public.weather_holds (id);
create index admin_tasks_open_idx on public.admin_tasks (status, due_at);
create index admin_tasks_incident_idx on public.admin_tasks (incident_id) where incident_id is not null;

create or replace function public.admin_create_task(
  p_title text, p_note text default null, p_due timestamptz default null, p_assignee uuid default null,
  p_shift uuid default null, p_household uuid default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_title, ''))) < 3 then return public.r_err('INVALID_INPUT', 'Give the task a title'); end if;
  if p_assignee is not null and not exists (select 1 from public.profiles where id = p_assignee and role = 'admin' and status = 'active') then
    return public.r_err('INVALID_INPUT', 'Pick an admin');
  end if;
  insert into public.admin_tasks (kind, title, note, due_at, assigned_to, shift_id, household_id, created_by)
  values ('manual', left(trim(p_title), 200), nullif(trim(coalesce(p_note, '')), ''), coalesce(p_due, now()), p_assignee, p_shift, p_household, auth.uid())
  returning id into new_id;
  perform public.write_audit('task_create', 'admin_task', new_id::text, null, jsonb_build_object('title', trim(p_title), 'due_at', coalesce(p_due, now())), null);
  return public.r_ok(jsonb_build_object('task_id', new_id));
end $$;

-- p_action: complete, dismiss, reopen, snooze (p_until), assign (p_assignee, null clears), note (p_note).
create or replace function public.admin_update_task(p_task uuid, p_action text, p_until timestamptz default null, p_assignee uuid default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.admin_tasks;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into t from public.admin_tasks where id = p_task for update;
  if not found then return public.r_err('NOT_FOUND', 'Task not found'); end if;
  case p_action
    when 'complete', 'dismiss' then
      if t.status <> 'open' then return public.r_err('ILLEGAL_TRANSITION', 'This task is already closed'); end if;
      update public.admin_tasks set status = case when p_action = 'complete' then 'done' else 'dismissed' end,
        resolved_by = auth.uid(), resolved_at = now() where id = p_task;
    when 'reopen' then
      if t.status = 'open' then return public.r_err('ILLEGAL_TRANSITION', 'This task is open'); end if;
      update public.admin_tasks set status = 'open', resolved_by = null, resolved_at = null where id = p_task;
    when 'snooze' then
      if t.status <> 'open' then return public.r_err('ILLEGAL_TRANSITION', 'Only an open task can be snoozed'); end if;
      if p_until is null or p_until <= now() then return public.r_err('INVALID_INPUT', 'Pick a time in the future'); end if;
      update public.admin_tasks set snoozed_until = p_until where id = p_task;
    when 'assign' then
      if p_assignee is not null and not exists (select 1 from public.profiles where id = p_assignee and role = 'admin' and status = 'active') then
        return public.r_err('INVALID_INPUT', 'Pick an admin');
      end if;
      update public.admin_tasks set assigned_to = p_assignee where id = p_task;
    when 'note' then
      if length(trim(coalesce(p_note, ''))) = 0 then return public.r_err('INVALID_INPUT', 'Write a note'); end if;
      update public.admin_tasks set note = left(trim(p_note), 2000) where id = p_task;
    else
      return public.r_err('INVALID_INPUT', 'Unknown task action');
  end case;
  perform public.write_audit('task_' || p_action, 'admin_task', p_task::text,
    jsonb_build_object('status', t.status, 'assigned_to', t.assigned_to, 'snoozed_until', t.snoozed_until),
    jsonb_build_object('until', p_until, 'assigned_to', p_assignee), nullif(trim(coalesce(p_note, '')), ''));
  return public.r_ok();
end $$;

-- =====================================================================================================
-- 2. Offers (P-23): an offer expires, and the walker can decline it. Admin still cannot force a shift.
-- =====================================================================================================
alter table public.offers
  add column expires_at timestamptz,
  add column reason text;
create index offers_shift_idx on public.offers (shift_id, status);

-- The web server checks eligibility (the shared G1/E5 rules in packages/core) before calling this, inside the
-- same transaction. This function re-checks what SQL can: an open future walk, an able walker, no block, no
-- duplicate live offer.
create or replace function public.admin_send_offer(p_shift uuid, p_walker uuid, p_reason text, p_expires_minutes integer default 120)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts; blk text; new_id uuid; exp timestamptz;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_expires_minutes is null or p_expires_minutes not between 15 and 1440 then return public.r_err('INVALID_INPUT', 'Pick how long the offer stays open'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.state <> 'open' then return public.r_err('ILLEGAL_TRANSITION', 'Only open walks can be offered'); end if;
  if sh.scheduled_start <= now() then return public.r_err('TOO_SOON', 'This walk has already started'); end if;
  blk := public.walker_claim_block(p_walker);
  if blk is not null then return public.r_err('NOT_ELIGIBLE', 'This walker cannot take walks right now'); end if;
  if exists (select 1 from public.household_walker_blocks b where b.household_id = sh.household_id and b.walker_id = p_walker) then
    return public.r_err('NOT_ELIGIBLE', 'This walker is blocked for this household');
  end if;
  if exists (select 1 from public.offers o where o.shift_id = p_shift and o.walker_id = p_walker and o.status = 'sent' and (o.expires_at is null or o.expires_at > now())) then
    return public.r_err('ALREADY_OFFERED', 'This walker already has an open offer for this walk');
  end if;
  exp := least(now() + make_interval(mins => p_expires_minutes), sh.scheduled_start);
  insert into public.offers (shift_id, walker_id, sent_by, expires_at, reason) values (p_shift, p_walker, auth.uid(), exp, trim(p_reason))
  returning id into new_id;
  perform public.outbox(p_walker, 'shift_offer', jsonb_build_object('shift_id', p_shift, 'offer_id', new_id, 'expires_at', exp), now(), 'offer:' || new_id);
  insert into public.shift_events (shift_id, event, actor_id, actor_role, payload)
  values (p_shift, 'offer_sent', auth.uid(), 'admin', jsonb_build_object('walker_id', p_walker, 'offer_id', new_id, 'expires_at', exp));
  perform public.write_audit('offer', 'shift', p_shift::text, null, jsonb_build_object('walker_id', p_walker, 'offer_id', new_id, 'expires_at', exp), trim(p_reason));
  return public.r_ok(jsonb_build_object('offer_id', new_id, 'expires_at', exp));
end $$;

-- The older entry point now goes through the same checks and expiry.
create or replace function public.admin_assign_offer(p_shift uuid, p_walker uuid, p_reason text)
returns jsonb language sql security definer set search_path = public as $$
  select public.admin_send_offer(p_shift, p_walker, p_reason, 120)
$$;

create or replace function public.accept_offer(p_offer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.offers;
begin
  select * into o from public.offers where id = p_offer for update;
  if not found or o.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This offer is not yours'); end if;
  if o.status <> 'sent' then return public.r_err('ILLEGAL_TRANSITION', 'This offer is closed'); end if;
  if o.expires_at is not null and o.expires_at <= now() then
    update public.offers set status = 'ignored', responded_at = now() where id = p_offer;
    return public.r_err('OFFER_EXPIRED', 'This offer has expired');
  end if;
  return public.claim_shift_internal(o.shift_id, auth.uid(), 'offer');
end $$;

create or replace function public.decline_offer(p_offer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.offers;
begin
  select * into o from public.offers where id = p_offer for update;
  if not found or o.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This offer is not yours'); end if;
  if o.status <> 'sent' then return public.r_err('ILLEGAL_TRANSITION', 'This offer is closed'); end if;
  update public.offers set status = 'ignored', responded_at = now() where id = p_offer;
  insert into public.shift_events (shift_id, event, actor_id, actor_role, payload)
  values (o.shift_id, 'offer_declined', auth.uid(), 'walker', jsonb_build_object('offer_id', o.id));
  return public.r_ok();
end $$;

-- =====================================================================================================
-- 3. Boost pay (P-22). A boost raises the rate; pay is rate x walker minutes, half up (E3). Within the band it
-- becomes the posted pay, which the 15-minute job never lowers (E4). Above the band it is an override with
-- the reason, as section F asks. Walkers who saved an open walk get a pay-increase notice.
-- =====================================================================================================
create or replace function public.admin_boost_pay(p_shift uuid, p_rate integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  band_max integer := coalesce(public.cfg_int('pay', 'bandMaxCentsPerHr'), 3000);
  new_pay integer;
  cur_pay integer;
  cur_rate integer;
  over boolean;
  keep_override boolean;
  fans integer := 0;
  f record;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_rate is null or p_rate not between 100 and 20000 then return public.r_err('INVALID_INPUT', 'Enter an hourly rate'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.state not in ('open', 'claimed') then return public.r_err('ILLEGAL_TRANSITION', 'Pay can change only before the walk'); end if;
  new_pay := (p_rate * sh.walker_minutes + 30) / 60;
  if sh.state = 'claimed' then
    cur_pay := coalesce(sh.pay_override_cents, sh.locked_pay_cents, sh.posted_pay_cents, 0);
    cur_rate := coalesce(sh.locked_rate_cents_per_hr, sh.posted_rate_cents_per_hr, 0);
  else
    cur_pay := coalesce(sh.pay_override_cents, sh.posted_pay_cents, 0);
    cur_rate := coalesce(sh.posted_rate_cents_per_hr, 0);
  end if;
  if new_pay <= cur_pay then return public.r_err('NOT_A_BOOST', 'The new rate must pay more than the walk pays now'); end if;
  over := p_rate > band_max;
  -- An override (above the band, or one already set) is what claim and drop-off pay, so it moves with the boost.
  keep_override := over or sh.pay_override_cents is not null;

  if sh.state = 'open' then
    update public.shifts set posted_rate_cents_per_hr = p_rate, posted_pay_cents = new_pay,
      pay_override_cents = case when keep_override then new_pay else null end,
      pay_override_reason = case when keep_override then trim(p_reason) else null end
    where id = sh.id;
    for f in select walker_id from public.shift_favorites where shift_id = sh.id loop
      perform public.outbox(f.walker_id, 'pay_increased', jsonb_build_object('shift_id', sh.id, 'hourly_cents', p_rate), now(),
        'boost:' || sh.id || ':' || p_rate || ':' || f.walker_id);
      fans := fans + 1;
    end loop;
  else
    update public.shifts set locked_pay_cents = new_pay, locked_rate_cents_per_hr = p_rate,
      pay_override_cents = case when keep_override then new_pay else null end,
      pay_override_reason = case when keep_override then trim(p_reason) else null end
    where id = sh.id;
  end if;
  insert into public.pay_history (shift_id, rate_cents_per_hr, pay_cents, computed_at) values (sh.id, p_rate, new_pay, clock_timestamp()) on conflict do nothing;
  insert into public.shift_events (shift_id, event, actor_id, actor_role, payload)
  values (sh.id, 'pay_boosted', auth.uid(), 'admin', jsonb_build_object('from_rate', cur_rate, 'to_rate', p_rate, 'from_pay', cur_pay, 'to_pay', new_pay, 'reason', trim(p_reason)));
  perform public.write_audit('boost_pay', 'shift', sh.id::text,
    jsonb_build_object('rate_cents_per_hr', cur_rate, 'pay_cents', cur_pay),
    jsonb_build_object('rate_cents_per_hr', p_rate, 'pay_cents', new_pay, 'above_band', over), trim(p_reason));
  return public.r_ok(jsonb_build_object(
    'rate_cents_per_hr', p_rate, 'pay_cents', new_pay, 'take_cents', sh.customer_price_cents - new_pay,
    'take_per_hr_cents', round(((sh.customer_price_cents - new_pay) * 60.0) / sh.walker_minutes)::integer,
    'above_band', over, 'notified', fans));
end $$;

-- =====================================================================================================
-- 4. Weather holds (G3): an optional list of ZIP codes (null means the whole service area), who lifted it and
-- why, and the owner's choice on O-18.
-- =====================================================================================================
alter table public.weather_holds
  add column zips text[] check (zips is null or cardinality(zips) between 1 and 20),
  add column lifted_by uuid references public.profiles (id),
  add column lift_reason text;

-- A hold for the whole area (no ZIP list). release_shift below uses the ZIP-aware form.
create or replace function public.in_weather_hold(p_start timestamptz) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.weather_holds w where w.lifted_at is null and w.zips is null and p_start >= w.starts_at and p_start < w.ends_at)
$$;
create or replace function public.in_weather_hold(p_start timestamptz, p_zip text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.weather_holds w
    where w.lifted_at is null and p_start >= w.starts_at and p_start < w.ends_at and (w.zips is null or p_zip = any (w.zips))
  )
$$;

create table public.weather_hold_choices (
  shift_id uuid primary key references public.shifts (id),
  household_id uuid not null references public.households (id),
  choice text not null check (choice in ('credit', 'refund', 'reschedule')),
  refund_cents integer not null default 0 check (refund_cents >= 0),
  new_shift_id uuid references public.shifts (id),
  chosen_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.weather_hold_choices enable row level security;
create policy weather_hold_choices_read on public.weather_hold_choices for select to authenticated
  using (household_id = public.my_household_id() or public.is_admin());

-- "Tue, Dec 2 at 7:00 AM" in Oakwood time, for the weather_hold notice.
create or replace function public.ny_label(p_at timestamptz) returns text language sql stable as $$
  select to_char(p_at at time zone 'America/New_York', 'Dy, Mon FMDD "at" FMHH12:MI AM')
$$;

-- One shift: cancelled with no fee, no penalty and no strike; the owner is credited in full (E9); the walker
-- is notified and is paid nothing. Returns the credit in cents (0 when the shift was not open or claimed).
create or replace function public.weather_hold_cancel_shift(p_shift uuid, p_hold uuid, p_by public.cancelled_by)
returns integer language plpgsql security definer set search_path = public as $$
declare sh public.shifts; h public.weather_holds;
begin
  select * into sh from public.shifts where id = p_shift for update;
  if not found or sh.state not in ('open', 'claimed') then return 0; end if;
  select * into h from public.weather_holds where id = p_hold;
  perform set_config('app.shift_event', 'weather_hold', true);
  perform set_config('app.shift_event_payload', jsonb_build_object('hold_id', p_hold, 'walker_id', sh.walker_id)::text, true);
  update public.shifts set state = 'cancelled', cancelled_at = now(), cancelled_by = p_by, cancel_reason = 'weather_hold',
    weather_hold_id = p_hold, cancel_fee_cents = 0, cancel_credit_cents = customer_price_cents, cancel_refund_cents = 0
  where id = sh.id;
  perform public.grant_credit(sh.household_id, sh.customer_price_cents, 'weather_hold', sh.id, sh.order_id, 'Weather hold', auth.uid());
  perform public.outbox(public.shift_owner(sh.id), 'weather_hold',
    jsonb_build_object('shift_id', sh.id, 'hold_id', p_hold, 'start', public.ny_label(h.starts_at), 'end', public.ny_label(h.ends_at)),
    now(), 'weather:' || sh.id);
  if sh.walker_id is not null then
    perform public.outbox(sh.walker_id, 'weather_hold',
      jsonb_build_object('shift_id', sh.id, 'hold_id', p_hold, 'start', public.ny_label(h.starts_at), 'end', public.ny_label(h.ends_at)),
      now(), 'weather-walker:' || sh.id || ':' || sh.walker_id);
    update public.chat_threads set closes_at = now() where shift_id = sh.id and walker_id = sh.walker_id;
  end if;
  return sh.customer_price_cents;
end $$;

-- The open and claimed shifts one hold covers right now.
create or replace function public.weather_hold_apply(p_hold uuid, p_by public.cancelled_by)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.weather_holds; s record; n integer := 0; credited integer := 0; c integer;
begin
  select * into h from public.weather_holds where id = p_hold;
  if not found or h.lifted_at is not null then return jsonb_build_object('cancelled', 0, 'credited_cents', 0); end if;
  for s in
    select sh.id from public.shifts sh join public.households hh on hh.id = sh.household_id
    where sh.state in ('open', 'claimed') and sh.scheduled_start >= h.starts_at and sh.scheduled_start < h.ends_at
      and (h.zips is null or hh.zip = any (h.zips))
    order by sh.scheduled_start
    for update of sh skip locked
  loop
    c := public.weather_hold_cancel_shift(s.id, h.id, p_by);
    if c > 0 or exists (select 1 from public.shifts where id = s.id and weather_hold_id = h.id) then
      n := n + 1;
      credited := credited + c;
    end if;
  end loop;
  return jsonb_build_object('cancelled', n, 'credited_cents', credited);
end $$;

-- Cron sweep (every 5 minutes): shifts that came into an active hold after it was declared (a plan week
-- billed later, a reschedule). A lifted hold is skipped, so lifting stops further cancellations.
create or replace function public.apply_weather_holds() returns jsonb
language plpgsql security definer set search_path = public as $$
declare h record; r jsonb; n integer := 0; credited integer := 0;
begin
  perform set_config('app.actor_role', 'system', true);
  for h in select id from public.weather_holds where lifted_at is null and ends_at > now() order by starts_at loop
    r := public.weather_hold_apply(h.id, 'system');
    n := n + (r ->> 'cancelled')::integer;
    credited := credited + (r ->> 'credited_cents')::integer;
  end loop;
  return jsonb_build_object('cancelled', n, 'credited_cents', credited);
end $$;

create or replace function public.declare_weather_hold(p_starts timestamptz, p_ends timestamptz, p_reason text, p_zips text[] default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare new_id uuid; zs text[]; r jsonb;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_starts is null or p_ends is null or p_ends <= p_starts then return public.r_err('INVALID_INPUT', 'The hold must end after it starts'); end if;
  if p_ends <= now() then return public.r_err('INVALID_INPUT', 'The hold must end in the future'); end if;
  if p_ends - p_starts > interval '7 days' then return public.r_err('INVALID_INPUT', 'A hold can last up to 7 days'); end if;
  zs := (select array_agg(distinct trim(z) order by trim(z)) from unnest(coalesce(p_zips, '{}')) z where trim(z) <> '');
  if zs is not null and exists (select 1 from unnest(zs) z where z !~ '^\d{5}$') then return public.r_err('INVALID_INPUT', 'Use 5-digit ZIP codes'); end if;
  perform set_config('app.actor_role', 'admin', true);
  insert into public.weather_holds (starts_at, ends_at, reason, created_by, zips) values (p_starts, p_ends, trim(p_reason), auth.uid(), zs)
  returning id into new_id;
  r := public.weather_hold_apply(new_id, 'admin');
  insert into public.admin_tasks (kind, title, note, due_at, weather_hold_id)
  values ('weather_hold', 'Follow up on the weather hold',
          format('%s walks cancelled and credited. Check owners who want a new time, and lift the hold early if the weather clears.', r ->> 'cancelled'),
          least(p_ends, now() + interval '1 day'), new_id);
  perform public.write_audit('declare_weather_hold', 'weather_hold', new_id::text, null,
    jsonb_build_object('starts_at', p_starts, 'ends_at', p_ends, 'zips', zs) || r, trim(p_reason));
  return public.r_ok(jsonb_build_object('hold_id', new_id) || r);
end $$;

create or replace function public.lift_weather_hold(p_hold uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.weather_holds;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  select * into h from public.weather_holds where id = p_hold for update;
  if not found then return public.r_err('NOT_FOUND', 'Hold not found'); end if;
  if h.lifted_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'This hold is already lifted'); end if;
  update public.weather_holds set lifted_at = now(), lifted_by = auth.uid(), lift_reason = trim(p_reason) where id = p_hold;
  perform public.write_audit('lift_weather_hold', 'weather_hold', p_hold::text, jsonb_build_object('lifted_at', null), jsonb_build_object('lifted_at', now()), trim(p_reason));
  return public.r_ok();
end $$;

-- E6 release, as in 0017, with the hold checked against the household's ZIP code.
create or replace function public.release_shift(p_shift uuid, p_reason text default 'walker')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  free_h numeric := coalesce(public.cfg_num('penalties', 'lateCancelHours'), 24);
  penalized boolean := false;
  deactivated boolean := false;
  why text := left(coalesce(nullif(trim(p_reason), ''), 'walker'), 60);
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'claimed' then return public.r_err('ILLEGAL_TRANSITION', 'Only a claimed walk can be released'); end if;

  if not public.in_weather_hold(sh.scheduled_start, (select zip from public.households where id = sh.household_id))
     and sh.scheduled_start - now() < make_interval(secs => (free_h * 3600)::integer) then
    penalized := true;
    insert into public.deductions (walker_id, shift_id, amount_cents, reason)
    values (sh.walker_id, sh.id, coalesce(public.cfg_int('penalties', 'lateCancelCents'), 1000), 'late_cancel');
    insert into public.strikes (walker_id, shift_id, kind) values (sh.walker_id, sh.id, 'late_cancel');
  end if;

  perform set_config('app.shift_event', 'released', true);
  perform set_config('app.shift_event_payload', jsonb_build_object('reason', why, 'penalized', penalized)::text, true);
  update public.shifts set state = 'open', walker_id = null, claimed_at = null, claim_source = null,
    locked_pay_cents = null, locked_rate_cents_per_hr = null where id = sh.id;
  update public.chat_threads set closes_at = now() where shift_id = sh.id and walker_id = sh.walker_id;

  if sh.scheduled_start - now() < interval '24 hours' then
    perform public.outbox(public.shift_owner(sh.id), 'shift_released', jsonb_build_object('shift_id', sh.id));
  end if;
  if penalized then
    perform public.outbox(sh.walker_id, 'strike_added', jsonb_build_object('shift_id', sh.id));
    deactivated := public.apply_strike_rule(sh.walker_id);
  end if;
  return public.r_ok(jsonb_build_object('penalized', penalized, 'deactivated', deactivated));
end $$;

-- =====================================================================================================
-- 5. Incidents (G2): location, an idempotency key for reports queued offline, the outcome, a support ticket
-- link, and an append-only actions log for the timeline.
-- =====================================================================================================
alter table public.incidents
  add column lat double precision check (lat is null or lat between -90 and 90),
  add column lng double precision check (lng is null or lng between -180 and 180),
  add column client_ref uuid,
  add column client_reported_at timestamptz,
  add column outcome text,
  add column support_ticket_id uuid references public.support_tickets (id);
create unique index incidents_client_ref_uidx on public.incidents (reporter_id, client_ref) where client_ref is not null;
create index incidents_status_idx on public.incidents (status, created_at);

create table public.incident_actions (
  id bigint generated always as identity primary key,
  incident_id uuid not null references public.incidents (id),
  actor_id uuid references public.profiles (id),
  kind text not null check (kind in ('reported', 'acknowledged', 'escalated', 'note', 'checklist', 'owner_message', 'walker_message',
                                     'call_owner', 'call_walker', 'ticket_linked', 'shift_released', 'resolved')),
  body text,
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.incident_actions enable row level security;
create index incident_actions_incident_idx on public.incident_actions (incident_id, id);
create trigger incident_actions_append_only before update or delete on public.incident_actions for each row execute function public.block_mutation();
create policy incident_actions_admin_read on public.incident_actions for select to authenticated using (public.is_admin());

-- The incident types the walker app and the runbook use. Keep in step with lib/incidentTypes.ts (a test checks).
create or replace function public.incident_types() returns text[] language sql immutable as $$
  select array['person_danger', 'dog_injury', 'dog_loose', 'bite', 'walker_hurt', 'access_problem', 'wrong_dog', 'property',
               'unsafe', 'neglect', 'access_leak', 'owner_emergency', 'other']
$$;

-- A walker hurt or sick cannot walk: their claimed walks in the next 24 hours re-open with no deduction and
-- no strike (G2: the missed shift carries no penalty), admin gets a task to find cover, and any late-cancel
-- or no-show strike already on the reported walk is voided.
create or replace function public.incident_release_walker(p_incident uuid, p_walker uuid, p_shift uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare s public.shifts; n integer := 0;
begin
  for s in select * from public.shifts
    where walker_id = p_walker and state = 'claimed' and scheduled_start < now() + interval '24 hours'
    order by scheduled_start for update
  loop
    perform set_config('app.shift_event', 'released_no_penalty', true);
    perform set_config('app.shift_event_payload', jsonb_build_object('reason', 'walker_injury', 'penalized', false, 'incident_id', p_incident)::text, true);
    update public.shifts set state = 'open', walker_id = null, claimed_at = null, claim_source = null,
      locked_pay_cents = null, locked_rate_cents_per_hr = null where id = s.id;
    update public.chat_threads set closes_at = now() where shift_id = s.id and walker_id = p_walker;
    perform public.outbox(public.shift_owner(s.id), 'shift_released', jsonb_build_object('shift_id', s.id), now(), 'injury-release:' || s.id || ':' || p_walker);
    insert into public.admin_tasks (kind, title, note, due_at, shift_id, household_id, incident_id)
    values ('book_replacement', 'Find another walker', 'The walker reported an injury or illness. No penalty.', now(), s.id, s.household_id, p_incident);
    insert into public.incident_actions (incident_id, kind, body, data) values (p_incident, 'shift_released', 'Walk re-opened with no penalty', jsonb_build_object('shift_id', s.id));
    n := n + 1;
  end loop;
  if p_shift is not null then
    update public.strikes set voided_at = now(), void_reason = 'walker_injury' where shift_id = p_shift and walker_id = p_walker and voided_at is null;
    update public.deductions set waived_at = now(), waived_reason = 'walker_injury' where shift_id = p_shift and walker_id = p_walker and waived_at is null;
  end if;
  return n;
end $$;

-- Report a problem (W-14, P-14). The walker (or an admin) calls it as themselves. A report queued offline is
-- sent again with the same client_ref, which returns the first report instead of a second one.
create or replace function public.file_incident(
  p_shift uuid, p_type text, p_severity public.incident_severity, p_note text, p_photos text[] default '{}',
  p_lat double precision default null, p_lng double precision default null, p_client_ref uuid default null, p_client_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  r public.user_role;
  sh public.shifts;
  existing uuid;
  new_id uuid;
  released integer := 0;
begin
  if me is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select role into r from public.profiles where id = me and deleted_at is null;
  if r is null or r not in ('walker', 'admin') then return public.r_err('FORBIDDEN', 'Walkers report problems from the walker app'); end if;
  if p_type is null or not (p_type = any (public.incident_types())) then return public.r_err('INVALID_INPUT', 'Pick what happened'); end if;
  if p_severity is null then return public.r_err('INVALID_INPUT', 'Pick how serious it is'); end if;
  if length(trim(coalesce(p_note, ''))) = 0 then return public.r_err('INVALID_INPUT', 'Say what happened'); end if;
  if length(p_note) > 4000 then return public.r_err('INVALID_INPUT', 'Keep the note under 4000 characters'); end if;
  if cardinality(coalesce(p_photos, '{}')) > 6 or exists (select 1 from unnest(coalesce(p_photos, '{}')) p where length(coalesce(p, '')) not between 1 and 300) then
    return public.r_err('INVALID_INPUT', 'Attach up to 6 photos');
  end if;
  if (p_lat is null) <> (p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return public.r_err('INVALID_INPUT', 'The location is not valid');
  end if;
  if p_client_ref is not null then
    select id into existing from public.incidents where reporter_id = me and client_ref = p_client_ref;
    if existing is not null then return public.r_ok(jsonb_build_object('incident_id', existing, 'duplicate', true)); end if;
  end if;
  if p_shift is not null then
    select * into sh from public.shifts where id = p_shift;
    if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
    if r <> 'admin' and sh.walker_id is distinct from me then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  end if;

  insert into public.incidents (shift_id, reporter_id, type, severity, note, photo_paths, lat, lng, client_ref, client_reported_at)
  values (p_shift, me, p_type, p_severity, trim(p_note), coalesce(p_photos, '{}'), p_lat, p_lng, p_client_ref, least(coalesce(p_client_at, now()), now()))
  returning id into new_id;
  insert into public.incident_actions (incident_id, actor_id, kind, body, data)
  values (new_id, me, 'reported', trim(p_note), jsonb_build_object('type', p_type, 'severity', p_severity, 'queued_at', p_client_at));
  perform public.outbox(null, 'incident_reported', jsonb_build_object('incident_id', new_id, 'type', p_type, 'severity', p_severity), now(), 'incident:' || new_id, 'admins');
  insert into public.admin_tasks (kind, title, note, due_at, shift_id, household_id, incident_id)
  values ('incident', 'Handle the incident report', left(trim(p_note), 300), now(), p_shift, sh.household_id, new_id);
  if p_type = 'walker_hurt' and r = 'walker' then
    released := public.incident_release_walker(new_id, me, p_shift);
  end if;
  return public.r_ok(jsonb_build_object('incident_id', new_id, 'duplicate', false, 'released', released));
end $$;

-- The older entry point now files through the same path.
create or replace function public.report_incident(p_shift uuid, p_type text, p_severity public.incident_severity, p_note text, p_photos text[] default '{}')
returns jsonb language sql security definer set search_path = public as $$
  select public.file_incident(p_shift, p_type, p_severity, p_note, p_photos, null, null, null, null)
$$;

create or replace function public.admin_acknowledge_incident(p_incident uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.incidents;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into i from public.incidents where id = p_incident for update;
  if not found then return public.r_err('NOT_FOUND', 'Incident not found'); end if;
  if i.status <> 'open' then return public.r_err('ILLEGAL_TRANSITION', 'This incident is already acknowledged'); end if;
  update public.incidents set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = auth.uid() where id = p_incident;
  insert into public.incident_actions (incident_id, actor_id, kind) values (p_incident, auth.uid(), 'acknowledged');
  perform public.write_audit('acknowledge_incident', 'incident', p_incident::text, jsonb_build_object('status', i.status), jsonb_build_object('status', 'acknowledged'), null);
  return public.r_ok(jsonb_build_object('acknowledged_at', now()));
end $$;

-- Notes, checklist ticks, calls and messages while the incident is open. A resolved incident refuses them.
-- owner_message and walker_message queue the notice to that person; the body is the message they get.
create or replace function public.admin_incident_action(p_incident uuid, p_kind text, p_body text default null, p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.incidents; owner uuid; new_id bigint;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_kind not in ('note', 'checklist', 'owner_message', 'walker_message', 'call_owner', 'call_walker') then return public.r_err('INVALID_INPUT', 'Unknown action'); end if;
  select * into i from public.incidents where id = p_incident for update;
  if not found then return public.r_err('NOT_FOUND', 'Incident not found'); end if;
  if i.status = 'resolved' then return public.r_err('RESOLVED_IMMUTABLE', 'This incident is resolved and cannot change'); end if;
  if p_kind in ('note', 'owner_message', 'walker_message') and length(trim(coalesce(p_body, ''))) = 0 then return public.r_err('INVALID_INPUT', 'Write the message'); end if;
  if length(coalesce(p_body, '')) > 2000 then return public.r_err('INVALID_INPUT', 'Keep it under 2000 characters'); end if;
  if p_kind = 'owner_message' then
    owner := case when i.shift_id is null then null else public.shift_owner(i.shift_id) end;
    if owner is null then return public.r_err('INVALID_INPUT', 'This report has no walk, so there is no owner to message'); end if;
  end if;
  insert into public.incident_actions (incident_id, actor_id, kind, body, data)
  values (p_incident, auth.uid(), p_kind, nullif(trim(coalesce(p_body, '')), ''), coalesce(p_data, '{}'))
  returning id into new_id;
  if p_kind = 'owner_message' then
    perform public.outbox(owner, 'incident_owner_update', jsonb_build_object('incident_id', p_incident, 'shift_id', i.shift_id, 'body', trim(p_body)), now(), 'incident-owner:' || new_id);
    update public.incidents set owner_notified_at = coalesce(owner_notified_at, now()) where id = p_incident;
  elsif p_kind = 'walker_message' then
    perform public.outbox(i.reporter_id, 'incident_walker_update', jsonb_build_object('incident_id', p_incident, 'shift_id', i.shift_id, 'body', trim(p_body)), now(), 'incident-walker:' || new_id);
  end if;
  perform public.write_audit('incident_' || p_kind, 'incident', p_incident::text, null, jsonb_build_object('action_id', new_id) || coalesce(p_data, '{}'), null);
  return public.r_ok(jsonb_build_object('action_id', new_id));
end $$;

create or replace function public.admin_link_incident_ticket(p_incident uuid, p_ticket uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i public.incidents;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into i from public.incidents where id = p_incident for update;
  if not found then return public.r_err('NOT_FOUND', 'Incident not found'); end if;
  if i.status = 'resolved' then return public.r_err('RESOLVED_IMMUTABLE', 'This incident is resolved and cannot change'); end if;
  if p_ticket is not null and not exists (select 1 from public.support_tickets where id = p_ticket) then return public.r_err('NOT_FOUND', 'Ticket not found'); end if;
  update public.incidents set support_ticket_id = p_ticket where id = p_incident;
  insert into public.incident_actions (incident_id, actor_id, kind, data) values (p_incident, auth.uid(), 'ticket_linked', jsonb_build_object('ticket_id', p_ticket));
  perform public.write_audit('incident_link_ticket', 'incident', p_incident::text, jsonb_build_object('ticket_id', i.support_ticket_id), jsonb_build_object('ticket_id', p_ticket), null);
  return public.r_ok();
end $$;

-- P-24. After this the row cannot change (incidents_immutable trigger).
create or replace function public.admin_resolve_incident(p_incident uuid, p_outcome text, p_note text, p_follow_up boolean default false, p_notify boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.incidents; owner uuid; task_id uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_outcome is null or p_outcome !~ '^[a-z_]{2,40}$' then return public.r_err('INVALID_INPUT', 'Pick the outcome'); end if;
  if length(trim(coalesce(p_note, ''))) < 3 then return public.r_err('REASON_REQUIRED', 'Add a resolution note'); end if;
  select * into i from public.incidents where id = p_incident for update;
  if not found then return public.r_err('NOT_FOUND', 'Incident not found'); end if;
  if i.status = 'resolved' then return public.r_err('RESOLVED_IMMUTABLE', 'Incident already resolved'); end if;
  insert into public.incident_actions (incident_id, actor_id, kind, body, data)
  values (p_incident, auth.uid(), 'resolved', trim(p_note), jsonb_build_object('outcome', p_outcome, 'follow_up', p_follow_up, 'notified', p_notify));
  update public.incidents set status = 'resolved', resolved_at = now(), outcome = p_outcome, resolution_note = trim(p_note),
    follow_up_needed = coalesce(p_follow_up, false),
    acknowledged_at = coalesce(acknowledged_at, now()), acknowledged_by = coalesce(acknowledged_by, auth.uid())
  where id = p_incident;
  update public.admin_tasks set status = 'done', resolved_by = auth.uid(), resolved_at = now()
  where incident_id = p_incident and kind = 'incident' and status = 'open';
  if p_follow_up then
    insert into public.admin_tasks (kind, title, note, due_at, shift_id, household_id, incident_id, created_by)
    values ('incident_follow_up', 'Follow up on a resolved incident', trim(p_note), now() + interval '1 day', i.shift_id,
            (select household_id from public.shifts where id = i.shift_id), p_incident, auth.uid())
    returning id into task_id;
  end if;
  if p_notify then
    owner := case when i.shift_id is null then null else public.shift_owner(i.shift_id) end;
    if owner is not null then
      perform public.outbox(owner, 'incident_resolved', jsonb_build_object('incident_id', p_incident, 'shift_id', i.shift_id), now(), 'incident-resolved-owner:' || p_incident);
    end if;
    perform public.outbox(i.reporter_id, 'incident_resolved', jsonb_build_object('incident_id', p_incident, 'shift_id', i.shift_id), now(), 'incident-resolved-reporter:' || p_incident);
  end if;
  perform public.write_audit('resolve_incident', 'incident', p_incident::text, jsonb_build_object('status', i.status),
    jsonb_build_object('status', 'resolved', 'outcome', p_outcome, 'follow_up_task', task_id, 'notified', p_notify), trim(p_note));
  return public.r_ok(jsonb_build_object('follow_up_task_id', task_id));
end $$;

-- G2 escalation, as in 0010, also logged on the incident's timeline.
create or replace function public.escalate_incidents() returns integer
language plpgsql security definer set search_path = public as $$
declare i record; n integer := 0;
begin
  for i in select id from public.incidents where status = 'open' and severity in ('urgent', 'emergency') and escalated_at is null
      and created_at < now() - make_interval(mins => coalesce(public.cfg_int('incidents', 'ackMinutes'), 5))
      for update skip locked loop
    update public.incidents set escalated_at = now() where id = i.id;
    insert into public.incident_actions (incident_id, kind, body) values (i.id, 'escalated', 'Not acknowledged in time. On-call phone alerted.');
    perform public.outbox(null, 'incident_unacknowledged', jsonb_build_object('incident_id', i.id), now(), 'incident-esc:' || i.id, 'oncall');
    n := n + 1;
  end loop;
  return n;
end $$;

-- =====================================================================================================
-- 6. Grants
-- =====================================================================================================
revoke execute on function
  public.admin_create_task(text, text, timestamptz, uuid, uuid, uuid),
  public.admin_update_task(uuid, text, timestamptz, uuid, text),
  public.admin_send_offer(uuid, uuid, text, integer),
  public.admin_assign_offer(uuid, uuid, text),
  public.accept_offer(uuid),
  public.decline_offer(uuid),
  public.admin_boost_pay(uuid, integer, text),
  public.in_weather_hold(timestamptz),
  public.in_weather_hold(timestamptz, text),
  public.ny_label(timestamptz),
  public.weather_hold_cancel_shift(uuid, uuid, public.cancelled_by),
  public.weather_hold_apply(uuid, public.cancelled_by),
  public.apply_weather_holds(),
  public.declare_weather_hold(timestamptz, timestamptz, text, text[]),
  public.lift_weather_hold(uuid, text),
  public.release_shift(uuid, text),
  public.incident_types(),
  public.incident_release_walker(uuid, uuid, uuid),
  public.file_incident(uuid, text, public.incident_severity, text, text[], double precision, double precision, uuid, timestamptz),
  public.report_incident(uuid, text, public.incident_severity, text, text[]),
  public.admin_acknowledge_incident(uuid),
  public.admin_incident_action(uuid, text, text, jsonb),
  public.admin_link_incident_ticket(uuid, uuid),
  public.admin_resolve_incident(uuid, text, text, boolean, boolean),
  public.escalate_incidents()
from public, anon;
grant execute on function
  public.admin_create_task(text, text, timestamptz, uuid, uuid, uuid),
  public.admin_update_task(uuid, text, timestamptz, uuid, text),
  public.admin_send_offer(uuid, uuid, text, integer),
  public.admin_assign_offer(uuid, uuid, text),
  public.accept_offer(uuid),
  public.decline_offer(uuid),
  public.admin_boost_pay(uuid, integer, text),
  public.in_weather_hold(timestamptz),
  public.in_weather_hold(timestamptz, text),
  public.ny_label(timestamptz),
  public.declare_weather_hold(timestamptz, timestamptz, text, text[]),
  public.lift_weather_hold(uuid, text),
  public.release_shift(uuid, text),
  public.incident_types(),
  public.file_incident(uuid, text, public.incident_severity, text, text[], double precision, double precision, uuid, timestamptz),
  public.report_incident(uuid, text, public.incident_severity, text, text[]),
  public.admin_acknowledge_incident(uuid),
  public.admin_incident_action(uuid, text, text, jsonb),
  public.admin_link_incident_ticket(uuid, uuid),
  public.admin_resolve_incident(uuid, text, text, boolean, boolean)
to authenticated, service_role;
-- System steps: the cron sweep, the per-shift cancel and the injury release run only inside trusted paths.
grant execute on function
  public.weather_hold_cancel_shift(uuid, uuid, public.cancelled_by),
  public.weather_hold_apply(uuid, public.cancelled_by),
  public.apply_weather_holds(),
  public.incident_release_walker(uuid, uuid, uuid),
  public.escalate_incidents()
to service_role;
