-- 0020 Admin people and records: walkers and applications (D-06), refunds (D-07, P-21), blackout dates (D-14),
-- audit log reads (D-16), team, roles and invites (D-17, A-13), and typed confirmation for destructive acts (P-25).
-- Every admin write here checks is_admin() and writes an audit row.

-- ---------- 1. Admin roles (D-17): owner of the business, operations, support ----------
create type public.admin_role as enum ('owner', 'operations', 'support');
alter table public.profiles add column admin_role public.admin_role;
update public.profiles set admin_role = 'owner' where role = 'admin';

-- An account made admin outside an invite (the ADMIN_EMAIL seed) is the business owner; a non-admin has no admin role.
create or replace function public.set_admin_role_default() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.role = 'admin' and new.admin_role is null then new.admin_role := 'owner'; end if;
  if new.role <> 'admin' then new.admin_role := null; end if;
  return new;
end $$;
-- Named to fire after profiles_protect (triggers run in name order).
create trigger profiles_set_admin_role before insert or update on public.profiles
for each row execute function public.set_admin_role_default();

-- Admins could update any profile under row-level security. The admin role now changes only through the
-- security definer functions below (which run as the function owner) or the service role.
create or replace function public.protect_profile_fields() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.admin_role is distinct from old.admin_role and current_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'FORBIDDEN: admin roles change through the team page' using errcode = '42501';
  end if;
  if public.is_admin() or current_user in ('postgres', 'service_role', 'supabase_admin') then return new; end if;
  if new.role is distinct from old.role or new.status is distinct from old.status
     or new.deactivated_at is distinct from old.deactivated_at or new.deactivation_reason is distinct from old.deactivation_reason then
    raise exception 'FORBIDDEN: role and status cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function public.is_business_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and status = 'active' and admin_role = 'owner')
$$;

-- ---------- 2. Walker applications (D-06). The public form's walker_interest rows are the applications ----------
alter table public.walker_interest
  add column user_id uuid references public.profiles (id),
  add column decided_at timestamptz,
  add column decided_by uuid references public.profiles (id),
  add column decision_reason text,
  add column decision_message text,
  add column interview_at timestamptz,
  add column updated_at timestamptz not null default now(),
  add constraint walker_interest_status_check check (status in ('new', 'interview', 'approved', 'declined'));
create index walker_interest_status_idx on public.walker_interest (status, created_at desc);
create index walker_interest_email_idx on public.walker_interest (lower(email));

-- ---------- 3. Invites (A-13): admins from the team page, walkers from an approved application ----------
create table public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role public.user_role not null check (role in ('walker', 'admin')),
  admin_role public.admin_role,
  token_hash text not null unique,
  invited_by uuid references public.profiles (id),
  application_id uuid references public.walker_interest (id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references public.profiles (id),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check ((role = 'admin') = (admin_role is not null))
);
alter table public.invites enable row level security;
create policy invites_admin_read on public.invites for select to authenticated using (public.is_admin());
create unique index invites_pending_uidx on public.invites (lower(email), role) where accepted_at is null and revoked_at is null;

