-- 0008 Row-level security policies and storage (WP-0.2)
-- Writes that carry money, state or secrets go through security definer functions or the server
-- (service role). Client roles get read access and a few self-service writes.

-- ---------- helpers ----------
create or replace function public.is_walker_of_shift(p_shift uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shifts s where s.id = p_shift and s.walker_id = auth.uid())
$$;

create or replace function public.is_owner_of_shift(p_shift uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shifts s join public.households h on h.id = s.household_id where s.id = p_shift and h.owner_id = auth.uid())
$$;

-- A walker sees a household (and its dogs) only through a shift they claimed, until 24 hours after it ends.
create or replace function public.walker_serves_household(p_household uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shifts s
    where s.household_id = p_household and s.walker_id = auth.uid()
      and s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
      and (s.completed_at is null or s.completed_at > now() - interval '24 hours')
  )
$$;

create or replace function public.walker_can_see_dog(p_dog uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shifts s
    where p_dog = any (s.dog_ids) and s.walker_id = auth.uid()
      and s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
      and (s.completed_at is null or s.completed_at > now() - interval '24 hours')
  )
$$;

-- ---------- identity ----------
create policy profiles_self_read on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy profiles_self_update on public.profiles for update to authenticated using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
create policy profiles_admin_insert on public.profiles for insert to authenticated with check (public.is_admin());

create policy households_owner_read on public.households for select to authenticated using (owner_id = auth.uid() or public.is_admin());
create policy households_owner_update on public.households for update to authenticated using (owner_id = auth.uid() or public.is_admin()) with check (owner_id = auth.uid() or public.is_admin());

create policy walker_profiles_self_read on public.walker_profiles for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy walker_profiles_self_update on public.walker_profiles for update to authenticated using (user_id = auth.uid() or public.is_admin()) with check (user_id = auth.uid() or public.is_admin());

-- ---------- dogs and intake ----------
create policy dogs_owner_all on public.dogs for all to authenticated
  using (household_id = public.my_household_id() or public.is_admin())
  with check (household_id = public.my_household_id() or public.is_admin());
create policy dogs_walker_read on public.dogs for select to authenticated using (public.walker_can_see_dog(id));

create policy dog_files_owner_all on public.dog_files for all to authenticated
  using (public.is_admin() or exists (select 1 from public.dogs d where d.id = dog_id and d.household_id = public.my_household_id()))
  with check (public.is_admin() or exists (select 1 from public.dogs d where d.id = dog_id and d.household_id = public.my_household_id()));
create policy dog_files_walker_read on public.dog_files for select to authenticated using (kind = 'photo' and public.walker_can_see_dog(dog_id));

create policy intake_owner_all on public.intake_progress for all to authenticated
  using (household_id = public.my_household_id() or public.is_admin())
  with check (household_id = public.my_household_id() or public.is_admin());

-- home_access: owner reads own row (ciphertext only); writes are server-side after encryption. Walkers never read it.
create policy home_access_owner_read on public.home_access for select to authenticated using (household_id = public.my_household_id() or public.is_admin());

create policy access_reveals_read on public.access_reveals for select to authenticated using (walker_id = auth.uid() or public.is_admin());

-- ---------- catalog (public read) ----------
create policy services_read on public.services for select to anon, authenticated using (true);
create policy services_admin on public.services for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy price_tiers_read on public.price_tiers for select to anon, authenticated using (true);
create policy price_tiers_admin on public.price_tiers for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy surcharge_rules_read on public.surcharge_rules for select to anon, authenticated using (true);
create policy surcharge_rules_admin on public.surcharge_rules for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy holidays_read on public.holidays for select to anon, authenticated using (true);
create policy holidays_admin on public.holidays for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy promotions_admin on public.promotions for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- billing (owner read own, admin all, server writes) ----------
create policy plans_read on public.plans for select to authenticated using (household_id = public.my_household_id() or public.is_admin());
create policy plan_visits_read on public.plan_visits for select to authenticated
  using (public.is_admin() or exists (select 1 from public.plans p where p.id = plan_id and p.household_id = public.my_household_id()));
create policy orders_read on public.orders for select to authenticated using (household_id = public.my_household_id() or public.is_admin());
create policy order_lines_read on public.order_lines for select to authenticated
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.household_id = public.my_household_id()));
create policy refunds_read on public.refunds for select to authenticated
  using (public.is_admin() or exists (select 1 from public.orders o where o.id = order_id and o.household_id = public.my_household_id()));

-- ---------- shifts ----------
-- Owners see their own shifts; walkers see shifts they hold. The open board is read through board_shifts(),
-- which returns only the columns a walker may see before claiming.
create policy shifts_read on public.shifts for select to authenticated
  using (household_id = public.my_household_id() or walker_id = auth.uid() or public.is_admin());
create policy shift_events_read on public.shift_events for select to authenticated
  using (public.is_admin() or public.is_owner_of_shift(shift_id) or public.is_walker_of_shift(shift_id));
create policy offers_read on public.offers for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy route_options_read on public.route_options for select to authenticated
  using (household_id = public.my_household_id() or public.walker_serves_household(household_id) or public.is_admin());
