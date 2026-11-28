-- 0001 Identity (D1)

create type public.user_role as enum ('owner', 'walker', 'admin');
create type public.profile_status as enum ('active', 'pending', 'deactivated');
create type public.meet_greet_status as enum ('none', 'requested', 'scheduled', 'done');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'owner',
  first_name text,
  last_name text,
  email text,
  phone text,
  avatar_path text,
  status public.profile_status not null default 'active',
  deactivated_at timestamptz,
  deactivation_reason text,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create table public.households (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  address1 text,
  address2 text,
  city text,
  state text,
  zip text,
  lat double precision,
  lng double precision,
  distance_miles_from_oakwood numeric(6, 2),
  in_service_area boolean not null default false,
  meet_greet_status public.meet_greet_status not null default 'none',
  meet_greet_at timestamptz,
  access_test_passed boolean not null default false,
  stripe_customer_id text,
  emergency_contact_name text,
  emergency_contact_phone text,
  emergency_vet_authorized boolean not null default false,
  emergency_vet_limit_cents integer not null default 0 check (emergency_vet_limit_cents >= 0),
  admin_notes text,
  created_at timestamptz not null default now()
);
alter table public.households enable row level security;
create unique index households_owner_uidx on public.households (owner_id);

create table public.walker_profiles (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  bio text,
  approved_at timestamptz,
  approved_by uuid references public.profiles (id),
  background_check_date date,
  background_check_result text,
  agreement_version integer,
  agreement_signed_at timestamptz,
  stripe_connect_id text,
  payouts_enabled boolean not null default false,
  home_lat double precision,
  home_lng double precision,
  is_oakwood_resident boolean not null default false,
  max_dogs integer not null default 2 check (max_dogs between 1 and 2),
  max_size_class text not null default 'giant',
  created_at timestamptz not null default now()
);
alter table public.walker_profiles enable row level security;

-- Role helpers. security definer so policies can read profiles without recursion.
create or replace function public.my_role() returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active')
$$;

create or replace function public.my_household_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.households where owner_id = auth.uid()
$$;

-- New auth users get a profile. Only owner or walker can be chosen at sign-up; admin is set by hand.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  wanted text := coalesce(new.raw_user_meta_data ->> 'role', 'owner');
  r public.user_role := case when wanted = 'walker' then 'walker'::public.user_role else 'owner'::public.user_role end;
begin
  insert into public.profiles (id, role, first_name, last_name, email, phone, status)
  values (
    new.id, r,
    nullif(new.raw_user_meta_data ->> 'first_name', ''),
    nullif(new.raw_user_meta_data ->> 'last_name', ''),
    new.email,
    coalesce(new.phone, nullif(new.raw_user_meta_data ->> 'phone', '')),
    case when r = 'walker' then 'pending'::public.profile_status else 'active'::public.profile_status end
  )
  on conflict (id) do nothing;
  if r = 'walker' then
    insert into public.walker_profiles (user_id) values (new.id) on conflict do nothing;
  else
    insert into public.households (owner_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Self updates may not change role or status (D1 RLS note).
create or replace function public.protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.role is distinct from old.role or new.status is distinct from old.status
     or new.deactivated_at is distinct from old.deactivated_at or new.deactivation_reason is distinct from old.deactivation_reason then
    raise exception 'FORBIDDEN: role and status cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_protect before update on public.profiles
for each row execute function public.protect_profile_fields();

create or replace function public.protect_walker_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.approved_at is distinct from old.approved_at or new.approved_by is distinct from old.approved_by
     or new.background_check_date is distinct from old.background_check_date
     or new.background_check_result is distinct from old.background_check_result
     or new.stripe_connect_id is distinct from old.stripe_connect_id
     or new.payouts_enabled is distinct from old.payouts_enabled then
    raise exception 'FORBIDDEN: approval fields are admin only' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger walker_profiles_protect before update on public.walker_profiles
for each row execute function public.protect_walker_fields();

create or replace function public.protect_household_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.owner_id is distinct from old.owner_id or new.in_service_area is distinct from old.in_service_area
     or new.distance_miles_from_oakwood is distinct from old.distance_miles_from_oakwood
     or new.lat is distinct from old.lat or new.lng is distinct from old.lng
     or new.meet_greet_status is distinct from old.meet_greet_status or new.meet_greet_at is distinct from old.meet_greet_at
     or new.access_test_passed is distinct from old.access_test_passed
     or new.stripe_customer_id is distinct from old.stripe_customer_id or new.admin_notes is distinct from old.admin_notes then
    raise exception 'FORBIDDEN: these household fields are set by the server' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger households_protect before update on public.households
for each row execute function public.protect_household_fields();
