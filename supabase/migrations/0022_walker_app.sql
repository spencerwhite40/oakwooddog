-- 0022 Walker phone app (Phase 4: WP-4.3, WP-4.4, WP-4.9, WP-4.14, P-15).
-- The app reaches the database only through the JSON routes under /api/walker, which call these and the
-- 0010 functions as the signed-in walker. Money is computed in the web server with packages/core.

-- ---------- 1. Idempotency keys (WP-4.9) ----------
-- Each queued action carries a key made once on the phone. The route stores its answer under the key in
-- the same transaction as the action, so a retry after a lost answer gets the first answer back and the
-- action never runs twice.
create table public.walker_request_keys (
  user_id uuid not null references public.profiles (id) on delete cascade,
  key text not null check (key ~ '^[A-Za-z0-9_-]{8,100}$'),
  route text not null,
  response jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.walker_request_keys enable row level security;
create policy walker_request_keys_own on public.walker_request_keys for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create index walker_request_keys_created_idx on public.walker_request_keys (created_at);

-- ---------- 2. Route choice (WP-4.4, W-04, W-06) ----------
-- One of the household's cached loops, or "my own route". Changeable until the walk starts.
create or replace function public.choose_route(p_shift uuid, p_route uuid, p_own boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state not in ('claimed', 'arrived') then return public.r_err('ILLEGAL_TRANSITION', 'The route is set before the walk starts'); end if;
  if coalesce(p_own, false) then
    update public.shifts set own_route = true, route_option_id = null where id = sh.id;
    return public.r_ok(jsonb_build_object('route_option_id', null, 'own_route', true));
  end if;
  if p_route is null or not exists (select 1 from public.route_options r where r.id = p_route and r.household_id = sh.household_id) then
    return public.r_err('INVALID_INPUT', 'Pick one of the suggested loops');
  end if;
  update public.shifts set route_option_id = p_route, own_route = false where id = sh.id;
  return public.r_ok(jsonb_build_object('route_option_id', p_route, 'own_route', false));
end $$;

-- ---------- 3. Home access reveal (WP-4.3) ----------
-- Allowed from claim until 24 hours after the walk ends. Every reveal writes an access_reveals row naming
-- the fields shown (never their values). Values leave the database only as ciphertext; the web server
-- holds ACCESS_KEY and decrypts them for the walker's screen.
create or replace function public.reveal_access(p_shift uuid, p_ip text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  ha public.home_access;
  win integer := coalesce(public.cfg_int('access', 'revealWindowHoursAfterWalk'), 24);
  enc jsonb;
  shown text[];
  ip_val inet;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  select * into sh from public.shifts where id = p_shift;
  if not found or sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state not in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
     or (sh.state = 'complete' and sh.completed_at < now() - make_interval(hours => win)) then
    return public.r_err('ACCESS_WINDOW_CLOSED', 'Home access is shown from claim until a day after the walk');
  end if;
  select * into ha from public.home_access where household_id = sh.household_id;
  enc := jsonb_strip_nulls(jsonb_build_object(
    'keyLocation', ha.key_location_enc, 'lockboxCode', ha.lockbox_code_enc, 'smartLock', ha.smart_lock_enc,
    'garageCode', ha.garage_code_enc, 'doorCode', ha.door_code_enc, 'alarmInfo', ha.alarm_info_enc,
    'entryInstructions', ha.entry_instructions_enc));
  shown := array(select jsonb_object_keys(enc) order by 1);
  begin
    ip_val := nullif(trim(p_ip), '')::inet;
  exception when others then
    ip_val := null;
  end;
  insert into public.access_reveals (shift_id, walker_id, fields, ip) values (sh.id, auth.uid(), shown, ip_val);
  return public.r_ok(jsonb_build_object('method', coalesce(ha.method::text, 'owner_home'), 'enc', enc));
end $$;

-- ---------- 4. Owner not at the door (P-15) ----------
-- After the walker has waited 15 minutes from arrival, the walk ends as an owner no-show: the owner is
-- charged the no-show fee (E2, 100% by default, so nothing comes back) and the walker gets the
-- cancellation bonus (E10). The amounts come from packages/core in the web server, which reads the price
-- the walker never sees; so this runs as the service role only, after the route checked the session.
create or replace function public.system_owner_no_show(p_shift uuid, p_walker uuid, p_fee_cents integer, p_bonus_cents integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh public.shifts;
  wait_min integer := coalesce(public.cfg_int('cancellation', 'ownerWaitMinutes'), 15);
  credit integer;
begin
  select * into sh from public.shifts where id = p_shift for update;
  if not found then return public.r_err('NOT_FOUND', 'Shift not found'); end if;
  if sh.walker_id is distinct from p_walker then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if sh.state <> 'arrived' then return public.r_err('ILLEGAL_TRANSITION', 'Only a walk you arrived for and have not started can end this way'); end if;
  if sh.arrived_at + make_interval(mins => wait_min) > now() then return public.r_err('TOO_SOON', 'Wait the full 15 minutes first'); end if;
  if p_fee_cents < 0 or p_fee_cents > sh.customer_price_cents or p_bonus_cents < 0 or p_bonus_cents > p_fee_cents then
    return public.r_err('INVALID_INPUT', 'Amounts out of range');
  end if;
  credit := sh.customer_price_cents - p_fee_cents;
  perform set_config('app.actor_role', 'walker', true);
  perform set_config('app.shift_event', 'owner_no_show', true);
  update public.shifts set state = 'cancelled', cancelled_at = now(), cancelled_by = 'owner', cancel_reason = 'owner_no_show',
    cancel_fee_cents = p_fee_cents, cancel_credit_cents = credit where id = sh.id;
  if credit > 0 then perform public.grant_credit(sh.household_id, credit, 'owner_cancel_remainder', sh.id); end if;
  if p_bonus_cents > 0 then
    insert into public.payout_lines (walker_id, shift_id, pay_cents, kind, earned_on)
    values (sh.walker_id, sh.id, p_bonus_cents, 'cancellation_pay', (now() at time zone coalesce(public.cfg('timezone') #>> '{}', 'America/New_York'))::date);
    perform public.outbox(sh.walker_id, 'cancellation_pay', jsonb_build_object('shift_id', sh.id, 'amount_cents', p_bonus_cents), now(), 'owner-no-show-pay:' || sh.id);
  end if;
  perform public.outbox(public.shift_owner(sh.id), 'owner_no_show', jsonb_build_object('shift_id', sh.id, 'amount_cents', p_fee_cents), now(), 'owner-no-show:' || sh.id);
  insert into public.admin_tasks (kind, shift_id, household_id, note) values ('owner_no_show', sh.id, sh.household_id, 'Walker waited 15 minutes and nobody came to the door');
  update public.chat_threads set closes_at = now() + make_interval(hours => coalesce(public.cfg_int('chat', 'closeHoursAfterWalk'), 24))
  where shift_id = sh.id and walker_id = sh.walker_id;
  return public.r_ok(jsonb_build_object('fee_cents', p_fee_cents, 'bonus_cents', p_bonus_cents, 'credit_cents', credit));
end $$;

-- ---------- 5. Demo mode (WP-4.14, W-17) ----------
-- walker_profiles.demo is set only by the server (0017 protects it). A demo walker on a demo household's
-- walk can simulate arrival without walking there, so an app reviewer sees the whole flow.
create or replace function public.demo_simulate_arrival(p_shift uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  if not exists (select 1 from public.walker_profiles w where w.user_id = auth.uid() and w.demo) then
    return public.r_err('FORBIDDEN', 'Simulate arrival is for demo accounts only');
  end if;
  select * into sh from public.shifts where id = p_shift for update;
  if not found or sh.walker_id is distinct from auth.uid() then return public.r_err('FORBIDDEN', 'This is not your walk'); end if;
  if not exists (select 1 from public.profiles p where p.id = public.shift_owner(sh.id) and p.demo) then
    return public.r_err('FORBIDDEN', 'Simulate arrival works only on demo walks');
  end if;
  if sh.state <> 'claimed' then return public.r_err('ILLEGAL_TRANSITION', 'You can mark arrival only on a claimed walk'); end if;
  perform set_config('app.shift_event', 'arrived_simulated', true);
  update public.shifts set state = 'arrived', arrived_at = now(), manual_arrival = true where id = sh.id;
  return public.r_ok(jsonb_build_object('arrived_at', now(), 'simulated', true));
end $$;

-- Demo walks never pay out and never notify a real person. Both guards sit on the tables, so every path
-- (drop-off, cancellation pay, later payout jobs) is covered.
create or replace function public.skip_demo_payout_line() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.walker_profiles w where w.user_id = new.walker_id and w.demo) then return null; end if;
  return new;
end $$;
create trigger payout_lines_skip_demo before insert on public.payout_lines for each row execute function public.skip_demo_payout_line();

create or replace function public.skip_demo_notification() returns trigger
language plpgsql security definer set search_path = public as $$
declare w uuid;
begin
  if new.data ? 'shift_id' and (new.data ->> 'shift_id') ~ '^[0-9a-f-]{36}$' then
    select s.walker_id into w from public.shifts s where s.id = (new.data ->> 'shift_id')::uuid;
    if w is not null and exists (select 1 from public.walker_profiles wp where wp.user_id = w and wp.demo)
       and (new.user_id is null or not exists (select 1 from public.profiles p where p.id = new.user_id and p.demo)) then
      return null;
    end if;
  end if;
  return new;
end $$;
create trigger notification_outbox_skip_demo before insert on public.notification_outbox for each row execute function public.skip_demo_notification();

-- ---------- grants ----------
revoke execute on function public.choose_route(uuid, uuid, boolean), public.reveal_access(uuid, text),
  public.system_owner_no_show(uuid, uuid, integer, integer), public.demo_simulate_arrival(uuid),
  public.skip_demo_payout_line(), public.skip_demo_notification()
from public, anon;
grant execute on function public.choose_route(uuid, uuid, boolean), public.reveal_access(uuid, text), public.demo_simulate_arrival(uuid) to authenticated;
grant execute on function public.system_owner_no_show(uuid, uuid, integer, integer) to service_role;
revoke execute on function public.system_owner_no_show(uuid, uuid, integer, integer) from authenticated;
