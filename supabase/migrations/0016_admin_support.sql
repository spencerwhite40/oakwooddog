-- 0016 Admin customers and credit, support tickets, and the notification dispatcher (WP-2.10, WP-2.12, WP-2.13, WP-2.14).
-- Every admin write here checks is_admin() and writes an audit row (D-16).

-- ---------- notification outbox: delivery state for the dispatcher (WP-2.12) ----------
alter table public.notification_outbox
  add column status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  add column attempts integer not null default 0 check (attempts >= 0),
  add column sent_at timestamptz;

-- ---------- support (G4) ----------
alter table public.support_tickets
  add column last_message_at timestamptz not null default now(),
  add column last_sender text not null default 'user' check (last_sender in ('user', 'admin'));
alter table public.support_messages
  add column photo_paths text[] not null default '{}',
  add column emailed_at timestamptz;
create index support_tickets_user_idx on public.support_tickets (user_id, created_at desc);
create index support_tickets_status_idx on public.support_tickets (status, last_message_at);
create index support_messages_ticket_idx on public.support_messages (ticket_id, created_at);

-- support-files/<ticket_id>/<file>. The server uploads with the service key; readers are the sender and admins.
insert into storage.buckets (id, name, public) values ('support-files', 'support-files', false) on conflict (id) do nothing;
create policy support_files_read on storage.objects for select to authenticated using (
  bucket_id = 'support-files' and (
    public.is_admin()
    or exists (select 1 from public.support_tickets t where t.id::text = (storage.foldername(name))[1] and t.user_id = auth.uid())
  )
);

-- Opens a ticket. Service role only: the web server passes the signed-in user's id from the session, or null for
-- the public contact form, so one path serves /contact, /app/help/contact and the walker app.
create or replace function public.support_open_ticket(
  p_id uuid, p_user uuid, p_name text, p_email text, p_topic text, p_subject text, p_body text,
  p_shift uuid default null, p_photos text[] default '{}'
) returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.user_role;
begin
  if coalesce(trim(p_body), '') = '' then return public.r_err('INVALID_INPUT', 'Write a message'); end if;
  if coalesce(trim(p_email), '') = '' then return public.r_err('INVALID_INPUT', 'Add an email address'); end if;
  if p_user is not null then
    select role into r from public.profiles where id = p_user and deleted_at is null;
    if r is null then return public.r_err('NOT_FOUND', 'Account not found'); end if;
  end if;
  if p_shift is not null then
    if p_user is null or not exists (
      select 1 from public.shifts s join public.households h on h.id = s.household_id
      where s.id = p_shift and (h.owner_id = p_user or s.walker_id = p_user)
    ) then
      return public.r_err('FORBIDDEN', 'That walk is not on your account');
    end if;
  end if;
  insert into public.support_tickets (id, user_id, name, email, role, topic, subject, shift_id)
  values (p_id, p_user, nullif(trim(p_name), ''), lower(trim(p_email)), coalesce(r::text, 'visitor'), p_topic, trim(p_subject), p_shift);
  insert into public.support_messages (ticket_id, sender, sender_id, body, photo_paths)
  values (p_id, 'user', p_user, trim(p_body), coalesce(p_photos, '{}'));
  return public.r_ok(jsonb_build_object('ticket_id', p_id));
end $$;

-- The sender adds to their own ticket. A resolved ticket reopens.
create or replace function public.support_user_reply(p_ticket uuid, p_body text, p_photos text[] default '{}')
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.support_tickets; new_id uuid;
begin
  if auth.uid() is null then return public.r_err('UNAUTHENTICATED', 'Sign in first'); end if;
  if coalesce(trim(p_body), '') = '' then return public.r_err('INVALID_INPUT', 'Write a message'); end if;
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found or t.user_id is distinct from auth.uid() then return public.r_err('NOT_FOUND', 'Ticket not found'); end if;
  insert into public.support_messages (ticket_id, sender, sender_id, body, photo_paths)
  values (p_ticket, 'user', auth.uid(), trim(p_body), coalesce(p_photos, '{}')) returning id into new_id;
  update public.support_tickets set status = 'open', resolved_at = null, last_message_at = now(), last_sender = 'user' where id = p_ticket;
  return public.r_ok(jsonb_build_object('message_id', new_id));
end $$;

