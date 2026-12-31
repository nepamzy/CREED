-- Paying part of an order before it is delivered. A shop says it has a physical shop in Kaduna and the least it needs up front (10 to 100 in
-- a hundred of the things, never of the delivery). It stays off until Creed's team has been there and the owner allows it. Then the customer
-- chooses at checkout: everything on delivery, or that part now and the rest later. The shop gets such an order only once the part is in.

create table public.shop_premises (
  vendor_id uuid primary key references public.vendors(id) on delete cascade,
  address text not null check (char_length(address) between 5 and 200),
  shop_number text not null check (char_length(shop_number) between 1 and 40),
  upfront_percent int not null check (upfront_percent between 10 and 100),
  asked_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid
);
alter table public.shop_premises enable row level security;
revoke all on public.shop_premises from public, anon, authenticated;

alter table public.orders add column upfront_kobo bigint check (upfront_kobo >= 1 and upfront_kobo <= total_kobo);

-- Saves what a shop says. A new address or number has to be seen again; the percent is the shop's own to change.
create function app_private.premises_save(p_vendor uuid, p_address text, p_number text, p_percent int) returns void
 language plpgsql security definer set search_path to '' as $$
declare v_address text := regexp_replace(btrim(coalesce(p_address, '')), '\s+', ' ', 'g'); v_number text := btrim(coalesce(p_number, ''));
begin
  if char_length(v_address) not between 5 and 200 then raise exception 'premises_address' using errcode = '22023'; end if;
  if char_length(v_number) not between 1 and 40 then raise exception 'premises_number' using errcode = '22023'; end if;
  if p_percent is null or p_percent not between 10 and 100 then raise exception 'premises_percent' using errcode = '22023'; end if;
  insert into public.shop_premises as s (vendor_id, address, shop_number, upfront_percent) values (p_vendor, v_address, v_number, p_percent)
  on conflict (vendor_id) do update set address = excluded.address, shop_number = excluded.shop_number, upfront_percent = excluded.upfront_percent,
    asked_at = case when (s.address, s.shop_number) = (excluded.address, excluded.shop_number) then s.asked_at else now() end,
    approved_at = case when (s.address, s.shop_number) = (excluded.address, excluded.shop_number) then s.approved_at end,
    approved_by = case when (s.address, s.shop_number) = (excluded.address, excluded.shop_number) then s.approved_by end;
end $$;
revoke all on function app_private.premises_save(uuid, text, text, int) from public;

create function public.shop_premises_set(p_vendor uuid, p_address text, p_number text, p_percent int) returns void
 language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  perform app_private.premises_save(p_vendor, p_address, p_number, p_percent);
  perform app_private.audit_write((select auth.uid()), 'shop.premises_saved', 'vendor', p_vendor::text, jsonb_build_object('percent', p_percent));
end $$;
revoke all on function public.shop_premises_set(uuid, text, text, int) from public, anon;
grant execute on function public.shop_premises_set(uuid, text, text, int) to authenticated, service_role;

-- The same from the application form, which the app's server saves for a person it has just checked.
create function public.premises_keep(p_owner uuid, p_address text, p_number text, p_percent int) returns void
 language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  select id into v_vendor from public.vendors where owner_id = p_owner order by created_at desc limit 1;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.premises_save(v_vendor, p_address, p_number, p_percent);
end $$;
revoke all on function public.premises_keep(uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.premises_keep(uuid, text, text, int) to service_role;

-- For the shop's own people and Creed's team.
create function public.shop_premises(p_vendor uuid) returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then perform app_private.require_shop_reader(p_vendor); end if;
  return (select jsonb_build_object('address', s.address, 'shop_number', s.shop_number, 'percent', s.upfront_percent, 'approved_at', s.approved_at)
            from public.shop_premises s where s.vendor_id = p_vendor);
end $$;
revoke all on function public.shop_premises(uuid) from public, anon;
grant execute on function public.shop_premises(uuid) to authenticated, service_role;

-- The owner of Creed, after somebody has been to the shop.
create function public.admin_premises_decide(p_vendor uuid, p_allow boolean) returns void
 language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  update public.shop_premises set approved_at = case when p_allow then now() end, approved_by = case when p_allow then v_actor end where vendor_id = p_vendor;
  if not found then raise exception 'unknown shop' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, case when p_allow then 'shop.upfront_allowed' else 'shop.upfront_stopped' end, 'vendor', p_vendor::text, '{}'::jsonb);
end $$;
revoke all on function public.admin_premises_decide(uuid, boolean) from public, anon;
grant execute on function public.admin_premises_decide(uuid, boolean) to authenticated, service_role;

-- What checkout offers: the percent of each of these shops that may take money up front.
create function public.checkout_upfront(p_vendors uuid[]) returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(s.vendor_id, s.upfront_percent) from public.shop_premises s
                    where s.approved_at is not null and s.vendor_id = any (p_vendors[1:50])), '{}'::jsonb);
