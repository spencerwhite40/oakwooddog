-- 0034 Scheduled job heartbeats.
--
-- Each scheduled job (the /api/cron/* routes, or the single /api/cron/tick that runs whichever are due)
-- records its last run here so the admin Go-live page can show whether jobs are actually running.
-- Server only: row-level security is on with no policies, so no signed-in user can read or write it.

create table if not exists public.cron_runs (
  job text primary key,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_ok boolean,
  last_ok_at timestamptz,
  last_error text,
  last_ms integer,
  runs integer not null default 0,
  failures integer not null default 0
);
alter table public.cron_runs enable row level security;
revoke all on public.cron_runs from anon, authenticated;
grant all on public.cron_runs to service_role;