-- Admin reply (emailed to the sender by the server) or internal note (never shown to the sender).
create or replace function public.admin_support_post(p_ticket uuid, p_sender text, p_body text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.support_tickets; new_id uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_sender not in ('admin', 'internal_note') then return public.r_err('INVALID_INPUT', 'Unknown message type'); end if;
  if coalesce(trim(p_body), '') = '' then return public.r_err('INVALID_INPUT', 'Write a message'); end if;
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found then return public.r_err('NOT_FOUND', 'Ticket not found'); end if;
  insert into public.support_messages (ticket_id, sender, sender_id, body) values (p_ticket, p_sender, auth.uid(), trim(p_body)) returning id into new_id;
  if p_sender = 'admin' then
    update public.support_tickets set first_reply_at = coalesce(first_reply_at, now()), status = 'waiting',
      last_message_at = now(), last_sender = 'admin' where id = p_ticket;
  end if;
  perform public.write_audit(case when p_sender = 'admin' then 'support_reply' else 'support_note' end, 'support_ticket', p_ticket::text,
    null, jsonb_build_object('message_id', new_id, 'length', length(trim(p_body))), null);
  return public.r_ok(jsonb_build_object('message_id', new_id, 'email', t.email, 'name', t.name, 'subject', t.subject, 'user_id', t.user_id));
end $$;

create or replace function public.admin_support_assign(p_ticket uuid, p_admin uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.support_tickets;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_admin is not null and not exists (select 1 from public.profiles where id = p_admin and role = 'admin' and status = 'active') then
    return public.r_err('INVALID_INPUT', 'Pick an admin');
  end if;
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found then return public.r_err('NOT_FOUND', 'Ticket not found'); end if;
  update public.support_tickets set assigned_to = p_admin where id = p_ticket;
  perform public.write_audit('support_assign', 'support_ticket', p_ticket::text,
    jsonb_build_object('assigned_to', t.assigned_to), jsonb_build_object('assigned_to', p_admin), null);
  return public.r_ok();
end $$;

create or replace function public.admin_support_set_status(p_ticket uuid, p_status public.ticket_status)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.support_tickets;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into t from public.support_tickets where id = p_ticket for update;
  if not found then return public.r_err('NOT_FOUND', 'Ticket not found'); end if;
  update public.support_tickets set status = p_status,
    resolved_at = case when p_status = 'resolved' then now() else null end where id = p_ticket;
  perform public.write_audit('support_status', 'support_ticket', p_ticket::text,
    jsonb_build_object('status', t.status), jsonb_build_object('status', p_status), null);
  return public.r_ok();
end $$;

-- ---------- customers (WP-2.10) ----------
-- Sets the household's meet-and-greet flag. A matching request (linked, or with the owner's email) moves with it
-- through admin_set_meet_greet_status, and a scheduled visit queues the owner's confirmation email.
create or replace function public.admin_set_household_meet_greet(p_household uuid, p_status public.meet_greet_status, p_at timestamptz default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.households; owner_email text; req uuid;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_status = 'scheduled' and p_at is null then return public.r_err('INVALID_INPUT', 'Pick the date and time'); end if;
  select * into h from public.households where id = p_household for update;
  if not found then return public.r_err('NOT_FOUND', 'Household not found'); end if;
  update public.households set meet_greet_status = p_status,
    meet_greet_at = case when p_status = 'none' then null when p_status = 'done' then coalesce(p_at, h.meet_greet_at, now()) else coalesce(p_at, h.meet_greet_at) end
  where id = p_household;
  perform public.write_audit('household_meet_greet', 'household', p_household::text,
    jsonb_build_object('status', h.meet_greet_status, 'at', h.meet_greet_at), jsonb_build_object('status', p_status, 'at', p_at), coalesce(p_note, 'status change'));
  select email into owner_email from public.profiles where id = h.owner_id;
  select id into req from public.meet_greet_requests
  where household_id = p_household or (household_id is null and lower(email) = lower(owner_email))
  order by (household_id is not null) desc, created_at desc limit 1;
  if req is not null then
    update public.meet_greet_requests set household_id = p_household where id = req and household_id is null;
    if p_status in ('scheduled', 'done') then
      perform public.admin_set_meet_greet_status(req, p_status::text::public.meet_greet_request_status, p_note);
    end if;
  end if;
  if p_status = 'scheduled' then
    perform public.outbox(h.owner_id, 'meet_greet_confirmed', jsonb_build_object('at', p_at, 'household_id', p_household), now(),
      'meet-greet:' || p_household || ':' || extract(epoch from p_at)::bigint);
  end if;
  return public.r_ok(jsonb_build_object('request_id', req));
end $$;

create or replace function public.admin_set_access_test(p_household uuid, p_passed boolean, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare h public.households;
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  select * into h from public.households where id = p_household for update;
  if not found then return public.r_err('NOT_FOUND', 'Household not found'); end if;
  update public.households set access_test_passed = p_passed where id = p_household;
  perform public.write_audit('household_access_test', 'household', p_household::text,
    jsonb_build_object('access_test_passed', h.access_test_passed), jsonb_build_object('access_test_passed', p_passed), coalesce(p_note, 'access test'));
  return public.r_ok();
end $$;

-- ---------- credit (WP-2.14, E9 step 9) ----------
-- Grant or adjust with a reason. Above credits.adminGrantConfirmAboveCents the admin types the amount
-- (for example 150.00). grant_credit queues credit_issued for every positive grant.
create or replace function public.admin_grant_credit(p_household uuid, p_amount integer, p_reason public.credit_reason, p_note text, p_confirm text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  before_bal integer; after_bal integer; new_id bigint;
  threshold integer := coalesce(public.cfg_int('credits', 'adminGrantConfirmAboveCents'), 10000);
begin
  if not public.is_admin() then return public.r_err('FORBIDDEN', 'Admins only'); end if;
  if p_amount is null or p_amount = 0 then return public.r_err('INVALID_INPUT', 'Enter an amount'); end if;
  if coalesce(length(trim(p_note)), 0) < 3 then return public.r_err('REASON_REQUIRED', 'Say why'); end if;
  if p_reason not in ('goodwill', 'admin_adjust', 'outage', 'short_walk', 'walker_no_show', 'unclaimed_cancel', 'weather_hold') then
    return public.r_err('INVALID_INPUT', 'Pick a reason admins can grant');
  end if;
  if p_amount < 0 and p_reason <> 'admin_adjust' then return public.r_err('INVALID_INPUT', 'Only an adjustment can lower the balance'); end if;
  if abs(p_amount) > threshold and p_confirm is distinct from to_char(abs(p_amount) / 100.0, 'FM9999990.00') then
    return public.r_err('CONFIRMATION_REQUIRED', 'Type the amount to confirm');
  end if;
  if not exists (select 1 from public.households where id = p_household) then return public.r_err('NOT_FOUND', 'Household not found'); end if;
  before_bal := public.credit_balance(p_household);
  begin
    new_id := public.grant_credit(p_household, p_amount, p_reason, null, null, trim(p_note), auth.uid());
  exception when check_violation then
    return public.r_err('INVALID_INPUT', 'The balance cannot go below zero');
  end;
  after_bal := public.credit_balance(p_household);
  perform public.write_audit('grant_credit', 'household', p_household::text,
    jsonb_build_object('balance_cents', before_bal), jsonb_build_object('balance_cents', after_bal, 'delta_cents', p_amount, 'reason', p_reason, 'ledger_id', new_id), trim(p_note));
  return public.r_ok(jsonb_build_object('ledger_id', new_id, 'balance_cents', after_bal));
end $$;

-- ---------- grants ----------
revoke execute on function
  public.support_open_ticket(uuid, uuid, text, text, text, text, text, uuid, text[]),
  public.support_user_reply(uuid, text, text[]),
  public.admin_support_post(uuid, text, text),
  public.admin_support_assign(uuid, uuid),
  public.admin_support_set_status(uuid, public.ticket_status),
  public.admin_set_household_meet_greet(uuid, public.meet_greet_status, timestamptz, text),
  public.admin_set_access_test(uuid, boolean, text),
  public.admin_grant_credit(uuid, integer, public.credit_reason, text, text)
from public, anon;
grant execute on function
  public.support_user_reply(uuid, text, text[]),
  public.admin_support_post(uuid, text, text),
  public.admin_support_assign(uuid, uuid),
  public.admin_support_set_status(uuid, public.ticket_status),
  public.admin_set_household_meet_greet(uuid, public.meet_greet_status, timestamptz, text),
  public.admin_set_access_test(uuid, boolean, text),
  public.admin_grant_credit(uuid, integer, public.credit_reason, text, text)
to authenticated, service_role;
grant execute on function public.support_open_ticket(uuid, uuid, text, text, text, text, text, uuid, text[]) to service_role;
