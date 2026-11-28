-- 0025 Security review fixes (S-13). Each section closes one finding in docs/security-review.md and has a
-- regression test in apps/web/test/security/.

-- ---------- 1. System steps callable by any signed-in user ----------
-- 0019 meant these four for trusted paths only, but revoked them from public and anon and not from
-- authenticated, which every new function gets by default. With a Supabase access token anyone could cancel
-- any open or claimed walk with a full credit (weather_hold_cancel_shift), release any walker's claimed walks
-- and void their strikes and deductions (incident_release_walker), or run the weather sweep. The admin and
-- walker paths that need them (declare_weather_hold, file_incident) are security definer and keep working.
revoke execute on function
  public.weather_hold_cancel_shift(uuid, uuid, public.cancelled_by),
  public.weather_hold_apply(uuid, public.cancelled_by),
  public.apply_weather_holds(),
  public.incident_release_walker(uuid, uuid, uuid)
from authenticated;

-- ---------- 2. Support tickets in someone else's name ----------
-- support_open_ticket takes the user id as an argument because the server calls it as the service role
-- after reading the session. 0016 granted it to service_role but never revoked the default grant from
-- authenticated, so a signed-in user could open a ticket as any other account, about that account's walk,
-- with a reply address of their choosing.
revoke execute on function public.support_open_ticket(uuid, uuid, text, text, text, text, text, uuid, text[]) from authenticated;

-- ---------- 3. Profile fields the server sets ----------
-- profiles_self_update let a user rewrite their own email, demo, deleted_at and last_sign_in_at. The email is
-- trusted elsewhere: approving an application approves the walker account whose profile email matches, and
-- erasure scrubs meet-and-greet requests and applications by email, so a walker who copied an applicant's
-- address could be approved in their place, and anyone could have someone else's records erased with their
-- own. last_sign_in_at is the "signed in within 15 minutes" check for closing an account. The sign-in email
-- comes from auth, so only the server (or an admin) changes these columns now.
create or replace function public.protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.admin_role is distinct from old.admin_role and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'FORBIDDEN: admin roles change through the team page' using errcode = '42501';
  end if;
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.role is distinct from old.role or new.status is distinct from old.status
     or new.deactivated_at is distinct from old.deactivated_at or new.deactivation_reason is distinct from old.deactivation_reason then
    raise exception 'FORBIDDEN: role and status cannot be changed' using errcode = '42501';
  end if;
  if new.email is distinct from old.email or new.demo is distinct from old.demo
     or new.deleted_at is distinct from old.deleted_at or new.last_sign_in_at is distinct from old.last_sign_in_at then
    raise exception 'FORBIDDEN: email, demo, deletion and sign-in fields are set by the server' using errcode = '42501';
  end if;
  return new;
end $$;

-- ---------- 4. The admin second factor, in the database ----------
-- The web app sends admins to /admin/mfa until Supabase reports aal2, but row-level security and the admin
-- functions only asked is_admin(). An admin's password alone gives a Supabase access token (aal1) that reaches
-- the database directly, with every admin power and no second factor. Supabase puts `aal` in every access
-- token; the web server's own transactions (lib/db.ts) carry no `aal`, and the server has already checked the
-- factor with requireAdmin, so a missing claim still counts. Only an access token that says aal1 is refused.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal2') = 'aal2'
     and exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active')
$$;

create or replace function public.is_business_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin()
     and exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active' and admin_role = 'owner')
$$;

-- ---------- 5. Dog file rows that point at another household's file ----------
-- dog_files_owner_all let an owner insert a row for their own dog with any path. The read route serves a file
-- when a dog_files row the caller can see names its path, so a row naming another household's photo or
-- vaccine record handed that file over. A row may now name only a file inside the owner's own household and
-- dog folder, in the shape the upload step makes (<household>/<dog>/<file id>.<ext>).
alter policy dog_files_owner_all on public.dog_files
  with check (
    public.is_admin() or (
      exists (select 1 from public.dogs d where d.id = dog_id and d.household_id = public.my_household_id())
      and path ~ ('^' || public.my_household_id()::text || '/' || dog_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|heic|heif|pdf)$')
    )
  );

-- ---------- 6. Small leaks about other people's walks and accounts ----------
-- shift_owner(any shift) answered the owner's account id, shift_arrived_at(any shift) when the walker
-- arrived, and walker_claim_block(any walker) why that walker cannot claim (deactivated, not approved,
-- training due). Every caller inside the database is security definer and keeps its access; a signed-in
-- user now gets an answer only about their own walks and their own account (admins see all).
revoke execute on function public.shift_owner(uuid) from authenticated;

create or replace function public.shift_arrived_at(p_shift uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select s.arrived_at from public.shifts s join public.households h on h.id = s.household_id
   where s.id = p_shift
     and (auth.uid() is null or h.owner_id = auth.uid() or s.walker_id = auth.uid() or public.is_admin())
$$;

create or replace function public.walker_claim_block(p_walker uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when auth.uid() is not null and auth.uid() is distinct from p_walker and not public.is_admin() then 'FORBIDDEN'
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
