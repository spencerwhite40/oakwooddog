-- 0031 Photos and client words for the public site, managed from the admin console.
--
-- Photos live in the database (not file storage) so they survive any host, including a test copy on a
-- server with no lasting disk. They are resized in the browser before upload, so each is a few hundred KB.
-- Nobody reads these tables directly: the public site reads them through the server, which serves only
-- published photos (/api/media/<id>) and only published words.

create table if not exists public.site_photos (
  id uuid primary key default gen_random_uuid(),
  placement text not null check (placement in ('hero', 'story', 'walks', 'visits', 'stays', 'gallery', 'founder', 'closing')),
  alt text not null default '' check (char_length(alt) <= 200),
  caption text check (char_length(caption) <= 120),
  mime text not null check (mime in ('image/jpeg', 'image/webp', 'image/png')),
  width integer not null check (width between 200 and 4000),
  height integer not null check (height between 200 and 4000),
  bytes bytea not null check (octet_length(bytes) <= 4000000),
  sort integer not null default 0,
  published boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists site_photos_placement on public.site_photos (placement, sort, created_at);
alter table public.site_photos enable row level security;

-- Words from real clients, entered by the admin with the client's permission (the checkbox must be ticked).
create table if not exists public.site_testimonials (
  id uuid primary key default gen_random_uuid(),
  quote text not null check (char_length(quote) between 10 and 600),
  name text not null check (char_length(name) between 1 and 60),
  detail text check (char_length(detail) <= 80),
  photo_id uuid references public.site_photos (id) on delete set null,
  permission_confirmed boolean not null check (permission_confirmed),
  published boolean not null default true,
  sort integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.site_testimonials enable row level security;

grant all on public.site_photos, public.site_testimonials to service_role;
