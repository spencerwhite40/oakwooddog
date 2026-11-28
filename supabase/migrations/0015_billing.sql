-- 0015 Billing (WP-2.6 to WP-2.9, WP-2.11, WP-2.14): the few columns checkout and the billing page need.
-- Orders, plans and shifts are written by the server under the service role; owners keep read access only.

-- Receipts and failed-payment messages shown on O-12 and P-29.
alter table public.orders
  add column receipt_url text,
  add column failure_code text,
  add column failure_message text,
  add column description text;
create index orders_payment_intent_idx on public.orders (stripe_payment_intent_id) where stripe_payment_intent_id is not null;
create index orders_retry_idx on public.orders (next_retry_at) where status = 'failed' and next_retry_at is not null;

-- A plan paused by the owner resumes on its own; one paused after failed payments waits for a new card.
alter table public.plans
  add column paused_reason text check (paused_reason in ('owner', 'payment')),
  add constraint plans_paid_through_sunday check (paid_through is null or extract(isodow from paid_through) = 7);

-- O-02 step 3: notes for the walker on one visit. Walkers see them through walker_shift_detail after claim.
alter table public.shifts add column owner_note text check (owner_note is null or length(owner_note) <= 1000);

-- A Stripe refund is recorded once, whichever path sees it first (admin action or charge.refunded webhook).
create unique index refunds_stripe_refund_uidx on public.refunds (stripe_refund_id) where stripe_refund_id is not null;

-- The webhook route records each event before it runs the event, so a replay finds the row and stops.
alter table public.webhook_events add column payload_digest text;
