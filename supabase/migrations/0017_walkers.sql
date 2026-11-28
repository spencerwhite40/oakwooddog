-- 0017 Walker web (Phase 3: WP-3.4 to WP-3.8, WP-3.14). Gaps found while wiring the walker pages to 0010.

-- ---------- 1. Fields only the server sets ----------
-- A walker could update their own walker_profiles row under RLS and mark the agreement or training done
-- without doing either. These columns now change only through the security definer functions below
-- (which run as the function owner) or an admin.
alter table public.walker_profiles
  add column agreement_signed_name text,
  add column agreement_signed_ip text;

create or replace function public.protect_walker_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by
     or new.background_check_date is distinct from old.background_check_date
     or new.background_check_result is distinct from old.background_check_result
     or new.stripe_connect_id is distinct from old.stripe_connect_id
     or new.payouts_enabled is distinct from old.payouts_enabled
     or new.agreement_version is distinct from old.agreement_version
     or new.agreement_signed_at is distinct from old.agreement_signed_at
     or new.agreement_signed_name is distinct from old.agreement_signed_name
     or new.agreement_signed_ip is distinct from old.agreement_signed_ip
     or new.training_completed_at is distinct from old.training_completed_at
     or new.training_version is distinct from old.training_version
     or new.is_oakwood_resident is distinct from old.is_oakwood_resident
     or new.home_lat is distinct from old.home_lat or new.home_lng is distinct from old.home_lng
     or new.demo is distinct from old.demo then
    raise exception 'FORBIDDEN: approval, agreement and training fields are set by the server' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------- 2. Agreement (WP-3.4, A-10): version, time, typed name and IP ----------
