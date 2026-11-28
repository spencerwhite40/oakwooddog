-- 0007 Indexes, constraints, triggers (D7, WP-0.7)

create index shifts_open_board_idx on public.shifts (state, scheduled_start) where state = 'open';
create index shifts_walker_idx on public.shifts (walker_id, scheduled_start);
create index shifts_household_idx on public.shifts (household_id, scheduled_start);
create index location_points_shift_idx on public.location_points (shift_id, recorded_at);
-- D7.4 says unique dog_ratings(shift_id). A two-dog walk rates each dog (the pay engine reads per-dog ratings),
-- so the key is (shift_id, dog_id). Recorded in docs/decisions.md.
create unique index dog_ratings_shift_dog_uidx on public.dog_ratings (shift_id, dog_id);
create unique index walker_ratings_shift_uidx on public.walker_ratings (shift_id);
create index strikes_walker_idx on public.strikes (walker_id, created_at);

alter table public.shifts add constraint shifts_walker_required check (
  state not in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete') or walker_id is not null
);
alter table public.shifts add constraint shifts_dog_count check (dog_count between 1 and 2 and dog_count = cardinality(dog_ids));
alter table public.shifts add constraint shifts_locked_rate_band check (
  locked_rate_cents_per_hr is null or pay_override_cents is not null or take_floor_applied
  or locked_rate_cents_per_hr between 2000 and 4000
);

-- Append-only tables: no update or delete for anyone, including the service role.
create or replace function public.block_mutation() returns trigger language plpgsql as $$
begin
  raise exception '% is append only', tg_table_name using errcode = '42501';
end $$;
create trigger audit_log_append_only before update or delete on public.audit_log for each row execute function public.block_mutation();
create trigger shift_events_append_only before update or delete on public.shift_events for each row execute function public.block_mutation();

-- Every state change writes exactly one shift_events row. RPCs set app.shift_event to name the event.
create or replace function public.log_shift_state() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ev text := coalesce(nullif(current_setting('app.shift_event', true), ''), 'state_change');
  role_name text := coalesce(nullif(current_setting('app.actor_role', true), ''), (select role::text from public.profiles where id = auth.uid()), 'system');
begin
  if tg_op = 'INSERT' then
    insert into public.shift_events (shift_id, event, from_state, to_state, actor_id, actor_role)
    values (new.id, 'created', null, new.state, auth.uid(), role_name);
  elsif new.state is distinct from old.state then
    insert into public.shift_events (shift_id, event, from_state, to_state, actor_id, actor_role, payload)
    values (new.id, ev, old.state, new.state, auth.uid(), role_name, coalesce(nullif(current_setting('app.shift_event_payload', true), ''), '{}')::jsonb);
  end if;
  return new;
end $$;
create trigger shifts_log_state after insert or update of state on public.shifts for each row execute function public.log_shift_state();

-- Bump version on every shift update so clients can detect stale data.
create or replace function public.bump_version() returns trigger language plpgsql as $$
begin
  new.version := old.version + 1;
  return new;
end $$;
create trigger shifts_bump_version before update on public.shifts for each row execute function public.bump_version();

-- Strikes expire 60 days after creation (config penalties.strikeWindowDays).
create or replace function public.set_strike_expiry() returns trigger language plpgsql as $$
begin
  new.expires_at := new.created_at + make_interval(days => coalesce(public.cfg_int('penalties', 'strikeWindowDays'), 60));
  return new;
end $$;
create trigger strikes_set_expiry before insert on public.strikes for each row execute function public.set_strike_expiry();
