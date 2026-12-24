-- Real roads instead of a guess. The app asks a map service for the way and writes the answer down here:
--   road_lengths  how long the road between two points is, for the delivery price. One question per pair of points.
--   trip_ways     the way of a delivery that is running. One question per trip; the line on the map gets shorter without asking again.
-- Without an answer everything works as before, with 1.3 times the straight line.

create table app_private.road_lengths (
  pair text primary key,
  metres integer check (metres > 0), -- empty: asked, and there was no answer
  asked_at timestamptz not null default now()
);
create table app_private.trip_ways (
  order_id uuid not null references public.orders (id) on delete cascade,
  stage text not null check (stage in ('to_shop', 'to_customer')),
  ways jsonb,
  made_at timestamptz,
  asked_at timestamptz not null default now(),
  asks integer not null default 1,
  primary key (order_id, stage)
);
alter table app_private.road_lengths enable row level security;
alter table app_private.trip_ways enable row level security;
revoke all on app_private.road_lengths, app_private.trip_ways from public;

-- Eleven metres exact, so that the same house and the same shop are the same pair.
create function app_private.road_pair(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision) returns text
language sql immutable parallel safe as $$
  select round(p_lat1::numeric, 4) || ',' || round(p_lng1::numeric, 4) || '>' || round(p_lat2::numeric, 4) || ',' || round(p_lng2::numeric, 4)
$$;

create function app_private.road_between(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision) returns double precision
language sql stable security definer set search_path to '' as $$
  select coalesce((select r.metres from app_private.road_lengths r where r.pair = app_private.road_pair(p_lat1, p_lng1, p_lat2, p_lng2)),
                  app_private.road_metres(p_lat1, p_lng1, p_lat2, p_lng2))
$$;

-- Which shops of this cart have no road to this address yet? Asked again after a day without an answer, and after half a year with one.
create function public.roads_wanted(p_user uuid, p_address uuid) returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('from', jsonb_build_object('lat', s.lat, 'lng', s.lng), 'to', jsonb_build_object('lat', t.lat, 'lng', t.lng))), '[]'::jsonb)
    from public.customer_addresses c
    cross join lateral app_private.address_point(c.id) t
    cross join lateral (select distinct p.vendor_id from public.carts k join public.cart_items i on i.cart_id = k.id join public.products p on p.id = i.product_id where k.user_id = p_user limit 20) v
    cross join lateral app_private.shop_point(v.vendor_id) s
   where c.id = p_address and c.user_id = p_user and t.lat is not null
     and app_private.road_metres(s.lat, s.lng, t.lat, t.lng) between 300 and 100000
     and not exists (select 1 from app_private.road_lengths r where r.pair = app_private.road_pair(s.lat, s.lng, t.lat, t.lng)
                       and r.asked_at > now() - case when r.metres is null then interval '1 day' else interval '180 days' end)
$$;

-- A road is never shorter than the straight line, and one that is five times as long means that the map does not know the place.
create function public.road_learned(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision, p_metres integer) returns void
language sql security definer set search_path to '' as $$
  insert into app_private.road_lengths (pair, metres)
    select app_private.road_pair(p_lat1, p_lng1, p_lat2, p_lng2),
           case when p_metres between x.straight * 0.95 - 50 and x.straight * 5 + 1000 then p_metres end
      from (select app_private.haversine_m(p_lat1, p_lng1, p_lat2, p_lng2) as straight) x
  on conflict (pair) do update set metres = coalesce(excluded.metres, app_private.road_lengths.metres), asked_at = now()
$$;

