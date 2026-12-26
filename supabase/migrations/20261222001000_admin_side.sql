-- ================================================================================================================
-- What the people who run Creed need: the day at a glance, every shop, rider and order with its numbers, and the things only
-- they can do: stop an order that is stuck, finish one that nobody signed for, and send a customer's money back.
-- ================================================================================================================

-- ------------------------------------------------------------------------------------------------- money back by staff
-- Money goes back in two ways only: by itself when an order is stopped before it left the shop, or when somebody with the money
-- role sends it (staff_refund). The old way (ask, review, approve, carry out) needed three people and is gone.
drop function public.customer_request_refund(uuid, jsonb, text, text);
drop function public.refund_request(uuid, bigint, text);
drop function public.refund_start_review(uuid, text);
drop function public.refund_decide(uuid, text, text);
drop function public.refund_begin_execution(uuid, text);
drop function public.refund_record_outcome(uuid, text, text, text);

alter table public.refunds drop constraint refunds_source_check;
alter table public.refunds add constraint refunds_source_check check (source in ('customer', 'finance', 'case', 'auto', 'staff'));

create or replace function app_private.refunds_only_automatic() returns trigger
language plpgsql set search_path to '' as $$
begin
  if new.source not in ('auto', 'staff') and coalesce(current_setting('app.allow_manual_refunds', true), '') <> 'on' then
    raise exception 'refunds_not_available' using errcode = '22023';
  end if;
  return new;
end $$;

