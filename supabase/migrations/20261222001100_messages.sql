-- One way to send messages. Every message lands in the person's list in the app; the sender (notification_dispatch) then
-- brings it to their phone, and by email when it is one that matters. The older second queue is gone: nothing used it any
-- more, but the health page still watched it.
--
-- Emails are on until a person switches them off. To keep them welcome (and cheap) only these are sent by email: an order was
-- placed, cancelled, is ready to collect or was signed for; everything a shop must know; money, returns and reports; credit.

alter table public.notifications add column by_email boolean not null default false;
comment on column public.notifications.by_email is 'also goes out by email, unless the person switched emails off';
-- What still has to be sent. The sender looks only at these, however many old messages there are. News about shops and prices goes last:
-- when a shop tells thousands of followers about a deal, "your rider is at the door" must not wait behind them.
alter table public.notifications add column waiting boolean not null default true;
alter table public.notifications add column turn smallint generated always as (case kind when 'safety' then 0 when 'offer' then 2 else 1 end) stored;
comment on column public.notifications.waiting is 'nobody has taken it to send it yet';
create index notifications_waiting_idx on public.notifications (turn, created_at) where waiting;
alter table public.notification_preferences alter column email_enabled set default true;

-- ---------------------------------------------------------------------------------------------------------------------------
-- Writing a message
-- ---------------------------------------------------------------------------------------------------------------------------
/* A message is better cut off than not sent. */
create function app_private.short(p_text text, p_most integer) returns text language sql immutable set search_path to '' as $$
  select case when char_length(p_text) > p_most then rtrim(left(p_text, p_most - 1)) || '…' else p_text end
$$;
drop function app_private.notify(uuid, text, text, text, text, text);
create function app_private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text, p_mail boolean default null)
returns void language plpgsql security definer set search_path to '' as $$
begin
  begin
    insert into public.notifications (user_id, kind, title, body, link, event_key, by_email)
      values (p_user, p_kind, app_private.short(p_title, 80), app_private.short(p_body, 200), p_link, p_key, coalesce(p_mail, p_kind in ('refund', 'return', 'case', 'safety')))
      on conflict (user_id, event_key) do nothing;
  exception when others then
    -- the business event must succeed even if its message cannot be written; the failure stays visible
    insert into public.notification_errors (event_key, user_id, error) values (left(p_key, 120), p_user, left(sqlerrm, 300));
  end;
end $$;
revoke all on function app_private.notify(uuid, text, text, text, text, text, boolean) from public;

drop function app_private.notify_offer(uuid, text, text, text, text);
create function app_private.notify_offer(p_user uuid, p_title text, p_body text, p_link text, p_key text, p_mail boolean default false)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if coalesce((select np.offers_enabled from public.notification_preferences np where np.user_id = p_user), true) then
    perform app_private.notify(p_user, 'offer', p_title, p_body, p_link, p_key, p_mail);
  end if;
end $$;
revoke all on function app_private.notify_offer(uuid, text, text, text, text, boolean) from public;

create or replace function app_private.notify_vendor_members(p_vendor uuid, p_title text, p_body text, p_link text, p_key text)
returns void language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  for r in select user_id from public.vendor_staff where vendor_id = p_vendor loop
    perform app_private.notify(r.user_id, 'order', p_title, p_body, p_link, p_key, true);
  end loop;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(p_key, 120), left(sqlerrm, 300));
end $$;

-- staff: the owner already gets an email about new reports and applications, so only money that is stuck is sent by email here
create or replace function app_private.notify_roles(p_roles public.app_role[], p_title text, p_body text, p_link text, p_key text)
returns void language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  for r in select distinct user_id from public.role_assignments where status = 'active' and role = any (p_roles) limit 500 loop
    perform app_private.notify(r.user_id, case when p_key like 'guard:%' then 'safety' else 'admin' end, p_title, p_body, p_link, p_key, p_key like 'refund:%' or p_key like 'guard:%');
  end loop;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(p_key, 120), left(sqlerrm, 300));
end $$;

