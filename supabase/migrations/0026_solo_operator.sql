-- 0026 Solo operator. At launch the business owner is the only walker: an admin account with a walker
-- profile can take walks, and with config solo.enabled every new walk is claimed for them the moment it is
-- created. Turning solo.enabled off puts new walks back on the open board for hired walkers.

insert into public.config (key, value) values ('solo', '{"enabled":false}'::jsonb) on conflict (key) do nothing;

-- A walker account: a walker, or an admin who also walks (has a walker profile). Runs with the caller's
-- rights: inside the security definer functions that use it that is the function owner, and admin pages
-- that call it directly can already read every profile.
create or replace function public.is_walker_account(p_id uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_id and p.deleted_at is null
      and (p.role = 'walker' or (p.role = 'admin' and exists (select 1 from public.walker_profiles w where w.user_id = p.id)))
  )
$$;

-- What stops this account claiming, without checking who is asking. The business owner is never held back
-- by the approval, agreement or training gates that exist for hired walkers.
create or replace function public.walker_claim_block_core(p_walker uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.id is null or w.user_id is null or p.deleted_at is not null or p.role not in ('walker', 'admin') then 'FORBIDDEN'
    when p.status = 'deactivated' then 'DEACTIVATED'
    when p.role = 'admin' then case when p.status = 'active' then null else 'NOT_APPROVED' end
    when p.status <> 'active' or w.approved_at is null then 'NOT_APPROVED'
    when coalesce(w.agreement_version, 0) < coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) then 'AGREEMENT_REQUIRED'
    when w.training_completed_at is null or coalesce(w.training_version, 0) < coalesce(public.cfg_int('training', 'version'), 1) then 'TRAINING_REQUIRED'
    else null
  end
  from (select p_walker as id) x
  left join public.profiles p on p.id = x.id
  left join public.walker_profiles w on w.user_id = x.id
$$;

create or replace function public.walker_claim_block(p_walker uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is not null and auth.uid() is distinct from p_walker and not public.is_admin() then 'FORBIDDEN'
    else public.walker_claim_block_core(p_walker)
  end
$$;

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
  -- Callers are trusted (service role, or claim_shift / offers with p_walker = auth.uid()), so this skips
  -- walker_claim_block's caller check: a solo auto-claim runs inside the owner's booking transaction.
  blk := public.walker_claim_block_core(p_walker);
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

create or replace function public.owner_my_walkers()
returns table (walker_id uuid, first_name text, avatar_path text, household_walks integer, total_walks integer, last_walk_at timestamptz, blocked boolean)
language sql stable security definer set search_path = public as $$
  with hh as (select id from public.households where owner_id = auth.uid() limit 1),
  ids as (
    select s.walker_id as id from public.shifts s, hh
    where s.household_id = hh.id and s.walker_id is not null and s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
    union
    select b.walker_id from public.household_walker_blocks b, hh where b.household_id = hh.id
  )
  select p.id, p.first_name, p.avatar_path,
         (select count(*)::integer from public.shifts s, hh where s.household_id = hh.id and s.walker_id = p.id and s.state = 'complete'),
         (select count(*)::integer from public.shifts s where s.walker_id = p.id and s.state = 'complete'),
         (select max(s.scheduled_start) from public.shifts s, hh where s.household_id = hh.id and s.walker_id = p.id and s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')),
         exists (select 1 from public.household_walker_blocks b, hh where b.household_id = hh.id and b.walker_id = p.id)
  from ids join public.profiles p on p.id = ids.id
  where public.is_walker_account(p.id)
  order by 6 desc nulls last, p.first_name
$$;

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
    if not public.is_walker_account(w.walker_id) then continue; end if;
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

-- Demo walks never pay out (0022), and neither do the business owner's own walks: the owner keeps the
-- whole charge, so no payout line, statement or Stripe transfer is made for them.
create or replace function public.skip_demo_payout_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.walker_profiles w where w.user_id = new.walker_id and w.demo) then return null; end if;
  if exists (select 1 from public.profiles p where p.id = new.walker_id and p.role = 'admin') then return null; end if;
  return new;
end $$;

-- The one walker in solo mode: the earliest active admin with a walker profile.
create or replace function public.solo_walker_id() returns uuid
language sql stable security definer set search_path = public as $$
  select p.id from public.profiles p join public.walker_profiles w on w.user_id = p.id
  where p.role = 'admin' and p.status = 'active' and p.deleted_at is null
  order by w.approved_at nulls last, w.created_at, p.id
  limit 1
$$;

-- Solo mode: claim each new open walk for the business owner as it is created. If the claim is refused
-- (it overlaps another walk, it is outside their dog limits) the walk stays open and the unclaimed-walk
-- alerts take over, exactly as for a walk nobody claimed.
create or replace function public.solo_auto_claim() returns trigger
language plpgsql security definer set search_path = public as $$
declare w uuid;
begin
  if new.state <> 'open' or new.walker_id is not null then return null; end if;
  if not coalesce((public.cfg('solo', 'enabled') #>> '{}')::boolean, false) then return null; end if;
  w := public.solo_walker_id();
  if w is null then return null; end if;
  perform public.claim_shift_internal(new.id, w, 'auto_book');
  return null;
end $$;
drop trigger if exists shifts_solo_auto_claim on public.shifts;
create trigger shifts_solo_auto_claim after insert on public.shifts for each row execute function public.solo_auto_claim();

revoke execute on function public.walker_claim_block_core(uuid), public.solo_auto_claim(), public.solo_walker_id(), public.claim_shift_internal(uuid, uuid, public.claim_source) from public, anon, authenticated;
revoke execute on function public.is_walker_account(uuid) from public, anon;
