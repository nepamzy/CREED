-- Things that happen on time, without anybody opening the app.
--
-- Until now only "mark the order ready by itself" ran every minute; the rest waited for the daily job of the hosting. The database now runs
-- its own timers: unpaid orders end after their half hour, an order a shop never answered ends, old location trails are deleted, birthdays
-- and cart reminders go out in the morning. Sending an email or giving money back needs the app itself, so the database wakes the app up
-- when there is something to send. That needs two secrets once (see README, "Timers"):
--   select vault.create_secret('https://the-address-of-the-app', 'creed_app_url');
--   select vault.create_secret('<the value of JOBS_SECRET>', 'creed_jobs_secret');
-- Without them the daily job of the hosting still sends everything, only later.

alter table public.job_runs drop constraint job_runs_job_check;
alter table public.job_runs add constraint job_runs_job_check
  check (job in ('expire-orders', 'answer-in-time', 'purge-location', 'birthdays', 'cart-reminders', 'dispatch-notifications', 'settle-refunds', 'guard'));

create function app_private.timer(p_job text) returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_job = 'expire-orders' then perform public.expire_unpaid_orders();
  elsif p_job = 'answer-in-time' then perform public.auto_decline_unanswered();
  elsif p_job = 'purge-location' then perform public.purge_location_data();
  elsif p_job = 'birthdays' then perform public.birthdays_run();
  elsif p_job = 'cart-reminders' then perform public.cart_reminders_run();
  elsif p_job = 'guard' then perform app_private.guard_watch();
  else raise exception 'unknown timer %', p_job using errcode = '22023';
  end if;
  -- one line every half hour is enough to see that it runs
  if not exists (select 1 from public.job_runs r where r.job = p_job and r.ok and r.finished_at > now() - interval '30 minutes') then
    perform public.record_job_run(p_job, true, '{"by": "database"}'::jsonb);
  end if;
exception when others then
  perform public.record_job_run(p_job, false, jsonb_build_object('by', 'database', 'error', left(sqlerrm, 200)));
end $$;

-- Is there anything only the app can do? A message that nobody has sent yet, or money that has to go back.
create function app_private.app_has_work() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.notifications n
                  where n.created_at between now() - interval '3 days' and now() - interval '20 seconds'
                    and not exists (select 1 from public.notification_dispatch d where d.notification_id = n.id))
      or jsonb_array_length(public.refund_auto_missing(1)) > 0
      or (extract(minute from now()) < 2 and exists (select 1 from public.refunds r where r.source = 'auto' and r.status = 'processing'))
$$;

create function app_private.wake_app() returns text language plpgsql security definer set search_path to '' as $$
declare v_url text; v_key text;
begin
  if not app_private.app_has_work() then return 'nothing to do'; end if;
  select rtrim(s.decrypted_secret, '/') into v_url from vault.decrypted_secrets s where s.name = 'creed_app_url';
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'creed_jobs_secret';
  if v_url is null or v_key is null then return 'not set up'; end if;
  if v_url !~ '^https://' then return 'the address has to start with https'; end if;
  perform net.http_post(url := v_url || '/api/jobs/run-all', body := '{}'::jsonb,
                        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key),
                        timeout_milliseconds := 20000);
  return 'called';
end $$;

create function app_private.tidy_logs() returns void language plpgsql security definer set search_path to '' as $$
begin
  delete from public.job_runs where finished_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
end $$;

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net is not available here: emails wait for the next action in the app or the daily job (%).', sqlerrm;
end $$;

do $$ begin
  perform cron.schedule('creed-expire-orders', '*/2 * * * *', $c$select app_private.timer('expire-orders')$c$);
  perform cron.schedule('creed-answer-in-time', '*/5 * * * *', $c$select app_private.timer('answer-in-time')$c$);
  perform cron.schedule('creed-purge-location', '17 * * * *', $c$select app_private.timer('purge-location')$c$);
  perform cron.schedule('creed-birthdays', '0 7 * * *', $c$select app_private.timer('birthdays')$c$); -- 8 in the morning in Kaduna
  perform cron.schedule('creed-cart-reminders', '40 * * * *', $c$select app_private.timer('cart-reminders')$c$);
  perform cron.schedule('creed-wake-app', '*/2 * * * *', 'select app_private.wake_app()');
  perform cron.schedule('creed-tidy-logs', '20 2 * * *', 'select app_private.tidy_logs()');
exception when others then
  raise notice 'pg_cron is not available here: the daily job does this work instead (%).', sqlerrm;
end $$;
