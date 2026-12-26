-- While an order is on its way: the customer sees a shop that brings it itself coming, and the three people of the delivery can call
-- each other. Neither is open before the parcel sets off, nor after it is handed over.

create table app_private.shop_on_way (
  order_id uuid primary key references public.orders (id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  at timestamptz not null default now()
);
alter table app_private.shop_on_way enable row level security;

create function public.shop_position_save(p_order uuid, p_lat double precision, p_lng double precision) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  -- the same people and the same moment as the shop's own map of this delivery
  if (public.vendor_drop_map(p_order) ->> 'active')::boolean then
    insert into app_private.shop_on_way (order_id, lat, lng) values (p_order, p_lat, p_lng)
      on conflict (order_id) do update set lat = excluded.lat, lng = excluded.lng, at = now();
  end if;
end $$;
revoke all on function public.shop_position_save(uuid, double precision, double precision) from public;
grant execute on function public.shop_position_save(uuid, double precision, double precision) to authenticated;

create function public.order_shop_tracking(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; d public.order_destinations%rowtype; s app_private.shop_on_way%rowtype;
        v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int; v_to jsonb; v_age double precision;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order and customer_id = v_actor;
  if not found or o.fulfilment <> 'delivery' or o.delivery_by <> 'shop' or o.status <> 'PICKUP_AWAITING_HANDOVER' then return null; end if;
  select * into d from public.order_destinations where order_id = p_order;
  v_to := jsonb_build_object('label', o.delivery_point_label, 'lat', d.lat, 'lng', d.lng, 'approximate', coalesce(d.kind, 'area') = 'area');
  select * into s from app_private.shop_on_way where order_id = p_order;
  if not found then return jsonb_build_object('tracking', false, 'reason', 'shop_not_sharing', 'destination', v_to); end if;
  v_age := extract(epoch from (now() - s.at));
  return jsonb_build_object('tracking', true, 'status', o.status,
    'rider', jsonb_build_object('lat', s.lat, 'lng', s.lng, 'accuracy_m', 0, 'age_seconds', round(v_age), 'stale', v_age > v_stale),
    'destination', v_to, 'arrival_detected', false);
end $$;
revoke all on function public.order_shop_tracking(uuid) from public;
grant execute on function public.order_shop_tracking(uuid) to authenticated;

-- where the shop was goes the moment the order moves on
create function app_private.shop_on_way_over() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  delete from app_private.shop_on_way where order_id = new.id;
  return new;
end $$;
revoke all on function app_private.shop_on_way_over() from public;
create trigger orders_shop_on_way_over after update of status on public.orders for each row
  when (old.status = 'PICKUP_AWAITING_HANDOVER' and new.status is distinct from old.status)
  execute function app_private.shop_on_way_over();

do $$ declare d text; old text := 'delete from app_private.trip_ways w';
begin
  select pg_get_functiondef('public.purge_location_data'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: purge_location_data'; end if;
  execute replace(d, old, 'delete from app_private.shop_on_way where at < now() - make_interval(hours => v_hours);
  ' || old);
end $$;

-- who the person asking may call about this delivery, only while it is on its way
create function public.delivery_contacts(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; a public.delivery_assignments%rowtype;
        v_shop jsonb; v_rider jsonb; v_cipher text; v_name text; v_is_shop boolean; v_on boolean;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order;
  if not found or o.fulfilment <> 'delivery' or o.status in ('PENDING_PAYMENT', 'CANCELLED', 'COMPLETED', 'REFUNDED') then return null; end if;
  select * into a from public.delivery_assignments where order_id = p_order and status in ('picked_up', 'en_route');
  v_on := a.id is not null or (o.delivery_by = 'shop' and o.status = 'PICKUP_AWAITING_HANDOVER');
  if not v_on then return null; end if;
  v_is_shop := exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = v_actor);
  if not (o.customer_id = v_actor or v_is_shop or coalesce(a.rider_id = v_actor, false)) then return null; end if;
  select jsonb_build_object('name', v.name, 'phone', v.contact_phone) into v_shop from public.vendors v where v.id = o.vendor_id;
  if a.id is not null then
    select jsonb_build_object('name', split_part(coalesce(p.display_name, 'Your rider'), ' ', 1), 'phone', r.contact_phone) into v_rider
      from public.rider_profiles r join public.profiles p on p.id = r.user_id where r.user_id = a.rider_id;
  end if;
  if o.customer_id = v_actor then return jsonb_build_object('shop', v_shop, 'rider', v_rider); end if;
  if a.rider_id = v_actor then return jsonb_build_object('shop', v_shop); end if;
  -- a shop that brings it itself already has the customer's number with the address
  if o.delivery_by <> 'shop' then
    select coalesce(t.receiver_phone_cipher, x.phone_cipher), coalesce(t.receiver_name, x.full_name, p.display_name) into v_cipher, v_name
      from public.profiles p left join public.profile_details x on x.user_id = p.id left join public.order_destinations t on t.order_id = o.id
     where p.id = o.customer_id;
  end if;
  return jsonb_build_object('rider', v_rider, 'customer', case when v_cipher is not null then jsonb_build_object('name', v_name, 'phone_cipher', v_cipher) end);
end $$;
revoke all on function public.delivery_contacts(uuid) from public;
grant execute on function public.delivery_contacts(uuid) to authenticated;
