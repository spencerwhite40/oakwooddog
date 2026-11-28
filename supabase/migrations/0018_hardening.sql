-- 0018: close a read gap found during the Phase 2 merge.
-- credit_balance is security definer, so any signed-in user could read any household's balance.
-- It now answers only for the household's owner, an admin, or a trusted server step (no auth.uid()).
create or replace function public.credit_balance(p_household uuid) returns integer
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and not public.is_admin()
     and not exists (select 1 from public.households h where h.id = p_household and h.owner_id = auth.uid()) then
    raise exception 'FORBIDDEN: not your household' using errcode = '42501';
  end if;
  return (select coalesce(sum(delta_cents), 0)::integer from public.credit_ledger where household_id = p_household);
end $$;