-- ---------- 4. Walker notes (D-06 Notes tab). Never on walker_profiles, which the walker can read ----------
create table public.walker_admin_notes (
  walker_id uuid primary key references public.profiles (id) on delete cascade,
  notes text not null default '',
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.walker_admin_notes enable row level security;
create policy walker_admin_notes_admin on public.walker_admin_notes for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- 5. Blackout dates (D-14): no bookable times on these days ----------
create table public.blackout_dates (
  date date primary key,
  reason text not null check (length(trim(reason)) between 2 and 200),
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
alter table public.blackout_dates enable row level security;
create policy blackout_dates_read on public.blackout_dates for select to anon, authenticated using (true);
create policy blackout_dates_admin on public.blackout_dates for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- 6. Refunds (P-21): where the money went ----------
alter table public.refunds add column destination text check (destination in ('card', 'credit'));
alter type public.credit_reason add value if not exists 'order_refund';

-- ---------- 7. Audit log reads (D-16) ----------
create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_entity_idx on public.audit_log (entity, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

-- =====================================================================================================
-- Functions
-- =====================================================================================================

-- ---------- applications ----------
-- Interview, approve or decline. An approval with a walker account on file approves the account; without one,
-- the server passes a hashed invite token and the applicant gets a link to create a pre-approved account.
create or replace function public.admin_decide_application(
  p_id uuid, p_decision text, p_reason text, p_message text default null, p_interview_at timestamptz default null,
  p_token_hash text default null, p_expires_at timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.walker_interest; acct uuid; invite uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_decision not in ('interview', 'approved', 'declined') then return public.r_err('INVALID_INPUT', 'Pick a decision'); end if;
  if p_decision <> 'interview' and coalesce(length(trim(p_reason)), 0) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_decision = 'interview' and p_interview_at is null then return public.r_err('INVALID_INPUT', 'Pick the interview time'); end if;
  select * into a from public.walker_interest where id = p_id for update;
  if not found then return public.r_err('NOT_FOUND', 'Application not found'); end if;
  if a.status in ('approved', 'declined') then return public.r_err('ILLEGAL_TRANSITION', 'This application is already decided'); end if;

  if p_decision = 'approved' then
    select p.id into acct from public.profiles p where p.role = 'walker' and lower(p.email) = lower(a.email) and p.deleted_at is null limit 1;
    if acct is not null then
      update public.walker_profiles set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, auth.uid()) where user_id = acct;
      update public.profiles set status = 'active' where id = acct and status = 'pending';
      perform public.outbox(acct, 'walker_approved', '{}'::jsonb, now(), 'approved:' || acct);
    else
      if p_token_hash is null or p_expires_at is null then return public.r_err('INVALID_INPUT', 'An invite is needed for this applicant'); end if;
      update public.invites set revoked_at = now() where lower(email) = lower(a.email) and role = 'walker' and accepted_at is null and revoked_at is null;
      insert into public.invites (email, role, token_hash, invited_by, application_id, expires_at)
      values (lower(trim(a.email)), 'walker', p_token_hash, auth.uid(), a.id, p_expires_at) returning id into invite;
    end if;
  end if;

  update public.walker_interest set status = p_decision, user_id = coalesce(acct, user_id),
    decided_at = case when p_decision = 'interview' then decided_at else now() end,
    decided_by = case when p_decision = 'interview' then decided_by else auth.uid() end,
    decision_reason = case when p_decision = 'interview' then decision_reason else trim(p_reason) end,
    decision_message = nullif(trim(coalesce(p_message, '')), ''),
    interview_at = case when p_decision = 'interview' then p_interview_at else interview_at end,
    updated_at = now()
  where id = p_id;
  perform public.write_audit('application_' || p_decision, 'walker_application', p_id::text,
    jsonb_build_object('status', a.status),
    jsonb_build_object('status', p_decision, 'user_id', acct, 'invite_id', invite, 'interview_at', p_interview_at),
    coalesce(nullif(trim(coalesce(p_reason, '')), ''), p_decision));
  return public.r_ok(jsonb_build_object('user_id', acct, 'invite_id', invite, 'email', a.email, 'name', a.name));
end $$;

-- ---------- walkers ----------
-- P-25: suspending a walker needs the word SUSPEND typed. Their claimed walks go back on the board.
create or replace function public.admin_suspend_walker(p_walker uuid, p_reason text, p_confirm text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles; s record; n integer := 0;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_confirm is distinct from 'SUSPEND' then return public.r_err('CONFIRMATION_REQUIRED', 'Type SUSPEND to confirm'); end if;
  select * into p from public.profiles where id = p_walker for update;
  if not found or p.role <> 'walker' then return public.r_err('NOT_FOUND', 'Walker not found'); end if;
  if p.status = 'deactivated' then return public.r_err('ILLEGAL_TRANSITION', 'This walker is already inactive'); end if;
  update public.profiles set status = 'deactivated', deactivated_at = now(), deactivation_reason = 'admin_suspended' where id = p_walker;
  perform set_config('app.shift_event', 'released_suspended', true);
  perform set_config('app.actor_role', 'admin', true);
  for s in select id from public.shifts where walker_id = p_walker and state = 'claimed' and scheduled_start > now() loop
    update public.shifts set state = 'open', walker_id = null, claimed_at = null, claim_source = null,
      locked_pay_cents = null, locked_rate_cents_per_hr = null where id = s.id;
    update public.chat_threads set closes_at = now() where shift_id = s.id and walker_id = p_walker;
    n := n + 1;
  end loop;
  perform public.outbox(p_walker, 'walker_suspended', '{}'::jsonb, now(), 'suspended:' || p_walker || ':' || extract(epoch from now())::bigint);
  perform public.write_audit('suspend_walker', 'profile', p_walker::text,
    jsonb_build_object('status', p.status), jsonb_build_object('status', 'deactivated', 'released_shifts', n), trim(p_reason));
  return public.r_ok(jsonb_build_object('released_shifts', n));
end $$;

-- D-06 Documents tab: the ID and background check result, with the date it was run.
create or replace function public.admin_record_background_check(p_walker uuid, p_date date, p_result text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w public.walker_profiles;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_result not in ('clear', 'review', 'not_clear') then return public.r_err('INVALID_INPUT', 'Pick a result'); end if;
  if p_date is null or p_date > current_date then return public.r_err('INVALID_INPUT', 'Pick the date the check ran'); end if;
  select * into w from public.walker_profiles where user_id = p_walker for update;
  if not found then return public.r_err('NOT_FOUND', 'Walker not found'); end if;
  update public.walker_profiles set background_check_date = p_date, background_check_result = p_result where user_id = p_walker;
  perform public.write_audit('background_check', 'profile', p_walker::text,
    jsonb_build_object('date', w.background_check_date, 'result', w.background_check_result),
    jsonb_build_object('date', p_date, 'result', p_result), coalesce(nullif(trim(coalesce(p_note, '')), ''), 'background check'));
  return public.r_ok();
end $$;

-- ---------- team (D-17) ----------
create or replace function public.admin_invite_admin(p_email text, p_role public.admin_role, p_token_hash text, p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); new_id uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if not public.is_business_owner() then return public.r_err('FORBIDDEN', 'Only the business owner can invite admins'); end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return public.r_err('INVALID_INPUT', 'Enter an email address'); end if;
  if p_role is null then return public.r_err('INVALID_INPUT', 'Pick a role'); end if;
  if coalesce(length(p_token_hash), 0) < 32 or p_expires_at is null or p_expires_at <= now() then return public.r_err('INVALID_INPUT', 'Bad invite token'); end if;
  if exists (select 1 from public.profiles where lower(email) = e and role = 'admin' and status = 'active') then
    return public.r_err('ALREADY_ADMIN', 'That person is already on the team');
  end if;
  -- Inviting again replaces the earlier link.
  update public.invites set revoked_at = now() where lower(email) = e and role = 'admin' and accepted_at is null and revoked_at is null;
  insert into public.invites (email, role, admin_role, token_hash, invited_by, expires_at)
  values (e, 'admin', p_role, p_token_hash, auth.uid(), p_expires_at) returning id into new_id;
  perform public.write_audit('invite_admin', 'invite', new_id::text, null, jsonb_build_object('email', e, 'admin_role', p_role, 'expires_at', p_expires_at), null);
  return public.r_ok(jsonb_build_object('invite_id', new_id));
end $$;

create or replace function public.admin_revoke_invite(p_invite uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.invites;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into i from public.invites where id = p_invite for update;
  if not found then return public.r_err('NOT_FOUND', 'Invite not found'); end if;
  if i.role = 'admin' and not public.is_business_owner() then return public.r_err('FORBIDDEN', 'Only the business owner can change admin invites'); end if;
  if i.accepted_at is not null or i.revoked_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'This invite is closed'); end if;
  update public.invites set revoked_at = now() where id = p_invite;
  perform public.write_audit('revoke_invite', 'invite', p_invite::text, jsonb_build_object('email', i.email), jsonb_build_object('revoked', true), null);
  return public.r_ok();
end $$;

create or replace function public.admin_set_admin_role(p_user uuid, p_role public.admin_role, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if not public.is_business_owner() then return public.r_err('FORBIDDEN', 'Only the business owner can change roles'); end if;
  if p_role is null then return public.r_err('INVALID_INPUT', 'Pick a role'); end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-team', 0));
  select * into p from public.profiles where id = p_user for update;
  if not found or p.role <> 'admin' or p.status <> 'active' then return public.r_err('NOT_FOUND', 'Admin not found'); end if;
  if p.admin_role = p_role then return public.r_ok(); end if;
  if p.admin_role = 'owner' and not exists (
    select 1 from public.profiles where role = 'admin' and status = 'active' and admin_role = 'owner' and id <> p_user
  ) then
    return public.r_err('LAST_OWNER', 'The team needs at least one business owner');
  end if;
  update public.profiles set admin_role = p_role where id = p_user;
  perform public.write_audit('admin_role', 'profile', p_user::text, jsonb_build_object('admin_role', p.admin_role), jsonb_build_object('admin_role', p_role), p_reason);
  return public.r_ok();
end $$;

-- P-25: removing an admin needs the word REMOVE typed. Nobody removes themselves, and the team always keeps
-- at least one active admin and one business owner.
create or replace function public.admin_remove_admin(p_user uuid, p_reason text, p_confirm text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if not public.is_business_owner() then return public.r_err('FORBIDDEN', 'Only the business owner can remove admins'); end if;
  if p_user = auth.uid() then return public.r_err('CANNOT_REMOVE_SELF', 'You cannot remove yourself'); end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_confirm is distinct from 'REMOVE' then return public.r_err('CONFIRMATION_REQUIRED', 'Type REMOVE to confirm'); end if;
  perform pg_advisory_xact_lock(hashtextextended('admin-team', 0));
  select * into p from public.profiles where id = p_user for update;
  if not found or p.role <> 'admin' or p.status <> 'active' then return public.r_err('NOT_FOUND', 'Admin not found'); end if;
  if not exists (select 1 from public.profiles where role = 'admin' and status = 'active' and id <> p_user) then
    return public.r_err('LAST_ADMIN', 'The team needs at least one admin');
  end if;
  if p.admin_role = 'owner' and not exists (select 1 from public.profiles where role = 'admin' and status = 'active' and admin_role = 'owner' and id <> p_user) then
    return public.r_err('LAST_OWNER', 'The team needs at least one business owner');
  end if;
  update public.profiles set status = 'deactivated', deactivated_at = now(), deactivation_reason = 'admin_removed' where id = p_user;
  perform public.write_audit('remove_admin', 'profile', p_user::text,
    jsonb_build_object('status', p.status, 'admin_role', p.admin_role), jsonb_build_object('status', 'deactivated'), trim(p_reason));
  return public.r_ok();
end $$;

-- A-13: the server checks the token, creates or finds the account for the invited email, then calls this.
-- Service role only. The role comes from the invite, never from the person accepting it.
create or replace function public.system_accept_invite(p_token_hash text, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare i public.invites; p public.profiles;
begin
  select * into i from public.invites where token_hash = p_token_hash for update;
  if not found or i.revoked_at is not null then return public.r_err('NOT_FOUND', 'This invite link is not valid'); end if;
  if i.accepted_at is not null then return public.r_err('ILLEGAL_TRANSITION', 'This invite was already used'); end if;
  if i.expires_at <= now() then return public.r_err('EXPIRED', 'This invite link has expired'); end if;
  select * into p from public.profiles where id = p_user for update;
  if not found or lower(coalesce(p.email, '')) <> lower(i.email) then return public.r_err('FORBIDDEN', 'This invite is for another email address'); end if;
  if i.role = 'admin' then
    update public.profiles set role = 'admin', admin_role = i.admin_role, status = 'active', deactivated_at = null, deactivation_reason = null where id = p_user;
  else
    if p.role = 'admin' then return public.r_err('FORBIDDEN', 'An admin account cannot accept a walker invite'); end if;
    update public.profiles set role = 'walker', status = 'active' where id = p_user;
    insert into public.walker_profiles (user_id) values (p_user) on conflict (user_id) do nothing;
    update public.walker_profiles set approved_at = coalesce(approved_at, now()), approved_by = coalesce(approved_by, i.invited_by) where user_id = p_user;
    update public.walker_interest set user_id = p_user, updated_at = now() where id = i.application_id;
  end if;
  -- The sign-up trigger made an empty household for the new row; admins and walkers have none.
  delete from public.households h where h.owner_id = p_user
    and not exists (select 1 from public.dogs d where d.household_id = h.id)
    and not exists (select 1 from public.orders o where o.household_id = h.id);
  update public.invites set accepted_at = now(), accepted_by = p_user where id = i.id;
  insert into public.audit_log (actor_id, action, entity, entity_id, before, after, reason)
  values (p_user, 'accept_invite', 'invite', i.id::text, jsonb_build_object('role', p.role), jsonb_build_object('role', i.role, 'admin_role', i.admin_role), null);
  return public.r_ok(jsonb_build_object('role', i.role, 'admin_role', i.admin_role));
end $$;

-- ---------- refunds (P-21, F2 admin_issue_refund) ----------
-- What can still go back on an order. Locks the order row for the rest of the transaction, so the server can
-- call Stripe and then record the refund with nobody else refunding the same order in between.
create or replace function public.admin_refund_prepare(p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o public.orders; paid integer; refunded integer; card_refunded integer;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into o from public.orders where id = p_order for update;
  if not found then return public.r_err('NOT_FOUND', 'Order not found'); end if;
  if o.status not in ('paid', 'partially_refunded') then return public.r_err('ILLEGAL_TRANSITION', 'Only a paid order can be refunded'); end if;
  paid := o.card_cents + o.credit_applied_cents;
  select coalesce(sum(amount_cents), 0)::int, coalesce(sum(amount_cents) filter (where stripe_refund_id is not null or destination = 'card'), 0)::int
    into refunded, card_refunded from public.refunds where order_id = p_order;
  return public.r_ok(jsonb_build_object(
    'household_id', o.household_id,
    'payment_intent_id', o.stripe_payment_intent_id,
    'refundable_cents', greatest(paid - refunded, 0),
    'card_refundable_cents', case when o.stripe_payment_intent_id is null then 0 else greatest(least(o.card_cents - card_refunded, paid - refunded), 0) end
  ));
end $$;

-- Records a refund: to the card (the server already refunded it in Stripe and passes the refund id) or to the
-- owner's credit balance (a ledger row). Capped at what was paid less what went back already. Audited.
create or replace function public.admin_record_refund(
  p_refund uuid, p_order uuid, p_amount integer, p_destination text, p_reason text, p_stripe_refund_id text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prep jsonb; o public.orders; before_refunded integer; after_status public.order_status; ledger bigint;
  cap integer;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then return public.r_err('REASON_REQUIRED', 'Give a reason'); end if;
  if p_destination not in ('card', 'credit') then return public.r_err('INVALID_INPUT', 'Pick card or credit'); end if;
  if p_amount is null or p_amount <= 0 then return public.r_err('INVALID_INPUT', 'Enter an amount'); end if;
  prep := public.admin_refund_prepare(p_order);
  if not (prep ->> 'ok')::boolean then return prep; end if;
  cap := case when p_destination = 'card' then (prep -> 'data' ->> 'card_refundable_cents')::int else (prep -> 'data' ->> 'refundable_cents')::int end;
  if p_amount > cap then
    return public.r_err('REFUND_TOO_LARGE', case when p_destination = 'card' then 'More than can go back to the card' else 'More than was paid' end);
  end if;
  if p_destination = 'card' and coalesce(p_stripe_refund_id, '') = '' then return public.r_err('INVALID_INPUT', 'Card refunds need the Stripe refund'); end if;
  select * into o from public.orders where id = p_order;
  select coalesce(sum(amount_cents), 0)::int into before_refunded from public.refunds where order_id = p_order;

  insert into public.refunds (id, order_id, amount_cents, reason, issued_by, stripe_refund_id, destination)
  values (p_refund, p_order, p_amount, trim(p_reason), auth.uid(), case when p_destination = 'card' then p_stripe_refund_id end, p_destination)
  on conflict (stripe_refund_id) where stripe_refund_id is not null do update set reason = excluded.reason, issued_by = excluded.issued_by, destination = excluded.destination;
  if p_destination = 'credit' then
    ledger := public.grant_credit(o.household_id, p_amount, 'order_refund', null, p_order, 'Refund: ' || trim(p_reason), auth.uid());
  end if;
  after_status := case when before_refunded + p_amount >= o.card_cents + o.credit_applied_cents then 'refunded' else 'partially_refunded' end;
  update public.orders set status = after_status where id = p_order;
  perform public.write_audit('refund', 'order', p_order::text,
    jsonb_build_object('status', o.status, 'refunded_cents', before_refunded),
    jsonb_build_object('status', after_status, 'refunded_cents', before_refunded + p_amount, 'amount_cents', p_amount,
      'destination', p_destination, 'stripe_refund_id', p_stripe_refund_id, 'ledger_id', ledger),
    trim(p_reason));
  return public.r_ok(jsonb_build_object('status', after_status, 'refunded_cents', before_refunded + p_amount, 'ledger_id', ledger));
end $$;

-- ---------- grants ----------
revoke execute on function
  public.set_admin_role_default(), public.is_business_owner(),
  public.admin_decide_application(uuid, text, text, text, timestamptz, text, timestamptz),
  public.admin_suspend_walker(uuid, text, text),
  public.admin_record_background_check(uuid, date, text, text),
  public.admin_invite_admin(text, public.admin_role, text, timestamptz),
  public.admin_revoke_invite(uuid),
  public.admin_set_admin_role(uuid, public.admin_role, text),
  public.admin_remove_admin(uuid, text, text),
  public.system_accept_invite(text, uuid),
  public.admin_refund_prepare(uuid),
  public.admin_record_refund(uuid, uuid, integer, text, text, text)
from public, anon;
grant execute on function
  public.is_business_owner(),
  public.admin_decide_application(uuid, text, text, text, timestamptz, text, timestamptz),
  public.admin_suspend_walker(uuid, text, text),
  public.admin_record_background_check(uuid, date, text, text),
  public.admin_invite_admin(text, public.admin_role, text, timestamptz),
  public.admin_revoke_invite(uuid),
  public.admin_set_admin_role(uuid, public.admin_role, text),
  public.admin_remove_admin(uuid, text, text),
  public.admin_refund_prepare(uuid),
  public.admin_record_refund(uuid, uuid, integer, text, text, text)
to authenticated, service_role;
revoke execute on function public.system_accept_invite(text, uuid) from authenticated;
grant execute on function public.system_accept_invite(text, uuid) to service_role;