create or replace function app_private.notify_order_status()
returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_title text; v_body text; v_key text; v_door boolean; v_shop text;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_key := 'order:' || new.id::text;
  v_door := o.payment_timing = 'on_delivery';
  v_shop := left(o.vendor_name, 60);
  if new.to_status = 'PAID' then
    perform app_private.notify(o.customer_id, 'order', 'Your order is placed',
      v_shop || ' has your order ' || o.order_number || case when v_door then '. You pay when you receive it.' else ' and your payment.' end,
      '/orders/' || o.id, v_key, true);
    perform app_private.notify_vendor_members(o.vendor_id, 'New order',
      o.order_number || ' for ' || app_private.naira(o.items_total_kobo) || ' is waiting for you.'
        || case when v_door then ' The customer pays when they receive it.' else ' It is paid.' end || ' Accept it and start packing.',
      '/vendor/orders', v_key);
    return new;
  end if;
  -- the rider starts the trip right after collecting: one message is enough
  if new.to_status = 'EN_ROUTE' and exists (select 1 from public.order_status_history h
                                             where h.order_id = new.order_id and h.to_status = 'PICKED_UP_BY_RIDER') then
    return new;
  end if;
  v_title := case new.to_status
    when 'ACCEPTED' then 'Your order is being packed'
    when 'CANCELLED' then 'Your order was cancelled'
    when 'PICKUP_AWAITING_HANDOVER' then 'Your order is ready'
    when 'RIDER_ASSIGNED' then 'A rider will bring your order'
    when 'PICKED_UP_BY_RIDER' then 'Your order is on its way'
    when 'EN_ROUTE' then 'Your order is on its way'
    when 'ARRIVAL_DETECTED' then 'Your rider is here'
    when 'COMPLETED' then case when o.fulfilment = 'delivery' then 'Delivered and signed for' else 'Collected and signed for' end
    when 'DISPUTED' then 'We are looking into your order'
    else null end;
  if v_title is null then return new; end if;
  -- an order that comes back to "completed" after a report was closed has been signed for already
  if new.to_status = 'COMPLETED' and new.from_status in ('DISPUTED', 'RETURN_REQUESTED', 'RETURN_IN_PROGRESS', 'RETURNED_TO_VENDOR') then return new; end if;
  v_body := case new.to_status
    when 'ACCEPTED' then v_shop || ' accepted ' || o.order_number || '.'
    when 'CANCELLED' then 'Open ' || o.order_number || ' to see why, and what happens with your money.'
    when 'PICKUP_AWAITING_HANDOVER' then 'Collect it at ' || v_shop || case when v_door then '. Open the order to pay and to see your code.' else '. Open the order to see your code.' end
    when 'RIDER_ASSIGNED' then 'They are going to ' || v_shop || ' now.'
    when 'ARRIVAL_DETECTED' then case when v_door then 'Check your things, pay in the order, then sign.' else 'Check your things, then sign in the order.' end
    when 'COMPLETED' then 'Your receipt is ready. How was ' || v_shop || '? A few stars help others to choose.'
    when 'DISPUTED' then 'A person at Creed is reading what happened with ' || o.order_number || '.'
    else 'Open ' || o.order_number || ' to follow your rider on the map.' end;
  perform app_private.notify(o.customer_id, 'order', v_title, v_body, '/orders/' || o.id, v_key,
                             new.to_status in ('CANCELLED', 'PICKUP_AWAITING_HANDOVER', 'COMPLETED'));
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(v_key, 120), left(sqlerrm, 300));
  return new;
end $$;

-- money and credit are always worth an email
do $$
declare r record; v text; w text;
begin
  for r in select * from (values
      ('public.admin_pay_rider(uuid,bigint,text)', $q$'riderpay:' || v_id::text)$q$, $q$'riderpay:' || v_id::text, true)$q$),
      ('public.admin_give_credit(uuid,bigint,text)', $q$'credit:' || gen_random_uuid()::text)$q$, $q$'credit:' || gen_random_uuid()::text, true)$q$),
      ('public.birthdays_run()', $q$|| to_char(v_day, 'YYYY'))$q$, $q$|| to_char(v_day, 'YYYY'), true)$q$),
      ('app_private.order_offers_finish()', $q$'friend:' || r.referred_id::text)$q$, $q$'friend:' || r.referred_id::text, true)$q$)
    ) as x(fn, old, new)
  loop
    v := pg_get_functiondef(r.fn::regprocedure);
    w := replace(v, r.old, r.new);
    if w = v then raise exception 'nothing to change in %', r.fn; end if;
    execute w;
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- Reports and returns: say what happened, and tell the shop and the rider too. They may give their side before anybody decides.
-- ---------------------------------------------------------------------------------------------------------------------------
create function app_private.case_type_words(p_type text) returns text
    language sql immutable set search_path to ''
