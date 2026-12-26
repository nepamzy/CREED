-- An order is placed without money. On a delivery the delivery fee is paid once the rider has the parcel, and the goods at the door;
-- somebody who collects pays at the shop. "Paid" therefore means that the whole total is in, which may take two payments.

create function app_private.money_in(p_order uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce(sum(t.amount_kobo), 0)::bigint from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded'
$$;

create function app_private.order_paid(p_order uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.money_in(p_order) >= o.total_kobo from public.orders o where o.id = p_order
$$;

-- the part of the total that is the delivery fee (0 when somebody collects)
create function app_private.fee_part(p_order uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select case when o.fulfilment = 'delivery' then least(o.delivery_fee_kobo, o.total_kobo) else 0 end from public.orders o where o.id = p_order
$$;

-- what the customer can pay for this order right now
create function app_private.due_now(p_order uuid) returns bigint language plpgsql stable security definer set search_path to '' as $$
declare o public.orders%rowtype; v_in bigint; v_fee bigint;
begin
  select * into o from public.orders where id = p_order;
  if not found then return 0; end if;
  if o.payment_timing = 'now' then
    return case when o.status = 'PENDING_PAYMENT' and o.expires_at > now() then o.total_kobo else 0 end;
  end if;
  v_in := app_private.money_in(p_order);
  if v_in >= o.total_kobo then return 0; end if;
  v_fee := app_private.fee_part(p_order);
  -- the rider has the parcel (or the shop is bringing it): the delivery fee first
  if o.fulfilment = 'delivery' and v_in < v_fee and o.status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'PICKUP_AWAITING_HANDOVER') then return v_fee - v_in; end if;
  if app_private.pay_at_door_window(o.status) then return o.total_kobo - v_in; end if;
  return 0;
end $$;

-- Paystack's charge on an order paid on arrival: two payments on a delivery with a fee, else one
create function app_private.door_charge(p_total bigint, p_fee bigint) returns bigint language sql immutable set search_path to '' as $$
  select case when p_fee > 0 and p_fee < p_total then app_private.paystack_charge(p_fee) + app_private.paystack_charge(p_total - p_fee)
              else app_private.paystack_charge(p_total) end
$$;

revoke all on function app_private.money_in(uuid), app_private.order_paid(uuid), app_private.fee_part(uuid), app_private.due_now(uuid), app_private.door_charge(bigint, bigint) from public;

-- food can be paid on arrival too
CREATE OR REPLACE FUNCTION app_private.door_ok(p_vendor uuid, p_total bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select app_private.setting_on('pay_on_delivery_enabled')
     and p_total <= app_private.setting_int('pay_on_delivery_max_kobo', 5000000)
$function$;

CREATE OR REPLACE FUNCTION app_private.payment_group_for(p_customer uuid, p_orders uuid[])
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

CREATE OR REPLACE FUNCTION app_private.split_rider_shares(p_group uuid)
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
       and app_private.money_in(o.id) < app_private.fee_part(o.id)     -- this payment holds the fee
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

CREATE OR REPLACE FUNCTION public.payment_prepare(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if app_private.due_now(p_order) <= 0 then raise exception 'order_not_payable' using errcode = '22023'; end if;
  return app_private.payment_group_for(v_actor, array[p_order]);
end $function$;

CREATE OR REPLACE FUNCTION app_private.payment_apply_order_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb)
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
                and (app_private.money_in(v_o.id) = v_t.amount_kobo or app_private.money_in(v_o.id) = v_o.total_kobo) then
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
            and (app_private.money_in(v_o.id) = v_t.amount_kobo or app_private.money_in(v_o.id) = v_o.total_kobo) then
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

CREATE OR REPLACE FUNCTION app_private.step_order(p_order uuid, p_from text, p_to text, p_actor uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_to in ('DELIVERED', 'COMPLETED')
     and exists (select 1 from public.orders o where o.id = p_order and o.payment_timing = 'on_delivery')
     and not app_private.order_paid(p_order) then
    raise exception 'payment_due' using errcode = '22023';
  end if;
  update public.orders set status = p_to where id = p_order and status = p_from;
  if not found then raise exception 'invalid_transition' using errcode = '22023'; end if;
  insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
    values (p_order, p_from, p_to, p_actor, p_reason);
end $function$;

CREATE OR REPLACE FUNCTION public.order_payment_view(p_order uuid)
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
    'fee_kobo', app_private.fee_part(p_order), 'fee_paid', app_private.money_in(p_order) >= app_private.fee_part(p_order),
    'paid_at', (select min(coalesce(t.succeeded_at, t.created_at)) from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded'),
    'amount_kobo', case when app_private.due_now(p_order) > 0 then app_private.due_now(p_order) else v_o.total_kobo end,
    'total_kobo', v_o.total_kobo,
    'charge_kobo', app_private.paystack_charge(case when app_private.due_now(p_order) > 0 then app_private.due_now(p_order) else v_o.total_kobo end),
    'can_pay_now', v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED' and app_private.due_now(p_order) > 0, 'checkout_id', v_o.checkout_id,
    'is_food', app_private.vendor_sells_food(v_o.vendor_id),
    'unpaid_siblings', (select count(*) from public.orders x where x.checkout_id = v_o.checkout_id and v_o.checkout_id is not null and x.customer_id = v_o.customer_id
                         and x.payment_timing = 'now' and x.status = 'PENDING_PAYMENT' and x.expires_at > now()));
end $function$;

CREATE OR REPLACE FUNCTION public.shop_orders(p_vendor uuid, p_view text DEFAULT 'open'::text, p_page integer DEFAULT 1, p_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v public.vendors%rowtype; v_size int := case when p_view = 'done' then 20 else 60 end; v_off int; v_rows jsonb; v_n int; v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform app_private.require_shop_reader(p_vendor);
  select * into v from public.vendors where id = p_vendor;
  v_off := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * v_size;
  with picked as (
    select o.* from public.orders o
     where o.vendor_id = p_vendor and o.status <> 'PENDING_PAYMENT'
       and (o.status in ('COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR')) = (p_view = 'done')
       and (o.status <> 'CANCELLED' or app_private.order_reached_shop(o.id))
       and (v_q is null or o.order_number ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
            or exists (select 1 from public.order_items i where i.order_id = o.id and i.product_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'))
     order by case when p_view = 'done' then null else o.status <> 'PAID' end, case when p_view = 'done' then null else o.created_at end, o.created_at desc offset v_off limit v_size + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'number', o.order_number, 'status', o.status, 'fulfilment', o.fulfilment, 'placed_at', o.created_at,
      'paid_at', (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID'),
      'finished_at', case when p_view = 'done' then o.updated_at end,
      'prep_minutes', o.prep_minutes_snapshot,
      'auto_ready_at', case when o.status in ('ACCEPTED', 'PREPARING') and v.auto_ready_enabled then
         (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID') + make_interval(mins => v.auto_ready_minutes) end,
      'customer', coalesce((select d.full_name from public.profile_details d where d.user_id = o.customer_id), (select n.display_name from public.profiles n where n.id = o.customer_id)),
      'at_door', o.payment_timing = 'on_delivery',
      'paid', o.payment_timing <> 'on_delivery' or app_private.order_paid(o.id),
      'total_kobo', o.total_kobo, 'goods_kobo', o.items_total_kobo, 'discount_kobo', o.discount_kobo, 'promo_code', case when o.discount_kobo > 0 then o.promo_code end,
      'commission_kobo', o.commission_kobo, 'shop_delivery_kobo', o.shop_delivery_kobo, 'delivery_fee_kobo', case when o.delivery_by = 'shop' then o.delivery_fee_kobo else 0 end, 'due_kobo', o.vendor_due_kobo,
      'delivery_by', o.delivery_by, 'note', case when o.delivery_by = 'shop' then o.rider_note end,
      'area', (select d.area from public.order_destinations d where d.order_id = o.id),
      'chosen_rider', o.assigned_rider_id,
      'rider', (select jsonb_build_object('name', r.full_name, 'status', a.status, 'vehicle', r.vehicle_type, 'plate', r.plate) from public.delivery_assignments a join public.rider_profiles r on r.user_id = a.rider_id
                 where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route', 'completed') order by a.assignment_no desc limit 1),
      'reason', case when o.status in ('CANCELLED', 'REFUND_PENDING', 'REFUNDED') then (select h.reason from public.order_status_history h where h.order_id = o.id and h.reason is not null order by h.id desc limit 1) end,
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id, 'name', i.product_name, 'quantity', i.quantity, 'line_kobo', i.line_total_kobo, 'photo', app_private.photo_version(i.product_id),
                   'options', (select coalesce(jsonb_agg(x ->> 'name'), '[]'::jsonb) from jsonb_array_elements(case when jsonb_typeof(i.options) = 'array' then i.options else '[]'::jsonb end) x)) order by i.product_name)
                 from public.order_items i where i.order_id = o.id)
    ) order by case when p_view = 'done' then null else o.status <> 'PAID' end, case when p_view = 'done' then null else o.created_at end, o.created_at desc), '[]'::jsonb) into v_n, v_rows from picked o;
  return jsonb_build_object('rows', case when v_n > v_size then v_rows - v_size else v_rows end, 'more', v_n > v_size,
    -- all of them, whatever page is open: for the bell and for "how many are left"
    'new_ids', case when p_view = 'done' then '[]'::jsonb else (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (select o.id from public.orders o where o.vendor_id = p_vendor and o.status = 'PAID' order by o.created_at desc limit 200) x) end,
    'to_do', case when p_view = 'done' then 0 else (select count(*) from public.orders o where o.vendor_id = p_vendor
                and o.status not in ('PENDING_PAYMENT', 'COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR')) end,
    'auto_ready', v.auto_ready_enabled);
end $function$;

CREATE OR REPLACE FUNCTION public.checkout_summary(p_checkout uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid()); v_now bigint; v_ids int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select coalesce(sum(o.total_kobo), 0), count(*) into v_now, v_ids from public.orders o
   where o.checkout_id = p_checkout and o.customer_id = v_actor and o.payment_timing = 'now' and o.status = 'PENDING_PAYMENT' and o.expires_at > now();
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
        'fulfilment', o.fulfilment, 'status', o.status, 'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery',
        'is_food', app_private.vendor_sells_food(o.vendor_id), 'paid', app_private.order_paid(o.id), 'fee_kobo', app_private.fee_part(o.id),
        'door_charge_kobo', case when o.payment_timing = 'on_delivery' then app_private.door_charge(o.total_kobo, app_private.fee_part(o.id)) else 0 end)
        order by o.created_at, o.id) from public.orders o where o.checkout_id = p_checkout and o.customer_id = v_actor), '[]'::jsonb),
    'pay_now_count', v_ids, 'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', app_private.paystack_charge(v_now),
    'pay_now_total_kobo', v_now + app_private.paystack_charge(v_now));