-- What the shop earned with an order, written down once. Called when the order is finished, and when Creed pays for a parcel that got lost.
create function app_private.settle_order(p_order uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_bps int; v_base bigint; v_comm bigint; v_due bigint; v_sent bigint; v_line uuid; r record;
begin
  select * into o from public.orders where id = p_order;
  if not found then return; end if;
  v_base := o.items_total_kobo - o.discount_kobo;
  v_bps := coalesce(o.commission_bps, app_private.commission_rate(o.vendor_id));
  v_comm := coalesce(o.commission_kobo, app_private.round_bps(v_base, v_bps));
  v_due := coalesce(o.vendor_due_kobo, greatest(v_base - v_comm, 0));
  select coalesce(sum(go.vendor_share_kobo), 0) into v_sent from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
   where go.order_id = o.id and g.status = 'succeeded' and g.split_error is null;
  insert into public.order_settlement_lines (order_id, vendor_id, base_kobo, commission_bps, commission_kobo, delivery_fee_kobo, due_kobo, sent_kobo)
    values (o.id, o.vendor_id, v_base, v_bps, v_comm, o.delivery_fee_kobo, v_due, least(v_sent, v_due))
    on conflict (order_id) do nothing returning id into v_line;
  if v_line is not null then
    for r in select id from public.refunds where order_id = o.id and status = 'succeeded' order by created_at, id loop
      perform app_private.settle_refund(r.id);              -- refunds that succeeded before completion are applied now
    end loop;
  end if;
end $$;

create or replace function app_private.settle_completed_order() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.to_status = 'COMPLETED' then perform app_private.settle_order(new.order_id); end if;
  return new;
end $$;

do $$
declare d text; a text := 'if not found or r.status <> ''succeeded'' then return; end if;';
begin
  d := pg_get_functiondef('app_private.settle_refund(uuid)'::regprocedure);
  if position(a in d) = 0 then raise exception 'settle_refund changed'; end if;
  execute replace(d, a, a || E'\n  if r.carried_by = ''creed'' then return; end if;        -- Creed bears it: the shop keeps what it earned');
end $$;

-- Sends money back to the customer: everything that is left, chosen items, or an amount. The app asks Paystack with what this returns.
create function public.staff_refund(p_order uuid, p_items jsonb, p_amount_kobo bigint, p_carried_by text, p_reason text, p_key text, p_mode text, p_case uuid default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_finance(); o public.orders%rowtype; r public.refunds%rowtype; c public.support_cases%rowtype;
        v_left bigint; v_id uuid; v_amount bigint; v_txn uuid; v_ref text; v_reason text := btrim(coalesce(p_reason, '')); v_decision text; v_times int; v_today bigint;
begin
  if p_mode is null or p_mode not in ('paystack_test', 'paystack_live') then raise exception 'provider_not_enabled' using errcode = '42501'; end if;
  if p_carried_by is null or p_carried_by not in ('shop', 'creed') then raise exception 'invalid_choice' using errcode = '22023'; end if;
  if char_length(v_reason) not between 5 and 300 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_key is null or char_length(p_key) not between 8 and 80 then raise exception 'invalid_key' using errcode = '22023'; end if;
  perform app_private.require_fresh_code();
  if app_private.guard_on('refunds') then raise exception 'refunds_stopped' using errcode = '22023'; end if;
  perform app_private.lock_order_row(p_order);
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'unknown order' using errcode = 'P0002'; end if;
  if o.customer_id = v_actor then raise exception 'cannot refund yourself' using errcode = '42501'; end if;
  -- the same form sent twice sends the money once
  select * into r from public.refunds where requested_by = v_actor and idempotency_key = p_key;
  if found then return jsonb_build_object('id', r.id, 'status', r.status, 'amount_kobo', r.amount_kobo, 'replayed', true); end if;
  if p_case is not null then
    select * into c from public.support_cases where id = p_case and order_id = p_order for update;
    if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
    if c.status not in ('open', 'under_review') then raise exception 'case_invalid_transition' using errcode = '22023'; end if;
  end if;

  v_left := app_private.order_received(p_order) - app_private.refund_active_total(p_order);
  if v_left <= 0 then raise exception 'nothing_to_refund' using errcode = '22023'; end if;
  if p_amount_kobo is not null then
    if p_amount_kobo <= 0 or p_amount_kobo > v_left then raise exception 'refund_exceeds_received' using errcode = '22023'; end if;
    insert into public.refunds (order_id, amount_kobo, reason, requested_by, source, case_id, idempotency_key)
      values (p_order, p_amount_kobo, v_reason, v_actor, 'staff', p_case, p_key) returning id into v_id;
  else
    v_id := (app_private.create_refund(p_order, v_actor, 'staff', p_items, v_reason, p_key, p_case) ->> 'id')::uuid;
  end if;
  select amount_kobo into v_amount from public.refunds where id = v_id;
  -- One person can send only so much money back in a day. Somebody who got hold of a team account cannot empty Creed with it.
  perform pg_advisory_xact_lock(hashtextextended('staff-refunds:' || v_actor::text, 0));
  select count(*), coalesce(sum(x.amount_kobo), 0) into v_times, v_today from public.refunds x where x.executed_by = v_actor and x.executed_at > now() - interval '24 hours' and x.status <> 'failed';
  if v_today + v_amount > app_private.setting_int('staff_refund_day_kobo', 50000000)
     or (select count(*) from public.refunds x where x.executed_by = v_actor and x.executed_at > now() - interval '1 hour') >= 20 then raise exception 'refund_day_limit' using errcode = '22023'; end if;
  -- the payment it goes back to: one that still holds enough (a customer may have paid twice by mistake)
  select t.id, t.reference into v_txn, v_ref from public.payment_transactions t
   where t.order_id = p_order and t.status = 'succeeded'
     and t.amount_kobo - coalesce((select sum(x.amount_kobo) from public.refunds x where x.transaction_id = t.id and x.id <> v_id
                                     and x.status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required')), 0) >= v_amount
   order by t.succeeded_at desc nulls last limit 1;
  if v_txn is null then raise exception 'refund_in_two_parts' using errcode = '22023'; end if;
  perform app_private.test_seam('refund_after_payment_check');
  update public.refunds set status = 'approved', transaction_id = v_txn, carried_by = p_carried_by, decided_by = v_actor, decided_at = now(), decision_reason = v_reason where id = v_id;
  update public.refunds set status = 'processing', provider_mode = p_mode, executed_by = v_actor, executed_at = now() where id = v_id returning * into r;
  perform app_private.refund_log(v_id, v_actor, 'staff_started', 'requested', 'processing', v_reason);
  perform app_private.audit_write(v_actor, 'refund.sent', 'order', p_order::text, jsonb_build_object('refund', v_id, 'amount_kobo', v_amount, 'carried_by', p_carried_by, 'reason', v_reason));
  -- a parcel that left the shop and that Creed pays for still counts as sold by the shop
  if p_carried_by = 'creed' and exists (select 1 from public.order_status_history h where h.order_id = p_order and h.to_status = 'PICKED_UP_BY_RIDER') then
    perform app_private.settle_order(p_order);
  end if;
  if p_case is not null then
    v_decision := case when v_amount = v_left and not exists (select 1 from public.refunds x where x.order_id = p_order and x.id <> v_id and x.status = 'succeeded') then 'full_refund' else 'partial_refund' end;
    update public.support_cases set status = 'decided', decision = v_decision, decision_reason = rpad(v_reason, greatest(char_length(v_reason), 10), '.'), decided_by = v_actor, decided_at = now(),
           assigned_to = coalesce(assigned_to, v_actor) where id = p_case;
    perform app_private.case_log(p_case, v_actor, 'decided', c.status, 'decided', v_decision || ': ' || v_reason);
  end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'amount_kobo', r.amount_kobo, 'reference', v_ref, 'provider_ref', null, 'mode', r.provider_mode, 'replayed', false);
end $$;

-- A decision about a report that moves no money. Money back is its own step (staff_refund), which decides the report too.
create or replace function public.case_decide(p_case uuid, p_decision text, p_reason text, p_items jsonb default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]); c public.support_cases%rowtype; v_ret jsonb;
begin
  if p_decision is null or p_decision not in ('replacement', 'return', 'reject', 'no_action') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 10 or char_length(p_reason) > 1000 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into c from public.support_cases where id = p_case for update;
  if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
  if c.reporter_id = v_actor then raise exception 'cannot decide your own case' using errcode = '42501'; end if;
  if c.status not in ('open', 'under_review') then raise exception 'case_invalid_transition' using errcode = '22023'; end if;
  if p_decision = 'return' then
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'return_invalid_item' using errcode = '22023'; end if;
    v_ret := app_private.create_return(c.order_id, c.reporter_id, v_actor, p_items, 'Case ' || c.case_no || ': ' || btrim(p_reason), 'case-' || c.id || '-ret', p_case, true);
  end if;
  update public.support_cases set status = 'decided', decision = p_decision, decision_reason = btrim(p_reason), decided_by = v_actor, decided_at = now(),
         assigned_to = coalesce(assigned_to, v_actor) where id = p_case;
  perform app_private.case_log(p_case, v_actor, 'decided', c.status, 'decided', p_decision || ': ' || btrim(p_reason));
  perform app_private.audit_write(v_actor, 'case.decided', 'order', c.order_id::text, jsonb_build_object('case', p_case, 'decision', p_decision));
  return jsonb_build_object('decision', p_decision, 'return', v_ret);
end $$;

-- The customer hears when the money has left; when it did not, the people who can solve it hear.
create or replace function app_private.notify_refund_event() returns trigger
language plpgsql security definer set search_path to '' as $$
declare r public.refunds%rowtype; o public.orders%rowtype;
begin
  if new.action not in ('succeeded', 'failed', 'outcome_unknown') then return new; end if;
  select * into r from public.refunds where id = new.refund_id;
  select * into o from public.orders where id = r.order_id;
  if new.action = 'succeeded' then
    perform app_private.notify(o.customer_id, 'refund', 'Your money was sent back', app_private.naira(r.amount_kobo) || ' for order ' || o.order_number || ' has left us. Your bank can take a few days to show it.',
                               '/orders/' || o.id, 'refund:' || new.id::text);
  else
    perform app_private.notify_roles(array['finance_admin', 'platform_admin']::public.app_role[], 'Money back did not go through',
                                     app_private.naira(r.amount_kobo) || ' for order ' || o.order_number || ' needs you.', '/admin/orders/' || o.id, 'refund:' || new.id::text);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('refund:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

-- An order that was stopped before it left the shop gives the money back by itself, whether the shop said no or Creed stopped it.
create function app_private.stopped_by(p_order uuid) returns text
language sql stable security definer set search_path to '' as $$
  select case when h.reason like 'vendor_rejected%' then 'shop' when h.reason like 'staff_cancelled%' then 'creed' end
    from public.order_status_history h where h.order_id = p_order and h.to_status = 'CANCELLED' order by h.id desc limit 1
$$;

create or replace function public.refund_auto_start(p_order uuid, p_mode text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_o public.orders%rowtype; v_r public.refunds%rowtype; v_actor uuid; v_balance bigint; v_txn uuid; v_ref text; v_by text; v_why text;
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
    select id, reference into v_txn, v_ref from public.payment_transactions where order_id = p_order and status = 'succeeded' order by created_at limit 1;
    if v_txn is null then return null; end if;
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
end $$;

create or replace function public.refund_auto_missing(p_limit integer default 20) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  if app_private.guard_on('refunds') then return '[]'::jsonb; end if; -- the owner has stopped all refunds for now
  return (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
    select o.id from public.orders o
     where o.status = 'CANCELLED' and app_private.stopped_by(o.id) is not null
       and app_private.order_received(o.id) - app_private.refund_active_total(o.id) > 0
       and not exists (select 1 from public.refunds r where r.order_id = o.id and r.source = 'auto')
     order by o.updated_at limit least(greatest(coalesce(p_limit, 20), 1), 50)) x);
end $$;

-- Money that is still on its way: what staff sent is only looked at again, never asked for a second time. A few at a time in no fixed
-- order, so that some that wait for weeks do not hold up the others.
create or replace function public.refund_auto_unfinished(p_limit integer default 20) returns jsonb
language sql security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'order_id', x.order_id, 'amount_kobo', x.amount_kobo, 'source', x.source,
           'reference', x.reference, 'provider_ref', x.provider_refund_ref, 'mode', x.provider_mode,
           'by', coalesce(app_private.stopped_by(x.order_id), 'creed')) order by x.created_at), '[]'::jsonb)
  from (select r.id, r.order_id, r.amount_kobo, r.created_at, r.source, r.provider_refund_ref, r.provider_mode, t.reference
          from public.refunds r join public.payment_transactions t on t.id = r.transaction_id
         where r.status in ('processing', 'reconciliation_required') and r.executed_at < now() - interval '2 minutes'
         order by random() limit least(greatest(coalesce(p_limit, 20), 1), 50)) x
