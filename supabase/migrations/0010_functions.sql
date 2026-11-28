-- 0010 Server functions (section F). Walker-app actions run here so the claim is one atomic UPDATE.
-- Money-moving owner and admin actions (cancel fees, reschedules, charges) run in the web server with
-- packages/core and call the system helpers below inside one transaction.

-- Chat threads are per shift and walker, so a re-posted shift opens a fresh thread for the new walker.
alter table public.chat_threads drop constraint chat_threads_shift_id_key;
create unique index chat_threads_shift_walker_uidx on public.chat_threads (shift_id, walker_id);

-- Notification outbox: SQL records what happened; the dispatcher renders copy from packages/core/notifyText.ts.
create table public.notification_outbox (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles (id) on delete cascade,
  audience text not null default 'user' check (audience in ('user', 'admins', 'oncall')),
  kind text not null,
  data jsonb not null default '{}'::jsonb,
  send_after timestamptz not null default now(),
  dedupe_key text unique,
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
alter table public.notification_outbox enable row level security;
create policy outbox_admin_read on public.notification_outbox for select to authenticated using (public.is_admin());
create index outbox_pending_idx on public.notification_outbox (send_after) where processed_at is null;

-- ---------- result helpers ----------
create or replace function public.r_ok(data jsonb default '{}'::jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('ok', true, 'data', data)
$$;
create or replace function public.r_err(code text, message text) returns jsonb language sql immutable as $$
  select jsonb_build_object('ok', false, 'code', code, 'message', message)
$$;

create or replace function public.haversine_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable as $$
  select 2 * 6371008.8 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  )))
$$;

create or replace function public.size_rank(s public.size_class) returns integer language sql immutable as $$
  select array_position(array['small', 'medium', 'large', 'giant']::public.size_class[], s)
$$;

create or replace function public.outbox(p_user uuid, p_kind text, p_data jsonb default '{}'::jsonb, p_after timestamptz default now(), p_dedupe text default null, p_audience text default 'user')
returns void language sql security definer set search_path = public as $$
  insert into public.notification_outbox (user_id, audience, kind, data, send_after, dedupe_key)
  values (p_user, p_audience, p_kind, p_data, p_after, p_dedupe)
  on conflict (dedupe_key) do nothing
$$;

create or replace function public.shift_owner(p_shift uuid) returns uuid language sql stable security definer set search_path = public as $$
  select h.owner_id from public.shifts s join public.households h on h.id = s.household_id where s.id = p_shift
$$;

create or replace function public.in_weather_hold(p_start timestamptz) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.weather_holds w where w.lifted_at is null and p_start >= w.starts_at and p_start < w.ends_at)
$$;

-- Why a walker cannot claim right now, or null.
create or replace function public.walker_claim_block(p_walker uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.id is null or p.role <> 'walker' then 'FORBIDDEN'
    when p.status = 'deactivated' then 'DEACTIVATED'
    when p.status <> 'active' or w.approved_at is null then 'NOT_APPROVED'
    when coalesce(w.agreement_version, 0) < coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) then 'AGREEMENT_REQUIRED'
    when w.training_completed_at is null or coalesce(w.training_version, 0) < coalesce(public.cfg_int('training', 'version'), 1) then 'TRAINING_REQUIRED'
    else null
  end
  from (select p_walker as id) x
  left join public.profiles p on p.id = x.id
  left join public.walker_profiles w on w.user_id = x.id
$$;