end $function$;

CREATE OR REPLACE FUNCTION app_private.checkout_quote(p_user uuid, p_choices jsonb, p_address uuid, p_pod boolean, p_promo text, p_credit boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k_least constant bigint := 15000;   -- every order leaves at least this much to pay
  v record; g jsonb; q jsonb; d jsonb; c public.promo_codes%rowtype; ad record; pt record;
  v_code text := nullif(upper(regexp_replace(coalesce(p_promo, ''), '[^A-Za-z0-9]', '', 'g')), ''); v_promo_problem text; v_promo_base bigint := 0; v_promo_given bigint := 0;
  v_first jsonb := '[]'::jsonb; v_groups jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; v_probs jsonb; v_goods bigint := 0; v_n int; v_i int := 0; v_deliveries int := 0;
  v_pool bigint := 0; v_pool_left bigint; v_gift bigint := 0; v_gift_left bigint; v_free_left bigint := 0; v_balance bigint; v_credit_left bigint := 0;
  v_f text; v_items bigint; v_sdisc bigint; v_after bigint; v_bps int; v_comm bigint; v_fee bigint; v_cost bigint; v_shop bigint; v_dist int; v_by text; v_room bigint; v_x bigint;
  v_cdel bigint; v_cpromo bigint; v_cgift bigint; v_credit bigint; v_total bigint; v_due bigint; v_door boolean; v_now bigint := 0; v_doorsum bigint := 0; v_charge bigint;
  t_delivery bigint := 0; t_disc bigint := 0; t_creed bigint := 0; t_gift bigint := 0; t_credit bigint := 0; t_regular bigint := 0; t_pieces int := 0;
begin
  select x.*, a.name as area, a.zone, a.is_active, s.label as spot, s.instructions, s.geofence_radius_m into ad
    from public.customer_addresses x join public.areas a on a.id = x.area_id left join public.approved_delivery_points s on s.id = x.spot_id
   where x.id = p_address and x.user_id = p_user;
  select * into pt from app_private.address_point(ad.id);   -- always run: without a row its fields are empty, not unknown

  -- 1. the goods, shop by shop
  for v in
    select p.vendor_id, vn.name, vn.slug, vn.status, vn.temporarily_closed, vn.delivery_by, vn.free_delivery_over_kobo,
           jsonb_agg(jsonb_build_object('item_id', ci.id, 'product_id', ci.product_id, 'quantity', ci.quantity, 'option_ids', to_jsonb(ci.selected_option_ids)) order by ci.created_at, ci.id) as items
      from public.carts k join public.cart_items ci on ci.cart_id = k.id join public.products p on p.id = ci.product_id join public.vendors vn on vn.id = p.vendor_id
     where k.user_id = p_user and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text)
     group by p.vendor_id, vn.name, vn.slug, vn.status, vn.temporarily_closed, vn.delivery_by, vn.free_delivery_over_kobo order by vn.name, p.vendor_id
  loop
    v_f := case when p_choices ->> v.vendor_id::text = 'delivery' then 'delivery' else 'pickup' end;
    q := app_private.price_lines(v.vendor_id, v.items);
    v_goods := v_goods + (q ->> 'items_total_kobo')::bigint;
    if v_f = 'delivery' then v_deliveries := v_deliveries + 1; end if;
    v_first := v_first || (q || jsonb_build_object('vendor_id', v.vendor_id, 'vendor_name', v.name, 'vendor_slug', v.slug, 'fulfilment', v_f, 'delivery_by', v.delivery_by,
      'free_over_kobo', v.free_delivery_over_kobo, 'is_food', app_private.vendor_sells_food(v.vendor_id), 'open_now', app_private.vendor_is_open(v.vendor_id),
      'opens_at', app_private.vendor_opens_at(v.vendor_id), 'shop_ok', v.status = 'approved', 'shop_away', v.temporarily_closed, 'rider_available', app_private.rider_ready(v.vendor_id)));
  end loop;
  v_n := jsonb_array_length(v_first);
  if v_n = 0 then return jsonb_build_object('empty', true, 'groups', '[]'::jsonb, 'problems', '[]'::jsonb, 'pieces', 0); end if;

  -- 2. the code, the welcome gift and the store credit
  if v_code is not null then
    select * into c from public.promo_codes where code = v_code;
    v_promo_problem := app_private.promo_problem(c, p_user);
    if v_promo_problem is null then
      select coalesce(sum((e ->> 'items_total_kobo')::bigint), 0) into v_promo_base from jsonb_array_elements(v_first) e where c.vendor_id is null or (e ->> 'vendor_id')::uuid = c.vendor_id;
      v_promo_problem := case when v_promo_base = 0 then 'promo_wrong_shop' when v_promo_base < c.min_spend_kobo then 'promo_min_spend'
                              when c.kind = 'free_delivery' and v_deliveries = 0 then 'promo_needs_delivery' end;
    end if;
    if v_promo_problem is null then
      if c.kind = 'free_delivery' then v_free_left := coalesce(c.max_discount_kobo, 0);
      else v_pool := least(case when c.kind = 'percent' then v_promo_base * c.percent_bps / 10000 else c.amount_kobo end, coalesce(c.max_discount_kobo, 9000000000000), v_promo_base); end if;
    end if;
  end if;
  if v_code is null or v_promo_problem is not null or c.vendor_id is not null then v_gift := app_private.welcome_gift(p_user, v_goods); end if;
  v_pool_left := case when c.id is not null and v_promo_problem is null and c.vendor_id is null then v_pool else 0 end;
  v_gift_left := v_gift;
  v_balance := app_private.credit_balance(p_user);
  if coalesce(p_credit, false) then v_credit_left := v_balance; end if;

  -- 3. each shop's bill
  for g in select * from jsonb_array_elements(v_first) loop
    v_i := v_i + 1;
    v_f := g ->> 'fulfilment'; v_items := (g ->> 'items_total_kobo')::bigint; v_probs := g -> 'problems'; v_by := g ->> 'delivery_by';
    v_sdisc := 0; v_fee := 0; v_cost := 0; v_shop := 0; v_dist := null; v_cdel := 0; v_cpromo := 0; v_cgift := 0; v_credit := 0;
    if not (g ->> 'shop_ok')::boolean then v_probs := v_probs || jsonb_build_object('code', 'vendor_unavailable');
    elsif (g ->> 'shop_away')::boolean or ((g ->> 'is_food')::boolean and not (g ->> 'open_now')::boolean) then v_probs := v_probs || jsonb_build_object('code', 'vendor_closed'); end if;
    if c.id is not null and v_promo_problem is null and c.vendor_id = (g ->> 'vendor_id')::uuid then v_sdisc := greatest(least(v_pool, v_items - k_least), 0); end if;
    v_after := v_items - v_sdisc;
    v_bps := app_private.commission_rate((g ->> 'vendor_id')::uuid);
    v_comm := app_private.round_bps(v_after, v_bps);
    if v_f = 'delivery' then
      if ad.id is null then v_probs := v_probs || jsonb_build_object('code', 'address_missing');
      elsif not ad.is_active then v_probs := v_probs || jsonb_build_object('code', 'area_not_served', 'area', ad.area);
      else
        d := app_private.delivery_quote((g ->> 'vendor_id')::uuid, pt.lat, pt.lng, v_items, v_after - v_comm);
        v_fee := (d ->> 'fee_kobo')::bigint; v_cost := (d ->> 'cost_kobo')::bigint; v_shop := (d ->> 'shop_pays_kobo')::bigint; v_dist := (d ->> 'distance_m')::numeric::int;
        if (d ->> 'too_far')::boolean then v_probs := v_probs || jsonb_build_object('code', 'too_far', 'area', ad.area); end if;
      end if;
      if not (g ->> 'rider_available')::boolean then v_probs := v_probs || jsonb_build_object('code', 'no_rider'); end if;
    end if;
    v_room := greatest(v_after + v_fee - k_least, 0);
    if v_free_left > 0 then v_cdel := least(v_fee, v_free_left, v_room); v_free_left := v_free_left - v_cdel; v_room := v_room - v_cdel; end if;
    if v_pool_left > 0 then
      v_x := case when v_i = v_n then v_pool_left else least(v_pool * v_items / greatest(v_goods, 1), v_pool_left) end;
      v_pool_left := v_pool_left - v_x; v_cpromo := least(v_x, v_room); v_room := v_room - v_cpromo;
    end if;
    if v_gift_left > 0 then
      v_x := case when v_i = v_n then v_gift_left else least(v_gift * v_items / greatest(v_goods, 1), v_gift_left) end;
      v_gift_left := v_gift_left - v_x; v_cgift := least(v_x, v_room); v_room := v_room - v_cgift;
    end if;
    if v_credit_left > 0 then v_credit := least(v_credit_left, v_room); v_credit_left := v_credit_left - v_credit; end if;
    v_total := v_after + v_fee - v_cdel - v_cpromo - v_cgift - v_credit;
    v_due := greatest(v_after - v_comm - v_shop + case when v_by = 'shop' then v_fee else 0 end, 0);
    v_door := coalesce(p_pod, false) and app_private.door_ok((g ->> 'vendor_id')::uuid, v_total);
    if v_door then
      v_doorsum := v_doorsum + v_total;
      if v_total < k_least then v_probs := v_probs || jsonb_build_object('code', 'below_minimum'); end if;
    else v_now := v_now + v_total; end if;
    v_problems := v_problems || coalesce((select jsonb_agg(pr || jsonb_build_object('vendor_id', g -> 'vendor_id', 'vendor_name', g -> 'vendor_name')) from jsonb_array_elements(v_probs) pr), '[]'::jsonb);
    t_delivery := t_delivery + v_fee; t_disc := t_disc + v_sdisc; t_creed := t_creed + v_cdel + v_cpromo + v_cgift; t_gift := t_gift + v_cgift; t_credit := t_credit + v_credit;
    t_regular := t_regular + (g ->> 'regular_total_kobo')::bigint; t_pieces := t_pieces + (g ->> 'pieces')::int;
    if c.id is not null and v_promo_problem is null then v_promo_given := v_promo_given + v_sdisc + v_cdel + v_cpromo; end if;
    v_groups := v_groups || (g || jsonb_build_object('problems', v_probs, 'delivery_fee_kobo', v_fee, 'platform_fee_kobo', 0, 'discount_kobo', v_sdisc, 'creed_discount_kobo', v_cdel + v_cpromo + v_cgift,
      'creed_delivery_kobo', v_cdel, 'gift_kobo', v_cgift, 'credit_kobo', v_credit, 'total_kobo', v_total, 'distance_m', v_dist, 'delivery_cost_kobo', v_cost, 'shop_delivery_kobo', v_shop,
      'to_free_kobo', case when v_f = 'delivery' and (g ->> 'free_over_kobo') is not null then greatest((g ->> 'free_over_kobo')::bigint - v_items, 0) end,
      'commission_bps', v_bps, 'commission_kobo', v_comm, 'vendor_due_kobo', v_due, 'promo_kobo', v_sdisc + v_cdel + v_cpromo,
      'rider_pay_kobo', case when v_f = 'delivery' and v_by = 'creed' then app_private.round_bps(v_cost, app_private.setting_int('rider_share_bps', 8000)) else 0 end,
      'pay_timing', case when v_door then 'door' else 'now' end, 'door_allowed', app_private.door_ok((g ->> 'vendor_id')::uuid, v_total),
      'door_charge_kobo', case when v_door then app_private.door_charge(v_total, case when g ->> 'fulfilment' = 'delivery' then least((g ->> 'delivery_fee_kobo')::bigint, v_total) else 0 end) else 0 end));
  end loop;
  if v_now > 0 and v_now < k_least then v_problems := v_problems || jsonb_build_object('code', 'below_minimum'); end if;
  v_charge := app_private.paystack_charge(v_now);
  return jsonb_build_object('empty', false, 'groups', v_groups, 'problems', v_problems, 'pieces', t_pieces,
    'goods_kobo', v_goods, 'regular_kobo', t_regular, 'delivery_kobo', t_delivery, 'discount_kobo', t_disc, 'creed_discount_kobo', t_creed, 'gift_kobo', t_gift,
    'credit_kobo', t_credit, 'credit_balance_kobo', v_balance, 'total_kobo', v_now + v_doorsum,
    'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', v_charge, 'pay_now_total_kobo', v_now + v_charge, 'door_items_kobo', v_doorsum,
    'door_enabled', app_private.setting_on('pay_on_delivery_enabled'), 'door_max_kobo', app_private.setting_int('pay_on_delivery_max_kobo', 5000000),
    'promo', case when v_code is not null then jsonb_build_object('code', v_code, 'ok', v_promo_problem is null, 'problem', v_promo_problem, 'amount_kobo', v_promo_given, 'kind', c.kind,
      'by', case when c.id is null then null when c.vendor_id is null then 'creed' else 'shop' end, 'min_spend_kobo', c.min_spend_kobo, 'vendor_id', c.vendor_id, 'id', c.id) end,
    'address', case when ad.id is not null then jsonb_build_object('id', ad.id, 'label', ad.label, 'area_id', ad.area_id, 'area', ad.area, 'zone', ad.zone, 'street', ad.street, 'landmark', ad.landmark,
      'spot_id', ad.spot_id, 'spot', ad.spot, 'instructions', ad.instructions, 'radius_m', ad.geofence_radius_m, 'receiver_name', ad.receiver_name, 'receiver_phone_cipher', ad.receiver_phone_cipher,
      'lat', pt.lat, 'lng', pt.lng, 'kind', pt.kind) end);