$$;

-- ------------------------------------------------------------------------------------------------ orders that need a hand
create function public.staff_cancel_order(p_order uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_ops(); o public.orders%rowtype; a public.delivery_assignments%rowtype; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) not between 5 and 200 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform app_private.lock_order_row(p_order);
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'unknown order' using errcode = 'P0002'; end if;
  if o.status not in ('PENDING_PAYMENT', 'PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKUP_AWAITING_HANDOVER') then
    raise exception 'too_late_to_cancel' using errcode = '22023';
  end if;
  select * into a from public.delivery_assignments where order_id = p_order and status = 'accepted' for update;
  if found then
    update public.delivery_assignments set status = 'released', released_at = now(), release_reason = 'ops: order cancelled' where id = a.id;
    update public.assignment_tokens set invalidated_at = now() where assignment_id = a.id and used_at is null and invalidated_at is null;
    if not exists (select 1 from public.delivery_assignments d where d.rider_id = a.rider_id and d.status in ('accepted', 'picked_up', 'en_route')) then
      delete from public.rider_location_current where rider_id = a.rider_id;
    end if;
    perform app_private.notify(a.rider_id, 'order', 'Delivery cancelled', 'Order ' || o.order_number || ' was cancelled. You do not need to go to the shop.', '/rider', 'staffstop:' || a.id::text);
  end if;
  perform app_private.step_order(p_order, o.status, 'CANCELLED', v_actor, 'staff_cancelled: ' || v_reason);
  perform app_private.release_order_stock(p_order);
  if o.status <> 'PENDING_PAYMENT' then
    perform app_private.notify_vendor_members(o.vendor_id, 'Order ' || o.order_number || ' was cancelled', left('Creed stopped it: ' || v_reason, 200), '/vendor/orders', 'staffstop:' || p_order::text);
  end if;
  perform app_private.audit_write(v_actor, 'order.cancelled_by_staff', 'order', p_order::text, jsonb_build_object('was', o.status, 'reason', v_reason));
  return jsonb_build_object('received_kobo', app_private.order_received(p_order));
end $$;

-- For goods that did arrive although nobody could sign (a flat phone, a lost connection). Shop and rider then get what they earned.
create function public.staff_finish_order(p_order uuid, p_reason text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); o public.orders%rowtype; a public.delivery_assignments%rowtype; v_reason text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) not between 5 and 200 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform app_private.lock_order_row(p_order);
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'unknown order' using errcode = 'P0002'; end if;
  if o.customer_id = v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if o.status not in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', 'DELIVERED', 'PICKUP_AWAITING_HANDOVER', 'DISPUTED') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into a from public.delivery_assignments where order_id = p_order and status in ('picked_up', 'en_route') for update;
  if found then
    update public.delivery_assignments set status = 'completed', completed_at = now() where id = a.id;
    update public.delivery_proof_sessions set invalidated_at = now() where assignment_id = a.id and used_at is null and invalidated_at is null;
    if not exists (select 1 from public.delivery_assignments d where d.rider_id = a.rider_id and d.status in ('accepted', 'picked_up', 'en_route')) then
      delete from public.rider_location_current where rider_id = a.rider_id;
    end if;
  end if;
  perform app_private.step_order(p_order, o.status, 'COMPLETED', v_actor, 'staff_confirmed: ' || v_reason);
  perform app_private.audit_write(v_actor, 'order.finished_by_staff', 'order', p_order::text, jsonb_build_object('was', o.status, 'reason', v_reason));
end $$;