create or replace function public.sign_walker_agreement(p_version integer, p_name text, p_ip text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'walker' then return public.r_err('FORBIDDEN', 'Walkers only'); end if;
  if p_version is distinct from coalesce(public.cfg_int('legal', 'walkerAgreementVersion'), 1) then
    return public.r_err('INVALID_INPUT', 'Sign the current agreement');
  end if;
  if length(trim(coalesce(p_name, ''))) < 2 then return public.r_err('INVALID_INPUT', 'Type your full name to sign'); end if;
  update public.walker_profiles set agreement_version = p_version, agreement_signed_at = now(),
    agreement_signed_name = left(trim(p_name), 200), agreement_signed_ip = left(p_ip, 100)
  where user_id = auth.uid();
  return public.r_ok(jsonb_build_object('version', p_version));
end $$;

-- ---------- 3. Training and quiz (WP-3.14, G5) ----------
create table public.training_progress (
  walker_id uuid not null references public.profiles (id) on delete cascade,
  version integer not null,
  modules_read text[] not null default '{}',
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (walker_id, version)
);
alter table public.training_progress enable row level security;
create policy training_progress_read on public.training_progress for select to authenticated using (walker_id = auth.uid() or public.is_admin());

create table public.training_attempts (
  id uuid primary key default gen_random_uuid(),
  walker_id uuid not null references public.profiles (id) on delete cascade,
  version integer not null,
  score_pct integer not null check (score_pct between 0 and 100),
  passed boolean not null,
  created_at timestamptz not null default now()
);
alter table public.training_attempts enable row level security;
create index training_attempts_walker_idx on public.training_attempts (walker_id, created_at);
create policy training_attempts_read on public.training_attempts for select to authenticated using (walker_id = auth.uid() or public.is_admin());

create or replace function public.mark_training_module_read(p_version integer, p_module text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() is distinct from 'walker' then return public.r_err('FORBIDDEN', 'Walkers only'); end if;
  if p_module !~ '^[a-z0-9-]{1,40}$' then return public.r_err('INVALID_INPUT', 'Unknown module'); end if;
  insert into public.training_progress (walker_id, version, modules_read) values (auth.uid(), p_version, array[p_module])
  on conflict (walker_id, version) do update
    set modules_read = case when p_module = any (training_progress.modules_read) then training_progress.modules_read
                            else training_progress.modules_read || p_module end,
        updated_at = now();
  return public.r_ok();
end $$;

-- The quiz key lives in the web server's content file, so the server grades and records the result.
-- Service role only: a walker cannot report their own score.
create or replace function public.system_record_training_attempt(p_walker uuid, p_version integer, p_score_pct integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pass_pct integer := coalesce(public.cfg_int('training', 'passPct'), 80);
  current_v integer := coalesce(public.cfg_int('training', 'version'), 1);
  passed boolean := p_score_pct >= pass_pct;
begin
  if p_version is distinct from current_v then return public.r_err('INVALID_INPUT', 'Take the current quiz'); end if;
  insert into public.training_attempts (walker_id, version, score_pct, passed) values (p_walker, p_version, p_score_pct, passed);
  if passed then
    update public.walker_profiles set training_completed_at = now(), training_version = p_version where user_id = p_walker;
  end if;
  return public.r_ok(jsonb_build_object('passed', passed, 'score_pct', p_score_pct, 'pass_pct', pass_pct));
end $$;

-- ---------- 4. Release (E6) ----------
-- 0010 skipped the penalty for any reason other than 'walker', so a walker could pass another reason and
-- release late for free. The walker's own release now always follows the timing rule; the reason is
-- only recorded. No-penalty releases (dog count change, reschedule) are system_release_shift below.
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

  if not public.in_weather_hold(sh.scheduled_start)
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

-- E6 and E11: the owner changed the dog count (or rescheduled) a claimed walk. The walker is released with
-- no deduction and no strike, and posted pay is cleared so the next price is computed from scratch.
create or replace function public.system_release_shift(p_shift uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if p_reason not in ('dog_count_changed', 'rescheduled', 'service_changed') then
    return public.r_err('INVALID_INPUT', 'Unknown release reason');
  end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.state not in ('open', 'claimed') then return public.r_err('ILLEGAL_TRANSITION', 'Only an open or claimed walk can be re-posted'); end if;
  perform set_config('app.actor_role', 'system', true);
  perform set_config('app.shift_event', 'released_no_penalty', true);
  perform set_config('app.shift_event_payload', jsonb_build_object('reason', p_reason, 'penalized', false)::text, true);
  update public.shifts set state = 'open', walker_id = null, claimed_at = null, claim_source = null,
    locked_pay_cents = null, locked_rate_cents_per_hr = null, posted_pay_cents = null, posted_rate_cents_per_hr = null,
    take_floor_applied = false
  where id = sh.id;
  if sh.walker_id is not null then
    update public.chat_threads set closes_at = now() where shift_id = sh.id and walker_id = sh.walker_id;
    perform public.outbox(sh.walker_id, 'shift_released_no_penalty', jsonb_build_object('shift_id', sh.id, 'reason', p_reason));
  end if;
  return public.r_ok(jsonb_build_object('released_walker', sh.walker_id));
end $$;

-- ---------- 5. Open board (WP-3.5, W-03) ----------
-- Locked until the walker is approved, has signed the current agreement and passed current training
-- (0010 only hid it from pending walkers). Only shifts within the walker's own dog limits are listed.
-- Still no street address, access details or owner details: area is the household's city.
drop function public.board_shifts();
create function public.board_shifts()
returns table (
  id uuid, service_code text, service_name text, scheduled_start timestamptz, duration_min integer, dog_count integer,
  max_size_class public.size_class, posted_rate_cents_per_hr integer, posted_pay_cents integer, distance_miles numeric,
  favorite boolean, version integer,
  walker_minutes integer, area text, dog_sizes text[], rating_avg numeric, rating_count integer, recent_notes text[],
  bite_history boolean, reactive_to text[], first_rate_cents_per_hr integer
) language plpgsql stable security definer set search_path = public as $$
declare me public.walker_profiles;
begin
  if auth.uid() is null or public.walker_claim_block(auth.uid()) is not null then return; end if;
  select * into me from public.walker_profiles where user_id = auth.uid();
  return query
    select s.id, sv.code, sv.name, s.scheduled_start, s.duration_min, s.dog_count, s.max_size_class,
           s.posted_rate_cents_per_hr, coalesce(s.pay_override_cents, s.posted_pay_cents),
           case when me.home_lat is null or h.lat is null then null
                else round((public.haversine_m(me.home_lat, me.home_lng, h.lat, h.lng) / 1609.344)::numeric, 1) end,
           exists (select 1 from public.shift_favorites f where f.shift_id = s.id and f.walker_id = auth.uid()),
           s.version,
           s.walker_minutes,
           coalesce(nullif(trim(h.city), ''), 'Oakwood'),
           (select coalesce(array_agg(coalesce(d.size_class, s.max_size_class)::text order by d.name), '{}') from public.dogs d where d.id = any (s.dog_ids)),
           (select round(avg(r.stars)::numeric, 1) from public.dog_ratings r where r.dog_id = any (s.dog_ids)),
           (select count(*)::integer from public.dog_ratings r where r.dog_id = any (s.dog_ids)),
           (select coalesce(array_agg(x.note order by x.created_at desc), '{}') from (
              select r.note, r.created_at from public.dog_ratings r where r.dog_id = any (s.dog_ids) order by r.created_at desc limit 3) x),
           exists (select 1 from public.dogs d where d.id = any (s.dog_ids) and d.bite_history),
           (select coalesce(array_agg(distinct t), '{}') from public.dogs d, unnest(d.reactive_to) t where d.id = any (s.dog_ids)),
           (select min(ph.rate_cents_per_hr) from public.pay_history ph where ph.shift_id = s.id)
    from public.shifts s
    join public.services sv on sv.id = s.service_id
    join public.households h on h.id = s.household_id
    where s.state = 'open' and s.scheduled_start > now() and s.posted_pay_cents is not null
      and s.dog_count <= me.max_dogs
      and public.size_rank(s.max_size_class) <= public.size_rank(me.max_size_class::public.size_class)
      and not exists (select 1 from public.household_walker_blocks b where b.household_id = s.household_id and b.walker_id = auth.uid())
    order by s.scheduled_start;
end $$;

-- Section B: the walker sees the address and door details only until 24 hours after the walk ends.
-- 0010 returned them for any completed walk, however old.
create or replace function public.walker_shift_detail(p_shift uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sh public.shifts; h public.households; o public.profiles;
begin
  select * into sh from public.shifts where id = p_shift;
  if not found or sh.walker_id is distinct from auth.uid()
     or sh.state not in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete') then
    return public.r_err('FORBIDDEN', 'This is not your walk');
  end if;
  if sh.state = 'complete' and sh.completed_at < now() - make_interval(hours => coalesce(public.cfg_int('access', 'revealWindowHoursAfterWalk'), 24)) then
    return public.r_err('ACCESS_WINDOW_CLOSED', 'This walk ended more than a day ago');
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

-- ---------- 6. The walker's own metrics (W-11) ----------
-- walker_ratings are readable by the owner who wrote them; the walker sees only the totals, never notes.
create or replace function public.walker_my_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  done integer; late integer; missed integer; on_time integer; arrived integer;
begin
  if public.my_role() is distinct from 'walker' then return public.r_err('FORBIDDEN', 'Walkers only'); end if;
  select count(*) into done from public.shifts where walker_id = me and state = 'complete';
  select count(*) into missed from public.shifts where walker_id = me and state = 'no_show';
  select count(*) into late from public.strikes where walker_id = me and kind = 'late_cancel' and voided_at is null;
  select count(*), count(*) filter (where arrived_at <= scheduled_start + interval '5 minutes')
    into arrived, on_time from public.shifts where walker_id = me and arrived_at is not null;
  return public.r_ok(jsonb_build_object(
    'walk_count', done,
    'rating_avg', (select round(avg(stars)::numeric, 1) from public.walker_ratings where walker_id = me),
    'rating_count', (select count(*) from public.walker_ratings where walker_id = me),
    'on_time_pct', case when arrived = 0 then null else round(100.0 * on_time / arrived) end,
    'completion_pct', case when done + missed = 0 then null else round(100.0 * done / (done + missed)) end,
    'reliability_pct', case when done + missed + late = 0 then null else round(100.0 * done / (done + missed + late)) end
  ));
end $$;

-- W-18 lists each penalty with its walk. After a release the walker no longer holds the shift row, so this
-- returns only the start time and service of walks named on the caller's own strikes and deductions.
create or replace function public.walker_penalty_shifts()
returns table (shift_id uuid, scheduled_start timestamptz, service_name text)
language sql stable security definer set search_path = public as $$
  select s.id, s.scheduled_start, sv.name
  from public.shifts s join public.services sv on sv.id = s.service_id
  where s.id in (
    select st.shift_id from public.strikes st where st.walker_id = auth.uid()
    union select d.shift_id from public.deductions d where d.walker_id = auth.uid()
  )
$$;

-- ---------- grants ----------
revoke execute on function
  public.sign_walker_agreement(integer, text, text), public.mark_training_module_read(integer, text),
  public.system_record_training_attempt(uuid, integer, integer), public.release_shift(uuid, text),
  public.system_release_shift(uuid, text), public.board_shifts(), public.walker_my_stats(), public.walker_penalty_shifts()
from public, anon;
grant execute on function
  public.sign_walker_agreement(integer, text, text), public.mark_training_module_read(integer, text),
  public.release_shift(uuid, text), public.board_shifts(), public.walker_my_stats(), public.walker_penalty_shifts()
to authenticated;
grant execute on function public.system_record_training_attempt(uuid, integer, integer), public.system_release_shift(uuid, text) to service_role;
revoke execute on function public.system_record_training_attempt(uuid, integer, integer), public.system_release_shift(uuid, text) from authenticated;