end $$;
revoke all on function public.checkout_upfront(uuid[]) from public, anon;
grant execute on function public.checkout_upfront(uuid[]) to authenticated, service_role;

-- what has been paid that counts towards the delivery fee: the part paid up front is for the things
create function app_private.fee_in(p_order uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select greatest(app_private.money_in(p_order) - coalesce(o.upfront_kobo, 0), 0)::bigint from public.orders o where o.id = p_order
$$;
revoke all on function app_private.fee_in(uuid) from public;


create or replace function app_private.due_now(p_order uuid) returns bigint language plpgsql stable security definer set search_path to '' as $$
declare o public.orders%rowtype; v_in bigint; v_fee bigint;
begin
  select * into o from public.orders where id = p_order;
  if not found then return 0; end if;
  if o.payment_timing = 'now' then
    return case when o.status = 'PENDING_PAYMENT' and o.expires_at > now() then o.total_kobo else 0 end;
  end if;
  v_in := app_private.money_in(p_order);
  -- the part that was chosen to be paid before the shop gets the order
  if o.upfront_kobo is not null and o.status = 'PENDING_PAYMENT' then
    return case when o.expires_at > now() then greatest(o.upfront_kobo - v_in, 0) else 0 end;
  end if;
  if v_in >= o.total_kobo then return 0; end if;
  v_fee := app_private.fee_part(p_order);
  -- the rider has the parcel (or the shop is bringing it): the delivery fee first
  if o.fulfilment = 'delivery' and app_private.fee_in(p_order) < v_fee and o.status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'PICKUP_AWAITING_HANDOVER') then return v_fee - app_private.fee_in(p_order); end if;
  if app_private.pay_at_door_window(o.status) then return o.total_kobo - v_in; end if;
  return 0;
end $$;

create or replace function app_private.fee_owed(p_order uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select o.payment_timing = 'on_delivery' and o.fulfilment = 'delivery' and app_private.fee_in(o.id) < app_private.fee_part(o.id)
    from public.orders o where o.id = p_order), false)
$$;