-- ------------------------------------------------------------------------------------------------------------ the day
create function public.admin_today() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_money boolean; v_day timestamptz; v_from timestamptz; v_month timestamptz; v_month_sales bigint; v_share numeric;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  v_money := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
  v_day := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  v_from := v_day - interval '13 days';
  v_month := date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  v_share := greatest(extract(epoch from now() - v_month) / extract(epoch from interval '1 month'), 0.02);
  select coalesce(sum(o.total_kobo), 0) into v_month_sales from public.orders o where o.created_at >= v_month and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED');
  return jsonb_build_object(
    'days', (select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(x.n, 0), 'sales_kobo', case when v_money then coalesce(x.s, 0) end) order by d)
               from generate_series((v_from at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
               left join (select (o.created_at at time zone 'Africa/Lagos')::date as day, count(*) as n, sum(o.total_kobo) as s from public.orders o
                           where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') group by 1) x on x.day = d::date),
    'goal', case when v_money then jsonb_build_object('goal_kobo', app_private.setting_int('monthly_goal_kobo', 100000000000), 'month_sales_kobo', v_month_sales,
              'forecast_kobo', round(v_month_sales / v_share)::bigint, 'month_passed_percent', least(round(v_share * 100), 100)) end,
    'finished_today', (select count(*) from public.order_status_history h where h.to_status = 'COMPLETED' and h.created_at >= v_day),
    'new_people_today', (select count(*) from auth.users u where u.created_at >= v_day),
    'on_the_way', (select count(*) from public.orders o where o.status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF')),
    'riders_working', (select count(*) from public.rider_shifts s join public.rider_profiles r on r.user_id = s.rider_id and r.status = 'approved' where s.ended_at is null),
    'riders', (select count(*) from public.rider_profiles r where r.status = 'approved'),
    'shops_open_now', (select count(*) from app_private.shops_now(null, null) s where s.open_now),
    'shops', (select count(*) from public.vendors v where v.status = 'approved'),
    'owed_shops_kobo', case when v_money then (select coalesce(sum(greatest(b.balance_kobo, 0)), 0) from app_private.shop_balances() b) end,
    'owed_riders_kobo', case when v_money then (select coalesce(sum(greatest(b.balance_kobo, 0)), 0) from app_private.rider_balances() b) end,
    'stuck', coalesce((select jsonb_agg(to_jsonb(s) order by s.rank, s.minutes desc) from (
        select l.id, l.order_number, l.vendor_id, l.vendor_name, l.what, l.minutes, l.total_kobo, l.delivery_by, v.contact_phone as shop_phone, ar.name as area, l.rider_id, rp.full_name as rider_name, rp.contact_phone as rider_phone,
               case l.what when 'trip' then 1 when 'rider' then 2 when 'shop' then 3 when 'pickup' then 4 when 'packing' then 5 else 6 end as rank
          from (select x.*, case
                    when x.status = 'PAID' and x.minutes >= 10 and (x.minutes >= 720 or app_private.vendor_is_open(x.vendor_id)) then 'shop'
                    when x.status in ('ACCEPTED', 'PREPARING') and x.minutes >= 180 then 'packing'
                    when x.status = 'AWAITING_RIDER' and x.minutes >= 10 then 'rider'
                    when x.status = 'RIDER_ASSIGNED' and x.minutes >= 45 then 'pickup'
                    when x.status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') and x.trip_minutes >= 90 then 'trip'
                    when x.status = 'PICKUP_AWAITING_HANDOVER' and x.minutes >= 2880 then 'collect' end as what
                  from (select o.id, o.order_number, o.vendor_id, o.vendor_name, o.status, o.total_kobo, o.delivery_by, o.area_id, a.rider_id,
                               floor(extract(epoch from now() - h.at) / 60)::int as minutes, floor(extract(epoch from now() - coalesce(a.picked_up_at, h.at)) / 60)::int as trip_minutes
                          from public.orders o
                          join lateral (select max(x.created_at) as at from public.order_status_history x where x.order_id = o.id and x.to_status = o.status) h on true
                          left join public.delivery_assignments a on a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route')
                         where o.status in ('PAID', 'ACCEPTED', 'PREPARING', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', 'PICKUP_AWAITING_HANDOVER')
                           and o.created_at > now() - interval '60 days') x) l
          join public.vendors v on v.id = l.vendor_id left join public.areas ar on ar.id = l.area_id left join public.rider_profiles rp on rp.user_id = l.rider_id
         where l.what is not null order by rank, l.minutes desc limit 30) s), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
        select o.id, o.order_number, o.vendor_name, o.status, o.payment_timing, o.fulfilment, o.total_kobo, o.created_at, ar.name as area
          from public.orders o left join public.areas ar on ar.id = o.area_id order by o.created_at desc limit 8) r), '[]'::jsonb));
end $$;

-- ----------------------------------------------------------------------------------------------------- shops and riders
create function public.admin_shops(p_q text default null, p_status text default null, p_limit integer default 25, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_pat text; v_since timestamptz := now() - interval '30 days';
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  if p_status is not null and p_status not in ('approved', 'pending', 'suspended') then raise exception 'invalid status' using errcode = '22023'; end if;
  v_pat := case when p_q is null or btrim(p_q) = '' then null else '%' || app_private.like_escape(left(lower(btrim(p_q)), 60)) || '%' end;
  return jsonb_build_object(
    'counts', (select jsonb_build_object('all', count(*), 'approved', count(*) filter (where status = 'approved'), 'pending', count(*) filter (where status = 'pending'), 'suspended', count(*) filter (where status = 'suspended')) from public.vendors),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.pending desc, r.sales_kobo desc, r.name) from (
      select v.id, v.name, v.slug, v.status, v.status = 'pending' as pending, v.delivery_by, v.temporarily_closed, a.name as area, v.contact_phone as phone, p.display_name as owner_name,
             (select count(*) from public.products i where i.vendor_id = v.id and i.status = 'active') as items,
             coalesce(s.orders, 0) as orders, coalesce(s.sales_kobo, 0) as sales_kobo, v.rating_count, case when v.rating_count > 0 then round(v.rating_sum::numeric / v.rating_count, 1) end as rating,
             v.commission_bps, app_private.vendor_is_open(v.id) as open_now
        from public.vendors v left join public.areas a on a.id = v.area_id left join public.profiles p on p.id = v.owner_id
        left join lateral (select count(*) as orders, sum(o.total_kobo) as sales_kobo from public.orders o where o.vendor_id = v.id and o.created_at >= v_since and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')) s on true
       where (p_status is null or v.status = p_status)
         and (v_pat is null or lower(v.name) like v_pat escape '\' or lower(coalesce(p.display_name, '')) like v_pat escape '\' or lower(coalesce(a.name, '')) like v_pat escape '\' or v.contact_phone like v_pat escape '\')
       order by v.status = 'pending' desc, coalesce(s.sales_kobo, 0) desc, v.name
       limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

create function public.admin_shop(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_money boolean; v_since timestamptz := now() - interval '30 days';
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  v_money := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
  select * into v from public.vendors where id = p_vendor;
  if not found then return null; end if;
  return jsonb_build_object('id', v.id, 'name', v.name, 'slug', v.slug, 'status', v.status, 'description', v.description, 'phone', v.contact_phone, 'place', v.pickup_location_text,
    'area', (select a.name from public.areas a where a.id = v.area_id), 'has_pin', v.lat is not null, 'delivery_by', v.delivery_by, 'delivery_fee_kobo', v.delivery_fee_kobo, 'max_delivery_km', v.max_delivery_km,
    'free_delivery_over_kobo', v.free_delivery_over_kobo, 'prep_minutes', v.prep_minutes, 'temporarily_closed', v.temporarily_closed, 'open_now', app_private.vendor_is_open(v.id),
    'commission_bps', v.commission_bps, 'usual_commission_bps', app_private.setting_int('vendor_commission_bps', 500), 'created_at', v.created_at, 'approved_at', v.approved_at,
    'rating_count', v.rating_count, 'rating', case when v.rating_count > 0 then round(v.rating_sum::numeric / v.rating_count, 1) end,
    'owner', (select jsonb_build_object('id', u.id, 'name', p.display_name, 'email', u.email, 'last_seen', u.last_sign_in_at) from auth.users u left join public.profiles p on p.id = u.id where u.id = v.owner_id),
    'categories', coalesce((select jsonb_agg(c.name order by c.sort_order, c.name) from public.vendor_categories vc join public.categories c on c.id = vc.category_id where vc.vendor_id = v.id), '[]'::jsonb),
    'items', (select count(*) from public.products i where i.vendor_id = v.id and i.status = 'active'),
    'followers', (select count(*) from public.shop_follows f where f.vendor_id = v.id),
    'riders', (select count(*) from public.vendor_riders r where r.vendor_id = v.id and r.claimed_at is not null and r.revoked_at is null),
    'orders_30', (select count(*) from public.orders o where o.vendor_id = v.id and o.created_at >= v_since and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')),
    'sales_30_kobo', (select coalesce(sum(o.total_kobo), 0) from public.orders o where o.vendor_id = v.id and o.created_at >= v_since and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')),
    'declined_30', (select count(*) from public.orders o where o.vendor_id = v.id and o.created_at >= v_since and o.status = 'CANCELLED' and app_private.stopped_by(o.id) = 'shop'),
    'pay', case when v_money then jsonb_build_object('balance_kobo', app_private.shop_balance(v.id),
        'paid_kobo', (select coalesce(sum(p.amount_kobo), 0) from public.shop_payments p where p.vendor_id = v.id),
        'bank', (select jsonb_build_object('bank_name', b.bank_name, 'last4', b.account_last4, 'name', b.account_name, 'own_account', b.paystack_subaccount_code is not null) from public.vendor_bank_accounts b where b.vendor_id = v.id)) end,
    'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select o.id, o.order_number, o.status, o.payment_timing, o.total_kobo, o.created_at from public.orders o where o.vendor_id = v.id order by o.created_at desc limit 6) r), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(to_jsonb(c) order by c.at desc) from (
        select e.action, e.details ->> 'reason' as reason, e.details ->> 'status' as status, e.occurred_at as at, p.display_name as by_name
          from public.audit_events e left join public.profiles p on p.id = e.actor_id where e.entity_type = 'vendor' and e.entity_id = v.id::text and e.action in ('vendor.status_changed', 'vendor.commission_set', 'vendor.bank_unlocked')
         order by e.occurred_at desc limit 6) c), '[]'::jsonb));
end $$;

create function public.admin_riders(p_show text default 'all', p_q text default null, p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_money boolean; v_q text := nullif(lower(btrim(coalesce(p_q, ''))), ''); v_digits text; v_size int := 50; v_off int := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * 50;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  v_money := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
  v_digits := regexp_replace(regexp_replace(coalesce(v_q, ''), '\D', '', 'g'), '^0', '');
  return (with r as materialized (
      select p.user_id as id, p.full_name as name, p.contact_phone as phone, p.status, p.vehicle_type, p.plate, p.in_pool, a.name as area, p.created_at,
             (select v.name from public.vendor_riders vr join public.vendors v on v.id = vr.vendor_id where vr.rider_user_id = p.user_id and vr.claimed_at is not null and vr.revoked_at is null limit 1) as shop,
             exists (select 1 from public.rider_shifts s where s.rider_id = p.user_id and s.ended_at is null) as working
        from public.rider_profiles p left join public.areas a on a.id = p.area_id),
    found as (select r.* from r
       where (v_q is null or position(v_q in lower(r.name)) > 0 or position(v_q in lower(coalesce(r.shop, ''))) > 0
              or (char_length(v_digits) > 3 and position(v_digits in regexp_replace(coalesce(r.phone, ''), '\D', '', 'g')) > 0))
         and case p_show when 'working' then r.working when 'creed' then r.in_pool and r.status = 'approved' when 'shop' then not r.in_pool and r.status = 'approved'
                         when 'stopped' then r.status = 'suspended' else true end),
    shown as (select f.* from found f order by (f.status <> 'approved'), f.working desc, f.name, f.id offset v_off limit v_size)
    select jsonb_build_object(
      'counts', (select jsonb_build_object('all', count(*), 'working', count(*) filter (where r.working), 'creed', count(*) filter (where r.in_pool and r.status = 'approved'),
                          'shop', count(*) filter (where not r.in_pool and r.status = 'approved'), 'stopped', count(*) filter (where r.status = 'suspended')) from r),
      'more', (select count(*) from found) > v_off + v_size,
      'rows', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object(
                  'carrying', (select count(*) from public.delivery_assignments d where d.rider_id = s.id and d.status in ('accepted', 'picked_up', 'en_route')),
                  'deliveries', (select count(*) from public.delivery_assignments d where d.rider_id = s.id and d.status = 'completed'),
                  'balance_kobo', case when v_money then app_private.rider_balance(s.id) end)
                order by (s.status <> 'approved'), s.working desc, s.name, s.id) from shown s), '[]'::jsonb)));
end $$;

create function public.admin_rider(p_rider uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare r public.rider_profiles%rowtype; v_money boolean;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  v_money := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
  select * into r from public.rider_profiles where user_id = p_rider;
  if not found then return null; end if;
  return jsonb_build_object('id', r.user_id, 'name', r.full_name, 'phone', r.contact_phone, 'status', r.status, 'vehicle_type', r.vehicle_type, 'plate', r.plate, 'in_pool', r.in_pool,
    'area', (select a.name from public.areas a where a.id = r.area_id), 'email', (select u.email from auth.users u where u.id = r.user_id), 'created_at', r.created_at,
    'shop', (select jsonb_build_object('id', v.id, 'name', v.name) from public.vendor_riders vr join public.vendors v on v.id = vr.vendor_id where vr.rider_user_id = r.user_id and vr.claimed_at is not null and vr.revoked_at is null limit 1),
    'working_since', (select s.started_at from public.rider_shifts s where s.rider_id = r.user_id and s.ended_at is null order by s.started_at desc limit 1),
    'deliveries', (select count(*) from public.delivery_assignments d where d.rider_id = r.user_id and d.status = 'completed'),
    'given_back', (select count(*) from public.delivery_assignments d where d.rider_id = r.user_id and d.status = 'released'),
    'pay', case when v_money then jsonb_build_object('balance_kobo', app_private.rider_balance(r.user_id),
        'paid_kobo', (select coalesce(sum(p.amount_kobo), 0) from public.rider_payments p where p.rider_id = r.user_id),
        'bank', (select jsonb_build_object('bank_name', b.bank_name, 'last4', b.account_last4, 'name', b.account_name) from public.rider_bank_accounts b where b.rider_id = r.user_id)) end,
    'trips', coalesce((select jsonb_agg(to_jsonb(t) order by t.at desc) from (
        select o.id as order_id, o.order_number, o.vendor_name, ar.name as area, d.status, d.release_reason, coalesce(d.completed_at, d.released_at, d.accepted_at) as at,
               (select sum(e.amount_kobo) from public.rider_earnings e where e.assignment_id = d.id) as earned_kobo
          from public.delivery_assignments d join public.orders o on o.id = d.order_id left join public.areas ar on ar.id = o.area_id
         where d.rider_id = r.user_id order by d.accepted_at desc limit 10) t), '[]'::jsonb),
    'changes', coalesce((select jsonb_agg(to_jsonb(c) order by c.at desc) from (
        select e.action, e.details ->> 'reason' as reason, e.details ->> 'status' as status, e.occurred_at as at, p.display_name as by_name
          from public.audit_events e left join public.profiles p on p.id = e.actor_id where e.entity_type = 'rider' and e.entity_id = r.user_id::text and e.action in ('rider.status_changed', 'rider.pool_changed', 'rider.pay_adjusted')
         order by e.occurred_at desc limit 6) c), '[]'::jsonb));
end $$;

-- Everybody who asked to sell or to ride, in one answer.
create function public.admin_applications(p_status text default 'pending') returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  if p_status is null or p_status not in ('pending', 'approved', 'rejected') then raise exception 'invalid status' using errcode = '22023'; end if;
  return jsonb_build_object(
    'shops', coalesce((select jsonb_agg(to_jsonb(x) order by x.order_by) from (
      select a.id, a.business_name as name, a.description, a.contact_phone as phone, a.pickup_location_text as place, ar.name as area, a.delivery_by, a.other_category, a.vendor_id, v.slug,
             a.applicant_id, p.display_name as person, u.email, a.created_at, a.status, a.decided_at, a.decision_reason, d.display_name as decided_by,
             case when p_status = 'pending' then extract(epoch from a.created_at) else -extract(epoch from coalesce(a.decided_at, a.created_at)) end as order_by,
             (select jsonb_agg(c.name order by c.id <> a.category_id, c.name) from public.categories c where c.id = a.category_id or c.id = any (a.extra_category_ids)) as categories,
             (select count(*) from public.products i where i.vendor_id = a.vendor_id and i.status = 'active') as items,
             exists (select 1 from public.vendor_bank_accounts b where b.vendor_id = a.vendor_id) as has_bank
        from public.vendor_applications a left join public.areas ar on ar.id = a.area_id left join public.vendors v on v.id = a.vendor_id
        left join public.profiles p on p.id = a.applicant_id left join auth.users u on u.id = a.applicant_id left join public.profiles d on d.id = a.decided_by
       where a.status = p_status order by order_by limit 100) x), '[]'::jsonb),
    'riders', coalesce((select jsonb_agg(to_jsonb(x) order by x.order_by) from (
      select a.id, a.full_name as name, a.contact_phone as phone, a.vehicle_type, a.plate, a.vehicle_note as note, ar.name as area, a.applicant_id, u.email, a.created_at, a.status, a.decided_at, a.decision_reason,
             d.display_name as decided_by, case when p_status = 'pending' then extract(epoch from a.created_at) else -extract(epoch from coalesce(a.decided_at, a.created_at)) end as order_by
        from public.rider_applications a left join public.areas ar on ar.id = a.area_id left join auth.users u on u.id = a.applicant_id left join public.profiles d on d.id = a.decided_by
       where a.status = p_status order by order_by limit 100) x), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------------------------------------------- one order, whole
create function public.admin_order(p_order uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]); o public.orders%rowtype; v_money boolean;
begin
  v_money := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
  select * into o from public.orders where id = p_order;
  if not found then return null; end if;
  perform app_private.audit_write(v_actor, 'order.viewed_by_staff', 'order', p_order::text, '{}'::jsonb);
  return jsonb_build_object(
    'area', (select a.name from public.areas a where a.id = o.area_id),
    'customer', (select jsonb_build_object('id', p.id, 'name', coalesce(d.full_name, p.display_name), 'email', u.email, 'phone_cipher', d.phone_cipher,
                   'orders', (select count(*) from public.orders x where x.customer_id = p.id and x.status in ('COMPLETED', 'PARTIALLY_REFUNDED')))
                   from public.profiles p left join public.profile_details d on d.user_id = p.id left join auth.users u on u.id = p.id where p.id = o.customer_id),
    'shop', (select jsonb_build_object('id', v.id, 'name', v.name, 'slug', v.slug, 'phone', v.contact_phone, 'place', v.pickup_location_text, 'open_now', app_private.vendor_is_open(v.id)) from public.vendors v where v.id = o.vendor_id),
    'trips', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'rider_id', d.rider_id, 'rider', r.full_name, 'phone', r.contact_phone, 'status', d.status, 'accepted_at', d.accepted_at, 'picked_up_at', d.picked_up_at,
                   'arrived_at', d.arrival_detected_at, 'completed_at', d.completed_at, 'released_at', d.released_at, 'why', d.release_reason,
                   'earned_kobo', (select sum(e.amount_kobo) from public.rider_earnings e where e.assignment_id = d.id)) order by d.assignment_no desc)
                   from public.delivery_assignments d left join public.rider_profiles r on r.user_id = d.rider_id where d.order_id = o.id), '[]'::jsonb),
    'signed', (select jsonb_build_object('by', e.recipient_name, 'at', e.completed_at, 'method', e.capture_method) from public.handover_evidence e where e.order_id = o.id and e.evidence_kind in ('delivery', 'pickup') order by e.completed_at desc limit 1),
    'money', case when v_money then jsonb_build_object('received_kobo', app_private.order_received(o.id), 'left_kobo', greatest(app_private.order_received(o.id) - app_private.refund_active_total(o.id), 0),
                   'commission_kobo', o.commission_kobo, 'shop_gets_kobo', o.vendor_due_kobo, 'rider_gets_kobo', case when o.delivery_by = 'creed' and o.fulfilment = 'delivery' then o.rider_pay_kobo end,
                   'delivery_cost_kobo', o.delivery_cost_kobo) end,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'back_kobo', app_private.refund_item_amount(i.id, 1),
                   'left', greatest(i.quantity - coalesce((select sum(ri.quantity) from public.refund_items ri join public.refunds r on r.id = ri.refund_id where ri.order_item_id = i.id and r.status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required')), 0), 0))), '[]'::jsonb)
                from public.order_items i where i.order_id = o.id),
    'payments', case when v_money then coalesce((select jsonb_agg(jsonb_build_object('reference', t.reference, 'amount_kobo', t.amount_kobo, 'status', t.status, 'at', coalesce(t.succeeded_at, t.created_at)) order by t.created_at desc)
                   from public.payment_transactions t where t.order_id = o.id), '[]'::jsonb) end,
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'amount_kobo', r.amount_kobo, 'status', r.status, 'source', r.source, 'carried_by', r.carried_by, 'reason', r.reason, 'detail', r.outcome_detail,
                   'at', coalesce(r.outcome_at, r.executed_at, r.created_at), 'by_name', (select p.display_name from public.profiles p where p.id = r.executed_by)) order by r.created_at desc)
                   from public.refunds r where r.order_id = o.id), '[]'::jsonb),
    'cases', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'case_no', c.case_no, 'type', c.case_type, 'status', c.status, 'at', c.created_at) order by c.created_at desc) from public.support_cases c where c.order_id = o.id), '[]'::jsonb),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'status', r.status, 'reason', r.reason, 'at', r.created_at) order by r.created_at desc) from public.return_requests r where r.order_id = o.id), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------------------------------------ people, pay, places, items
