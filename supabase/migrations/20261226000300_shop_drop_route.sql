-- A shop that brings an order itself gets the same map and road a rider gets, once the delivery fee is in.

create function public.vendor_drop_map(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; t public.order_destinations%rowtype; sp record;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order;
  if not found or o.fulfilment <> 'delivery' or o.delivery_by <> 'shop' or o.status <> 'PICKUP_AWAITING_HANDOVER'
     or not exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = v_actor)
     or app_private.fee_owed(o.id) then
    return jsonb_build_object('active', false);
  end if;
  select * into t from public.order_destinations where order_id = o.id;
  if t.lat is null then return jsonb_build_object('active', false); end if;
  select * into sp from app_private.shop_point(o.vendor_id);
  return jsonb_build_object('active', true,
    'shop', jsonb_build_object('lat', sp.lat, 'lng', sp.lng),
    'destination', jsonb_build_object('lat', t.lat, 'lng', t.lng, 'label', o.delivery_point_label,
      'approximate', coalesce(t.kind, 'area') = 'area'));
end $$;
revoke all on function public.vendor_drop_map(uuid) from public;
grant execute on function public.vendor_drop_map(uuid) to authenticated;

-- the way is kept for a rider's trip as before, and now for a shop that is on its way too
create or replace function public.trip_way(p_order uuid, p_assignment uuid, p_stage text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('order_id', o.id, 'vehicle', r.vehicle_type, 'ways', w.ways, 'made', extract(epoch from w.made_at)::bigint)
    from public.orders o
    left join public.delivery_assignments d on d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route')
    left join public.rider_profiles r on r.user_id = d.rider_id
    left join app_private.trip_ways w on w.order_id = o.id and w.stage = p_stage
   where (d.id = p_assignment and o.id = d.order_id)
      or (o.id = p_order and (d.id is not null
          or (o.delivery_by = 'shop' and o.fulfilment = 'delivery' and o.status = 'PICKUP_AWAITING_HANDOVER')))
   limit 1
$$;

do $$ declare d text; old text := 'where d.order_id = w.order_id and d.status in (''accepted'', ''picked_up'', ''en_route''))';
begin
  select pg_get_functiondef('public.purge_location_data'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: purge_location_data'; end if;
  execute replace(d, old, old || '
     and not exists (select 1 from public.orders o where o.id = w.order_id and o.delivery_by = ''shop'' and o.status = ''PICKUP_AWAITING_HANDOVER'')');
end $$;
