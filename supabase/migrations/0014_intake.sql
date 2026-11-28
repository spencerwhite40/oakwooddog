-- 0014 Owner intake (WP-2.3 to WP-2.5): walk preferences and contact times on the household, and
-- per-dog step tracking so the wizard knows which dogs still need steps 2 to 5.

alter table public.households
  add column preferred_service text check (preferred_service in ('walk30', 'walk60', 'checkin15')),
  add column preferred_times text,
  add column route_preferences text,
  add column preferred_contact_times text;

-- { "<dog id>": [2, 4, 5], ... }: the per-dog steps saved for each dog. Step 3 (photos) is counted live
-- from dog_files, so a deleted photo reopens it.
alter table public.intake_progress
  add column dog_steps jsonb not null default '{}'::jsonb;

-- The private dog-files bucket refuses anything over 10 MB and anything that is not a photo or a PDF,
-- so the limit holds even if a signed upload URL is used outside the app (WP-2.4).
update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/heic', 'image/heif', 'application/pdf']
 where id = 'dog-files';

create index if not exists dog_files_dog_idx on public.dog_files (dog_id, kind);
create unique index if not exists dog_files_path_uidx on public.dog_files (path);