create or replace function public.admin_user_detail(p_user uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v jsonb;
begin
  select jsonb_build_object('id', u.id, 'email', u.email, 'display_name', pr.display_name, 'full_name', d.full_name, 'phone_cipher', d.phone_cipher, 'created_at', u.created_at,
           'last_sign_in_at', u.last_sign_in_at, 'email_confirmed', u.email_confirmed_at is not null,
           'suspended', app_private.account_locked(u.id) or (u.banned_until is not null and u.banned_until > now()),
           'lock', (select jsonb_build_object('reason', l.reason, 'at', l.locked_at, 'until', l.until, 'by_guard', l.locked_by is null) from app_private.account_locks l where l.user_id = u.id and (l.until is null or l.until > now())),
           'devices', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'first_at', k.first_at, 'last_at', k.last_at) order by k.last_at desc)
                                  from (select x.name, x.first_at, x.last_at from app_private.known_devices x where x.user_id = u.id order by x.last_at desc limit 6) k), '[]'::jsonb),
           'other_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'email', k.email, 'locked', app_private.account_locked(k.id)) order by k.created_at)
                                  from (select x.id, x.email, x.created_at, (select p.display_name from public.profiles p where p.id = x.id) as name from auth.users x where x.id in (select app_private.other_selves(u.id)) order by x.created_at limit 10) k), '[]'::jsonb),
           'has_authenticator', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
           'roles', coalesce((select jsonb_agg(ra.role::text order by ra.role::text) from public.role_assignments ra where ra.user_id = u.id and ra.status = 'active'), '[]'::jsonb),
           'orders_as_customer', (select count(*) from public.orders o where o.customer_id = u.id and o.status not in ('PENDING_PAYMENT', 'CANCELLED')),
           'spent_kobo', (select coalesce(sum(o.total_kobo), 0) from public.orders o where o.customer_id = u.id and o.status in ('COMPLETED', 'PARTIALLY_REFUNDED')),
           'recent', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (select o.id, o.order_number, o.vendor_name, o.status, o.payment_timing, o.total_kobo, o.created_at from public.orders o where o.customer_id = u.id order by o.created_at desc limit 5) r), '[]'::jsonb),
           'credit_kobo', (select coalesce(sum(c.amount_kobo), 0) from public.credit_entries c where c.user_id = u.id),
           'credits', coalesce((select jsonb_agg(to_jsonb(c) order by c.created_at desc) from (select c.amount_kobo, c.reason, c.note, c.created_at from public.credit_entries c where c.user_id = u.id order by c.created_at desc limit 6) c), '[]'::jsonb),
           'vendor', (select jsonb_build_object('id', ve.id, 'name', ve.name, 'status', ve.status) from public.vendor_staff vs join public.vendors ve on ve.id = vs.vendor_id where vs.user_id = u.id limit 1),
           'rider_status', (select rp.status from public.rider_profiles rp where rp.user_id = u.id))
    into v from auth.users u left join public.profiles pr on pr.id = u.id left join public.profile_details d on d.user_id = u.id where u.id = p_user;
  if v is null then raise exception 'unknown account' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'admin.user_viewed', 'user', p_user::text, '{}'::jsonb);
  return v;
