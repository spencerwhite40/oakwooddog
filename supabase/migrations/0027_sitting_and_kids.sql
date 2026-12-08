-- 0027 Pet sitting and a "good with kids" answer.
-- Pet sitting is a second kind of service next to walks: a drop-in visit at the home (feed, water, potty
-- break, play, meds) and an overnight stay. Each visit or night is one shift, so the walker app, the
-- schedule, payouts and reports treat them like any other visit. A stay is one order with many shifts.

alter table public.services drop constraint if exists services_code_check;
alter table public.services add constraint services_code_check
  check (code in ('walk30', 'walk60', 'checkin15', 'dropin30', 'overnight'));

alter table public.services add column if not exists category text not null default 'walk'
  check (category in ('walk', 'sitting'));

insert into public.services (code, name, minutes, max_dogs, category) values
  ('dropin30', 'Drop-in visit', 30, 2, 'sitting'),
  ('overnight', 'Overnight stay', 720, 2, 'sitting')
on conflict (code) do nothing;

alter table public.households drop constraint if exists households_preferred_service_check;
alter table public.households add constraint households_preferred_service_check
  check (preferred_service in ('walk30', 'walk60', 'checkin15', 'dropin30', 'overnight'));

alter table public.dogs add column if not exists good_with_kids public.yes_no_unsure;