create policy location_points_read on public.location_points for select to authenticated
  using (public.is_admin() or public.is_owner_of_shift(shift_id) or public.is_walker_of_shift(shift_id));
create policy walk_summaries_read on public.walk_summaries for select to authenticated
  using (public.is_admin() or public.is_owner_of_shift(shift_id) or public.is_walker_of_shift(shift_id));
create policy walk_updates_read on public.walk_updates for select to authenticated
  using (public.is_admin() or public.is_owner_of_shift(shift_id) or public.is_walker_of_shift(shift_id));

-- ---------- walkers ----------
create policy availability_own on public.availability for all to authenticated
  using (walker_id = auth.uid() or public.is_admin()) with check (walker_id = auth.uid() and public.my_role() = 'walker' or public.is_admin());
create policy auto_book_rules_own on public.auto_book_rules for all to authenticated
  using (walker_id = auth.uid() or public.is_admin()) with check (walker_id = auth.uid() and public.my_role() = 'walker' or public.is_admin());
create policy dog_ratings_read on public.dog_ratings for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy walker_ratings_read on public.walker_ratings for select to authenticated using (owner_id = auth.uid() or public.is_admin());
create policy strikes_read on public.strikes for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy deductions_read on public.deductions for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy payouts_read on public.payouts for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy payout_lines_read on public.payout_lines for select to authenticated using (walker_id = auth.uid() or public.is_admin());
create policy walker_stats_read on public.walker_stats_daily for select to authenticated using (walker_id = auth.uid() or public.is_admin());

-- ---------- communication and system ----------
create policy chat_threads_read on public.chat_threads for select to authenticated using (owner_id = auth.uid() or walker_id = auth.uid() or public.is_admin());
create policy chat_messages_read on public.chat_messages for select to authenticated using (
  public.is_admin() or exists (
    select 1 from public.chat_threads t where t.id = thread_id and (t.owner_id = auth.uid() or t.walker_id = auth.uid())
      and (not blocked or sender_id = auth.uid())
  )
);
create policy notifications_own_read on public.notifications for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy notifications_own_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy push_tokens_own on public.push_tokens for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy config_read on public.config for select to authenticated using (true);
create policy config_admin on public.config for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy audit_log_admin_read on public.audit_log for select to authenticated using (public.is_admin());
create policy meet_greet_admin on public.meet_greet_requests for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy walker_interest_admin on public.walker_interest for all to authenticated using (public.is_admin()) with check (public.is_admin());
-- webhook_events: no policies; service role only.

-- Only owners may edit notification read state; nothing else on the row.
create or replace function public.protect_notification_fields() returns trigger language plpgsql set search_path = public as $$
begin
  if current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if (to_jsonb(new) - 'read_at') is distinct from (to_jsonb(old) - 'read_at') then
    raise exception 'FORBIDDEN: only read_at can change' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger notifications_protect before update on public.notifications for each row execute function public.protect_notification_fields();

-- ---------- storage ----------
insert into storage.buckets (id, name, public) values
  ('dog-files', 'dog-files', false), ('walk-photos', 'walk-photos', false), ('avatars', 'avatars', false)
on conflict (id) do nothing;

-- dog-files/<household_id>/<dog_id>/<file>
create policy dog_files_owner_write on storage.objects for insert to authenticated
  with check (bucket_id = 'dog-files' and (storage.foldername(name))[1] = public.my_household_id()::text);
create policy dog_files_owner_update on storage.objects for update to authenticated
  using (bucket_id = 'dog-files' and (storage.foldername(name))[1] = public.my_household_id()::text);
create policy dog_files_owner_delete on storage.objects for delete to authenticated
  using (bucket_id = 'dog-files' and (storage.foldername(name))[1] = public.my_household_id()::text);
create policy dog_files_read on storage.objects for select to authenticated using (
  bucket_id = 'dog-files' and (
    (storage.foldername(name))[1] = public.my_household_id()::text
    or public.is_admin()
    or public.walker_serves_household(((storage.foldername(name))[1])::uuid)
  )
);

-- walk-photos/<shift_id>/<file>
create policy walk_photos_walker_write on storage.objects for insert to authenticated with check (
  bucket_id = 'walk-photos' and exists (
    select 1 from public.shifts s where s.id::text = (storage.foldername(name))[1] and s.walker_id = auth.uid()
      and s.state in ('walking', 'dropping_off')
  )
);
create policy walk_photos_read on storage.objects for select to authenticated using (
  bucket_id = 'walk-photos' and (
    public.is_admin()
    or public.is_owner_of_shift(((storage.foldername(name))[1])::uuid)
    or public.is_walker_of_shift(((storage.foldername(name))[1])::uuid)
  )
);

-- avatars/<user_id>/<file>
create policy avatars_own_write on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy avatars_own_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy avatars_read on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and (
    (storage.foldername(name))[1] = auth.uid()::text or public.is_admin()
    or exists (
      select 1 from public.shifts s join public.households h on h.id = s.household_id
      where s.state in ('claimed', 'arrived', 'walking', 'dropping_off', 'complete')
        and ((s.walker_id::text = (storage.foldername(name))[1] and h.owner_id = auth.uid())
          or (h.owner_id::text = (storage.foldername(name))[1] and s.walker_id = auth.uid()))
    )
  )
);