end $function$;

CREATE OR REPLACE FUNCTION app_private.page_stamp(p_me uuid, p_page text, p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if p_page = 'order' then
    return (select md5(concat_ws(',', o.status, o.updated_at, o.assigned_rider_id,
        (select max(h.id) from public.order_status_history h where h.order_id = o.id),
        (select string_agg(concat_ws(':', d.status, d.arrival_detected_at), '|' order by d.assignment_no) from public.delivery_assignments d where d.order_id = o.id),
        (select string_agg(concat_ws(':', r.status, r.updated_at), '|' order by r.id) from public.refunds r where r.order_id = o.id),
        (select string_agg(concat_ws(':', t.status, t.updated_at), '|' order by t.id) from public.payment_transactions t where t.order_id = o.id),
        (select c.created_at from public.pickup_codes c where c.order_id = o.id)))
      from public.orders o where o.id = p_id and o.customer_id = p_me);
  elsif p_page = 'shop' then
    if not exists (select 1 from public.vendor_staff s where s.vendor_id = p_id and s.user_id = p_me) then return null; end if;
    return md5(concat_ws(',',
      -- the last twenty and not only the newest: two changes in the same moment may arrive in the wrong order
      (select string_agg(concat_ws(':', x.id, x.status, x.updated_at), '|') from (select o.id, o.status, o.updated_at from public.orders o where o.vendor_id = p_id order by o.updated_at desc, o.id limit 20) x),
      (select string_agg(concat_ws(':', d.order_id, d.status, d.arrival_detected_at), '|' order by d.id) from public.orders o join public.delivery_assignments d on d.order_id = o.id
        where o.vendor_id = p_id and o.status in ('READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') and d.status in ('accepted', 'picked_up', 'en_route')),
      -- money that comes in at the door changes nothing on the order itself
      (select count(*) from public.orders o join public.payment_transactions t on t.order_id = o.id and t.status = 'succeeded'
        where o.vendor_id = p_id and o.payment_timing = 'on_delivery' and app_private.pay_at_door_window(o.status))));
  elsif p_page = 'rider' then
    return md5(concat_ws(',',
      (select s.started_at from public.rider_shifts s where s.rider_id = p_me and s.ended_at is null limit 1),
      (select string_agg(concat_ws(':', d.id, d.status, d.arrival_detected_at, o.status, o.updated_at,
           app_private.money_in(o.id)), '|' order by d.id) from public.delivery_assignments d join public.orders o on o.id = d.order_id
        where d.rider_id = p_me and d.status in ('accepted', 'picked_up', 'en_route')),
      -- what waits for a rider, anywhere in town
      (select concat_ws(':', count(*), max(o.updated_at)) from public.orders o where o.status = 'AWAITING_RIDER')));
  end if;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION public.refund_auto_start(p_order uuid, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_o public.orders%rowtype; v_r public.refunds%rowtype; v_actor uuid; v_balance bigint; v_left bigint; v_txn uuid; v_ref text; v_by text; v_why text;
begin
  if p_mode not in ('paystack_test', 'paystack_live') then raise exception 'invalid mode' using errcode = '22023'; end if;
  if app_private.guard_on('refunds') then return null; end if; -- it goes out as soon as the owner lifts the stop
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  v_by := app_private.stopped_by(p_order);
  if v_o.id is null or v_o.status <> 'CANCELLED' or v_by is null then raise exception 'order_not_declined' using errcode = '22023'; end if;
  v_why := case v_by when 'shop' then 'The shop declined the order' else 'Creed stopped the order' end;
  select coalesce(actor_id, '00000000-0000-0000-0000-000000000000'::uuid) into v_actor from public.order_status_history
   where order_id = p_order and to_status = 'CANCELLED' order by id desc limit 1;

  select * into v_r from public.refunds where order_id = p_order and source = 'auto' and status in ('processing', 'succeeded', 'reconciliation_required') order by created_at limit 1;
  if not found then
    v_balance := app_private.order_received(p_order) - app_private.refund_active_total(p_order);
    if v_balance <= 0 then return null; end if;
    -- one refund goes back to one payment: the largest, and the owner is told about what is left over
    select id, reference, least(v_balance, amount_kobo), v_balance - least(v_balance, amount_kobo) into v_txn, v_ref, v_balance, v_left
      from public.payment_transactions where order_id = p_order and status = 'succeeded' order by amount_kobo desc, created_at limit 1;
    if v_txn is null then return null; end if;
    if v_left > 0 then
      perform app_private.guard_report('refund', 'warning', p_order::text, 'Part of a refund is for you to send',
        format('Order %s was paid in two parts. %s goes back by itself; send the other %s from the order''s page.', v_o.order_number, app_private.naira(v_balance), app_private.naira(v_left)),
        null, '/admin/orders/' || p_order::text);
    end if;
    insert into public.refunds (order_id, transaction_id, amount_kobo, reason, requested_by, source, status, decided_at, decision_reason, provider_mode, executed_at)
      values (p_order, v_txn, v_balance, v_why, v_actor, 'auto', 'requested', null, null, 'none', null)
      returning * into v_r;
    update public.refunds set status = 'approved', decided_at = now(), decision_reason = 'Automatic: ' || lower(left(v_why, 1)) || substr(v_why, 2) where id = v_r.id;
    update public.refunds set status = 'processing', provider_mode = p_mode, executed_at = now() where id = v_r.id returning * into v_r;
    perform app_private.refund_log(v_r.id, null, 'auto_started', 'requested', 'processing', v_why);
    perform app_private.audit_write(null, 'refund.auto_started', 'order', p_order::text, jsonb_build_object('refund', v_r.id, 'amount_kobo', v_r.amount_kobo));
  end if;
  select reference into v_ref from public.payment_transactions where id = v_r.transaction_id;
  return jsonb_build_object('id', v_r.id, 'status', v_r.status, 'amount_kobo', v_r.amount_kobo, 'reference', v_ref,
                            'provider_ref', v_r.provider_refund_ref, 'mode', v_r.provider_mode, 'by', v_by);
end $function$;

CREATE OR REPLACE FUNCTION app_private.notify_order_status()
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
      v_shop || ' has your order ' || o.order_number || case when not v_door then ' and your payment.' when app_private.fee_part(o.id) > 0 then '. You pay the delivery fee when the rider has it, the rest at your door.' else '. You pay when you receive it.' end,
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
  -- the parcel has left the shop: ask for the delivery fee, and tell whoever carries it
  if o.fulfilment = 'delivery' and new.to_status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'PICKUP_AWAITING_HANDOVER') then
    v_fee := case when v_door and app_private.money_in(o.id) < app_private.fee_part(o.id) then app_private.fee_part(o.id) else 0 end;
    perform app_private.notify(o.customer_id, 'order',
      case when new.to_status = 'PICKUP_AWAITING_HANDOVER' then 'The shop is bringing your order' when v_fee > 0 then 'Your delivery is with the rider' else 'Your order is on its way' end,
      case when v_fee > 0 then 'Pay the delivery fee of ' || app_private.naira(v_fee) || ' now: open the order and tap Pay.' else 'Open ' || o.order_number || ' to follow it on the map.' end,
      '/orders/' || o.id, v_key, v_fee > 0);
    if new.to_status = 'PICKUP_AWAITING_HANDOVER' then
      perform app_private.notify_vendor_members(o.vendor_id, 'Take it to the customer',
        o.order_number || case when v_fee > 0 then ': they pay the delivery fee of ' || app_private.naira(v_fee) || ' in the app now.' else ': hand it over with their signature or code.' end,
        '/vendor/handover', v_key);
    elsif v_fee > 0 then
      perform app_private.notify(d.rider_id, 'order', 'You have the parcel',
        o.order_number || ': the customer pays the delivery fee of ' || app_private.naira(v_fee) || ' in the app. Watch for the tick.',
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
end $function$;

-- money paid on the way or at the door: whoever carries the parcel, and the shop, hear of it
create function app_private.money_notice() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_all boolean; v_title text; v_body text; v_key text;
begin
  select * into o from public.orders where id = new.order_id;
  if o.id is null or o.payment_timing <> 'on_delivery' or o.status = 'CANCELLED' then return new; end if;
  v_all := app_private.money_in(o.id) >= o.total_kobo;
  v_title := case when v_all then 'Paid in full' else 'Delivery fee paid' end;
  v_body := o.order_number || case when v_all then ': the money is in. You can hand it over.' else ': the delivery fee is in. The goods are paid at the door.' end;
  v_key := 'money:' || new.id::text;
  perform app_private.notify(d.rider_id, 'order', v_title, v_body, '/rider', v_key || ':rider', false)
    from public.delivery_assignments d where d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route');
  perform app_private.notify_vendor_members(o.vendor_id, v_title, v_body, '/vendor/orders', v_key);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values (left('money:' || new.id::text, 120), left(sqlerrm, 300));
  return new;
end $$;
revoke all on function app_private.money_notice() from public;
create trigger money_notice_new after insert on public.payment_transactions for each row when (new.status = 'succeeded') execute function app_private.money_notice();
create trigger money_notice_late after update of status on public.payment_transactions for each row when (new.status = 'succeeded' and old.status is distinct from 'succeeded') execute function app_private.money_notice();