-- ---------- deactivation (E6) ----------
create or replace function public.apply_strike_rule(p_walker uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  n integer;
  s record;
begin
  select count(*) into n from public.strikes
  where walker_id = p_walker and voided_at is null
    and created_at > now() - make_interval(days => coalesce(public.cfg_int('penalties', 'strikeWindowDays'), 60));
  if n < coalesce(public.cfg_int('penalties', 'strikesToDeactivate'), 3) then return false; end if;
  if exists (select 1 from public.profiles where id = p_walker and status = 'deactivated') then return true; end if;

  update public.profiles set status = 'deactivated', deactivated_at = now(), deactivation_reason = 'three_strikes' where id = p_walker;
  perform set_config('app.shift_event', 'released_deactivated', true);
  for s in select id from public.shifts where walker_id = p_walker and state = 'claimed' and scheduled_start > now() loop
    update public.shifts set state = 'open', walker_id = null, claimed_at = null, claim_source = null,
      locked_pay_cents = null, locked_rate_cents_per_hr = null where id = s.id;
    update public.chat_threads set closes_at = now() where shift_id = s.id and walker_id = p_walker;
  end loop;
  perform public.outbox(p_walker, 'deactivated', '{}'::jsonb, now(), 'deactivated:' || p_walker);
  perform public.outbox(null, 'walker_deactivated', jsonb_build_object('walker_id', p_walker), now(), null, 'admins');
  insert into public.audit_log (actor_id, action, entity, entity_id, after, reason)
  values (null, 'deactivate', 'profile', p_walker::text, jsonb_build_object('status', 'deactivated', 'strikes', n), 'three_strikes');
  return true;
end $$;

-- ---------- claim (F) ----------
create or replace function public.claim_shift_internal(p_shift uuid, p_walker uuid, p_source public.claim_source default 'board')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  blk text;
  sh public.shifts;
  wp public.walker_profiles;
  buffer_min integer := coalesce(public.cfg_int('pay', 'conflictBufferMinutes'), 10);
  waiver_h numeric := coalesce(public.cfg_num('penalties', 'waiverHoursBeforeStart'), 2);
  st record;
begin
  blk := public.walker_claim_block(p_walker);
  if blk is not null then return public.r_err(blk, 'This account cannot take walks right now'); end if;

  -- One claim at a time per walker, so two parallel claims cannot overlap.
  perform pg_advisory_xact_lock(hashtextextended('walker:' || p_walker::text, 0));

  select * into sh from public.shifts where id = p_shift;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.state <> 'open' then return public.r_err('ALREADY_CLAIMED', 'Someone else just took this walk'); end if;
  if sh.scheduled_start <= now() then return public.r_err('TOO_SOON', 'This walk has already started'); end if;
  if exists (select 1 from public.household_walker_blocks b where b.household_id = sh.household_id and b.walker_id = p_walker) then
    return public.r_err('BLOCKED_BY_OWNER', 'This walk is not available to you');
  end if;
  select * into wp from public.walker_profiles where user_id = p_walker;
  if sh.dog_count > wp.max_dogs or public.size_rank(sh.max_size_class) > public.size_rank(wp.max_size_class::public.size_class) then
    return public.r_err('LIMITS_EXCEEDED', 'This walk is outside your dog limits');
  end if;
  if exists (
    select 1 from public.shifts o
    where o.walker_id = p_walker and o.id <> sh.id and o.state in ('claimed', 'arrived', 'walking', 'dropping_off')
      and tstzrange(o.scheduled_start - make_interval(mins => buffer_min), o.scheduled_start + make_interval(mins => o.duration_min + buffer_min))
          && tstzrange(sh.scheduled_start, sh.scheduled_start + make_interval(mins => sh.duration_min))
  ) then
    return public.r_err('OVERLAP', 'This walk overlaps one you already have');
  end if;

  perform set_config('app.shift_event', 'claimed', true);
  perform set_config('app.shift_event_payload', jsonb_build_object('source', p_source)::text, true);
  update public.shifts set
    state = 'claimed', walker_id = p_walker, claimed_at = now(), claim_source = p_source,
    locked_pay_cents = coalesce(pay_override_cents, posted_pay_cents),
    locked_rate_cents_per_hr = posted_rate_cents_per_hr
  where id = p_shift and state = 'open'
  returning * into sh;
  if not found then return public.r_err('ALREADY_CLAIMED', 'Someone else just took this walk'); end if;

  -- E6 waiver: a late-cancel strike on this shift is voided when it is reclaimed 2+ hours before start.
  if sh.scheduled_start - now() >= make_interval(secs => (waiver_h * 3600)::integer) then
    for st in select id, walker_id from public.strikes where shift_id = sh.id and kind = 'late_cancel' and voided_at is null and walker_id <> p_walker loop
      update public.strikes set voided_at = now(), void_reason = 'auto_waiver_reclaimed' where id = st.id;
      update public.deductions set waived_at = now(), waived_reason = 'auto_waiver_reclaimed'
      where shift_id = sh.id and walker_id = st.walker_id and waived_at is null;
    end loop;
  end if;

  insert into public.chat_threads (shift_id, owner_id, walker_id) values (sh.id, public.shift_owner(sh.id), p_walker)
  on conflict (shift_id, walker_id) do update set closes_at = null;
  update public.offers set status = 'accepted', responded_at = now() where shift_id = sh.id and walker_id = p_walker and status = 'sent';
  perform public.outbox(public.shift_owner(sh.id), 'walker_confirmed', jsonb_build_object('shift_id', sh.id, 'walker_id', p_walker));
  if p_source = 'auto_book' then perform public.outbox(p_walker, 'auto_booked', jsonb_build_object('shift_id', sh.id)); end if;

  return public.r_ok(jsonb_build_object('shift_id', sh.id, 'locked_pay_cents', sh.locked_pay_cents, 'locked_rate_cents_per_hr', sh.locked_rate_cents_per_hr, 'version', sh.version));
end $$;

create or replace function public.claim_shift(p_shift uuid, p_source public.claim_source default 'board')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  if p_source = 'auto_book' then return public.r_err('FORBIDDEN', 'Auto-book claims are made by the system'); end if;
  return public.claim_shift_internal(p_shift, auth.uid(), p_source);
end $$;

-- ---------- release (E6) ----------
create or replace function public.release_shift(p_shift uuid, p_reason text default 'walker')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  free_h numeric := coalesce(public.cfg_num('penalties', 'lateCancelHours'), 24);
  penalized boolean := false;
  deactivated boolean := false;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'claimed' then return public.r_err('ILLEGAL_TRANSITION', 'Only a claimed walk can be released'); end if;

  if p_reason = 'walker' and not public.in_weather_hold(sh.scheduled_start)
     and sh.scheduled_start - now() < make_interval(secs => (free_h * 3600)::integer) then
    penalized := true;
    insert into public.deductions (walker_id, shift_id, amount_cents, reason)
    values (sh.walker_id, sh.id, coalesce(public.cfg_int('penalties', 'lateCancelCents'), 1000), 'late_cancel');
    insert into public.strikes (walker_id, shift_id, kind) values (sh.walker_id, sh.id, 'late_cancel');
  end if;

  perform set_config('app.shift_event', 'released', true);
  perform set_config('app.shift_event_payload', jsonb_build_object('reason', p_reason, 'penalized', penalized)::text, true);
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

-- ---------- active shift ----------
create or replace function public.mark_arrived(p_shift uuid, p_lat double precision, p_lng double precision, p_manual boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  h public.households;
  tol double precision := coalesce(public.cfg_num('geo', 'serverArrivalToleranceM'), 100);
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'claimed' then return public.r_err('ILLEGAL_TRANSITION', 'You can mark arrival only on a claimed walk'); end if;
  select * into h from public.households where id = sh.household_id;
  if not p_manual and (p_lat is null or h.lat is null or public.haversine_m(p_lat, p_lng, h.lat, h.lng) > tol) then
    return public.r_err('TOO_FAR_FROM_HOME', 'You are not at the home yet');
  end if;
  perform set_config('app.shift_event', case when p_manual then 'arrived_manual' else 'arrived' end, true);
  update public.shifts set state = 'arrived', arrived_at = now(), manual_arrival = p_manual where id = sh.id;
  perform public.outbox(public.shift_owner(sh.id), 'walker_arrived', jsonb_build_object('shift_id', sh.id));
  return public.r_ok(jsonb_build_object('arrived_at', now(), 'flagged', p_manual));
end $$;

create or replace function public.mark_walk_started(p_shift uuid, p_manual boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'arrived' then return public.r_err('ILLEGAL_TRANSITION', 'Mark arrival first'); end if;
  perform set_config('app.shift_event', case when p_manual then 'walk_started_manual' else 'walk_started' end, true);
  update public.shifts set state = 'walking', walk_started_at = now(), manual_start = p_manual,
    halfway_due_at = now() + make_interval(secs => sh.duration_min * 30) where id = sh.id;
  perform public.outbox(public.shift_owner(sh.id), 'walk_started', jsonb_build_object('shift_id', sh.id));
  return public.r_ok(jsonb_build_object('halfway_due_at', now() + make_interval(secs => sh.duration_min * 30)));
end $$;

create or replace function public.post_location_points(p_shift uuid, p_points jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts; n integer;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state not in ('arrived', 'walking', 'dropping_off') then return public.r_err('ILLEGAL_TRANSITION', 'Tracking is not active'); end if;
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) > 500 then return public.r_err('INVALID_INPUT', 'Send up to 500 points'); end if;
  insert into public.location_points (shift_id, lat, lng, accuracy_m, speed_mps, recorded_at)
  select sh.id, (p ->> 'lat')::double precision, (p ->> 'lng')::double precision, (p ->> 'accuracy_m')::real,
         (p ->> 'speed_mps')::real, (p ->> 'recorded_at')::timestamptz
  from jsonb_array_elements(p_points) p
  where (p ->> 'recorded_at')::timestamptz >= sh.arrived_at
    and (p ->> 'lat')::double precision between -90 and 90 and (p ->> 'lng')::double precision between -180 and 180;
  get diagnostics n = row_count;
  return public.r_ok(jsonb_build_object('stored', n, 'discarded', jsonb_array_length(p_points) - n));
end $$;

create or replace function public.submit_halfway(p_shift uuid, p_photo_path text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'walking' then return public.r_err('ILLEGAL_TRANSITION', 'The walk is not under way'); end if;
  if sh.halfway_done_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'Halfway update already sent'); end if;
  if coalesce(trim(p_photo_path), '') = '' or coalesce(trim(p_note), '') = '' then return public.r_err('INVALID_INPUT', 'Add a photo and a note'); end if;
  if p_photo_path not like sh.id::text || '/%' then return public.r_err('INVALID_INPUT', 'Photo must belong to this walk'); end if;
  insert into public.walk_updates (shift_id, kind, photo_path, note) values (sh.id, 'halfway', p_photo_path, trim(p_note));
  update public.shifts set halfway_done_at = now() where id = sh.id;
  perform public.outbox(public.shift_owner(sh.id), 'halfway_update', jsonb_build_object('shift_id', sh.id));
  return public.r_ok();
end $$;

create or replace function public.mark_returned(p_shift uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'walking' then return public.r_err('ILLEGAL_TRANSITION', 'The walk is not under way'); end if;
  perform set_config('app.shift_event', 'returned', true);
  update public.shifts set state = 'dropping_off', returned_at = now() where id = sh.id;
  return public.r_ok();
end $$;

-- p_ratings: [{"dog_id": uuid, "stars": 1-5, "tags": [..], "note": text}] — one per dog on the walk.
create or replace function public.submit_dropoff(p_shift uuid, p_photo_path text, p_note text, p_ratings jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  r jsonb;
  dist double precision;
  dur integer;
  gaps integer;
  pay integer;
  poly text;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'dropping_off' then return public.r_err('ILLEGAL_TRANSITION', 'Mark the return first'); end if;
  if sh.halfway_done_at is null then return public.r_err('HALFWAY_REQUIRED', 'Send the halfway update first'); end if;
  if coalesce(trim(p_photo_path), '') = '' or coalesce(trim(p_note), '') = '' then return public.r_err('INVALID_INPUT', 'Add a photo and a note'); end if;
  if p_photo_path not like sh.id::text || '/%' then return public.r_err('INVALID_INPUT', 'Photo must belong to this walk'); end if;
  if jsonb_typeof(p_ratings) <> 'array'
     or (select count(distinct (x ->> 'dog_id')) from jsonb_array_elements(p_ratings) x where (x ->> 'dog_id')::uuid = any (sh.dog_ids)) <> sh.dog_count
     or jsonb_array_length(p_ratings) <> sh.dog_count then
    return public.r_err('INVALID_INPUT', 'Rate every dog on the walk');
  end if;
  for r in select * from jsonb_array_elements(p_ratings) loop
    if (r ->> 'stars')::integer not between 1 and 5 or coalesce(trim(r ->> 'note'), '') = '' then
      return public.r_err('INVALID_INPUT', 'Each dog needs stars and a note');
    end if;
    insert into public.dog_ratings (shift_id, dog_id, walker_id, stars, tags, note)
    values (sh.id, (r ->> 'dog_id')::uuid, auth.uid(), (r ->> 'stars')::integer,
            coalesce(array(select jsonb_array_elements_text(coalesce(r -> 'tags', '[]'::jsonb))), '{}'), trim(r ->> 'note'));
  end loop;
  insert into public.walk_updates (shift_id, kind, photo_path, note) values (sh.id, 'dropoff', p_photo_path, trim(p_note));

  select coalesce(sum(public.haversine_m(lat, lng, plat, plng)), 0),
         coalesce(sum(case when recorded_at - prev_at > interval '60 seconds' then 1 else 0 end), 0),
         string_agg(round(lat::numeric, 5)::text || ',' || round(lng::numeric, 5)::text, ';' order by recorded_at)
  into dist, gaps, poly
  from (
    select lat, lng, recorded_at,
           lag(lat) over w as plat, lag(lng) over w as plng, lag(recorded_at) over w as prev_at
    from public.location_points where shift_id = sh.id window w as (order by recorded_at)
  ) p;
  dur := greatest(0, extract(epoch from (now() - coalesce(sh.walk_started_at, sh.arrived_at)))::integer);
  insert into public.walk_summaries (shift_id, distance_m, duration_s, polyline, gps_gaps, manual_arrival, manual_start)
  values (sh.id, round(dist)::integer, dur, poly, gaps, sh.manual_arrival, sh.manual_start)
  on conflict (shift_id) do update set distance_m = excluded.distance_m, duration_s = excluded.duration_s, polyline = excluded.polyline, gps_gaps = excluded.gps_gaps;

  perform set_config('app.shift_event', 'completed', true);
  update public.shifts set state = 'complete', dropoff_at = now(), completed_at = now() where id = sh.id;
  pay := coalesce(sh.pay_override_cents, sh.locked_pay_cents, sh.posted_pay_cents, 0);
  insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on)
  values (sh.walker_id, sh.id, pay, 'shift', (now() at time zone coalesce(public.cfg('timezone') #>> '{}', 'America/New_York'))::date);
  update public.chat_threads set closes_at = now() + make_interval(hours => coalesce(public.cfg_int('chat', 'closeHoursAfterWalk'), 24))
  where shift_id = sh.id and walker_id = sh.walker_id;

  if dur < sh.duration_min * 60 * 0.8 then
    insert into public.admin_tasks (kind, shift_id, household_id, note)
    values ('short_walk', sh.id, sh.household_id, format('Walk lasted %s of %s minutes', round(dur / 60.0), sh.duration_min));
  end if;
  perform public.outbox(public.shift_owner(sh.id), 'walk_complete', jsonb_build_object('shift_id', sh.id));
  perform public.outbox(public.shift_owner(sh.id), 'rate_walker', jsonb_build_object('shift_id', sh.id), now() + interval '10 minutes', 'rate:' || sh.id);
  return public.r_ok(jsonb_build_object('pay_cents', pay, 'distance_m', round(dist), 'duration_s', dur));
end $$;

create or replace function public.rate_walker(p_shift uuid, p_stars integer, p_tags text[] default '{}', p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if public.shift_owner(sh.id) is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'complete' then return public.r_err('ILLEGAL_TRANSITION', 'You can rate a walk once it is done'); end if;
  if p_stars not between 1 and 5 then return public.r_err('INVALID_INPUT', 'Pick 1 to 5 stars'); end if;
  if exists (select 1 from public.walker_ratings where shift_id = sh.id) then return public.r_err('ALREADY_RATED', 'You already rated this walk'); end if;
  insert into public.walker_ratings (shift_id, owner_id, walker_id, stars, tags, private_note) values (sh.id, auth.uid(), sh.walker_id, p_stars, coalesce(p_tags, '{}'), p_note);
  return public.r_ok();
end $$;

-- ---------- reads with limited columns ----------
-- The open board: approved walkers only, no address and no owner details before claim.
create or replace function public.board_shifts()
returns table (
  id uuid, service_code text, service_name text, scheduled_start timestamptz, duration_min integer, dog_count integer,
  max_size_class public.size_class, posted_rate_cents_per_hr integer, posted_pay_cents integer, distance_miles numeric,
  favorite boolean, version integer
) language plpgsql stable security definer set search_path = public as $$
declare me public.walker_profiles;
begin
  if public.walker_claim_block(auth.uid()) in ('FORBIDDEN', 'DEACTIVATED', 'NOT_APPROVED') or auth.uid() is null then return; end if;
  select * into me from public.walker_profiles where user_id = auth.uid();
  return query
    select s.id, sv.code, sv.name, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class,
           s.posted_rate_cents_per_hr, coalesce(s.pay_override_cents, s.posted_pay_cents),
           case when me.home_lat is null or h.lat is null then null
                else round((public.haversine_m(me.home_lat, me.home_lng, h.lat, h.lng) / 1609.344)::numeric, 1) end,
           exists (select 1 from public.shift_favorites f where f.shift_id = s.id and f.walker_id = auth.uid()),
           s.version
    from public.shifts s
    join public.services sv on sv.id = s.service_id
    join public.households h on h.id = s.household_id
    where s.state = 'open' and s.scheduled_start > now()
      and not exists (select 1 from public.household_walker_blocks b where b.household_id = s.household_id and b.walker_id = auth.uid())
    order by s.scheduled_start;
end $$;

-- What the claiming walker sees: address, dogs, access method (not codes), routes, owner first name and photo.
create or replace function public.walker_shift_detail(p_shift uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sh public.shifts; h public.households; o public.profiles;
begin
  select * into sh from public.shifts where id = p_shift;
  if not found or sh.walker_id is distinct from auth.uid()
     or sh.state not in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete') then
    return public.r_err('FORBIDDEN', 'This is not your walk');
  end if;
  select * into h from public.households where id = sh.household_id;
  select * into o from public.profiles where id = h.owner_id;
  return public.r_ok(jsonb_build_object(
    'shift', to_jsonb(sh) - 'customer_price_cents' - 'owner_fee_cents' - 'cancel_fee_cents' - 'cancel_credit_cents' - 'cancel_refund_cents' - 'order_id',
    'address', jsonb_build_object('address1', h.address1, 'address2', h.address2, 'city', h.city, 'state', h.state, 'zip', h.zip, 'lat', h.lat, 'lng', h.lng),
    'owner', jsonb_build_object('first_name', o.first_name, 'avatar_path', o.avatar_path),
    'emergency', jsonb_build_object('vet_authorized', h.emergency_vet_authorized),
    'access_method', (select method from public.home_access where household_id = h.id),
    'access_notes', (select jsonb_build_object('parking', parking_notes, 'pet_location', pet_location_in_home, 'leash', leash_location,
                       'waste_bags', waste_bags_location, 'water_food', water_food_location, 'other_pets', other_pets_notes)
                     from public.home_access where household_id = h.id),
    'dogs', (select coalesce(jsonb_agg(to_jsonb(d) - 'household_id' order by d.name), '[]'::jsonb) from public.dogs d where d.id = any (sh.dog_ids)),
    'routes', (select coalesce(jsonb_agg(to_jsonb(r) order by r.option_index), '[]'::jsonb) from public.route_options r where r.household_id = h.id)
  ));
end $$;

-- What the owner sees of the walker after claim: first name and photo only (section B).
create or replace function public.owner_walker_card(p_shift uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sh public.shifts; w public.profiles;
begin
  select * into sh from public.shifts where id = p_shift;
  if not found or public.shift_owner(sh.id) is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.walker_id is null then return public.r_ok(jsonb_build_object('walker', null)); end if;
  select * into w from public.profiles where id = sh.walker_id;
  return public.r_ok(jsonb_build_object('walker', jsonb_build_object('id', w.id, 'first_name', w.first_name, 'avatar_path', w.avatar_path)));
end $$;

-- Owner live view (Phase 5): points only exist from arrival on, so nothing earlier can leak.
create or replace function public.owner_live_points(p_shift uuid, p_since timestamptz default null)
returns table (lat double precision, lng double precision, recorded_at timestamptz)
language sql stable security definer set search_path = public as $$
  select lp.lat, lp.lng, lp.recorded_at from public.location_points lp
  where lp.shift_id = p_shift and public.shift_owner(p_shift) = auth.uid()
    and (p_since is null or lp.recorded_at > p_since)
  order by lp.recorded_at
$$;

-- ---------- offers ----------
create or replace function public.admin_assign_offer(p_shift uuid, p_walker uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(trim(p_reason), '') = '' then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if not exists (select 1 from public.shifts where id = p_shift and state = 'open') then return public.r_err('ILLEGAL_TRANSITION', 'Only open walks can be offered'); end if;
  insert into public.offers (shift_id, walker_id, sent_by) values (p_shift, p_walker, auth.uid());
  perform public.outbox(p_walker, 'shift_offer', jsonb_build_object('shift_id', p_shift));
  perform public.write_audit('offer', 'shift', p_shift::text, null, jsonb_build_object('walker_id', p_walker), p_reason);
  return public.r_ok();
end $$;

create or replace function public.accept_offer(p_offer uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o public.offers;
begin
  select * into o from public.offers where id = p_offer;
  if not found or o.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This offer is not yours'); end if;
  if o.status <> 'sent' then return public.r_err('ILLEGAL_TRANSITION', 'This offer is closed'); end if;
  return public.claim_shift_internal(o.shift_id, auth.uid(), 'offer');
end $$;

-- ---------- admin actions ----------
create or replace function public.admin_override_pay(p_shift uuid, p_pay_cents integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare before_row public.shifts;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(trim(p_reason), '') = '' then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_pay_cents is null or p_pay_cents < 0 then return public.r_err('INVALID_INPUT', 'Enter a pay amount'); end if;
  select * into before_row from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if before_row.state not in ('open', 'claimed') then return public.r_err('ILLEGAL_TRANSITION', 'Pay can change only before the walk'); end if;
  update public.shifts set pay_override_cents = p_pay_cents, pay_override_reason = p_reason,
    locked_pay_cents = case when state = 'claimed' then greatest(coalesce(locked_pay_cents, 0), p_pay_cents) else locked_pay_cents end
  where id = p_shift;
  perform public.write_audit('override_pay', 'shift', p_shift::text,
    jsonb_build_object('posted_pay_cents', before_row.posted_pay_cents, 'pay_override_cents', before_row.pay_override_cents),
    jsonb_build_object('pay_override_cents', p_pay_cents), p_reason);
  return public.r_ok();
end $$;

create or replace function public.admin_void_strike(p_strike uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.strikes;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(trim(p_reason), '') = '' then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  select * into s from public.strikes where id = p_strike for update;
  if not found then return public.r_err('NOT_FOUND', 'Strike not found'); end if;
  if s.voided_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'Strike already voided'); end if;
  update public.strikes set voided_at = now(), voided_by = auth.uid(), void_reason = p_reason where id = p_strike;
  update public.deductions set waived_at = now(), waived_reason = 'strike_voided: ' || p_reason where shift_id = s.shift_id and walker_id = s.walker_id and waived_at is null;
  perform public.write_audit('void_strike', 'strike', p_strike::text, to_jsonb(s), jsonb_build_object('voided', true), p_reason);
  return public.r_ok();
end $$;

-- Deactivation is permanent by rule (section B); reactivation is an admin exception with a reason.
create or replace function public.admin_reactivate(p_walker uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(trim(p_reason), '') = '' then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  update public.profiles set status = 'active', deactivated_at = null, deactivation_reason = null where id = p_walker and status = 'deactivated';
  if not found then return public.r_err('ILLEGAL_TRANSITION', 'This account is not deactivated'); end if;
  perform public.write_audit('reactivate', 'profile', p_walker::text, jsonb_build_object('status', 'deactivated'), jsonb_build_object('status', 'active'), p_reason);
  return public.r_ok();
end $$;

create or replace function public.admin_approve_walker(p_walker uuid, p_reason text default 'approved')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  update public.walker_profiles set approved_at = now(), approved_by = auth.uid() where user_id = p_walker and approved_at is null;
  if not found then return public.r_err('ILLEGAL_TRANSITION', 'Walker not found or already approved'); end if;
  update public.profiles set status = 'active' where id = p_walker and status = 'pending';
  perform public.outbox(p_walker, 'walker_approved', '{}'::jsonb, now(), 'approved:' || p_walker);
  perform public.write_audit('approve_walker', 'profile', p_walker::text, null, jsonb_build_object('approved', true), p_reason);
  return public.r_ok();
end $$;

-- ---------- walker self-service ----------
create or replace function public.sign_walker_agreement(p_version integer) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'walker' then return public.r_err('FORBIDDEN', 'Walkers only'); end if;
  if p_version is distinct from coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) then return public.r_err('INVALID_INPUT', 'Sign the current agreement'); end if;
  update public.walker_profiles set agreement_version = p_version, agreement_signed_at = now() where user_id = auth.uid();
  return public.r_ok();
end $$;

-- ---------- system jobs (service role only) ----------
create or replace function public.grant_credit(p_household uuid, p_amount integer, p_reason public.credit_reason, p_shift uuid default null, p_order uuid default null, p_note text default null, p_actor uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare new_id bigint;
begin
  if p_amount = 0 then return null; end if;
  insert into public.credit_ledger (household_id, delta_cents, reason, shift_id, order_id, note, created_by)
  values (p_household, p_amount, p_reason, p_shift, p_order, p_note, p_actor) returning id into new_id;
  if p_amount > 0 and p_reason not in ('reversal') then
    perform public.outbox((select owner_id from public.households where id = p_household), 'credit_issued', jsonb_build_object('amount_cents', p_amount, 'reason', p_reason, 'ledger_id', new_id));
  end if;
  return new_id;
end $$;

-- E9 step 5: apply credit to an order under the household lock. Returns the amount applied.
create or replace function public.apply_credits(p_household uuid, p_amount integer, p_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare bal integer; applied integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('credit:' || p_household::text, 0));
  bal := public.credit_balance(p_household);
  applied := greatest(0, least(bal, p_amount));
  if applied > 0 then
    insert into public.credit_ledger (household_id, delta_cents, reason, order_id) values (p_household, -applied, 'applied_to_order', p_order);
    update public.orders set credit_applied_cents = credit_applied_cents + applied where id = p_order;
  end if;
  return applied;
end $$;

-- E6 no-show sweep, every 5 minutes.
create or replace function public.system_mark_no_shows() returns integer
language plpgsql security definer set search_path = public as $$
declare s public.shifts; n integer := 0; grace integer := coalesce(public.cfg_int('penalties', 'noShowGraceMinutes'), 15);
begin
  perform set_config('app.actor_role', 'system', true);
  for s in select * from public.shifts where state = 'claimed' and arrived_at is null and scheduled_start + make_interval(mins => grace) < now() for update skip locked loop
    perform set_config('app.shift_event', 'no_show', true);
    update public.shifts set state = 'no_show', cancelled_at = now(), cancelled_by = 'system', cancel_reason = 'walker_no_show',
      cancel_credit_cents = customer_price_cents where id = s.id;
    insert into public.deductions (walker_id, shift_id, amount_cents, reason) values (s.walker_id, s.id, coalesce(public.cfg_int('penalties', 'noShowCents'), 2500), 'no_show');
    insert into public.strikes (walker_id, shift_id, kind) values (s.walker_id, s.id, 'no_show');
    perform public.grant_credit(s.household_id, s.customer_price_cents, 'walker_no_show', s.id);
    perform public.outbox(public.shift_owner(s.id), 'walker_no_show', jsonb_build_object('shift_id', s.id), now(), 'noshow:' || s.id);
    perform public.outbox(null, 'walker_no_show', jsonb_build_object('shift_id', s.id, 'walker_id', s.walker_id), now(), 'noshow-admin:' || s.id, 'admins');
    perform public.outbox(s.walker_id, 'strike_added', jsonb_build_object('shift_id', s.id));
    insert into public.admin_tasks (kind, shift_id, household_id, note) values ('book_replacement', s.id, s.household_id, 'Walker no-show');
    update public.chat_threads set closes_at = now() where shift_id = s.id;
    perform public.apply_strike_rule(s.walker_id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- E10 unclaimed handling, every 5 minutes: admin alert at 6h, owner notice at 3h, cancel and credit at 60 minutes.
create or replace function public.auto_cancel_unclaimed() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  s public.shifts;
  alerted integer := 0; noticed integer := 0; cancelled integer := 0;
  alert_h integer := coalesce(public.cfg_int('unclaimed', 'alertHours'), 6);
  notice_h integer := coalesce(public.cfg_int('unclaimed', 'ownerNoticeHours'), 3);
  cancel_m integer := coalesce(public.cfg_int('unclaimed', 'autoCancelMinutes'), 60);
begin
  perform set_config('app.actor_role', 'system', true);
  for s in select * from public.shifts where state = 'open' and scheduled_start > now() and scheduled_start <= now() + make_interval(hours => alert_h) for update skip locked loop
    if s.scheduled_start <= now() + make_interval(mins => cancel_m) then
      perform set_config('app.shift_event', 'auto_cancelled_unclaimed', true);
      update public.shifts set state = 'cancelled', cancelled_at = now(), cancelled_by = 'system', cancel_reason = 'unclaimed',
        cancel_credit_cents = customer_price_cents where id = s.id;
      perform public.grant_credit(s.household_id, s.customer_price_cents, 'unclaimed_cancel', s.id);
      perform public.outbox(public.shift_owner(s.id), 'unclaimed_cancelled', jsonb_build_object('shift_id', s.id), now(), 'unclaimed-cancel:' || s.id);
      insert into public.admin_tasks (kind, shift_id, household_id, note) values ('unclaimed_cancelled', s.id, s.household_id, 'Cancelled 60 minutes before start with no walker');
      cancelled := cancelled + 1;
    else
      if s.admin_alerted_at is null then
        update public.shifts set admin_alerted_at = now() where id = s.id;
        perform public.outbox(null, 'unclaimed_alert', jsonb_build_object('shift_id', s.id), now(), 'unclaimed-alert:' || s.id, 'admins');
        alerted := alerted + 1;
      end if;
      if s.owner_noticed_at is null and s.scheduled_start <= now() + make_interval(hours => notice_h) then
        update public.shifts set owner_noticed_at = now() where id = s.id;
        perform public.outbox(public.shift_owner(s.id), 'unclaimed_notice', jsonb_build_object('shift_id', s.id), now(), 'unclaimed-notice:' || s.id);
        noticed := noticed + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('alerted', alerted, 'noticed', noticed, 'cancelled', cancelled);
end $$;

-- G2: escalate urgent incidents nobody acknowledged within incidents.ackMinutes.
create or replace function public.escalate_incidents() returns integer
language plpgsql security definer set search_path = public as $$
declare i record; n integer := 0;
begin
  for i in select id from public.incidents where status = 'open' and severity in ('urgent', 'emergency') and escalated_at is null
      and created_at < now() - make_interval(mins => coalesce(public.cfg_int('incidents', 'ackMinutes'), 5)) loop
    update public.incidents set escalated_at = now() where id = i.id;
    perform public.outbox(null, 'incident_unacknowledged', jsonb_build_object('incident_id', i.id), now(), 'incident-esc:' || i.id, 'oncall');
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.report_incident(p_shift uuid, p_type text, p_severity public.incident_severity, p_note text, p_photos text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  if p_shift is not null and not (public.is_walker_of_shift(p_shift) or public.is_admin()) then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if coalesce(trim(p_note), '') = '' then return public.r_err('INVALID_INPUT', 'Add a note'); end if;
  insert into public.incidents (shift_id, reporter_id, type, severity, note, photo_paths) values (p_shift, auth.uid(), p_type, p_severity, trim(p_note), coalesce(p_photos, '{}'))
  returning id into new_id;
  perform public.outbox(null, 'incident_reported', jsonb_build_object('incident_id', new_id, 'type', p_type, 'severity', p_severity), now(), 'incident:' || new_id, 'admins');
  return public.r_ok(jsonb_build_object('incident_id', new_id));
end $$;

create or replace function public.acknowledge_incident(p_incident uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  update public.incidents set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = auth.uid() where id = p_incident and status = 'open';
  if not found then return public.r_err('ILLEGAL_TRANSITION', 'Incident is not open'); end if;
  return public.r_ok();
end $$;

create or replace function public.resolve_incident(p_incident uuid, p_note text, p_follow_up boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(trim(p_note), '') = '' then return public.r_err('REASON_REQUIRED', 'Add a resolution note'); end if;
  update public.incidents set status = 'resolved', resolved_at = now(), resolution_note = p_note, follow_up_needed = p_follow_up
  where id = p_incident and status <> 'resolved';
  if not found then return public.r_err('RESOLVED_IMMUTABLE', 'Incident already resolved'); end if;
  perform public.write_audit('resolve_incident', 'incident', p_incident::text, null, jsonb_build_object('note', p_note), p_note);
  return public.r_ok();
end $$;

-- ---------- grants: nothing is callable with the anon key ----------
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
revoke execute on function
  public.claim_shift_internal(uuid, uuid, public.claim_source), public.apply_strike_rule(uuid),
  public.grant_credit(uuid, integer, public.credit_reason, uuid, uuid, text, uuid), public.apply_credits(uuid, integer, uuid),
  public.system_mark_no_shows(), public.auto_cancel_unclaimed(), public.escalate_incidents(),
  public.outbox(uuid, text, jsonb, timestamptz, text, text)
from authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;