create or replace function app_private.delivery_quote(p_vendor uuid, p_lat double precision, p_lng double precision, p_goods_kobo bigint, p_shop_can_pay_kobo bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; s record; v_m double precision; v_cost bigint; v_shop bigint := 0; v_fee bigint; v_max int;
begin
  select * into v from public.vendors where id = p_vendor;
  select * into s from app_private.shop_point(p_vendor);
  v_m := app_private.road_between(s.lat, s.lng, p_lat, p_lng);
  v_max := least(coalesce(v.max_delivery_km, 1000), app_private.setting_int('delivery_max_km', 35)::int);
  v_cost := case when v.delivery_by = 'shop' and v.delivery_fee_kobo is not null then v.delivery_fee_kobo else app_private.delivery_price(v_m) end;
  v_fee := v_cost;
  if v.free_delivery_over_kobo is not null and coalesce(p_goods_kobo, 0) >= v.free_delivery_over_kobo then
    v_shop := least(v_cost, greatest(coalesce(p_shop_can_pay_kobo, 0), 0));
    v_fee := v_cost - v_shop;
  end if;
  return jsonb_build_object('by', v.delivery_by, 'distance_m', v_m, 'cost_kobo', v_cost, 'fee_kobo', v_fee, 'shop_pays_kobo', v_shop,
    'too_far', v_m > v_max * 1000.0, 'free_over_kobo', v.free_delivery_over_kobo);
end $$;

-- ------------------------------------------------------------------------------------------------ the way of a running delivery
create function public.trip_way(p_order uuid, p_assignment uuid, p_stage text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('order_id', d.order_id, 'vehicle', r.vehicle_type, 'ways', w.ways, 'made', extract(epoch from w.made_at)::bigint)
    from public.delivery_assignments d left join public.rider_profiles r on r.user_id = d.rider_id
    left join app_private.trip_ways w on w.order_id = d.order_id and w.stage = p_stage
   where d.status in ('accepted', 'picked_up', 'en_route') and (d.order_id = p_order or d.id = p_assignment) limit 1
$$;

-- Three people look at one trip. Only one of them asks, not more than once in 45 seconds and not more than 20 times on a trip.
create function public.trip_way_ask(p_order uuid, p_stage text) returns boolean
language plpgsql security definer set search_path to '' as $$
begin
  insert into app_private.trip_ways (order_id, stage) values (p_order, p_stage)
    on conflict (order_id, stage) do update set asked_at = now(), asks = app_private.trip_ways.asks + 1
    where app_private.trip_ways.asked_at < now() - interval '45 seconds' and app_private.trip_ways.asks < 20;
  return found;
end $$;

create function public.trip_way_save(p_order uuid, p_stage text, p_ways jsonb) returns bigint
language sql security definer set search_path to '' as $$
  update app_private.trip_ways set ways = p_ways, made_at = now() where order_id = p_order and stage = p_stage returning extract(epoch from made_at)::bigint
$$;

grant execute on function public.roads_wanted(uuid, uuid), public.road_learned(double precision, double precision, double precision, double precision, integer),
  public.trip_way(uuid, uuid, text), public.trip_way_ask(uuid, text), public.trip_way_save(uuid, text, jsonb) to service_role;

-- The way shows where a rider was, so it goes when the delivery is over.
create or replace function public.purge_location_data() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_hours int := app_private.setting_int('location_history_retention_hours', 24)::int; v_h int; v_c int;
begin
  delete from public.rider_location_history where received_at < now() - make_interval(hours => v_hours);
  get diagnostics v_h = row_count;
  delete from public.rider_location_current c
   where c.received_at < now() - make_interval(hours => v_hours)
      or not exists (select 1 from public.rider_shifts s where s.id = c.shift_id and s.ended_at is null);
  get diagnostics v_c = row_count;
  delete from app_private.trip_ways w
   where not exists (select 1 from public.delivery_assignments d where d.order_id = w.order_id and d.status in ('accepted', 'picked_up', 'en_route'));
  if v_h + v_c > 0 then
    perform app_private.audit_write(null, 'location.purged', 'location', null, jsonb_build_object('history', v_h, 'current', v_c));
  end if;
  return jsonb_build_object('history_deleted', v_h, 'current_deleted', v_c);
end $$;