end $$;

create function public.admin_staff() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.name, x.email), '[]'::jsonb) from (
    select u.id, p.display_name as name, u.email, u.last_sign_in_at, u.id = (select auth.uid()) as me,
           exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified') as has_authenticator,
           jsonb_agg(r.role::text order by r.role::text) as roles
      from public.role_assignments r join auth.users u on u.id = r.user_id left join public.profiles p on p.id = u.id
     where r.status = 'active' and r.role in ('platform_admin', 'support_agent', 'finance_admin') group by u.id, p.display_name, u.email, u.last_sign_in_at) x);
end $$;

create function public.admin_payments_made(p_kind text, p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  if p_kind = 'shop' then
    return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]'::jsonb) from (
      select s.id, v.name, s.amount_kobo, s.note, s.created_at as at, p.display_name as by_name from public.shop_payments s join public.vendors v on v.id = s.vendor_id left join public.profiles p on p.id = s.paid_by
       where s.kind = 'transfer' order by s.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x);
  elsif p_kind = 'rider' then
    return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]'::jsonb) from (
      select s.id, r.full_name as name, s.amount_kobo, s.note, s.created_at as at, p.display_name as by_name from public.rider_payments s join public.rider_profiles r on r.user_id = s.rider_id left join public.profiles p on p.id = s.paid_by
       order by s.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x);
  end if;
  raise exception 'invalid_choice' using errcode = '22023';
