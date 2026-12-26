-- Two things. How big a parcel is, so that a delivery is only offered to someone who can carry it. And photos of a parcel: as the
-- shop packed it, as it left, and as it was handed over.

alter table public.products add column carry_size text not null default 'small' check (carry_size in ('small', 'medium', 'large'));

create function public.product_set_size(p_product uuid, p_size text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  update public.products set carry_size = p_size where id = p_product;
end $$;
revoke all on function public.product_set_size(uuid, text) from public;
grant execute on function public.product_set_size(uuid, text) to authenticated;

create function public.product_size(p_product uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then return null; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  return (select carry_size from public.products where id = p_product);
end $$;
revoke all on function public.product_size(uuid) from public;
grant execute on function public.product_size(uuid) to authenticated;

-- an order is as big as its biggest item, and one size bigger when there are many pieces
create function app_private.order_size(p_order uuid) returns text
language sql stable security definer set search_path to '' as $$
  select case
    when bool_or(p.carry_size = 'large') or coalesce(sum(i.quantity) filter (where p.carry_size = 'medium'), 0) > 4 then 'large'
    when bool_or(p.carry_size = 'medium') or coalesce(sum(i.quantity), 0) > 5 then 'medium'
    else 'small' end
    from public.order_items i left join public.products p on p.id = i.product_id where i.order_id = p_order
$$;
revoke all on function app_private.order_size(uuid) from public;

-- on foot: small, and not far. Bicycle, motorcycle, Keke: small and medium. Car and van: anything.
-- A rider the shop chose by name is the shop's own decision.
create or replace function app_private.rider_may_take(p_rider uuid, o public.orders) returns boolean
language sql stable security definer set search_path to '' as $$
  select case when o.delivery_by = 'creed'
    then exists (select 1 from public.rider_profiles rp where rp.user_id = p_rider and rp.in_pool and rp.status = 'approved')
    else exists (select 1 from public.vendor_riders vr where vr.rider_user_id = p_rider and vr.revoked_at is null and vr.claimed_at is not null and vr.vendor_id = o.vendor_id)
  end and (o.assigned_rider_id is null or o.assigned_rider_id = p_rider) and o.customer_id <> p_rider
    and (coalesce(o.assigned_rider_id = p_rider, false) or (
      select case
        when rp.vehicle_type in ('car', 'van') then true
        when rp.vehicle_type = 'on_foot' then app_private.order_size(o.id) = 'small' and coalesce(o.distance_m, 0) <= 1500
        else app_private.order_size(o.id) <> 'large' end
        from (select 1) one left join public.rider_profiles rp on rp.user_id = p_rider) is true)
$$;

do $$ declare d text; old text := 'o.distance_m, case when';
begin
  select pg_get_functiondef('public.list_delivery_offers'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: list_delivery_offers'; end if;
  execute replace(d, old, 'o.distance_m, app_private.order_size(o.id) as size, case when');
end $$;

create table app_private.delivery_photos (
  order_id uuid not null references public.orders (id) on delete cascade,
  stage text not null check (stage in ('packed', 'pickup', 'handover')),
  jpeg bytea not null check (octet_length(jpeg) between 500 and 160000),
  taken_by uuid not null,
  at timestamptz not null default now(),
  primary key (order_id, stage)
);
alter table app_private.delivery_photos enable row level security;

-- who may take which photo, and when
create function app_private.photo_may_take(p_actor uuid, p_order uuid, p_stage text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.orders o
      left join public.delivery_assignments a on a.order_id = o.id and a.rider_id = p_actor and a.status in ('accepted', 'picked_up', 'en_route')
      cross join lateral (select exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = p_actor) as shop) w
     where o.id = p_order and case p_stage
       when 'packed' then w.shop and o.status in ('ACCEPTED', 'PREPARING', 'READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKUP_AWAITING_HANDOVER')
       when 'pickup' then o.fulfilment = 'delivery' and ((a.status in ('accepted', 'picked_up') and o.status in ('RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER'))
         or (w.shop and o.delivery_by = 'shop' and o.status = 'PICKUP_AWAITING_HANDOVER'))
       when 'handover' then o.fulfilment = 'delivery' and (a.status in ('picked_up', 'en_route')
         or (w.shop and o.delivery_by = 'shop' and o.status = 'PICKUP_AWAITING_HANDOVER'))
       else false end)
$$;
revoke all on function app_private.photo_may_take(uuid, uuid, text) from public;

create function app_private.photo_may_see(p_actor uuid, p_order uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.orders o where o.id = p_order and (
      o.customer_id = p_actor
      or exists (select 1 from public.vendor_staff s where s.vendor_id = o.vendor_id and s.user_id = p_actor)
      or exists (select 1 from public.delivery_assignments a where a.order_id = o.id and a.rider_id = p_actor and a.status in ('accepted', 'picked_up', 'en_route'))))
    or app_private.has_any_role(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[])
$$;
revoke all on function app_private.photo_may_see(uuid, uuid) from public;

create function public.delivery_photo_save(p_order uuid, p_stage text, p_jpeg bytea) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.photo_may_take(v_actor, p_order, p_stage) then raise exception 'forbidden' using errcode = '42501'; end if;
  -- a blurry one can be taken again while the same moment lasts
  insert into app_private.delivery_photos (order_id, stage, jpeg, taken_by) values (p_order, p_stage, p_jpeg, v_actor)
    on conflict (order_id, stage) do update set jpeg = excluded.jpeg, taken_by = excluded.taken_by, at = now();
  perform app_private.audit_write(v_actor, 'order.photo_taken', 'order', p_order::text, jsonb_build_object('stage', p_stage));
end $$;
revoke all on function public.delivery_photo_save(uuid, text, bytea) from public;
grant execute on function public.delivery_photo_save(uuid, text, bytea) to authenticated;

-- which photos there are, and which the person asking may take now
create function public.delivery_photo_list(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.photo_may_see(v_actor, p_order) then return null; end if;
  return jsonb_build_object(
    'taken', coalesce((select jsonb_agg(jsonb_build_object('stage', p.stage, 'at', p.at)) from app_private.delivery_photos p where p.order_id = p_order), '[]'::jsonb),
    'may', to_jsonb(array(select s from unnest(array['packed', 'pickup', 'handover']) s where app_private.photo_may_take(v_actor, p_order, s))));
end $$;
revoke all on function public.delivery_photo_list(uuid) from public;
grant execute on function public.delivery_photo_list(uuid) to authenticated;

create function public.delivery_photo(p_order uuid, p_stage text) returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.photo_may_see(v_actor, p_order) then return null; end if;
  return (select encode(jpeg, 'base64') from app_private.delivery_photos where order_id = p_order and stage = p_stage);
end $$;
revoke all on function public.delivery_photo(uuid, text) from public;
grant execute on function public.delivery_photo(uuid, text) to authenticated;

-- photos are kept for sixty days, longer only while something about the order is still open
do $$ declare d text; old text := 'delete from app_private.trip_ways w';
begin
  select pg_get_functiondef('public.purge_location_data'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: purge_location_data'; end if;
  execute replace(d, old, 'delete from app_private.delivery_photos ph where ph.at < now() - interval ''60 days''
    and not exists (select 1 from public.orders x where x.id = ph.order_id and x.status not in (''COMPLETED'', ''CANCELLED'', ''REFUNDED'', ''PARTIALLY_REFUNDED''));
  ' || old);
end $$;
