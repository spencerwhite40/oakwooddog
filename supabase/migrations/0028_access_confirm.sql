-- Home access is asked on the first booking, not at sign-up. access_set_at marks that the owner chose how
-- the walker gets in (a row can exist earlier, from step 6's other-pets note); access_confirmed_at is the
-- last time they said the details are still right, which every new booking asks.
alter table public.home_access add column if not exists access_set_at timestamptz;
alter table public.home_access add column if not exists access_confirmed_at timestamptz;
-- Rows saved before this through the old sign-up step count as set.
update public.home_access set access_set_at = now()
 where access_set_at is null
   and (method <> 'owner_home' or key_location_enc is not null or lockbox_code_enc is not null
        or leash_location is not null or parking_notes is not null or pet_location_in_home is not null);