create or replace function app_private.split_rider_shares(p_group uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  with due as (
    select pgo.group_id, pgo.order_id, least(o.delivery_fee_kobo, pgo.amount_kobo) as fee, r.rider_id
      from public.payment_group_orders pgo
      join public.orders o on o.id = pgo.order_id
      cross join lateral (select coalesce(
          (select a.rider_id from public.delivery_assignments a where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route', 'delivered') limit 1),
          o.assigned_rider_id, app_private.paid_rider(o.vendor_id)) as rider_id) r
      join public.rider_bank_accounts b on b.rider_id = r.rider_id
     where pgo.group_id = p_group and o.fulfilment = 'delivery' and o.delivery_by = 'shop' and o.delivery_fee_kobo > 0
       and app_private.fee_in(o.id) < app_private.fee_part(o.id)     -- this payment holds the fee
       and (o.upfront_kobo is null or o.status <> 'PENDING_PAYMENT')  -- the part paid up front does not
       and o.status <> 'PICKUP_AWAITING_HANDOVER'          -- the shop is bringing it in person
       and b.paystack_subaccount_code is not null and coalesce(b.ready_at <= now(), true)
       and not exists (select 1 from app_private.money_holds h where h.vendor_id = o.vendor_id and h.lifted_at is null)
  )
  update public.payment_group_orders pgo
     set rider_id = due.rider_id, rider_share_kobo = due.fee,
         vendor_share_kobo = case when pgo.vendor_share_kobo is not null then greatest(least(pgo.vendor_share_kobo, pgo.amount_kobo) - due.fee, 0) end
    from due where pgo.group_id = due.group_id and pgo.order_id = due.order_id;
  -- the rider who was paid is the one the order is for
  update public.orders o set assigned_rider_id = pgo.rider_id
    from public.payment_group_orders pgo
   where pgo.group_id = p_group and pgo.rider_id is not null and o.id = pgo.order_id and o.assigned_rider_id is null;
end $function$;

create or replace function app_private.payment_group_for(p_customer uuid, p_orders uuid[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_items bigint; v_charge bigint; v_g public.payment_groups%rowtype; v_ref text; v_first text; v_split boolean; v_shares jsonb;
begin
  select coalesce(sum(case when o.payment_timing = 'on_delivery' then app_private.due_now(o.id) else o.total_kobo end), 0), min(o.order_number) into v_items, v_first from public.orders o where o.id = any (p_orders);
  if v_items <= 0 then raise exception 'order_not_payable' using errcode = '22023'; end if;
  v_charge := app_private.paystack_charge(v_items);
  v_split := coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'payment_split_enabled'), false) and not app_private.guard_on('payouts');
  -- always a fresh reference: Paystack refuses to start the same reference twice
  v_ref := 'CRG-' || encode(extensions.gen_random_bytes(6), 'hex');
  insert into public.payment_groups (customer_id, reference, items_kobo, fee_kobo, amount_kobo)
    values (p_customer, v_ref, v_items, v_charge, v_items + v_charge) returning * into v_g;
  -- When "pay each shop through its own Paystack sub-account" is on, the shop's share of each order goes straight to it. If a Creed
  -- discount or store credit makes the payment smaller than that share, the rest stays on the shop's balance and Creed pays it.
  insert into public.payment_group_orders (group_id, order_id, amount_kobo, vendor_share_kobo)
    select v_g.id, o.id, case when o.payment_timing = 'on_delivery' then app_private.due_now(o.id) else o.total_kobo end,
           case when v_split and b.paystack_subaccount_code is not null and coalesce(b.ready_at <= now(), true) -- money that is held back stays with Creed
                     and not exists (select 1 from app_private.money_holds h where h.vendor_id = o.vendor_id and h.lifted_at is null)
                then least(greatest(coalesce(o.vendor_due_kobo, 0)
                       -- less what an earlier payment for this order has already sent out
                       -- the fee stays back from a first part: it is the rider's, and is settled when it is paid
                       - case when o.upfront_kobo is not null and o.status = 'PENDING_PAYMENT' then app_private.fee_part(o.id) else 0 end
                       - coalesce((select sum(coalesce(x.vendor_share_kobo, 0) + coalesce(x.rider_share_kobo, 0)) from public.payment_group_orders x
                                     join public.payment_groups g on g.id = x.group_id
                                    where x.order_id = o.id and g.status = 'succeeded' and g.split_error is null), 0), 0),
                     case when o.payment_timing = 'on_delivery' then app_private.due_now(o.id) else o.total_kobo end)
           end
      from public.orders o left join public.vendor_bank_accounts b on b.vendor_id = o.vendor_id
     where o.id = any (p_orders);
  if v_split then perform app_private.split_rider_shares(v_g.id); end if;
  select coalesce(jsonb_agg(jsonb_build_object('subaccount', t.code, 'share_kobo', t.share)), '[]'::jsonb) into v_shares
    from (select b.paystack_subaccount_code as code, sum(pgo.vendor_share_kobo)::bigint as share
            from public.payment_group_orders pgo join public.orders o on o.id = pgo.order_id
            join public.vendor_bank_accounts b on b.vendor_id = o.vendor_id
           where pgo.group_id = v_g.id and pgo.vendor_share_kobo is not null and pgo.vendor_share_kobo > 0
           group by b.paystack_subaccount_code
          union all
          select b.paystack_subaccount_code, sum(pgo.rider_share_kobo)::bigint
            from public.payment_group_orders pgo join public.rider_bank_accounts b on b.rider_id = pgo.rider_id
           where pgo.group_id = v_g.id and pgo.rider_share_kobo > 0
           group by b.paystack_subaccount_code) t;
  return jsonb_build_object('reference', v_g.reference, 'amount_kobo', v_g.amount_kobo, 'items_kobo', v_g.items_kobo, 'fee_kobo', v_g.fee_kobo,
    'currency', v_g.currency, 'order_number', v_first, 'order_count', coalesce(array_length(p_orders, 1), 0), 'access_code', v_g.access_code, 'split_shares', v_shares);
end $function$;

create or replace function app_private.payment_apply_order_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_t public.payment_transactions%rowtype; v_o public.orders%rowtype; v_outcome text; v_other int;
        v_g public.payment_groups%rowtype; v_ga record;
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then
    raise exception 'invalid event id' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('payevt:' || p_event_id, 0));
  if exists (select 1 from public.payment_events where provider_event_id = p_event_id) then return 'duplicate_event'; end if;

  select * into v_g from public.payment_groups where reference = p_reference for update;
  if found then
    if p_event_type = 'charge.success' then
      if v_g.status = 'succeeded' then
        v_outcome := 'already_succeeded';
      elsif p_amount is null or p_amount < v_g.amount_kobo or p_amount > v_g.amount_kobo + least(v_g.amount_kobo * 2 / 100 + 10000, 300000)
            or p_currency is distinct from v_g.currency then
        update public.payment_groups set status = 'mismatch' where id = v_g.id;
        insert into public.reconciliation_flags (order_id, reason, details)
          select go.order_id, 'amount_mismatch', jsonb_build_object('expected_kobo', v_g.amount_kobo, 'received_kobo', p_amount, 'currency', p_currency, 'group', v_g.reference)
            from public.payment_group_orders go where go.group_id = v_g.id;
        v_outcome := 'amount_mismatch';
      else
        update public.payment_groups set status = 'succeeded', succeeded_at = now() where id = v_g.id;
        v_outcome := 'already_succeeded';
        for v_ga in select go.order_id, go.amount_kobo from public.payment_group_orders go where go.group_id = v_g.id order by go.order_id loop
          insert into public.payment_transactions (order_id, reference, amount_kobo, status, succeeded_at, group_id)
            values (v_ga.order_id, v_g.reference, v_ga.amount_kobo, 'succeeded', now(), v_g.id) returning * into v_t;
          insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo)
            values (v_ga.order_id, v_t.id, 'payment_received', v_ga.amount_kobo);
          select * into v_o from public.orders where id = v_ga.order_id for update;
          if v_o.status = 'PENDING_PAYMENT' then
            update public.orders set status = 'PAID' where id = v_o.id;
            insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
              values (v_o.id, 'PENDING_PAYMENT', 'PAID', null, 'paystack_payment');
            v_outcome := 'paid';
          elsif v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED'
                and (app_private.money_in(v_o.id) = v_t.amount_kobo or app_private.money_in(v_o.id) = v_o.total_kobo
                     -- the delivery fee, after the part paid up front
                     or (v_t.amount_kobo = app_private.fee_part(v_o.id) and app_private.money_in(v_o.id) - v_t.amount_kobo = v_o.upfront_kobo)) then
            v_outcome := 'paid';
          elsif v_o.status = 'CANCELLED' then
            insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
              values (v_o.id, v_t.id, 'late_payment', jsonb_build_object('amount_kobo', v_ga.amount_kobo, 'note', 'order was cancelled or expired; refund required'));
            if v_outcome <> 'paid' then v_outcome := 'late_payment'; end if;
          else
            insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
              values (v_o.id, v_t.id, 'duplicate_payment', jsonb_build_object('amount_kobo', v_ga.amount_kobo, 'note', 'the order was already paid'));
            if v_outcome <> 'paid' then v_outcome := 'duplicate_payment'; end if;
          end if;
        end loop;
      end if;
    elsif p_event_type = 'charge.failed' then
      if v_g.status = 'initialized' then
        update public.payment_groups set status = 'failed' where id = v_g.id;
        v_outcome := 'failed';
      else
        v_outcome := 'ignored_out_of_order';
      end if;
    else
      v_outcome := 'ignored_event_type';
    end if;
    insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome)
      values (p_event_id, left(coalesce(p_event_type, ''), 100), left(p_reference, 100), coalesce(p_payload, '{}'::jsonb), v_outcome);
    if v_outcome in ('paid', 'late_payment', 'amount_mismatch', 'duplicate_payment') then
      perform app_private.audit_write(null, 'payment.' || v_outcome, 'payment_group', v_g.id::text, jsonb_build_object('reference', v_g.reference));
    end if;
    return v_outcome;
  end if;

  select * into v_t from public.payment_transactions where reference = p_reference for update;
  if not found then
    v_outcome := 'unknown_reference';
    insert into public.reconciliation_flags (reason, details)
      values ('unknown_reference', jsonb_build_object('reference', left(coalesce(p_reference, ''), 100), 'event', p_event_type));
  elsif p_event_type = 'charge.success' then
    if v_t.status = 'succeeded' then
      v_outcome := 'already_succeeded';
    elsif p_amount is null or p_amount < v_t.amount_kobo or p_amount > v_t.amount_kobo + least(v_t.amount_kobo * 2 / 100 + 10000, 300000) or p_currency is distinct from v_t.currency then
      update public.payment_transactions set status = 'mismatch' where id = v_t.id;
      insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
        values (v_t.order_id, v_t.id, 'amount_mismatch',
                jsonb_build_object('expected_kobo', v_t.amount_kobo, 'received_kobo', p_amount, 'currency', p_currency));
      v_outcome := 'amount_mismatch';
    else
      update public.payment_transactions set status = 'succeeded', succeeded_at = now() where id = v_t.id;
      insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo)
        values (v_t.order_id, v_t.id, 'payment_received', v_t.amount_kobo);
      select * into v_o from public.orders where id = v_t.order_id for update;
      if v_o.status = 'PENDING_PAYMENT' then
        update public.orders set status = 'PAID' where id = v_o.id;
        insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
          values (v_o.id, 'PENDING_PAYMENT', 'PAID', null, 'paystack_payment');
        v_outcome := 'paid';
      elsif v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED'
            and (app_private.money_in(v_o.id) = v_t.amount_kobo or app_private.money_in(v_o.id) = v_o.total_kobo
                     -- the delivery fee, after the part paid up front
                     or (v_t.amount_kobo = app_private.fee_part(v_o.id) and app_private.money_in(v_o.id) - v_t.amount_kobo = v_o.upfront_kobo)) then
        -- paid at the door: the order was already accepted, so only the money is recorded (the hand-over can now finish)
        v_outcome := 'paid';
      elsif v_o.status = 'CANCELLED' then
        insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
          values (v_o.id, v_t.id, 'late_payment', jsonb_build_object('amount_kobo', v_t.amount_kobo, 'note', 'order was cancelled or expired; refund required'));
        v_outcome := 'late_payment';
      else
        select count(*) into v_other from public.payment_transactions where order_id = v_o.id and status = 'succeeded' and id <> v_t.id;
        insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
          values (v_o.id, v_t.id, 'duplicate_payment', jsonb_build_object('amount_kobo', v_t.amount_kobo, 'other_successes', v_other));
        v_outcome := 'duplicate_payment';
      end if;
    end if;
  elsif p_event_type = 'charge.failed' then
    if v_t.status = 'initialized' then
      update public.payment_transactions set status = 'failed' where id = v_t.id;
      v_outcome := 'failed';
    else
      v_outcome := 'ignored_out_of_order';
    end if;
  else
    v_outcome := 'ignored_event_type';
  end if;

  insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome)
    values (p_event_id, left(coalesce(p_event_type, ''), 100), left(p_reference, 100), coalesce(p_payload, '{}'::jsonb), v_outcome);
  if v_outcome in ('paid', 'late_payment', 'amount_mismatch', 'duplicate_payment') then
    perform app_private.audit_write(null, 'payment.' || v_outcome, 'order', v_t.order_id::text, jsonb_build_object('reference', v_t.reference));
  end if;
  return v_outcome;
