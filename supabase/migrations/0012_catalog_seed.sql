-- 0012 Service catalog rows. Prices live in config (section C), so these rows only name the services.
insert into public.services (code, name, minutes, max_dogs) values
  ('walk30', '30-minute walk', 30, 2),
  ('walk60', '60-minute walk', 60, 2),
  ('checkin15', '15-minute check-in', 15, 2)
on conflict (code) do nothing;
