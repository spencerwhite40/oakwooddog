-- A walking admin with no working hours or no home location cannot be used by the booking guard, so in a
-- solo launch nothing would be bookable. Fill what is missing (never what they set): 6:00 AM to 10:00 PM
-- every day, from the middle of Oakwood. They change both in the walker app.
update public.walker_profiles w
   set home_lat = coalesce(w.home_lat, 39.7253), home_lng = coalesce(w.home_lng, -84.1741)
  from public.profiles p
 where p.id = w.user_id and p.role = 'admin' and p.deleted_at is null and (w.home_lat is null or w.home_lng is null);

insert into public.availability (walker_id, weekday, start_local_time, end_local_time)
select w.user_id, d, '06:00'::time, '22:00'::time
  from public.walker_profiles w
  join public.profiles p on p.id = w.user_id and p.role = 'admin' and p.deleted_at is null
 cross join generate_series(0, 6) d
 where not exists (select 1 from public.availability a where a.walker_id = w.user_id);