end $function$;

create or replace function public.order_payment_view(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then return null; end if;
  if v_o.customer_id <> v_actor
     and not app_private.has_any_role(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[])
     and not exists (select 1 from public.vendor_staff vs where vs.vendor_id = v_o.vendor_id and vs.user_id = v_actor)
     and not exists (select 1 from public.delivery_assignments d where d.order_id = p_order and d.rider_id = v_actor
                      and d.status in ('accepted', 'picked_up', 'en_route')) then
    return null;
  end if;
  return jsonb_build_object('pay_at_door', v_o.payment_timing = 'on_delivery',
    'paid', app_private.order_paid(p_order),
    'fee_kobo', app_private.fee_part(p_order), 'fee_paid', app_private.fee_in(p_order) >= app_private.fee_part(p_order),
    'upfront_kobo', v_o.upfront_kobo,
    'paid_at', (select min(coalesce(t.succeeded_at, t.created_at)) from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded'),
    'amount_kobo', case when app_private.due_now(p_order) > 0 then app_private.due_now(p_order) else v_o.total_kobo end,
    'total_kobo', v_o.total_kobo,
    'charge_kobo', app_private.paystack_charge(case when app_private.due_now(p_order) > 0 then app_private.due_now(p_order) else v_o.total_kobo end),
    'can_pay_now', v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED' and app_private.due_now(p_order) > 0, 'checkout_id', v_o.checkout_id,
    'is_food', app_private.vendor_sells_food(v_o.vendor_id),
    'unpaid_siblings', (select count(*) from public.orders x where x.checkout_id = v_o.checkout_id and v_o.checkout_id is not null and x.customer_id = v_o.customer_id
                         and x.payment_timing = 'now' and x.status = 'PENDING_PAYMENT' and x.expires_at > now()));
end $function$;

create or replace function public.payment_prepare_checkout(p_checkout uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_ids uuid[];
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select array_agg(o.id order by o.id) into v_ids from public.orders o
   where o.checkout_id = p_checkout and o.customer_id = v_actor and (o.payment_timing = 'now' or o.upfront_kobo is not null)
     and o.status = 'PENDING_PAYMENT' and o.expires_at > now();
  if v_ids is null then raise exception 'order_not_payable' using errcode = '22023'; end if;
  perform 1 from public.orders where id = any (v_ids) order by id for update;
  return app_private.payment_group_for(v_actor, v_ids);
end $$;

create or replace function public.checkout_summary(p_checkout uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid()); v_now bigint; v_ids int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select coalesce(sum(coalesce(o.upfront_kobo, o.total_kobo)), 0), count(*) into v_now, v_ids from public.orders o
   where o.checkout_id = p_checkout and o.customer_id = v_actor and (o.payment_timing = 'now' or o.upfront_kobo is not null) and o.status = 'PENDING_PAYMENT' and o.expires_at > now();
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
        'fulfilment', o.fulfilment, 'status', o.status, 'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery' and o.upfront_kobo is null, 'upfront_kobo', o.upfront_kobo,
        'is_food', app_private.vendor_sells_food(o.vendor_id), 'paid', app_private.order_paid(o.id), 'fee_kobo', app_private.fee_part(o.id),
        'door_charge_kobo', case when o.payment_timing = 'on_delivery' and o.upfront_kobo is null then app_private.door_charge(o.total_kobo, app_private.fee_part(o.id)) else 0 end)
        order by o.created_at, o.id) from public.orders o where o.checkout_id = p_checkout and o.customer_id = v_actor), '[]'::jsonb),
    'pay_now_count', v_ids, 'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', app_private.paystack_charge(v_now),
    'pay_now_total_kobo', v_now + app_private.paystack_charge(v_now));
