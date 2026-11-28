-- 0002 Dogs and intake (D2)

create type public.size_class as enum ('small', 'medium', 'large', 'giant');
create type public.leash_behavior as enum ('loose', 'pulls', 'reactive');
create type public.recall_level as enum ('good', 'fair', 'poor');
create type public.yes_no_unsure as enum ('yes', 'no', 'unsure');
create type public.dog_file_kind as enum ('photo', 'vaccine_record');
create type public.access_method as enum ('owner_home', 'key_hidden', 'lockbox', 'smart_lock', 'garage_code', 'door_code', 'other');

create or replace function public.size_class_for(weight_lb integer) returns public.size_class
language sql immutable as $$
  select case
    when weight_lb is null then null
    when weight_lb < 20 then 'small'::public.size_class
    when weight_lb < 50 then 'medium'::public.size_class
    when weight_lb < 90 then 'large'::public.size_class
    else 'giant'::public.size_class
  end
$$;

create table public.dogs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null,
  breed text,
  sex text check (sex in ('male', 'female')),
  neutered boolean,
  birth_date date,
  weight_lb integer check (weight_lb between 1 and 250),
  size_class public.size_class generated always as (public.size_class_for(weight_lb)) stored,
  color_markings text,
  microchip text,
  vet_name text,
  vet_phone text,
  vaccines_current boolean not null default false,
  vaccine_expiry date,
  medications text,
  allergies text,
  feeding_instructions text,
  health_conditions text,
  mobility_notes text,
  bite_history boolean not null default false,
  bite_details text,
  reactive_to text[] not null default '{}',
  leash_behavior public.leash_behavior,
  recall public.recall_level,
  fears_triggers text,
  good_with_dogs public.yes_no_unsure,
  good_with_people public.yes_no_unsure,
  escape_risk boolean not null default false,
  eats_things_outside boolean not null default false,
  walk_pace text,
  potty_notes text,
  treats_allowed boolean not null default true,
  special_instructions text,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.dogs enable row level security;
create index dogs_household_idx on public.dogs (household_id);

create table public.dog_files (
  id uuid primary key default gen_random_uuid(),
  dog_id uuid not null references public.dogs (id) on delete cascade,
  kind public.dog_file_kind not null,
  path text not null,
  uploaded_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.dog_files enable row level security;

create table public.intake_progress (
  household_id uuid primary key references public.households (id) on delete cascade,
  step integer not null default 1,
  completed_steps integer[] not null default '{}',
  completed_at timestamptz,
  agreements_accepted_at timestamptz,
  agreement_versions jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.intake_progress enable row level security;

-- Every _enc column holds AES-256-GCM ciphertext produced by the server (packages/core/crypto.ts).
create table public.home_access (
  household_id uuid primary key references public.households (id) on delete cascade,
  method public.access_method not null default 'owner_home',
  key_location_enc text,
  lockbox_code_enc text,
  smart_lock_enc text,
  garage_code_enc text,
  door_code_enc text,
  alarm_info_enc text,
  entry_instructions_enc text,
  parking_notes text,
  pet_location_in_home text,
  leash_location text,
  waste_bags_location text,
  water_food_location text,
  other_pets_notes text,
  access_tested_at timestamptz,
  created_at timestamptz not null default now(),
  constraint home_access_enc_format check (
    coalesce(key_location_enc, 'v1:') like 'v1:%' and coalesce(lockbox_code_enc, 'v1:') like 'v1:%'
    and coalesce(smart_lock_enc, 'v1:') like 'v1:%' and coalesce(garage_code_enc, 'v1:') like 'v1:%'
    and coalesce(door_code_enc, 'v1:') like 'v1:%' and coalesce(alarm_info_enc, 'v1:') like 'v1:%'
    and coalesce(entry_instructions_enc, 'v1:') like 'v1:%'
  )
);
alter table public.home_access enable row level security;

create table public.access_reveals (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null,
  walker_id uuid not null references public.profiles (id),
  fields text[] not null,
  revealed_at timestamptz not null default now(),
  ip inet,
  created_at timestamptz not null default now()
);
alter table public.access_reveals enable row level security;
