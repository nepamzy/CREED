-- The trip starts only after the delivery fee: the rider (or the shop that delivers itself) calls the customer, sees the tick,
-- and only then learns the place and can set off.
create function app_private.fee_owed(p_order uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select o.payment_timing = 'on_delivery' and o.fulfilment = 'delivery' and app_private.money_in(o.id) < app_private.fee_part(o.id)
    from public.orders o where o.id = p_order), false)
$$;
revoke all on function app_private.fee_owed(uuid) from public;

CREATE OR REPLACE FUNCTION public.rider_start_route(p_assignment uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_rider uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment for update;
  if not found or v_a.rider_id <> v_rider then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_a.status <> 'picked_up' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  -- the trip waits for the delivery fee
  if app_private.fee_owed(v_a.order_id) then raise exception 'fee_not_paid' using errcode = '22023'; end if;
  update public.delivery_assignments set status = 'en_route', en_route_at = now() where id = p_assignment;
  perform app_private.step_order(v_a.order_id, 'PICKED_UP_BY_RIDER', 'EN_ROUTE', v_rider, 'rider_en_route');
end $function$;

CREATE OR REPLACE FUNCTION public.my_assignments()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app_private.require_rider();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'assignment_id', d.id, 'order_id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name, 'pickup', o.pickup_location_snapshot,
            'pickup_area', a.name, 'pickup_lat', v.lat, 'pickup_lng', v.lng, 'shop_phone', case when d.status = 'accepted' then v.contact_phone end,
            'deliver_to', o.delivery_point_label, 'status', d.status, 'order_status', o.status,
            'slot', d.slot, 'sequence', d.seq, 'arrival_detected_at', d.arrival_detected_at, 'distance_m', o.distance_m,
            'pay_kobo', case when o.delivery_by = 'creed' then o.rider_pay_kobo end, 'delivery_by', o.delivery_by,
            'pieces', (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = o.id), 'pay_on_delivery', o.payment_timing = 'on_delivery',
            'receiver_name', t.receiver_name, 'fee_due', d.status <> 'accepted' and app_private.fee_owed(o.id))
            -- where to take it is told only once the delivery fee is in
            || case when app_private.fee_owed(o.id)
                 then jsonb_build_object('street', null, 'landmark', null, 'spot', null, 'instructions', null, 'dest_lat', null, 'dest_lng', null, 'dest_kind', null)
                 else jsonb_build_object('street', t.street, 'landmark', t.landmark, 'spot', t.spot, 'instructions', t.instructions,
                   'dest_lat', t.lat, 'dest_lng', t.lng, 'dest_kind', t.kind) end order by d.seq), '[]'::jsonb)
          from (select x.*, row_number() over (order by x.accepted_at) as seq from public.delivery_assignments x
                 where x.rider_id = v_actor and x.status in ('accepted', 'picked_up', 'en_route')) d
          join public.orders o on o.id = d.order_id join public.vendors v on v.id = o.vendor_id left join public.areas a on a.id = v.area_id
          left join public.order_destinations t on t.order_id = o.id);
end $function$;

