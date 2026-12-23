-- ================================================================================================================
-- What the rider's pages need, and one place for a shop on every map: its own pin (or the middle of its area).
-- The place of the shop owner's phone is no longer asked for, stored or shown to anybody.
-- ================================================================================================================

create or replace function public.vendor_rider_map(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_r public.rider_location_current%rowtype; v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int; sp record;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or not exists (select 1 from public.vendor_staff vs where vs.vendor_id = v_o.vendor_id and vs.user_id = v_actor) then
    return jsonb_build_object('active', false);
  end if;
  select * into v_a from public.delivery_assignments where order_id = p_order and status = 'accepted';
  if not found or v_o.status <> 'RIDER_ASSIGNED' then return jsonb_build_object('active', false); end if;
  select * into v_r from public.rider_location_current where rider_id = v_a.rider_id;
  select * into sp from app_private.shop_point(v_o.vendor_id);
  return jsonb_build_object('active', true,
    'rider_name', (select rp.full_name from public.rider_profiles rp where rp.user_id = v_a.rider_id),
    'rider', case when v_r.rider_id is null then null else jsonb_build_object('lat', v_r.lat, 'lng', v_r.lng,
        'age_seconds', round(extract(epoch from (now() - v_r.observed_at))),
        'stale', extract(epoch from (now() - v_r.observed_at)) > v_stale) end,
    'shop', jsonb_build_object('lat', sp.lat, 'lng', sp.lng));
end $$;

create or replace function public.customer_pickup_map(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; sp record;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order and customer_id = v_actor;
  if not found or v_o.fulfilment <> 'pickup'
     or v_o.status not in ('PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'PICKUP_AWAITING_HANDOVER') then
    return jsonb_build_object('active', false);
  end if;
  select * into sp from app_private.shop_point(v_o.vendor_id);
  return jsonb_build_object('active', true, 'shop_name', v_o.vendor_name, 'address', v_o.pickup_location_snapshot,
    'shop', jsonb_build_object('lat', sp.lat, 'lng', sp.lng,
      'approximate', (select v.lat is null from public.vendors v where v.id = v_o.vendor_id)));
end $$;

create or replace function public.rider_job_map(p_assignment uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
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
  return jsonb_build_object('active', true, 'stage', case when v_before then 'to_shop' else 'to_customer' end, 'shop_name', v_o.vendor_name,
    'shop', case when v_before then jsonb_build_object('lat', sp.lat, 'lng', sp.lng,
        'approximate', (select v.lat is null from public.vendors v where v.id = v_o.vendor_id)) end,
    'destination', case when not v_before and t.lat is not null then jsonb_build_object('label', v_o.delivery_point_label, 'lat', t.lat, 'lng', t.lng,
        'approximate', coalesce(t.kind, 'area') = 'area') end,
    'rider', case when v_r.rider_id is not null then jsonb_build_object('lat', v_r.lat, 'lng', v_r.lng,
        'age_seconds', round(extract(epoch from (now() - v_r.observed_at)))) end,
    'customer', case when not v_before and v_c.order_id is not null then jsonb_build_object('lat', v_c.lat, 'lng', v_c.lng, 'accuracy_m', v_c.accuracy_m,
        'age_seconds', round(extract(epoch from (now() - v_c.observed_at))), 'stale', extract(epoch from (now() - v_c.observed_at)) > v_stale) end);
end $$;

drop function public.vendor_post_location(double precision, double precision, double precision);
drop table public.vendor_location_current;

-- Everything the top of the rider's pages shows, in one answer.
create or replace function public.my_rider() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider(); v_ver text; v_shift public.rider_shifts%rowtype; rp public.rider_profiles%rowtype;
        v_day timestamptz := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
begin
  select (s.value #>> '{}') into v_ver from public.platform_settings s where s.key = 'rider_terms_current_version';
  select * into v_shift from public.rider_shifts where rider_id = v_actor and ended_at is null;
  select * into rp from public.rider_profiles where user_id = v_actor;
  return jsonb_build_object(
    'full_name', rp.full_name, 'phone', rp.contact_phone, 'in_pool', rp.in_pool, 'vehicle_type', rp.vehicle_type, 'plate', rp.plate,
    'area_id', rp.area_id, 'area', (select a.name from public.areas a where a.id = rp.area_id),
    'shop', (select v.name from public.vendor_riders r join public.vendors v on v.id = r.vendor_id
              where r.rider_user_id = v_actor and r.claimed_at is not null and r.revoked_at is null limit 1),
    'terms_version', v_ver,
    'terms_title', (select title from public.rider_terms_versions where version = v_ver),
    'terms_body', (select body from public.rider_terms_versions where version = v_ver),
    'terms_approved', exists (select 1 from public.rider_terms_versions where version = v_ver and not is_placeholder),
    'terms_acknowledged', exists (select 1 from public.rider_terms_acknowledgements a where a.user_id = v_actor and a.version = v_ver),
    'active', v_shift.id is not null,
    'shift_started_at', v_shift.started_at,
    'active_deliveries', (select count(*) from public.delivery_assignments d where d.rider_id = v_actor and d.status in ('accepted', 'picked_up', 'en_route')),
    'carrying', (select count(*) from public.delivery_assignments d where d.rider_id = v_actor and d.status in ('picked_up', 'en_route')),
    'offers', case when v_shift.id is not null then (select count(*) from public.orders o where o.fulfilment = 'delivery' and o.status = 'AWAITING_RIDER'
                and app_private.rider_may_take(v_actor, o)) else 0 end,
    'today_kobo', coalesce((select sum(amount_kobo) from public.rider_earnings where rider_id = v_actor and created_at >= v_day), 0),
    'today_deliveries', (select count(*) from public.delivery_assignments d where d.rider_id = v_actor and d.status = 'completed' and d.completed_at >= v_day),
    'balance_kobo', app_private.rider_balance(v_actor),
    'bank_set', exists (select 1 from public.rider_bank_accounts b where b.rider_id = v_actor));
end $$;

-- The shop's phone number on the way to the shop, so the rider can call from the gate.
create or replace function public.my_assignments() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'assignment_id', d.id, 'order_id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name, 'pickup', o.pickup_location_snapshot,
            'pickup_area', a.name, 'pickup_lat', v.lat, 'pickup_lng', v.lng, 'shop_phone', case when d.status = 'accepted' then v.contact_phone end,
            'deliver_to', o.delivery_point_label, 'status', d.status, 'order_status', o.status,
            'slot', d.slot, 'sequence', d.seq, 'arrival_detected_at', d.arrival_detected_at, 'distance_m', o.distance_m,
            'pay_kobo', case when o.delivery_by = 'creed' then o.rider_pay_kobo end, 'delivery_by', o.delivery_by,
            'pieces', (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = o.id), 'pay_on_delivery', o.payment_timing = 'on_delivery',
            'street', t.street, 'landmark', t.landmark, 'spot', t.spot, 'instructions', t.instructions, 'receiver_name', t.receiver_name,
            'dest_lat', t.lat, 'dest_lng', t.lng, 'dest_kind', t.kind) order by d.seq), '[]'::jsonb)
          from (select x.*, row_number() over (order by x.accepted_at) as seq from public.delivery_assignments x
                 where x.rider_id = v_actor and x.status in ('accepted', 'picked_up', 'en_route')) d
          join public.orders o on o.id = d.order_id join public.vendors v on v.id = o.vendor_id left join public.areas a on a.id = v.area_id
          left join public.order_destinations t on t.order_id = o.id);
end $$;

-- A rider who cannot collect after all hands the delivery back, so somebody else can take it. Not once the parcel is with them.
create function public.rider_give_back(p_assignment uuid, p_reason text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider(); v_reason text := btrim(coalesce(p_reason, '')); v_a public.delivery_assignments%rowtype;
begin
  if v_reason not in ('too_far', 'vehicle_problem', 'shop_not_ready', 'other') then raise exception 'invalid_reason' using errcode = '22023'; end if;
  perform app_private.lock_rider(v_actor);
  select * into v_a from public.delivery_assignments where id = p_assignment and rider_id = v_actor;
  if not found then raise exception 'assignment_not_found' using errcode = 'P0002'; end if;
  if v_a.status <> 'accepted' then raise exception 'parcel_collected' using errcode = '22023'; end if;
  perform app_private.release_assignment(p_assignment, 'rider_' || v_reason, v_actor);
end $$;

-- What a rider may change alone: what they ride, its plate, their area and their phone number. Every change is on record.
create function public.rider_save_details(p_phone text, p_vehicle_type text, p_plate text, p_area uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider(); v_plate text := nullif(upper(btrim(coalesce(p_plate, ''))), ''); v_phone text := btrim(coalesce(p_phone, '')); b public.rider_profiles%rowtype;
begin
  if v_phone !~ '^\+?[0-9]{7,15}$' then raise exception 'invalid_phone' using errcode = '22023'; end if;
  if p_vehicle_type is null or p_vehicle_type not in ('motorcycle', 'bicycle', 'tricycle', 'car', 'van', 'on_foot') then raise exception 'invalid_vehicle' using errcode = '22023'; end if;
  if p_vehicle_type in ('bicycle', 'on_foot') then v_plate := null;
  elsif v_plate is null then raise exception 'plate_required' using errcode = '22023';
  elsif char_length(v_plate) not between 3 and 15 then raise exception 'invalid_plate' using errcode = '22023'; end if;
  if not exists (select 1 from public.areas where id = p_area and is_active) then raise exception 'unknown_area' using errcode = '22023'; end if;
  select * into b from public.rider_profiles where user_id = v_actor for update;
  update public.rider_profiles set contact_phone = v_phone, vehicle_type = p_vehicle_type, plate = v_plate, area_id = p_area where user_id = v_actor;
  perform app_private.audit_write(v_actor, 'rider.details_changed', 'rider', v_actor::text,
    jsonb_build_object('before', jsonb_build_object('vehicle', b.vehicle_type, 'plate', b.plate, 'area', b.area_id), 'vehicle', p_vehicle_type, 'plate', v_plate, 'area', p_area));
end $$;

grant execute on function public.rider_give_back(uuid, text) to authenticated;
grant execute on function public.rider_save_details(text, text, text, uuid) to authenticated;