end $function$;

create or replace function app_private.notify_order_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.orders%rowtype; v_title text; v_body text; v_key text; v_door boolean; v_shop text; v_fee bigint;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_key := 'order:' || new.id::text;
  v_door := o.payment_timing = 'on_delivery';
  v_shop := left(o.vendor_name, 60);
  if new.to_status = 'PAID' then
    perform app_private.notify(o.customer_id, 'order', 'Your order is placed',
      v_shop || ' has your order ' || o.order_number || case when not v_door then ' and your payment.' when o.upfront_kobo is not null then ' and your first payment of ' || app_private.naira(o.upfront_kobo) || '. You pay the rest when you receive it.' when app_private.fee_part(o.id) > 0 then '. You pay the delivery fee when the rider has it, the rest at your door.' else '. You pay when you receive it.' end,
      '/orders/' || o.id, v_key, true);
    perform app_private.notify_vendor_members(o.vendor_id, 'New order',
      o.order_number || ' for ' || app_private.naira(o.items_total_kobo) || ' is waiting for you.'
        || case when o.upfront_kobo is not null then ' ' || app_private.naira(o.upfront_kobo) || ' is paid; the rest when they receive it.' when v_door then ' The customer pays when they receive it.' else ' It is paid.' end || ' Accept it and start packing.',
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
  -- the parcel has left the shop: ask for the delivery fee, and tell whoever carries it
  if o.fulfilment = 'delivery' and new.to_status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'PICKUP_AWAITING_HANDOVER') then
    v_fee := case when v_door and app_private.fee_in(o.id) < app_private.fee_part(o.id) then app_private.fee_part(o.id) else 0 end;
    perform app_private.notify(o.customer_id, 'order',
      case when new.to_status = 'PICKUP_AWAITING_HANDOVER' then 'The shop is bringing your order' when v_fee > 0 then 'Your delivery is with the rider' else 'Your order is on its way' end,
      case when v_fee > 0 then 'Pay the delivery fee of ' || app_private.naira(v_fee) || ' now: open the order and tap Pay. Your things set off once it is in.' else 'Open ' || o.order_number || ' to follow it on the map.' end,
      '/orders/' || o.id, v_key, v_fee > 0);
    if new.to_status = 'PICKUP_AWAITING_HANDOVER' then
      perform app_private.notify_vendor_members(o.vendor_id, 'Take it to the customer',
        o.order_number || case when v_fee > 0 then ': they pay the delivery fee of ' || app_private.naira(v_fee) || ' in the app. Do not leave until it shows as paid.' else ': hand it over with their signature or code.' end,
        '/vendor/handover', v_key);
    elsif v_fee > 0 then
      perform app_private.notify(d.rider_id, 'order', 'You have the parcel',
        o.order_number || ': the customer pays the delivery fee of ' || app_private.naira(v_fee) || ' in the app. Call them: the trip opens when it is paid.',
        '/rider', v_key || ':rider', false)
        from public.delivery_assignments d where d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route');
    end if;
    return new;
  end if;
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
end $function$
;

