-- 0021 The owner's walks (WP-3.15, WP-5.1 to WP-5.8): reschedule credit reason, blocking a walker, chat
-- sending and read marks, the owner's walker list, rating skips, quiet hours and the dog rating summary.
-- Cancels, refunds and reschedules move money, so they run in the web server (server/walkChanges.ts) under
-- the service role with packages/core; the functions here are the small database pieces they need.

-- E11: a reschedule to a cheaper time returns the difference as credit.
alter type public.credit_reason add value if not exists 'reschedule_difference';

-- O-10: an owner who blocks a walker releases that walker's claimed walks for the household, with no penalty.
create or replace function public.system_release_shift(p_shift uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh public.shifts;
begin
  if p_reason not in ('dog_count_changed', 'rescheduled', 'service_changed', 'owner_blocked') then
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

-- ---------- chat (WP-5.5) ----------
-- The database refuses a message outside the thread's window: before it opens, or once closes_at has passed.
create or replace function public.chat_thread_open_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare t public.chat_threads;
begin
  select * into t from public.chat_threads where id = new.thread_id;
  if not found then raise exception 'NOT_FOUND: thread' using errcode = '23503'; end if;
  if t.opens_at > now() or (t.closes_at is not null and t.closes_at <= now()) then
    raise exception 'CHAT_CLOSED: this conversation is closed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger chat_messages_open_only before insert on public.chat_messages for each row execute function public.chat_thread_open_check();

create table public.chat_reads (
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);
alter table public.chat_reads enable row level security;
create policy chat_reads_own on public.chat_reads for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- Sending runs the TypeScript filter (packages/core/chatFilter.ts) first, so the insert is a trusted server
-- step: the sender comes from the session and a filtered message is stored as blocked for admin to see.
create or replace function public.system_chat_send(p_sender uuid, p_thread uuid, p_body text, p_block_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.chat_threads;
  sh public.shifts;
  other uuid;
  msg_id uuid;
  sender_name text;
begin
  select * into t from public.chat_threads where id = p_thread;
  if not found or p_sender not in (t.owner_id, t.walker_id) then return public.r_err('NOT_FOUND', 'Conversation not found'); end if;
  if t.opens_at > now() or (t.closes_at is not null and t.closes_at <= now()) then
    return public.r_err('CHAT_CLOSED', 'This conversation is closed');
  end if;
  if coalesce(trim(p_body), '') = '' or length(p_body) > 2000 then return public.r_err('INVALID_INPUT', 'Write a message of up to 2000 characters'); end if;
  insert into public.chat_messages (thread_id, sender_id, body, blocked, block_reason)
  values (t.id, p_sender, trim(p_body), p_block_reason is not null, p_block_reason) returning id into msg_id;
  insert into public.chat_reads (thread_id, user_id, last_read_at) values (t.id, p_sender, now())
  on conflict (thread_id, user_id) do update set last_read_at = excluded.last_read_at;
  if p_block_reason is null then
    other := case when p_sender = t.owner_id then t.walker_id else t.owner_id end;
    select first_name into sender_name from public.profiles where id = p_sender;
    select * into sh from public.shifts where id = t.shift_id;
    -- One message notice per thread per 10 minutes, so a quick back and forth is not a stream of alerts.
    perform public.outbox(other, 'chat_message',
      jsonb_build_object('thread_id', t.id, 'shift_id', t.shift_id, 'first_name', coalesce(sender_name, 'your walker')),
      now(), 'chat:' || t.id || ':' || other || ':' || floor(extract(epoch from now()) / 600)::bigint);
  end if;
  return public.r_ok(jsonb_build_object('message_id', msg_id, 'blocked', p_block_reason is not null));
end $$;

create or replace function public.chat_mark_read(p_thread uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  if not exists (select 1 from public.chat_threads where id = p_thread and auth.uid() in (owner_id, walker_id)) then
    return public.r_err('NOT_FOUND', 'Conversation not found');
  end if;
  insert into public.chat_reads (thread_id, user_id, last_read_at) values (p_thread, auth.uid(), now())
  on conflict (thread_id, user_id) do update set last_read_at = excluded.last_read_at;
  return public.r_ok();
end $$;

-- O-11 and W-15 thread list: the other person's first name and photo only, the walk it belongs to, the last
-- message the caller may see, and how many messages from the other person are unread.
create or replace function public.chat_threads_mine()
returns table (
  thread_id uuid, shift_id uuid, my_role text, other_first_name text, other_avatar_path text,
  scheduled_start timestamptz, service_name text, dog_names text[], shift_state public.shift_state,
  opens_at timestamptz, closes_at timestamptz, is_open boolean,
  last_body text, last_at timestamptz, last_mine boolean, unread integer
) language sql stable security definer set search_path = public as $$
  select t.id, t.shift_id,
         case when t.owner_id = auth.uid() then 'owner' else 'walker' end,
         o.first_name, o.avatar_path,
         s.scheduled_start, sv.name,
         coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.id = any (s.dog_ids)), '{}'),
         s.state, t.opens_at, t.closes_at,
         t.opens_at <= now() and (t.closes_at is null or t.closes_at > now()),
         lm.body, lm.created_at, lm.sender_id = auth.uid(),
         (select count(*)::integer from public.chat_messages m
           where m.thread_id = t.id and m.sender_id <> auth.uid() and not m.blocked
             and m.created_at > coalesce((select r.last_read_at from public.chat_reads r where r.thread_id = t.id and r.user_id = auth.uid()), '-infinity'))
  from public.chat_threads t
  join public.shifts s on s.id = t.shift_id
  join public.services sv on sv.id = s.service_id
  join public.profiles o on o.id = case when t.owner_id = auth.uid() then t.walker_id else t.owner_id end
  left join lateral (
    select m.body, m.created_at, m.sender_id from public.chat_messages m
    where m.thread_id = t.id and (not m.blocked or m.sender_id = auth.uid())
    order by m.created_at desc limit 1
  ) lm on true
  where auth.uid() in (t.owner_id, t.walker_id)
  order by coalesce(lm.created_at, t.opens_at) desc
$$;

-- ---------- my walkers (O-10, P-08) ----------
-- Walkers who walked for this household or hold one of its walks now, and walkers it blocked. Owners see
-- the first name, photo and walk count only (section B); never ratings or contact details.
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
  where p.role = 'walker'
  order by 6 desc nulls last, p.first_name
$$;

-- The walker's first name and photo on each of the caller's own walks (O-04 to O-06, G-04). profiles is
-- readable only by its owner, so walk lists read names through this, as owner_walker_card does for one walk.
create or replace function public.owner_walker_names(p_shifts uuid[])
returns table (shift_id uuid, walker_id uuid, first_name text, avatar_path text)
language sql stable security definer set search_path = public as $$
  select s.id, p.id, p.first_name, p.avatar_path
  from public.shifts s
  join public.households h on h.id = s.household_id and h.owner_id = auth.uid()
  join public.profiles p on p.id = s.walker_id
  where s.id = any (p_shifts)
$$;

-- ---------- ratings (WP-5.6, P-04) ----------
-- An owner who skips the rating prompt is not asked again for that walk.
create table public.rating_skips (
  shift_id uuid primary key references public.shifts (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.rating_skips enable row level security;
create policy rating_skips_own_read on public.rating_skips for select to authenticated using (owner_id = auth.uid() or public.is_admin());
create policy rating_skips_own_insert on public.rating_skips for insert to authenticated
  with check (owner_id = auth.uid() and public.is_owner_of_shift(shift_id));

-- ---------- notification preferences (O-15) ----------
-- Quiet hours hold back non-urgent push and SMS notices (later phases); urgent walk updates always go.
alter table public.notification_settings
  add column quiet_start time,
  add column quiet_end time,
  add constraint notification_settings_quiet_pair check ((quiet_start is null) = (quiet_end is null));

-- ---------- dog rating summary (WP-5.8) ----------
-- Average of each dog's last 5 ratings, the count, tag frequency and the latest 3 notes. security_invoker
-- keeps dog_ratings' row-level security: owners see no rows, a walker sees only their own ratings, and the
-- service role (pay engine) and admins see every dog.
create view public.dog_rating_summary with (security_invoker = true) as
select r.dog_id,
       (select round(avg(x.stars)::numeric, 2) from (
          select r5.stars from public.dog_ratings r5 where r5.dog_id = r.dog_id order by r5.created_at desc, r5.id desc limit 5) x) as avg_last5,
       count(*)::integer as rating_count,
       (select coalesce(jsonb_object_agg(t.tag, t.n), '{}'::jsonb) from (
          select tg as tag, count(*)::integer as n from public.dog_ratings rt, unnest(rt.tags) tg where rt.dog_id = r.dog_id group by tg) t) as tag_counts,
       (select coalesce(array_agg(n.note order by n.created_at desc, n.id desc), '{}') from (
          select r3.note, r3.created_at, r3.id from public.dog_ratings r3 where r3.dog_id = r.dog_id order by r3.created_at desc, r3.id desc limit 3) n) as latest_notes
from public.dog_ratings r
group by r.dog_id;
revoke all on public.dog_rating_summary from anon;
grant select on public.dog_rating_summary to authenticated, service_role;

-- ---------- live walk (WP-5.1, O-04) ----------
-- The owner sees route points only from the walker's arrival on, even reading the table directly. Points
-- are only stored from arrival already (post_location_points); this keeps it true for any other writer.
create or replace function public.shift_arrived_at(p_shift uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select arrived_at from public.shifts where id = p_shift
$$;
drop policy location_points_read on public.location_points;
create policy location_points_read on public.location_points for select to authenticated using (
  public.is_admin() or public.is_walker_of_shift(shift_id)
  or (public.is_owner_of_shift(shift_id) and recorded_at >= coalesce(public.shift_arrived_at(shift_id), 'infinity'::timestamptz))
);
create or replace function public.owner_live_points(p_shift uuid, p_since timestamptz default null)
returns table (lat double precision, lng double precision, recorded_at timestamptz)
language sql stable security definer set search_path = public as $$
  select lp.lat, lp.lng, lp.recorded_at from public.location_points lp
  where lp.shift_id = p_shift and public.shift_owner(p_shift) = auth.uid()
    and lp.recorded_at >= coalesce(public.shift_arrived_at(p_shift), 'infinity'::timestamptz)
    and (p_since is null or lp.recorded_at > p_since)
  order by lp.recorded_at
$$;
revoke execute on function public.shift_arrived_at(uuid) from public, anon;
grant execute on function public.shift_arrived_at(uuid) to authenticated, service_role;

-- ---------- grants ----------
revoke execute on function
  public.system_chat_send(uuid, uuid, text, text), public.chat_mark_read(uuid), public.chat_threads_mine(),
  public.owner_my_walkers(), public.owner_walker_names(uuid[]), public.chat_thread_open_check()
from public, anon;
grant execute on function public.chat_mark_read(uuid), public.chat_threads_mine(), public.owner_my_walkers(), public.owner_walker_names(uuid[]) to authenticated;
grant execute on function public.system_chat_send(uuid, uuid, text, text) to service_role;
revoke execute on function public.system_chat_send(uuid, uuid, text, text) from authenticated;