as $$
  select case p_type
    when 'missing_item' then 'something is missing'
    when 'wrong_item' then 'they got the wrong item'
    when 'damaged' then 'something is damaged'
    when 'not_received' then 'it never came'
    when 'quality' then 'it is not as described'
    when 'delivery_problem' then 'there was a problem with the delivery'
    else 'something is not right' end
$$;
revoke all on function app_private.case_type_words(text) from public;

create or replace function app_private.notify_case_event() returns trigger
    language plpgsql security definer set search_path to ''
as $$
declare c public.support_cases%rowtype; o public.orders%rowtype; r record; v_what text; v_link text;
begin
  if new.action not in ('opened', 'opened_by_support', 'review_started', 'decided', 'closed') then return new; end if;
  select * into c from public.support_cases where id = new.case_id;
  select * into o from public.orders where id = c.order_id;
  v_link := '/cases/' || c.id;
  if new.action in ('opened', 'opened_by_support') then
    v_what := 'Order ' || o.order_number || ': ' || app_private.case_type_words(c.case_type) || '.';
    if new.action = 'opened' then
      perform app_private.notify_roles(array['support_agent', 'platform_admin']::public.app_role[], 'New report', v_what, '/admin/cases/' || c.id, 'case-new:' || new.id::text);
    else
      perform app_private.notify(c.reporter_id, 'case', 'We opened a report for you', 'It is about order ' || o.order_number || '. You can add what you know.', v_link, 'case:' || new.id::text);
    end if;
    perform app_private.notify_vendor_members(o.vendor_id, 'A customer reported a problem', v_what || ' Tell us what you know, so that we can settle it.', v_link, 'case-shop:' || new.id::text);
    if c.case_type in ('missing_item', 'damaged', 'not_received', 'delivery_problem') then
      for r in select distinct d.rider_id from public.delivery_assignments d where d.order_id = o.id and d.picked_up_at is not null loop
        perform app_private.notify(r.rider_id, 'case', 'A customer reported a problem', v_what || ' You had this delivery. Tell us what you know.', v_link, 'case-rider:' || new.id::text);
      end loop;
    end if;
  elsif new.action = 'review_started' then
    perform app_private.notify(c.reporter_id, 'case', 'We are looking at your report', 'It is about order ' || o.order_number || '. We write to you as soon as we have an answer.', v_link, 'case:' || new.id::text, false);
  elsif new.action = 'decided' then
    perform app_private.notify(c.reporter_id, 'case', 'We have an answer for you', left(c.decision_reason, 300), v_link, 'case:' || new.id::text);
    perform app_private.notify_vendor_members(o.vendor_id, 'The report about ' || o.order_number || ' is settled', 'We told the customer: ' || left(c.decision_reason, 300), v_link, 'case-shop:' || new.id::text);
  else
    perform app_private.notify(c.reporter_id, 'case', 'Your report is closed', 'It was about order ' || o.order_number || '.', v_link, 'case:' || new.id::text, false);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('case:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

create or replace function app_private.notify_case_statement() returns trigger
    language plpgsql security definer set search_path to ''
as $$
declare c public.support_cases%rowtype; v_vendor uuid;
begin
  if new.visibility <> 'parties' then return new; end if;
  select * into c from public.support_cases where id = new.case_id;
  if new.party = 'support' then
    select o.vendor_id into v_vendor from public.orders o where o.id = c.order_id;
    perform app_private.notify(c.reporter_id, 'case', 'Creed wrote to you', left(new.body, 300), '/cases/' || c.id, 'case-msg:' || new.id::text);
    perform app_private.notify_vendor_members(v_vendor, 'Creed wrote about report ' || c.case_no, left(new.body, 300), '/cases/' || c.id, 'case-msg:' || new.id::text);
  else
    perform app_private.notify_roles(array['support_agent', 'platform_admin']::public.app_role[], 'New words on report ' || c.case_no, left(new.body, 300), '/admin/cases/' || c.id, 'case-msg:' || new.id::text);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('case-msg:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

create or replace function app_private.notify_return_status() returns trigger
    language plpgsql security definer set search_path to ''
as $$
declare o public.orders%rowtype; v_why text; v_key text;
begin
  if tg_op = 'UPDATE' then
    if new.status = old.status then return new; end if;
  end if;
  select * into o from public.orders where id = new.order_id;
  v_key := new.id::text || ':' || new.status;
  v_why := coalesce(' ' || left(btrim(new.decision_reason), 300), '');
  if new.status = 'requested' then
    perform app_private.notify_roles(array['support_agent', 'platform_admin']::public.app_role[], 'Somebody wants to return something', 'Order ' || o.order_number || ': ' || left(new.reason, 200), '/admin/returns', 'return-new:' || v_key);
  elsif new.status = 'approved' then
    -- when a report was answered this way, that answer has been sent already
    if new.case_id is null then
      perform app_private.notify(new.customer_id, 'return', 'You can bring it back', 'Take it to ' || o.vendor_name || '. When they have it, your money goes back.' || v_why, '/orders/' || o.id || '/help', 'return:' || v_key);
    end if;
    perform app_private.notify_vendor_members(o.vendor_id, 'A customer is bringing something back', 'It is from order ' || o.order_number || '. Tell us when you have it.', '/vendor/returns', 'return-vendor:' || v_key);
  elsif new.status = 'rejected' then
    perform app_private.notify(new.customer_id, 'return', 'You cannot return it', 'It is about order ' || o.order_number || '.' || v_why, '/orders/' || o.id || '/help', 'return:' || v_key);
  elsif new.status = 'received_by_vendor' then
    perform app_private.notify(new.customer_id, 'return', 'The shop has it back', 'Your money for order ' || o.order_number || ' is next. We write to you when it is on its way.', '/orders/' || o.id || '/help', 'return:' || v_key);
    perform app_private.notify_roles(array['support_agent', 'finance_admin', 'platform_admin']::public.app_role[], 'A shop has a return', 'Order ' || o.order_number || ': the customer is waiting for the money.', '/admin/orders/' || o.id, 'return-back:' || v_key);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('return:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;
drop trigger return_status_notify on public.return_requests;
create trigger return_status_notify after insert or update of status on public.return_requests for each row execute function app_private.notify_return_status();

-- the team may see whether an order is paid (their receipt is the customer's)
do $$
declare v text := pg_get_functiondef('public.order_payment_view(uuid)'::regprocedure); w text;
begin
  w := replace(v, 'if v_o.customer_id <> v_actor' || chr(10), 'if v_o.customer_id <> v_actor' || chr(10)
    || '     and not app_private.has_any_role(array[''platform_admin'', ''support_agent'', ''finance_admin'']::public.app_role[])' || chr(10));
  if w = v then raise exception 'order_payment_view has changed'; end if;
  execute w;
  v := pg_get_functiondef('public.my_order_refunds(uuid)'::regprocedure);
  w := replace(v, 'if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then',
    'if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor)' || chr(10)
    || '     and not app_private.has_any_role(array[''platform_admin'', ''support_agent'', ''finance_admin'']::public.app_role[]) then');
  if w = v then raise exception 'my_order_refunds has changed'; end if;
  execute w;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- Sending it. A message that does not go out by email starts with that half done.
-- ---------------------------------------------------------------------------------------------------------------------------
create or replace function public.dispatch_claim(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50); v_out jsonb;
begin
  -- "skip locked": two senders at the same moment each get their own messages, and neither waits for the other
  with next as materialized (
    select n.id from public.notifications n
     where n.waiting and n.created_at > now() - interval '3 days'
     order by n.turn, n.created_at limit v_limit for update skip locked),
  taken as (
    update public.notifications n set waiting = false from next where n.id = next.id returning n.id, n.user_id, n.kind, n.by_email),
  fresh as (
    insert into public.notification_dispatch (notification_id, email_status)
      -- an email about somebody's safety cannot be switched off
      select t.id, case when t.by_email and (t.kind = 'safety' or coalesce((select p.email_enabled from public.notification_preferences p where p.user_id = t.user_id), true)) then 'pending' else 'skipped' end
        from taken t
      on conflict (notification_id) do nothing
      returning notification_id, attempts, email_status, push_status),
  stuck as (
    update public.notification_dispatch d set attempts = d.attempts + 1, claimed_at = now()
     where d.notification_id in (
       select s.notification_id from public.notification_dispatch s
        where s.done_at is null and s.claimed_at < now() - interval '10 minutes' and s.attempts < 3
        order by s.claimed_at
        limit v_limit
        for update skip locked)
     returning d.notification_id, d.attempts, d.email_status, d.push_status),
  picked as (
    select * from fresh
    union all
    select * from stuck)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', n.id, 'user_id', n.user_id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'link', n.link,
           'attempts', p.attempts, 'email_status', p.email_status, 'push_status', p.push_status
         ) order by n.turn, n.created_at), '[]'::jsonb)
    into v_out
    from picked p
    join public.notifications n on n.id = p.notification_id;
  return v_out;
end $$;

create or replace function public.get_notification_preferences()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_row public.notification_preferences;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_row from public.notification_preferences where user_id = v_actor;
  return jsonb_build_object('email_enabled', coalesce(v_row.email_enabled, true), 'offers_enabled', coalesce(v_row.offers_enabled, true), 'saved', v_row.user_id is not null);
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- The old queue goes
-- ---------------------------------------------------------------------------------------------------------------------------
drop function public.admin_requeue_notification(uuid, text);
drop function public.admin_list_dead_notifications(integer);
drop function public.my_notification_delivery_summary();
drop function public.notification_outbox_claim(integer);
drop function public.notification_outbox_complete(uuid, boolean, text);
drop function app_private.requeue_problem(uuid);
drop table public.notification_deliveries, public.notification_requeues, public.notification_outbox;

-- ---------------------------------------------------------------------------------------------------------------------------
-- Is everything running? The names are the ones the daily job writes down.
-- ---------------------------------------------------------------------------------------------------------------------------
create or replace function app_private.job_expectations()
returns table (job text, max_age_minutes integer) language sql immutable set search_path to '' as $$
  select * from (values ('expire-orders', 1560), ('dispatch-notifications', 1560), ('settle-refunds', 1560),
                        ('birthdays', 1560), ('cart-reminders', 1560), ('purge-location', 1560), ('guard', 1560)) as v(job, max_age_minutes)
$$;

create or replace function app_private.job_problems()
returns jsonb language sql stable set search_path to '' as $$
  select coalesce(jsonb_agg(p order by p ->> 'job', p ->> 'kind'), '[]'::jsonb) from (
    select jsonb_build_object('job', e.job, 'kind', 'never_run') p
      from app_private.job_expectations() e where not exists (select 1 from public.job_runs r where r.job = e.job)
    union all
    select jsonb_build_object('job', e.job, 'kind', 'stale', 'last_ok_at', (select max(r.finished_at) from public.job_runs r where r.job = e.job and r.ok))
      from app_private.job_expectations() e
     where exists (select 1 from public.job_runs r where r.job = e.job)
       and coalesce((select max(r.finished_at) from public.job_runs r where r.job = e.job and r.ok), '-infinity'::timestamptz) < now() - make_interval(mins => e.max_age_minutes)
    union all
    select jsonb_build_object('job', e.job, 'kind', 'last_run_failed')
      from app_private.job_expectations() e
     where (select r.ok from public.job_runs r where r.job = e.job order by r.finished_at desc, r.id desc limit 1) is false
    union all
    select jsonb_build_object('job', e.job, 'kind', 'repeated_failures', 'failures_24h', f.n)
      from app_private.job_expectations() e
      cross join lateral (select count(*) n from public.job_runs r where r.job = e.job and not r.ok and r.finished_at > now() - interval '24 hours') f
     where f.n >= 3
    union all
    select jsonb_build_object('job', 'dispatch-notifications', 'kind', 'messages_failed', 'count', n)
      from (select count(*) n from public.notification_dispatch d
             where 'failed' in (d.email_status, d.push_status) and d.claimed_at > now() - interval '7 days') f where n > 0
    union all
    select jsonb_build_object('job', 'dispatch-notifications', 'kind', 'messages_waiting', 'count', n)
      from (select count(*) n from public.notifications m where m.waiting and m.created_at between now() - interval '3 days' and now() - interval '26 hours') w where n > 0
    union all
    select jsonb_build_object('job', 'dispatch-notifications', 'kind', 'write_errors', 'count', n)
      from (select count(*) n from public.notification_errors where created_at > now() - interval '24 hours') d where n > 0
  ) x
$$;

create or replace function public.admin_job_health()
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object(
        'job', j.job,
        'last_run_at', (select max(finished_at) from public.job_runs r where r.job = j.job),
        'last_ok_at', (select max(finished_at) from public.job_runs r where r.job = j.job and r.ok),
        'last_run_ok', (select r.ok from public.job_runs r where r.job = j.job order by r.finished_at desc, r.id desc limit 1)) order by j.n), '[]'::jsonb)
      from (select e.job, row_number() over () n from app_private.job_expectations() e) j),
    'messages', jsonb_build_object(
        'waiting', (select count(*) from public.notifications n where n.waiting and n.created_at > now() - interval '3 days')
                   + (select count(*) from public.notification_dispatch d where d.done_at is null and d.claimed_at > now() - interval '3 days'),
        'emailed', (select count(*) from public.notification_dispatch where email_status = 'sent' and claimed_at > now() - interval '30 days'),
        'pushed', (select count(*) from public.notification_dispatch where push_status = 'sent' and claimed_at > now() - interval '30 days'),
        'failed', (select count(*) from public.notification_dispatch where 'failed' in (email_status, push_status) and claimed_at > now() - interval '7 days')),
    'problems', app_private.job_problems());
