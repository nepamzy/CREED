-- One payment, at the end. Whoever brings an order calls the customer before going, and the parcel is photographed.
-- A shop with a physical shop that Creed has been to may still take money first; nothing changes there.

-- ---------------------------------------------------------------- one payment, at the door
create or replace function app_private.door_ok(p_vendor uuid, p_total bigint) returns boolean
language sql stable security definer set search_path to '' as $$
  select app_private.setting_on('pay_on_delivery_enabled')
$$;

create or replace function app_private.door_charge(p_total bigint, p_fee bigint) returns bigint
language sql immutable set search_path to '' as $$ select app_private.paystack_charge(p_total) $$;

-- nothing has to be paid before the trip any more
create or replace function app_private.fee_owed(p_order uuid) returns boolean
language sql stable security definer set search_path to '' as $$ select false $$;

create or replace function app_private.due_now(p_order uuid) returns bigint language plpgsql stable security definer set search_path to '' as $$
declare o public.orders%rowtype; v_in bigint;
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
  -- a shop bringing it takes nothing until it has called and heard yes
  if o.fulfilment = 'delivery' and o.status = 'PICKUP_AWAITING_HANDOVER' and not app_private.was_called(p_order) then return 0; end if;
  if app_private.pay_at_door_window(o.status) then return o.total_kobo - v_in; end if;
  return 0;
end $$;

-- ---------------------------------------------------------------- the call before going
create table app_private.order_calls (
  order_id uuid primary key references public.orders (id) on delete cascade,
  confirmed_by uuid not null,
  at timestamptz not null default now()
);
alter table app_private.order_calls enable row level security;

