-- 0013 Web forms: geocode results on public requests, and a rate limiter for public forms (WP-1.4).
alter table public.meet_greet_requests
  add column lat double precision,
  add column lng double precision,
  add column distance_miles numeric(6, 2),
  add column dog_count integer,
  add column notes text;
alter table public.walker_interest
  add column lat double precision,
  add column lng double precision,
  add column distance_miles numeric(6, 2);

create table public.rate_limit_hits (
  id bigint generated always as identity primary key,
  bucket text not null,
  key_hash text not null,
  at timestamptz not null default now()
);
alter table public.rate_limit_hits enable row level security;
create index rate_limit_hits_idx on public.rate_limit_hits (bucket, key_hash, at);

-- Records a hit and says whether the caller is still under the limit. Old hits are pruned as it goes.
create or replace function public.rate_limit_hit(p_bucket text, p_key_hash text, p_max integer, p_window_s integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('rl:' || p_bucket || ':' || p_key_hash, 0));
  delete from public.rate_limit_hits where bucket = p_bucket and key_hash = p_key_hash and at < now() - make_interval(secs => p_window_s);
  select count(*) into n from public.rate_limit_hits where bucket = p_bucket and key_hash = p_key_hash;
  if n >= p_max then return false; end if;
  insert into public.rate_limit_hits (bucket, key_hash) values (p_bucket, p_key_hash);
  return true;
end $$;
revoke execute on function public.rate_limit_hit(text, text, integer, integer) from public, anon, authenticated;

-- Admin status changes on meet-and-greet requests are audited (WP-1.7).
create or replace function public.admin_set_meet_greet_status(p_id uuid, p_status public.meet_greet_request_status, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare before_row public.meet_greet_requests;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into before_row from public.meet_greet_requests where id = p_id for update;
  if not found then return public.r_err('NOT_FOUND', 'Request not found'); end if;
  update public.meet_greet_requests set status = p_status, notes = coalesce(p_note, notes) where id = p_id;
  perform public.write_audit('meet_greet_status', 'meet_greet_request', p_id::text,
    jsonb_build_object('status', before_row.status), jsonb_build_object('status', p_status), coalesce(p_note, 'status change'));
  return public.r_ok();
end $$;
revoke execute on function public.admin_set_meet_greet_status(uuid, public.meet_greet_request_status, text) from public, anon;
