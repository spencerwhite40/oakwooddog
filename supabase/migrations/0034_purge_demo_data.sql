-- Before launch: remove the demo accounts the seed made (profiles.demo = true), and everything that hangs off
-- them, so the schedule, customers and reports start empty. Admin accounts are never removed, even demo ones.
--
-- Scope: demo non-admin profiles, their households, and every row that points at one of those (found by
-- walking the foreign keys). Nothing else is touched. If a real customer's walk was ever made by a demo
-- walker, nothing is removed and the answer says so: that history belongs to a real household.
-- p_apply = false only counts. Everything happens in one transaction, so it removes all of it or none of it.

create or replace function public.block_mutation() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.erasure', true) = 'on' and current_user in ('postgres', 'supabase_admin') then return new; end if;
  if current_setting('app.demo_purge', true) = 'on' then
    if public.is_demo_purge_owner() then
      if tg_op = 'DELETE' then return old; end if;
      return new;
    end if;
  end if;
  raise exception '% is append only', tg_table_name using errcode = '42501';
end $$;

create or replace function public.incident_immutable_after_resolve() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('app.erasure', true) = 'on' and current_user in ('postgres', 'supabase_admin') then return new; end if;
  if tg_op = 'DELETE' and current_setting('app.demo_purge', true) = 'on' then
    if public.is_demo_purge_owner() then return old; end if;
  end if;
  if old.status = 'resolved' then raise exception 'RESOLVED_IMMUTABLE: incident is resolved' using errcode = '42501'; end if;
  return new;
end $$;

-- True only inside system_purge_demo_data (security definer, so current_user is the function's owner).
create or replace function public.is_demo_purge_owner() returns boolean
language plpgsql stable set search_path = public as $$
begin
  return current_user = (select pg_get_userbyid(p.proowner) from pg_proc p where p.oid = to_regprocedure('public.system_purge_demo_data(boolean)'));
end $$;

create or replace function public.system_purge_demo_data(p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  people uuid[];
  homes uuid[];
  tangled int;
  fk record;
  added int;
  progress boolean;
  left_over int;
  counts jsonb;
  t regclass;
  n int;
begin
  select coalesce(array_agg(id), '{}') into people from public.profiles where demo and role <> 'admin';
  select coalesce(array_agg(id), '{}') into homes from public.households where owner_id = any (people);
  if cardinality(people) = 0 then
    return public.r_ok(jsonb_build_object('people', 0, 'households', 0, 'rows', '{}'::jsonb, 'applied', false));
  end if;

  -- A real household's walk made by a demo walker: that is real history, so stop.
  select count(*) into tangled from public.shifts
   where walker_id = any (people) and household_id is not null and not (household_id = any (homes));
  if tangled > 0 then
    return public.r_err('TANGLED', tangled || ' walk' || case when tangled = 1 then '' else 's' end
      || ' for real customers were made by demo walkers. Reassign or cancel them first; nothing was removed.');
  end if;

  create temp table if not exists demo_marks (tbl regclass, id uuid, primary key (tbl, id)) on commit drop;
  truncate demo_marks;
  insert into demo_marks select 'public.profiles'::regclass, x from unnest(people) x;
  insert into demo_marks select 'public.households'::regclass, x from unnest(homes) x;

  -- Every foreign key that points at a marked table's id: mark the rows that point at marked rows.
  loop
    added := 0;
    for fk in
      select c.conrelid::regclass as child, ca.attname as col, c.confrelid::regclass as parent
        from pg_constraint c
        join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1]
        join pg_attribute pa on pa.attrelid = c.confrelid and pa.attnum = c.confkey[1]
       where c.contype = 'f' and cardinality(c.conkey) = 1 and pa.attname = 'id'
         and c.connamespace = 'public'::regnamespace and c.confdeltype in ('a', 'r', 'c')
         and exists (select 1 from pg_attribute i where i.attrelid = c.conrelid and i.attname = 'id' and i.atttypid = 'uuid'::regtype and not i.attisdropped)
         and c.confrelid in (select distinct tbl from demo_marks)
    loop
      execute format(
        'insert into demo_marks select %L::regclass, c.id from %s c where c.%I in (select id from demo_marks where tbl = %L::regclass) on conflict do nothing',
        fk.child, fk.child, fk.col, fk.parent);
      get diagnostics n = row_count;
      added := added + n;
    end loop;
    exit when added = 0;
  end loop;

  select coalesce(jsonb_object_agg(replace(tbl::text, 'public.', ''), c), '{}'::jsonb) into counts
    from (select tbl, count(*) c from demo_marks group by tbl) x;

  if not p_apply then
    return public.r_ok(jsonb_build_object('people', cardinality(people), 'households', cardinality(homes), 'rows', counts, 'applied', false));
  end if;

  perform set_config('app.demo_purge', 'on', true);
  -- Delete children before parents: retry each table until nothing is left or a pass makes no progress.
  loop
    progress := false;
    for t in select distinct tbl from demo_marks loop
      begin
        -- Rows without a uuid id of their own (join tables, ledgers) that point at marked rows go first. A row
        -- that belongs to the demo record (its household, dog, walk...) is deleted; a by-line such as created_by
        -- or approved_by is cleared instead, so a real row a demo account touched is kept.
        for fk in
          select c.conrelid::regclass as child, ca.attname as col, ca.attnotnull as required
            from pg_constraint c
            join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1]
           where c.contype = 'f' and cardinality(c.conkey) = 1 and c.confrelid = t and c.confdeltype in ('a', 'r')
             and not exists (select 1 from pg_attribute i where i.attrelid = c.conrelid and i.attname = 'id' and i.atttypid = 'uuid'::regtype and not i.attisdropped)
        loop
          if fk.required or fk.col in ('household_id', 'user_id', 'owner_id', 'walker_id', 'shift_id', 'dog_id', 'order_id', 'incident_id') then
            execute format('delete from %s where %I in (select id from demo_marks where tbl = %L::regclass)', fk.child, fk.col, t);
          else
            execute format('update %s set %I = null where %I in (select id from demo_marks where tbl = %L::regclass)', fk.child, fk.col, fk.col, t);
          end if;
        end loop;
        execute format('delete from %s where id in (select id from demo_marks where tbl = %L::regclass)', t, t);
        delete from demo_marks where tbl = t;
        progress := true;
      exception when foreign_key_violation then
        null; -- something still points here; try again after the other tables
      end;
    end loop;
    select count(*) into left_over from demo_marks;
    exit when left_over = 0;
    if not progress then
      raise exception 'Demo data is still referenced by % row(s) in %', left_over, (select string_agg(distinct tbl::text, ', ') from demo_marks)
        using errcode = '23503';
    end if;
  end loop;
  delete from auth.users where id = any (people);
  perform set_config('app.demo_purge', 'off', true);
  perform public.write_audit('demo_purge', 'system', 'demo', null, counts, 'Removed demo accounts before launch');
  return public.r_ok(jsonb_build_object('people', cardinality(people), 'households', cardinality(homes), 'rows', counts, 'applied', true));
end $$;

revoke execute on function public.system_purge_demo_data(boolean) from public, anon, authenticated;
-- The append-only triggers call is_demo_purge_owner as whoever is writing (signed-in users and the server),
-- and it only answers whether that is the purge function's owner. Anonymous visitors never write there.
revoke execute on function public.is_demo_purge_owner() from public, anon;
grant execute on function public.is_demo_purge_owner() to authenticated, service_role;
grant execute on function public.system_purge_demo_data(boolean) to service_role;