-- Who has to make the call now: the rider who took the order and has not collected it, or the shop that is bringing it itself.
create function app_private.caller_of(p_actor uuid, p_order uuid) returns text
language sql stable security definer set search_path to '' as $$
  select case
    when exists (select 1 from public.delivery_assignments a where a.order_id = o.id and a.rider_id = p_actor and a.status = 'accepted') then 'rider'
    when o.delivery_by = 'shop' and o.status = 'PICKUP_AWAITING_HANDOVER'
         and exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = p_actor)
         and not exists (select 1 from public.delivery_assignments a where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route')) then 'shop'
    end
    from public.orders o where o.id = p_order and o.fulfilment = 'delivery'
$$;
revoke all on function app_private.caller_of(uuid, uuid) from public;

-- Has the customer said yes to the one who is bringing it?
create function app_private.was_called(p_order uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from app_private.order_calls c join public.orders o on o.id = c.order_id
     where c.order_id = p_order and (
       exists (select 1 from public.delivery_assignments a where a.order_id = o.id and a.rider_id = c.confirmed_by
                 and a.status in ('accepted', 'picked_up', 'en_route'))
       or (not exists (select 1 from public.delivery_assignments a where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route'))
           and exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = c.confirmed_by))))
$$;
revoke all on function app_private.was_called(uuid) from public;

create function public.delivery_steps(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.photo_may_see(v_actor, p_order) then return null; end if;
  return jsonb_build_object(
    'caller', app_private.caller_of(v_actor, p_order),
    'called', app_private.was_called(p_order),
    'packed', exists (select 1 from app_private.delivery_photos p where p.order_id = p_order and p.stage = 'packed'),
    'handover', exists (select 1 from app_private.delivery_photos p where p.order_id = p_order and p.stage = 'handover'));
end $$;
revoke all on function public.delivery_steps(uuid) from public, anon;
grant execute on function public.delivery_steps(uuid) to authenticated;

create function public.delivery_call_yes(p_order uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  if app_private.caller_of(v_actor, p_order) is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if app_private.was_called(p_order) then return; end if;
  insert into app_private.order_calls (order_id, confirmed_by) values (p_order, v_actor)
    on conflict (order_id) do update set confirmed_by = excluded.confirmed_by, at = now();
  select * into o from public.orders where id = p_order;
  perform app_private.notify(o.customer_id, 'order', 'Your order is coming', 'Stay where you said you would be for ' || o.order_number || '. You pay and sign when it reaches you.',
    '/orders/' || o.id, 'called:' || o.id::text || ':' || v_actor::text);
  perform app_private.audit_write(v_actor, 'order.customer_can_receive', 'order', p_order::text, '{}'::jsonb);
end $$;
revoke all on function public.delivery_call_yes(uuid) from public, anon;
grant execute on function public.delivery_call_yes(uuid) to authenticated;

-- The customer said no, or did not pick up: the order stops before the parcel goes anywhere.
create function public.delivery_call_no(p_order uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; a public.delivery_assignments%rowtype; v_who text; v_in bigint;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  v_who := app_private.caller_of(v_actor, p_order);
  if v_who is null then raise exception 'forbidden' using errcode = '42501'; end if;
  -- after a yes the delivery has started: what goes wrong then is reported, not cancelled
  if app_private.was_called(p_order) then raise exception 'already_called' using errcode = '22023'; end if;
  select * into o from public.orders where id = p_order;
  v_in := app_private.money_in(p_order);
  select * into a from public.delivery_assignments where order_id = p_order and status = 'accepted' for update;
  if found then
    update public.delivery_assignments set status = 'released', released_at = now(), release_reason = 'customer_not_ready' where id = a.id;
    update public.assignment_tokens set invalidated_at = now() where assignment_id = a.id and used_at is null and invalidated_at is null;
    if not exists (select 1 from public.delivery_assignments d where d.rider_id = a.rider_id and d.status in ('accepted', 'picked_up', 'en_route')) then
      delete from public.rider_location_current where rider_id = a.rider_id;
    end if;
  end if;
  perform app_private.step_order(p_order, o.status, 'CANCELLED', v_actor, 'customer_not_ready: The customer could not receive it');
  perform app_private.release_order_stock(p_order);
  perform app_private.notify_vendor_members(o.vendor_id, 'Order ' || o.order_number || ' was cancelled',
    case when v_who = 'rider' then 'The rider could not arrange a time with the customer. Keep the parcel.' else 'The customer could not receive it. Keep the parcel.' end,
    '/vendor/orders', 'notready:' || p_order::text);
  -- money already paid goes back by hand, so the team is told
  if v_in > 0 then
    insert into public.reconciliation_flags (order_id, reason, details)
      values (p_order, 'vendor_rejected_paid_order', jsonb_build_object('amount_kobo', v_in, 'note', 'cancelled after the call: the customer could not receive it; refund required'));
  end if;
  perform app_private.audit_write(v_actor, 'order.customer_not_ready', 'order', p_order::text, jsonb_build_object('by', v_who, 'paid_kobo', v_in));
end $$;
revoke all on function public.delivery_call_no(uuid) from public, anon;
grant execute on function public.delivery_call_no(uuid) to authenticated;

-- a photo or a yes shows by itself on the screens that are waiting for it
create function app_private.order_touch() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  update public.orders set updated_at = now() where id = new.order_id;
  return new;
end $$;
revoke all on function app_private.order_touch() from public;
create trigger delivery_photos_show after insert or update on app_private.delivery_photos for each row execute function app_private.order_touch();
create trigger order_calls_show after insert or update on app_private.order_calls for each row execute function app_private.order_touch();

-- ---------------------------------------------------------------- what has to be there before a parcel moves
create function app_private.parcel_rules() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_packed boolean; v_handover boolean;
begin
  -- Creed's team can still close an order that got stuck
  if app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then return new; end if;
  v_packed := exists (select 1 from app_private.delivery_photos p where p.order_id = new.id and p.stage = 'packed');
  v_handover := exists (select 1 from app_private.delivery_photos p where p.order_id = new.id and p.stage = 'handover');
  if new.status = 'PICKED_UP_BY_RIDER' then
    if not app_private.was_called(new.id) then raise exception 'call_first' using errcode = '22023'; end if;
    if not v_packed then raise exception 'photo_packed_first' using errcode = '22023'; end if;
  elsif new.status = 'DELIVERED' then
    if not v_handover then raise exception 'photo_handover_first' using errcode = '22023'; end if;
  elsif new.status = 'COMPLETED' and old.status = 'PICKUP_AWAITING_HANDOVER' then
    if not app_private.was_called(new.id) then raise exception 'call_first' using errcode = '22023'; end if;
    if not v_packed then raise exception 'photo_packed_first' using errcode = '22023'; end if;
    if not v_handover then raise exception 'photo_handover_first' using errcode = '22023'; end if;
  end if;
  return new;
end $$;
revoke all on function app_private.parcel_rules() from public;
create trigger orders_parcel_rules before update of status on public.orders for each row
  when (old.status is distinct from new.status and new.fulfilment = 'delivery') execute function app_private.parcel_rules();

-- what people are told
CREATE OR REPLACE FUNCTION app_private.notify_order_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.orders%rowtype; v_title text; v_body text; v_key text; v_door boolean; v_shop text;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_key := 'order:' || new.id::text;
  v_door := o.payment_timing = 'on_delivery';
  v_shop := left(o.vendor_name, 60);
  if new.to_status = 'PAID' then
    perform app_private.notify(o.customer_id, 'order', 'Your order is placed',
      v_shop || ' has your order ' || o.order_number || case when not v_door then ' and your payment.' else '. You pay everything when it reaches you.' end,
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
  -- the parcel has left the shop
  if o.fulfilment = 'delivery' and new.to_status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'PICKUP_AWAITING_HANDOVER') then
    perform app_private.notify(o.customer_id, 'order',
      case when new.to_status = 'PICKUP_AWAITING_HANDOVER' then 'The shop will bring your order' else 'Your order is on its way' end,
      case when new.to_status = 'PICKUP_AWAITING_HANDOVER' then 'They will call you before they set off. Keep your phone near you.' else 'Open ' || o.order_number || ' to follow it on the map.' end,
      '/orders/' || o.id, v_key, false);
    if new.to_status = 'PICKUP_AWAITING_HANDOVER' then
      perform app_private.notify_vendor_members(o.vendor_id, 'Take it to the customer',
        o.order_number || ': call them first. Then hand it over with their signature or code.', '/vendor/handover', v_key);
    end if;
    return new;
  end if;
  -- an order that comes back to "completed" after a report was closed has been signed for already
  if new.to_status = 'COMPLETED' and new.from_status in ('DISPUTED', 'RETURN_REQUESTED', 'RETURN_IN_PROGRESS', 'RETURNED_TO_VENDOR') then return new; end if;
  v_body := case new.to_status
    when 'ACCEPTED' then v_shop || ' accepted ' || o.order_number || '.'
    when 'CANCELLED' then 'Open ' || o.order_number || ' to see why, and what happens with your money.'
    when 'PICKUP_AWAITING_HANDOVER' then 'Collect it at ' || v_shop || case when v_door then '. Open the order to pay and to see your code.' else '. Open the order to see your code.' end
    when 'RIDER_ASSIGNED' then 'They will call you before they set off. Keep your phone near you.'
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
declare o public.orders%rowtype; v_title text; v_body text; v_key text;
begin
  select * into o from public.orders where id = new.order_id;
  if o.id is null or o.payment_timing <> 'on_delivery' or o.status = 'CANCELLED' then return new; end if;
  -- the part paid up front needs no news here: only the last of the money does
  if app_private.money_in(o.id) < o.total_kobo then return new; end if;
  v_title := 'Paid in full';
  v_body := o.order_number || ': the money is in. You can hand it over.';
  v_key := 'money:' || new.id::text;
  perform app_private.notify(d.rider_id, 'order', v_title, v_body, '/rider', v_key || ':rider', false)
    from public.delivery_assignments d where d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route');
  perform app_private.notify_vendor_members(o.vendor_id, v_title, v_body, '/vendor/orders', v_key);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values (left('money:' || new.id::text, 120), left(sqlerrm, 300));
  return new;
end $function$;
