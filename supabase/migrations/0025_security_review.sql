-- 0025 Security review fixes (S-13). Each section closes one finding in docs/security-review.md and has a
-- regression test in apps/web/test/security/.

-- ---------- 1. System steps callable by any signed-in user ----------
-- 0019 meant these four for trusted paths only, but revoked them from public and anon and not from
-- authenticated, which every new function gets by default. With a Supabase access token anyone could cancel
-- any open or claimed walk with a full credit (weather_hold_cancel_shift), release any walker's claimed walks
-- and void their strikes and deductions (incident_release_walker), or run the weather sweep. The admin and
-- walker paths that need them (declare_weather_hold, file_incident) are security definer and keep working.
revoke execute on function
  public.weather_hold_cancel_shift(uuid, uuid, public.cancelled_by),
  public.weather_hold_apply(uuid, public.cancelled_by),
  public.apply_weather_holds(),
  public.incident_release_walker(uuid, uuid, uuid)
from authenticated;
