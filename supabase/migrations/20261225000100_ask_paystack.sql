-- Creed asks Paystack by itself whether a payment has arrived, so that nothing hangs on Paystack calling back or on the customer coming
-- back to the page. Every payment that was opened and is not settled is looked at again: after two minutes, then less and less often, for two
-- days. An order whose half hour is over is not dropped before Paystack has been asked one last time.

create table app_private.payment_checks (
  reference text primary key,
  checked_at timestamptz not null default now()
);
alter table app_private.payment_checks enable row level security;
revoke all on app_private.payment_checks from public;

create index payment_groups_open_idx on public.payment_groups (created_at) where status in ('initialized', 'failed');
create index if not exists boosts_unpaid_idx on public.boosts (created_at) where status = 'unpaid';

-- Is an order still waiting for the last word about money that may be on its way? Ten minutes at most: Paystack may be the one that is down.
create function app_private.payment_unsure(p_order uuid, p_expires timestamptz) returns boolean
language sql stable security definer set search_path to '' as $$
  select p_expires > now() - interval '10 minutes' and exists (
    select 1 from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
      left join app_private.payment_checks c on c.reference = g.reference
     where go.order_id = p_order and g.status in ('initialized', 'failed') and g.access_code is not null
       and coalesce(c.checked_at, '-infinity'::timestamptz) < p_expires)
$$;

create function app_private.payments_due(p_limit integer) returns table (reference text)
language sql stable security definer set search_path to '' as $$
  with open as (
    select g.reference, g.created_at,
           exists (select 1 from public.payment_group_orders go join public.orders o on o.id = go.order_id
                    where go.group_id = g.id and o.status = 'PENDING_PAYMENT' and o.expires_at <= now()
                      and app_private.payment_unsure(o.id, o.expires_at)) as last_call
      from public.payment_groups g
     where g.status in ('initialized', 'failed') and g.access_code is not null and g.created_at > now() - interval '2 days'
    union all
    select b.reference, b.created_at, false from public.boosts b
     where b.status = 'unpaid' and b.reference is not null and b.created_at > now() - interval '2 days'
  )
  select x.reference from open x left join app_private.payment_checks c on c.reference = x.reference
   where (x.last_call and coalesce(c.checked_at, '-infinity'::timestamptz) < now() - interval '1 minute')
      -- the wait grows with the age of the payment: 2 minutes, 3, 5, 7 ... hours
      or coalesce(c.checked_at, x.created_at) < now() - greatest(interval '2 minutes', (now() - x.created_at) / 3)
   order by x.last_call desc, random() limit least(greatest(coalesce(p_limit, 40), 1), 100)
$$;

create function public.payments_to_check(p_limit integer default 40) returns text[]
language sql security definer set search_path to '' as $$
  delete from app_private.payment_checks where checked_at < now() - interval '3 days';
  select coalesce(array_agg(d.reference), '{}') from app_private.payments_due(p_limit) d
$$;

-- Paystack has answered about this payment, whatever the answer was.
create function public.payment_checked(p_reference text) returns void
language sql security definer set search_path to '' as $$
  insert into app_private.payment_checks (reference) select p_reference
   where exists (select 1 from public.payment_groups g where g.reference = p_reference) or exists (select 1 from public.boosts b where b.reference = p_reference)
  on conflict (reference) do update set checked_at = now()
$$;

-- What the page of an order says about its payments: was one ever opened, and how did it end?
create function public.my_payment_state(p_order uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_status text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select o.status into v_status from public.orders o where o.id = p_order and o.customer_id = v_actor;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select case
      when bool_or(g.status = 'succeeded') then case when v_status = 'CANCELLED' then 'too_late' else 'paid' end
      when bool_or(g.status = 'mismatch') then 'wrong_amount'
      when bool_or(g.access_code is not null) then 'open'
      else 'never_started' end
    from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id where go.order_id = p_order);
end $$;

grant execute on function public.payments_to_check(integer), public.payment_checked(text) to service_role;
grant execute on function public.my_payment_state(uuid) to authenticated;

create or replace function public.expire_unpaid_orders() returns integer
language plpgsql security definer set search_path to '' as $$
declare r record; v_n int := 0;
begin
  for r in select id from public.orders o where status = 'PENDING_PAYMENT' and expires_at <= now() and not app_private.payment_unsure(o.id, o.expires_at)
            order by expires_at limit 500 loop
    if app_private.cancel_order_and_release(r.id, null, 'expired') then v_n := v_n + 1; end if;
  end loop;
  if v_n > 0 then
    perform app_private.audit_write(null, 'order.expired_batch', 'order', null, jsonb_build_object('count', v_n));
  end if;
  return v_n;
end $$;

-- the app is woken up for it (see "Timers")
create or replace function app_private.app_has_work() returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.notifications n where n.waiting and n.created_at between now() - interval '3 days' and now() - interval '20 seconds')
      or exists (select 1 from app_private.payments_due(1))
      or jsonb_array_length(public.refund_auto_missing(1)) > 0
      or (extract(minute from now()) < 2 and exists (select 1 from public.refunds r where r.status = 'processing'))
$$;

alter table public.job_runs drop constraint job_runs_job_check;
alter table public.job_runs add constraint job_runs_job_check
  check (job in ('expire-orders', 'answer-in-time', 'check-payments', 'purge-location', 'birthdays', 'cart-reminders', 'dispatch-notifications', 'settle-refunds', 'guard'));
create or replace function app_private.job_expectations()
returns table (job text, max_age_minutes integer) language sql immutable set search_path to '' as $$
  select * from (values ('expire-orders', 1560), ('check-payments', 1560), ('dispatch-notifications', 1560), ('settle-refunds', 1560),
                        ('birthdays', 1560), ('cart-reminders', 1560), ('purge-location', 1560), ('guard', 1560)) as v(job, max_age_minutes)
$$;