CREATE OR REPLACE FUNCTION public.rider_job_map(p_assignment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype; v_o public.orders%rowtype;
        v_r public.rider_location_current%rowtype; v_c public.customer_location_current%rowtype;
        v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int; v_before boolean; t public.order_destinations%rowtype; sp record;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment and rider_id = v_actor and status in ('accepted', 'picked_up', 'en_route');
  if not found then return jsonb_build_object('active', false); end if;
  v_before := v_a.status = 'accepted';
  select * into v_o from public.orders where id = v_a.order_id;
  select * into v_r from public.rider_location_current where rider_id = v_actor;
  select * into v_c from public.customer_location_current where order_id = v_a.order_id;
  select * into t from public.order_destinations where order_id = v_a.order_id;
  select * into sp from app_private.shop_point(v_o.vendor_id);
  -- no place of the customer before the delivery fee is in
  if app_private.fee_owed(v_a.order_id) then t := null; v_c := null; end if;
  return jsonb_build_object('active', true, 'stage', case when v_before then 'to_shop' else 'to_customer' end, 'shop_name', v_o.vendor_name,
    'shop', case when v_before then jsonb_build_object('lat', sp.lat, 'lng', sp.lng,
        'approximate', (select v.lat is null from public.vendors v where v.id = v_o.vendor_id)) end,
    'destination', case when not v_before and t.lat is not null then jsonb_build_object('label', v_o.delivery_point_label, 'lat', t.lat, 'lng', t.lng,
        'approximate', coalesce(t.kind, 'area') = 'area') end,
    'rider', case when v_r.rider_id is not null then jsonb_build_object('lat', v_r.lat, 'lng', v_r.lng,
        'age_seconds', round(extract(epoch from (now() - v_r.observed_at)))) end,
    'customer', case when not v_before and v_c.order_id is not null then jsonb_build_object('lat', v_c.lat, 'lng', v_c.lng, 'accuracy_m', v_c.accuracy_m,
        'age_seconds', round(extract(epoch from (now() - v_c.observed_at))), 'stale', extract(epoch from (now() - v_c.observed_at)) > v_stale) end);
end $function$;

CREATE OR REPLACE FUNCTION public.order_destination(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; d public.order_destinations%rowtype; v_phone boolean; v_shop boolean; v_hide boolean; v_cipher text; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order;
  if not found then return null; end if;
  select * into d from public.order_destinations where order_id = p_order;
  if not found then return null; end if;
  v_phone := o.customer_id = v_actor
    or exists (select 1 from public.delivery_assignments a where a.order_id = p_order and a.rider_id = v_actor and a.status in ('accepted', 'picked_up', 'en_route'))
    or (o.delivery_by = 'shop' and exists (select 1 from public.vendor_staff vs where vs.vendor_id = o.vendor_id and vs.user_id = v_actor)
        and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'COMPLETED', 'REFUNDED'));
  if not v_phone and not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then return null; end if;
  v_shop := o.customer_id <> v_actor and exists (select 1 from public.vendor_staff vs where vs.vendor_id = o.vendor_id and vs.user_id = v_actor);
  -- whoever brings it from the shop learns the place once the delivery fee is in
  v_hide := v_shop and app_private.fee_owed(p_order) and not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]);
  -- a shop on its way with the parcel has to be able to call the customer, as a rider can
  v_cipher := case when v_phone then d.receiver_phone_cipher end;
  v_name := d.receiver_name;
  if v_shop and v_phone and v_cipher is null and o.delivery_by = 'shop' and o.status = 'PICKUP_AWAITING_HANDOVER' then
    select x.phone_cipher, coalesce(d.receiver_name, x.full_name, p.display_name) into v_cipher, v_name
      from public.profiles p left join public.profile_details x on x.user_id = p.id where p.id = o.customer_id;
  end if;
  return jsonb_build_object('area', d.area, 'zone', d.zone, 'note', o.rider_note, 'receiver_name', v_name, 'receiver_phone_cipher', v_cipher,
    'fee_due', app_private.fee_owed(p_order))
    || case when v_hide then jsonb_build_object('street', null, 'landmark', null, 'spot', null, 'instructions', null, 'lat', null, 'lng', null, 'kind', null)
       else jsonb_build_object('street', d.street, 'landmark', d.landmark, 'spot', d.spot, 'instructions', d.instructions, 'lat', d.lat, 'lng', d.lng, 'kind', d.kind) end;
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

CREATE OR REPLACE FUNCTION app_private.money_notice()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.orders%rowtype; v_all boolean; v_title text; v_body text; v_key text;
begin
  select * into o from public.orders where id = new.order_id;
  if o.id is null or o.payment_timing <> 'on_delivery' or o.status = 'CANCELLED' then return new; end if;
  v_all := app_private.money_in(o.id) >= o.total_kobo;
  v_title := case when v_all then 'Paid in full' else 'Delivery fee paid' end;
  v_body := o.order_number || case when v_all then ': the money is in. You can hand it over.' else ': the delivery fee is in. Set off now. The goods are paid at the door.' end;
  v_key := 'money:' || new.id::text;
  perform app_private.notify(d.rider_id, 'order', v_title, v_body, '/rider', v_key || ':rider', false)
    from public.delivery_assignments d where d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route');
  perform app_private.notify_vendor_members(o.vendor_id, v_title, v_body, '/vendor/orders', v_key);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values (left('money:' || new.id::text, 120), left(sqlerrm, 300));
  return new;
end $function$;