end $$;

create function public.admin_credits(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc), '[]'::jsonb) from (
    select c.id, c.user_id, coalesce(p.display_name, u.email) as name, c.amount_kobo, c.note, c.created_at as at, b.display_name as by_name
      from public.credit_entries c left join public.profiles p on p.id = c.user_id left join auth.users u on u.id = c.user_id left join public.profiles b on b.id = c.created_by
     where c.created_by is not null order by c.created_at desc limit least(greatest(coalesce(p_limit, 30), 1), 200)) x);
end $$;

create function public.admin_spots() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.area nulls last, x.sort_order, x.label), '[]'::jsonb) from (
    select s.id, s.label, s.instructions, s.is_active as active, s.sort_order, s.area_id, a.name as area, s.lat, s.lng, s.geofence_radius_m as radius_m, not s.is_synthetic as measured
      from public.approved_delivery_points s left join public.areas a on a.id = s.area_id limit 2000) x);
end $$;

-- A whole list of pickup spots in one area. A place whose name is known there moves, the others are new. Lines that cannot be
-- right are named by their number: unreadable, a name for the second time, or further from the area than a customer's pin may be.
create function public.spots_import(p_area uuid, p_rows jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_area public.areas%rowtype; r jsonb; n int := 0; v_added int := 0; v_moved int := 0; v_sort int; v_seen text[] := '{}';
        v_bad jsonb := '[]'::jsonb; v_twice jsonb := '[]'::jsonb; v_far jsonb := '[]'::jsonb; v_name text; v_how text; v_lat double precision; v_lng double precision;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 300 then raise exception 'invalid_list' using errcode = '22023'; end if;
  select * into v_area from public.areas where id = p_area;
  if v_area.id is null then raise exception 'unknown area' using errcode = 'P0002'; end if;
  select coalesce(max(s.sort_order), 0) into v_sort from public.approved_delivery_points s where s.area_id = p_area;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    v_name := btrim(coalesce(r ->> 'name', '')); v_how := nullif(btrim(coalesce(r ->> 'how', '')), '');
    begin
      v_lat := (r ->> 'lat')::double precision; v_lng := (r ->> 'lng')::double precision;
    exception when others then v_lat := null; v_lng := null;
    end;
    if char_length(v_name) not between 3 and 80 or char_length(coalesce(v_how, '')) > 200 or v_lat is null or v_lng is null
       or v_lat not between 4 and 14 or v_lng not between 2.5 and 15 then v_bad := v_bad || to_jsonb(n); continue; end if;
    if lower(v_name) = any (v_seen) then v_twice := v_twice || to_jsonb(n); continue; end if;
    if app_private.haversine_m(v_lat, v_lng, v_area.lat, v_area.lng) > 8000 then v_far := v_far || to_jsonb(n); continue; end if;
    v_seen := v_seen || lower(v_name);
    update public.approved_delivery_points set lat = v_lat, lng = v_lng, instructions = coalesce(v_how, instructions), is_active = true, is_synthetic = false,
      geofence_radius_m = coalesce(geofence_radius_m, 60) where area_id = p_area and lower(label) = lower(v_name);
    if found then v_moved := v_moved + 1;
    else
      insert into public.approved_delivery_points (label, instructions, is_active, sort_order, area_id, lat, lng, geofence_radius_m, is_synthetic)
      values (v_name, v_how, true, v_sort + n, p_area, v_lat, v_lng, 60, false);
      v_added := v_added + 1;
    end if;
  end loop;
  perform app_private.audit_write(v_actor, 'delivery_point.imported', 'area', p_area::text, jsonb_build_object('added', v_added, 'moved', v_moved));
  return jsonb_build_object('added', v_added, 'moved', v_moved, 'skipped', v_bad, 'twice', v_twice, 'far', v_far);
end $$;
grant execute on function public.spots_import(uuid, jsonb) to authenticated;

create or replace function public.admin_list_products(p_q text default null, p_status text default null, p_limit integer default 25, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_pat text;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
  if p_status is not null and p_status not in ('active', 'archived', 'hidden') then raise exception 'invalid status' using errcode = '22023'; end if;
  v_pat := case when p_q is null or btrim(p_q) = '' then null else '%' || app_private.like_escape(left(lower(btrim(p_q)), 60)) || '%' end;
  return jsonb_build_object(
    'total', (select count(*) from public.products p join public.vendors v on v.id = p.vendor_id
               where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like v_pat escape '\' or lower(v.name) like v_pat escape '\')),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
        select p.id, p.name, p.price_kobo, p.status, p.is_available, p.stock_quantity, p.created_at, p.vendor_id, v.name as vendor_name, v.status as vendor_status, c.slug as category,
               app_private.photo_version(p.id) as photo
        from public.products p join public.vendors v on v.id = p.vendor_id left join public.categories c on c.id = p.category_id
        where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like v_pat escape '\' or lower(v.name) like v_pat escape '\')
        order by p.created_at desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

grant execute on function
  public.staff_refund(uuid, jsonb, bigint, text, text, text, text, uuid), public.staff_cancel_order(uuid, text), public.staff_finish_order(uuid, text),
  public.admin_today(), public.admin_shops(text, text, integer, integer), public.admin_shop(uuid), public.admin_riders(text, text, integer), public.admin_rider(uuid), public.admin_applications(text),
  public.admin_order(uuid), public.admin_staff(), public.admin_payments_made(text, integer), public.admin_credits(integer), public.admin_spots()
  to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------------
-- The first page of the administration also counts new messages from the contact page and open questions about data.
-- ---------------------------------------------------------------------------------------------------------------------------
do $$
declare v text := pg_get_functiondef('public.admin_overview()'::regprocedure); w text;
begin
  w := replace(v, $q$'rider_issues_open', (select count(*) from public.rider_issues where status = 'open'),$q$,
                  $q$'rider_issues_open', (select count(*) from public.rider_issues where status = 'open'),
      'messages_new', (select count(*) from public.contact_messages where status = 'new'),$q$);
  w := replace(w, $q$'rider_applications_pending', (select count(*) from public.rider_applications where status = 'pending'),$q$,
                  $q$'rider_applications_pending', (select count(*) from public.rider_applications where status = 'pending'),
      'data_requests_open', (select count(*) from public.data_requests where status in ('open', 'in_progress')),$q$);
  if position('messages_new' in w) = 0 or position('data_requests_open' in w) = 0 then raise exception 'admin_overview has changed'; end if;
  execute w;
end $$;