drop function public.create_orders(jsonb, uuid, text, boolean, text, text, boolean);
create function public.create_orders(p_choices jsonb, p_address uuid, p_key text, p_pod boolean DEFAULT false, p_note text DEFAULT NULL::text, p_promo text DEFAULT NULL::text, p_credit boolean DEFAULT false, p_upfront boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid()); v_cart public.carts%rowtype; v_checkout uuid := gen_random_uuid(); q jsonb; g jsonb; a jsonb; l jsonb; v_problems jsonb; v_order uuid; vn public.vendors%rowtype;
  v_expiry int := app_private.setting_int('unpaid_order_expiry_minutes', 30)::int; v_n int := 0; v_out jsonb := '[]'::jsonb; v_no text; v_tot bigint; v_prev jsonb; v_open int; v_pod boolean; v_del boolean; v_promo jsonb; v_half int; v_up bigint; v_pct int; v_fee_part bigint;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key is null or char_length(p_key) not between 8 and 70 then raise exception 'invalid idempotency key' using errcode = '22023'; end if;
  if not app_private.setting_on('ordering_open') and not app_private.has_role('platform_admin') then raise exception 'ordering_closed' using errcode = '22023'; end if;
  if p_note is not null and char_length(btrim(p_note)) > 120 then raise exception 'note_too_long' using errcode = '22023'; end if;

  -- a repeated submit returns the orders already made
  select jsonb_build_object('checkout_id', min(o.checkout_id::text), 'orders', jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
           'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery' and o.upfront_kobo is null) order by o.created_at, o.id))
    into v_prev from public.orders o where o.customer_id = v_actor and o.idempotency_key like replace(replace(p_key, '%', ''), '_', '\_') || ':%';
  if v_prev is not null and jsonb_typeof(v_prev -> 'orders') = 'array' then return v_prev; end if;

  select * into v_cart from public.carts where user_id = v_actor for update;
  if not found or not exists (select 1 from public.cart_items where cart_id = v_cart.id) then raise exception 'cart_empty' using errcode = '22023'; end if;
  perform 1 from public.products where id in (select product_id from public.cart_items where cart_id = v_cart.id) order by id for update;
  perform 1 from public.promo_codes where code = upper(regexp_replace(coalesce(p_promo, ''), '[^A-Za-z0-9]', '', 'g')) for update;

  q := app_private.checkout_quote(v_actor, p_choices, p_address, p_pod, p_promo, p_credit);
  if (q ->> 'empty')::boolean then raise exception 'cart_empty' using errcode = '22023'; end if;
  v_problems := q -> 'problems'; v_promo := q -> 'promo'; a := q -> 'address';
  if jsonb_typeof(v_promo) = 'object' and not (v_promo ->> 'ok')::boolean then v_problems := v_problems || jsonb_build_object('code', v_promo ->> 'problem'); end if;
  if jsonb_array_length(v_problems) > 0 then raise exception 'checkout_blocked' using detail = v_problems::text, errcode = 'P0001'; end if;

  for g in select * from jsonb_array_elements(q -> 'groups') loop
    v_n := v_n + 1; v_del := g ->> 'fulfilment' = 'delivery'; v_pod := g ->> 'pay_timing' = 'door';
    select * into vn from public.vendors where id = (g ->> 'vendor_id')::uuid;
    v_no := 'CRD-' || lpad(nextval('public.order_number_seq')::text, 6, '0');
    insert into public.orders (order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_point_id, delivery_point_label, area_id, pickup_location_snapshot, prep_minutes_snapshot,
      items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, creed_discount_kobo, creed_delivery_kobo, gift_kobo, credit_kobo, total_kobo, promo_code,
      delivery_by, distance_m, delivery_cost_kobo, shop_delivery_kobo, rider_pay_kobo, commission_bps, commission_kobo, vendor_due_kobo, idempotency_key, expires_at, checkout_id, rider_note)
    values (v_no, v_actor, vn.id, vn.name, g ->> 'fulfilment', case when v_del then (a ->> 'spot_id')::uuid end, case when v_del then a ->> 'area' end, case when v_del then (a ->> 'area_id')::uuid end,
      vn.pickup_location_text, vn.prep_minutes, (g ->> 'items_total_kobo')::bigint, (g ->> 'delivery_fee_kobo')::bigint, 0, (g ->> 'discount_kobo')::bigint, (g ->> 'creed_discount_kobo')::bigint,
      (g ->> 'creed_delivery_kobo')::bigint, (g ->> 'gift_kobo')::bigint, (g ->> 'credit_kobo')::bigint, (g ->> 'total_kobo')::bigint, case when (g ->> 'promo_kobo')::bigint > 0 then v_promo ->> 'code' end,
      g ->> 'delivery_by', (g ->> 'distance_m')::int, (g ->> 'delivery_cost_kobo')::bigint, (g ->> 'shop_delivery_kobo')::bigint, (g ->> 'rider_pay_kobo')::bigint, (g ->> 'commission_bps')::int,
      (g ->> 'commission_kobo')::bigint, (g ->> 'vendor_due_kobo')::bigint, p_key || ':' || v_n::text, now() + make_interval(mins => v_expiry), v_checkout, case when v_del then nullif(btrim(p_note), '') end)
    returning id, total_kobo into v_order, v_tot;
    if v_del then
      insert into public.order_destinations (order_id, area, zone, street, landmark, spot, instructions, receiver_name, receiver_phone_cipher, lat, lng, kind, radius_m)
        values (v_order, a ->> 'area', a ->> 'zone', a ->> 'street', a ->> 'landmark', a ->> 'spot', a ->> 'instructions', a ->> 'receiver_name', a ->> 'receiver_phone_cipher',
                (a ->> 'lat')::double precision, (a ->> 'lng')::double precision, a ->> 'kind', (a ->> 'radius_m')::int);
    end if;
    for l in select * from jsonb_array_elements(g -> 'lines') loop
      v_half := case when (l ->> 'halves')::boolean then (l ->> 'quantity')::int end;
      insert into public.order_items (order_id, product_id, variant_id, product_name, options, base_price_kobo, regular_price_kobo, unit_price_kobo, quantity, line_total_kobo, half_pieces)
      values (v_order, (l ->> 'product_id')::uuid, (l ->> 'variant_id')::uuid, l ->> 'name',
              case when v_half is null then l -> 'options' else (l -> 'options') || jsonb_build_object('group', 'How much', 'name', app_private.half_words(v_half, l ->> 'unit'), 'price_delta_kobo', 0) end,
              case when v_half is null then (l ->> 'base_price_kobo')::bigint else greatest(1, (l ->> 'base_price_kobo')::bigint * v_half / 2) end,
              case when v_half is null then (l ->> 'regular_price_kobo')::bigint else greatest(1, (l ->> 'regular_price_kobo')::bigint * v_half / 2) end,
              case when v_half is null then (l ->> 'unit_price_kobo')::bigint else (l ->> 'line_total_kobo')::bigint end,
              case when v_half is null then (l ->> 'quantity')::int else 1 end, (l ->> 'line_total_kobo')::bigint, v_half);
    end loop;
    if (g ->> 'promo_kobo')::bigint > 0 then
      insert into public.promo_redemptions (promo_id, order_id, checkout_id, user_id, amount_kobo) values ((v_promo ->> 'id')::uuid, v_order, v_checkout, v_actor, (g ->> 'promo_kobo')::bigint);
    end if;
    if (g ->> 'credit_kobo')::bigint > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, order_id) values (v_actor, -(g ->> 'credit_kobo')::bigint, 'order_spent', v_order);
    end if;
    insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values (v_order, null, 'PENDING_PAYMENT', v_actor, 'order_created');
    perform app_private.audit_write(v_actor, 'order.created', 'order', v_order::text, jsonb_build_object('vendor_id', vn.id, 'total_kobo', v_tot, 'checkout_id', v_checkout));
    -- part now, when the customer chose it and this shop may take it; else everything waits
    v_up := null; v_pct := null;
    if v_pod and coalesce(p_upfront, false) then
      select s.upfront_percent into v_pct from public.shop_premises s where s.vendor_id = vn.id and s.approved_at is not null;
    end if;
    if v_pct is not null then
      v_fee_part := case when v_del then least((g ->> 'delivery_fee_kobo')::bigint, v_tot) else 0 end;
      -- Paystack takes no less than ₦150
      v_up := least(greatest(round((v_tot - v_fee_part) * v_pct / 100.0)::bigint, 15000), v_tot);
      -- when that is everything, it is simply an order paid now
      if v_up < v_tot then update public.orders set payment_timing = 'on_delivery', upfront_kobo = v_up where id = v_order; end if;
      v_pod := false;
    elsif v_pod then
      -- a customer may have a few unpaid parcels on the way, not a pile of them
      select count(*) into v_open from public.orders x where x.customer_id = v_actor and x.payment_timing = 'on_delivery' and x.id <> v_order
         and x.status not in ('COMPLETED', 'CANCELLED', 'PENDING_PAYMENT') and not exists (select 1 from public.payment_transactions t where t.order_id = x.id and t.status = 'succeeded');
      if v_open >= 5 then raise exception 'too_many_unpaid' using errcode = '22023'; end if;
      update public.orders set payment_timing = 'on_delivery' where id = v_order;
      perform app_private.step_order(v_order, 'PENDING_PAYMENT', 'PAID', v_actor, 'pay_on_delivery');
    end if;
    v_out := v_out || jsonb_build_object('id', v_order, 'order_number', v_no, 'vendor_name', vn.name, 'total_kobo', v_tot, 'pay_on_delivery', v_pod);
  end loop;

  update public.products p set stock_quantity = p.stock_quantity - s.q
    from (select ci.product_id, sum(ci.quantity)::int as q from public.cart_items ci join public.products x on x.id = ci.product_id
           where ci.cart_id = v_cart.id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? x.vendor_id::text) group by ci.product_id) s
   where p.id = s.product_id and p.stock_quantity is not null and p.kinds = 0;
  update public.product_variants v set stock_quantity = v.stock_quantity - s.q
    from (select i.variant_id, sum(coalesce(i.half_pieces, i.quantity))::int as q from public.order_items i join public.orders o on o.id = i.order_id where o.checkout_id = v_checkout and i.variant_id is not null group by i.variant_id) s
   where v.id = s.variant_id and v.stock_quantity is not null;
  perform app_private.kinds_settle(s.id) from (select distinct i.product_id as id from public.order_items i join public.orders o on o.id = i.order_id where o.checkout_id = v_checkout and i.variant_id is not null order by 1) s;
  delete from public.cart_items ci using public.products x where ci.cart_id = v_cart.id and x.id = ci.product_id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? x.vendor_id::text);
  update public.carts set vendor_id = null, updated_at = now() where id = v_cart.id;
  return jsonb_build_object('checkout_id', v_checkout, 'orders', v_out);
end $function$;
revoke all on function public.create_orders(jsonb, uuid, text, boolean, text, text, boolean, boolean) from public, anon;
grant execute on function public.create_orders(jsonb, uuid, text, boolean, text, text, boolean, boolean) to authenticated, service_role;