end $$;

/* messages that could not be sent in the last week: never their text */
create function public.admin_failed_messages()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_platform_admin();
  return (select coalesce(jsonb_agg(x order by x ->> 'created_at' desc), '[]'::jsonb) from (
    select jsonb_build_object('id', n.id, 'title', n.title, 'who', p.display_name, 'created_at', n.created_at,
             'how', case when d.email_status = 'failed' and d.push_status = 'failed' then 'both' when d.email_status = 'failed' then 'email' else 'phone' end) x
      from public.notification_dispatch d
      join public.notifications n on n.id = d.notification_id
      left join public.profiles p on p.id = n.user_id
     where 'failed' in (d.email_status, d.push_status) and d.claimed_at > now() - interval '7 days'
     order by n.created_at desc limit 30) y);
end $$;
grant execute on function public.admin_failed_messages() to authenticated;

create function public.admin_retry_message(p_message uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  update public.notification_dispatch
     set email_status = case when email_status = 'failed' then 'pending' else email_status end,
         push_status = case when push_status = 'failed' then 'pending' else push_status end,
         done_at = null, attempts = 1, claimed_at = now() - interval '11 minutes', last_error = null
   where notification_id = p_message and 'failed' in (email_status, push_status);
  if not found then raise exception 'unknown notification' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'message.sent_again', 'notification', p_message::text, '{}'::jsonb);
end $$;
grant execute on function public.admin_retry_message(uuid) to authenticated;

do $$
declare v text := pg_get_functiondef('public.admin_overview()'::regprocedure); w text;
begin
  w := regexp_replace(v, '''notifications_dead'',.*?''notifications_stuck'', \([^;]*?\)(?=\s*\))',
    '''messages_failed'', (select count(*) from public.notification_dispatch where ''failed'' in (email_status, push_status) and claimed_at > now() - interval ''7 days'')');
  if position('messages_failed' in w) = 0 or position('notification_outbox' in w) > 0 then raise exception 'admin_overview has changed'; end if;
  execute w;
end $$;
