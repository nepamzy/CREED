-- Limits that are fair to a crowd.
--
-- A limit kept one line for every try, and nothing cleared them away once the visitor was gone: every photo and every search of everybody
-- would have stayed for good. Now a limit has one line with two numbers, the tries in this window and in the one before, and the lines
-- that say nothing any more go every night.
-- A try that was refused does not count. Otherwise one person hammering at the door would keep it shut for all who share the address.

drop table app_private.rate_limit_events;

-- Unlogged: a count that is lost in a crash does no harm, and nobody waits for it to reach the disk.
create unlogged table app_private.rate_limits (
  key text primary key check (char_length(key) <= 200),
  opened_at timestamptz not null, -- when this window began
  hits integer not null default 0, -- tries in this window
  before integer not null default 0, -- tries in the window before
  over_at timestamptz not null -- from then on the line says nothing
) with (fillfactor = 70);
alter table app_private.rate_limits enable row level security;

-- May this happen once more? True counts it. The window slides: of the tries in the window before, the share counts that is not yet a full
-- window old.
create or replace function public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer) returns boolean
language plpgsql security definer set search_path to '' as $$
declare
  v_window interval := make_interval(secs => p_window_seconds);
  v_now timestamptz := clock_timestamp();
  v app_private.rate_limits;
begin
  if p_key is null or char_length(p_key) > 200 or p_window_seconds <= 0 or p_max <= 0 then
    raise exception 'invalid arguments' using errcode = '22023';
  end if;
  insert into app_private.rate_limits (key, opened_at, over_at) values (p_key, v_now, v_now + 2 * v_window) on conflict (key) do nothing;
  select * into v from app_private.rate_limits r where r.key = p_key for update;
  if v_now >= v.opened_at + 2 * v_window then
    v.opened_at := v_now; v.before := 0; v.hits := 0;
  elsif v_now >= v.opened_at + v_window then
    v.opened_at := v.opened_at + v_window; v.before := v.hits; v.hits := 0;
  end if;
  if v.hits + floor(v.before * (1 - extract(epoch from v_now - v.opened_at) / p_window_seconds)) >= p_max then return false; end if;
  update app_private.rate_limits r
     set opened_at = v.opened_at, before = v.before, hits = v.hits + 1, over_at = v.opened_at + 2 * v_window
   where r.key = p_key;
  return true;
end $$;

-- Takes one try back: signing in with the right password is no try at guessing it.
create function public.rate_limit_undo(p_key text) returns void
language sql security definer set search_path to '' as $$
  update app_private.rate_limits set hits = greatest(hits - 1, 0) where key = p_key
$$;
grant execute on function public.rate_limit_undo(text) to service_role;

create or replace function app_private.tidy_logs() returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from public.job_runs where finished_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from app_private.rate_limits where over_at < now();
  delete from app_private.visit_counts where day < current_date - 400;
  delete from app_private.search_counts where day < current_date - 400;
  delete from app_private.guard_signals where at < now() - interval '8 days';
  delete from app_private.guard_blocks where until < now() - interval '30 days';
  delete from app_private.guard_incidents where last_at < now() - case when status = 'handled' then interval '180 days' when level = 'note' then interval '60 days' else interval '10 years' end;
  delete from app_private.sign_in_codes where expires_at < now() - interval '1 day';
  delete from public.password_reset_codes where coalesce(link_until, expires_at) < now() - interval '1 day';
  delete from app_private.known_devices where last_at < now() - interval '400 days';
  delete from app_private.team_invites where created_at < now() - interval '14 days';
  delete from app_private.account_locks where until < now() - interval '1 day';
  -- nobody needs last week's news on the phone today, and nobody scrolls back half a year
  update public.notifications set waiting = false where waiting and created_at < now() - interval '3 days';
  delete from public.notification_dispatch where claimed_at < now() - interval '60 days';
  delete from public.notifications where created_at < now() - interval '180 days';
end $$;
