-- KADUNA: areas, addresses, where each shop is, and what a delivery costs.
--
-- An area is a neighbourhood people know by name (Barnawa, Kawo, Rigasa). Every address and every shop belongs to one.
-- A delivery is priced by distance: from the shop's pin (or its area) to the customer's pin (or their area).
-- The owner adds areas in Admin > Areas, one by one or by pasting a list.

create table public.areas (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  name text not null check (char_length(name) between 2 and 60),
  zone text not null check (char_length(zone) between 2 and 40),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  is_approximate boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint areas_name_in_zone unique (zone, name)
);
comment on column public.areas.is_approximate is 'The middle of the area is our best estimate; an administrator can move the pin.';
alter table public.areas enable row level security;
create trigger areas_touch before update on public.areas for each row execute function app_private.touch_updated_at();

insert into public.areas (slug, name, zone, lat, lng, is_approximate, is_active, sort_order) values
  ('city-centre', 'City Centre and Central Market', 'Kaduna North', 10.5175, 7.4306, false, true, 1),
  ('ungwan-rimi', 'Ungwan Rimi', 'Kaduna North', 10.5291, 7.4611, false, true, 2),
  ('ungwan-rimi-gra', 'Ungwan Rimi GRA', 'Kaduna North', 10.5255, 7.4513, false, true, 3),
  ('malali', 'Malali', 'Kaduna North', 10.5446, 7.4684, false, true, 4),
  ('ungwan-dosa', 'Ungwan Dosa', 'Kaduna North', 10.5640, 7.4520, true, true, 5),
  ('ungwan-sarki', 'Ungwan Sarki', 'Kaduna North', 10.5511, 7.4477, false, true, 6),
  ('ungwan-kanawa', 'Ungwan Kanawa', 'Kaduna North', 10.5534, 7.4415, false, true, 7),
  ('ungwan-shanu', 'Ungwan Shanu', 'Kaduna North', 10.5477, 7.4395, false, true, 8),
  ('badarawa', 'Badarawa', 'Kaduna North', 10.5580, 7.4560, true, true, 9),
  ('ungwan-liman', 'Ungwan Liman', 'Kaduna North', 10.5706, 7.4544, false, true, 10),
  ('kawo', 'Kawo', 'Kaduna North', 10.5777, 7.4485, false, true, 11),
  ('hayin-banki', 'Hayin Banki', 'Kaduna North', 10.5650, 7.4450, true, true, 12),
  ('abakpa', 'Abakpa', 'Kaduna North', 10.5440, 7.4250, true, true, 13),
  ('kurmin-mashi', 'Kurmin Mashi', 'Kaduna North', 10.5419, 7.4146, false, true, 14),
  ('kabala-costain', 'Kabala Costain', 'Kaduna North', 10.5010, 7.4442, false, true, 15),
  ('millennium-city', 'Millennium City', 'Kaduna North', 10.5326, 7.4831, false, true, 16),

  ('barnawa', 'Barnawa', 'Kaduna South', 10.4830, 7.4328, false, true, 1),
  ('barnawa-gra', 'Barnawa GRA', 'Kaduna South', 10.4809, 7.4261, false, true, 2),
  ('tudun-wada', 'Tudun Wada', 'Kaduna South', 10.5092, 7.4150, false, true, 3),
  ('kasuwan-bacci', 'Kasuwan Bacci', 'Kaduna South', 10.5157, 7.4111, false, true, 4),
  ('kakuri', 'Kakuri', 'Kaduna South', 10.4679, 7.4079, false, true, 5),
  ('makera', 'Makera', 'Kaduna South', 10.4750, 7.4080, true, true, 6),
  ('television', 'Television', 'Kaduna South', 10.4497, 7.4305, false, true, 7),
  ('kaduna-junction', 'Kaduna Junction (train station)', 'Kaduna South', 10.4941, 7.4198, false, true, 8),
  ('oriapata', 'Oriapata', 'Kaduna South', 10.5081, 7.4247, false, true, 9),
  ('badiko', 'Badiko', 'Kaduna South', 10.5290, 7.4130, true, true, 10),
  ('ungwan-muazu', 'Ungwan Mu''azu', 'Kaduna South', 10.4960, 7.4020, true, true, 11),
  ('kinkinau', 'Kinkinau', 'Kaduna South', 10.5000, 7.4060, true, true, 12),

  ('sabon-tasha', 'Sabon Tasha', 'Chikun', 10.4503, 7.4554, false, true, 1),
  ('narayi', 'Narayi', 'Chikun', 10.4710, 7.4507, false, true, 2),
  ('karji', 'Karji and Ungwan Maigero', 'Chikun', 10.5013, 7.4658, false, true, 3),
  ('kamazou', 'Kamazou', 'Chikun', 10.4843, 7.4614, false, true, 4),
  ('romi', 'Romi', 'Chikun', 10.4348, 7.4182, false, true, 5),
  ('gonin-gora', 'Gonin Gora', 'Chikun', 10.4435, 7.4078, false, true, 6),
  ('kudenda', 'Kudenda', 'Chikun', 10.4678, 7.4021, false, true, 7),
  ('refinery-junction', 'Refinery Junction', 'Chikun', 10.4420, 7.4949, false, true, 8),
  ('maraban-rido', 'Maraban Rido', 'Chikun', 10.4567, 7.5119, false, true, 9),

  ('rigasa', 'Rigasa', 'Igabi', 10.5280, 7.3946, false, true, 1),
  ('mando', 'Mando', 'Igabi', 10.5814, 7.4081, false, true, 2),
  ('hayin-danmani', 'Hayin Danmani', 'Igabi', 10.5404, 7.4046, false, true, 3),
  ('mahuta', 'Mahuta', 'Igabi', 10.5682, 7.4020, false, true, 4),
  ('afit-naf-base', 'AFIT and NAF Base', 'Igabi', 10.6082, 7.4391, false, true, 5),
  ('rigachikun', 'Rigachikun', 'Igabi', 10.6116, 7.4655, false, true, 6),
  ('maraban-jos', 'Maraban Jos', 'Igabi', 10.6195, 7.4674, false, true, 7),

  -- Zaria is ready but switched off: turn these on in Admin > Areas when you open there.
  ('zaria-samaru', 'Samaru', 'Zaria', 11.1619, 7.6515, false, false, 1),
  ('zaria-sabon-gari', 'Sabon Gari', 'Zaria', 11.1090, 7.7343, false, false, 2),
  ('zaria-tudun-wada', 'Tudun Wada', 'Zaria', 11.0880, 7.7202, false, false, 3),
  ('zaria-city', 'Zaria City', 'Zaria', 11.0562, 7.7058, false, false, 4),
  ('zaria-hanwa', 'Hanwa', 'Zaria', 11.1254, 7.7050, false, false, 5),
  ('zaria-dogarawa', 'Dogarawa', 'Zaria', 11.1330, 7.7224, false, false, 6),
  ('zaria-tukur-tukur', 'Tukur Tukur', 'Zaria', 11.0964, 7.6900, false, false, 7),
  ('zaria-wusasa', 'Wusasa', 'Zaria', 11.0764, 7.6794, false, false, 8);

-- Named spots inside an area (a gate, a hostel, a plaza). Optional: they save typing where everybody uses the same places.
alter table public.approved_delivery_points add column area_id uuid references public.areas(id) on delete set null;
create index approved_delivery_points_area_idx on public.approved_delivery_points (area_id) where is_active;

-- ------------------------------------------------------------------ areas: reading and managing
create function public.list_areas() returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.name, 'zone', a.zone, 'lat', a.lat, 'lng', a.lng,
           'spots', (select count(*) from public.approved_delivery_points d where d.area_id = a.id and d.is_active)) order by z.first, a.zone, a.sort_order, a.name), '[]'::jsonb)
    from public.areas a
    join (select zone, min(created_at) as at, case zone when 'Kaduna North' then 1 when 'Kaduna South' then 2 when 'Chikun' then 3 when 'Igabi' then 4 else 5 end as first
            from public.areas group by zone) z on z.zone = a.zone
   where a.is_active
$$;
grant execute on function public.list_areas() to anon, authenticated;

create function public.list_area_spots(p_area uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'instructions', d.instructions) order by d.sort_order, d.label), '[]'::jsonb)
            from public.approved_delivery_points d where d.is_active and d.area_id = p_area);
end $$;
grant execute on function public.list_area_spots(uuid) to authenticated;

create function public.admin_list_areas() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.name, 'zone', a.zone, 'lat', a.lat, 'lng', a.lng,
            'approximate', a.is_approximate, 'active', a.is_active, 'sort_order', a.sort_order,
            'shops', (select count(*) from public.vendors v where v.area_id = a.id and v.status = 'approved'),
            'spots', (select count(*) from public.approved_delivery_points d where d.area_id = a.id)) order by a.zone, a.sort_order, a.name), '[]'::jsonb)
          from public.areas a);
end $$;
grant execute on function public.admin_list_areas() to authenticated;

create function app_private.area_slug(p_name text, p_zone text) returns text language plpgsql stable security definer set search_path to '' as $$
declare v_base text := trim(both '-' from lower(regexp_replace(p_name, '[^a-zA-Z0-9]+', '-', 'g'))); v_slug text; n int := 1;
begin
  if v_base = '' then v_base := 'area'; end if;
  v_base := left(v_base, 40); v_slug := v_base;
  while exists (select 1 from public.areas where slug = v_slug) loop
    n := n + 1;
    v_slug := left(trim(both '-' from lower(regexp_replace(p_zone, '[^a-zA-Z0-9]+', '-', 'g'))), 15) || '-' || v_base || case when n > 2 then '-' || n::text else '' end;
  end loop;
  return v_slug;
end $$;

create function public.area_save(p_id uuid, p_name text, p_zone text, p_lat double precision, p_lng double precision, p_active boolean, p_sort integer)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_id uuid;
begin
  if p_name is null or char_length(btrim(p_name)) not between 2 and 60 then raise exception 'invalid_name' using errcode = '22023'; end if;
  if p_zone is null or char_length(btrim(p_zone)) not between 2 and 40 then raise exception 'invalid_zone' using errcode = '22023'; end if;
  -- Nigeria only: a swapped latitude and longitude is the usual mistake
  if p_lat is null or p_lng is null or p_lat not between 4 and 14 or p_lng not between 2.5 and 15 then raise exception 'invalid_coordinates' using errcode = '22023'; end if;
  begin
    if p_id is null then
      insert into public.areas (slug, name, zone, lat, lng, is_active, sort_order)
        values (app_private.area_slug(btrim(p_name), btrim(p_zone)), btrim(p_name), btrim(p_zone), p_lat, p_lng, coalesce(p_active, true), coalesce(p_sort, 100)) returning id into v_id;
    else
      update public.areas set name = btrim(p_name), zone = btrim(p_zone), is_approximate = is_approximate and lat = p_lat and lng = p_lng,
             lat = p_lat, lng = p_lng, is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, sort_order)
       where id = p_id returning id into v_id;
      if v_id is null then raise exception 'unknown area' using errcode = 'P0002'; end if;
    end if;
  exception when unique_violation then raise exception 'area_exists' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'area.saved', 'area', v_id::text, jsonb_build_object('name', btrim(p_name), 'active', coalesce(p_active, true)));
  return v_id;
end $$;
grant execute on function public.area_save(uuid, text, text, double precision, double precision, boolean, integer) to authenticated;

-- Paste a whole list at once: [{"name","zone","lat","lng"}]. An area that is already there is moved to the new pin.
create function public.areas_import(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); r jsonb; v_added int := 0; v_moved int := 0; v_bad jsonb := '[]'::jsonb; v_name text; v_zone text; v_lat double precision; v_lng double precision; n int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 300 then raise exception 'invalid_list' using errcode = '22023'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    v_name := btrim(coalesce(r ->> 'name', '')); v_zone := btrim(coalesce(r ->> 'zone', ''));
    begin
      v_lat := (r ->> 'lat')::double precision; v_lng := (r ->> 'lng')::double precision;
    exception when others then v_lat := null; v_lng := null;
    end;
    if char_length(v_name) not between 2 and 60 or char_length(v_zone) not between 2 and 40 or v_lat is null or v_lng is null
       or v_lat not between 4 and 14 or v_lng not between 2.5 and 15 then
      v_bad := v_bad || to_jsonb(n); continue;
    end if;
    update public.areas set lat = v_lat, lng = v_lng, is_approximate = false, is_active = true where lower(name) = lower(v_name) and lower(zone) = lower(v_zone);
    if found then v_moved := v_moved + 1;
    else
      insert into public.areas (slug, name, zone, lat, lng, sort_order) values (app_private.area_slug(v_name, v_zone), v_name, v_zone, v_lat, v_lng, 100);
      v_added := v_added + 1;
    end if;
  end loop;
  perform app_private.audit_write(v_actor, 'area.imported', 'area', 'list', jsonb_build_object('added', v_added, 'moved', v_moved, 'skipped', jsonb_array_length(v_bad)));
  return jsonb_build_object('added', v_added, 'moved', v_moved, 'skipped', v_bad);
end $$;
grant execute on function public.areas_import(jsonb) to authenticated;

drop function public.delivery_point_upsert(uuid, text, text, boolean, integer);
drop function public.list_delivery_points();
create function public.delivery_point_upsert(p_id uuid, p_label text, p_instructions text, p_active boolean, p_sort integer, p_area uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_id uuid;
begin
  if p_area is not null and not exists (select 1 from public.areas where id = p_area) then raise exception 'unknown area' using errcode = 'P0002'; end if;
  if p_id is null then
    insert into public.approved_delivery_points (label, instructions, is_active, sort_order, area_id)
    values (btrim(p_label), nullif(btrim(p_instructions), ''), coalesce(p_active, true), coalesce(p_sort, 0), p_area) returning id into v_id;
  else
    update public.approved_delivery_points set label = btrim(p_label), instructions = nullif(btrim(p_instructions), ''),
      is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, 0), area_id = p_area where id = p_id returning id into v_id;
    if v_id is null then raise exception 'unknown delivery point' using errcode = 'P0002'; end if;
  end if;
  perform app_private.audit_write(v_actor, 'delivery_point.saved', 'delivery_point', v_id::text, '{}'::jsonb);
  return v_id;
end $$;
grant execute on function public.delivery_point_upsert(uuid, text, text, boolean, integer, uuid) to authenticated;

-- ------------------------------------------------------------------ a customer's addresses
create table public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null check (char_length(label) between 2 and 40),
  area_id uuid not null references public.areas(id),
  spot_id uuid references public.approved_delivery_points(id) on delete set null,
  street text not null check (char_length(street) between 1 and 160),
  landmark text check (landmark is null or char_length(landmark) <= 120),
  receiver_name text check (receiver_name is null or char_length(receiver_name) between 2 and 80),
  receiver_phone_cipher text check (receiver_phone_cipher is null or char_length(receiver_phone_cipher) between 20 and 400),
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_addresses_pin check ((lat is null) = (lng is null))
);
create index customer_addresses_user_idx on public.customer_addresses (user_id, created_at);
create unique index customer_addresses_one_default on public.customer_addresses (user_id) where is_default;
alter table public.customer_addresses enable row level security;
create trigger customer_addresses_touch before update on public.customer_addresses for each row execute function app_private.touch_updated_at();

create function public.address_list() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label, 'area_id', a.id, 'area', a.name, 'zone', a.zone, 'area_active', a.is_active,
            'spot_id', d.id, 'spot', d.label, 'street', c.street, 'landmark', c.landmark, 'receiver_name', c.receiver_name,
            'receiver_phone_cipher', c.receiver_phone_cipher, 'lat', c.lat, 'lng', c.lng, 'is_default', c.is_default) order by c.is_default desc, c.created_at), '[]'::jsonb)
          from public.customer_addresses c join public.areas a on a.id = c.area_id left join public.approved_delivery_points d on d.id = c.spot_id
         where c.user_id = v_actor);
end $$;
grant execute on function public.address_list() to authenticated;

create function public.address_save(p_id uuid, p_label text, p_area uuid, p_spot uuid, p_street text, p_landmark text, p_receiver_name text,
  p_receiver_phone_cipher text, p_lat double precision, p_lng double precision, p_default boolean)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_id uuid := p_id; v_area public.areas%rowtype; v_first boolean; v_street text := btrim(coalesce(p_street, ''));
begin
  if p_label is null or char_length(btrim(p_label)) not between 2 and 40 then raise exception 'invalid_label' using errcode = '22023'; end if;
  select * into v_area from public.areas where id = p_area and is_active;
  if not found then raise exception 'unknown_area' using errcode = '22023'; end if;
  if p_spot is not null and not exists (select 1 from public.approved_delivery_points d where d.id = p_spot and d.is_active and d.area_id = p_area) then
    raise exception 'unknown_spot' using errcode = '22023';
  end if;
  -- a known place needs no street. Its name is written down here too, so the address still says where it is if Creed takes the place off the list
  if p_spot is not null and v_street = '' then select d.label into v_street from public.approved_delivery_points d where d.id = p_spot; end if;
  if char_length(v_street) not between (case when p_spot is null then 3 else 1 end) and 160 then raise exception 'invalid_street' using errcode = '22023'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'invalid_pin' using errcode = '22023'; end if;
  -- the pin must be in the area that was chosen, or the delivery price would be wrong
  if p_lat is not null and app_private.haversine_m(p_lat, p_lng, v_area.lat, v_area.lng) > 8000 then raise exception 'pin_outside_area' using errcode = '22023'; end if;
  if p_id is null then
    if (select count(*) from public.customer_addresses where user_id = v_actor) >= 10 then raise exception 'too_many_addresses' using errcode = '22023'; end if;
  elsif not exists (select 1 from public.customer_addresses where id = p_id and user_id = v_actor) then
    raise exception 'unknown address' using errcode = 'P0002';
  end if;
  v_first := not exists (select 1 from public.customer_addresses where user_id = v_actor and id is distinct from p_id);
  if coalesce(p_default, false) or v_first then update public.customer_addresses set is_default = false where user_id = v_actor and is_default; end if;
  if p_id is null then
    insert into public.customer_addresses (user_id, label, area_id, spot_id, street, landmark, receiver_name, receiver_phone_cipher, lat, lng, is_default)
      values (v_actor, btrim(p_label), p_area, p_spot, v_street, nullif(btrim(coalesce(p_landmark, '')), ''), nullif(btrim(coalesce(p_receiver_name, '')), ''),
              nullif(p_receiver_phone_cipher, ''), p_lat, p_lng, coalesce(p_default, false) or v_first) returning id into v_id;
  else
    update public.customer_addresses set label = btrim(p_label), area_id = p_area, spot_id = p_spot, street = v_street,
           landmark = nullif(btrim(coalesce(p_landmark, '')), ''), receiver_name = nullif(btrim(coalesce(p_receiver_name, '')), ''),
           receiver_phone_cipher = nullif(p_receiver_phone_cipher, ''), lat = p_lat, lng = p_lng, is_default = coalesce(p_default, false) or v_first
     where id = p_id and user_id = v_actor;
  end if;
  return v_id;
end $$;
grant execute on function public.address_save(uuid, text, uuid, uuid, text, text, text, text, double precision, double precision, boolean) to authenticated;

create function public.address_delete(p_id uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_was boolean;
begin
  delete from public.customer_addresses where id = p_id and user_id = v_actor returning is_default into v_was;
  if not found then raise exception 'unknown address' using errcode = 'P0002'; end if;
  if v_was then
    update public.customer_addresses set is_default = true
     where id = (select id from public.customer_addresses where user_id = v_actor order by created_at limit 1);
  end if;
end $$;
grant execute on function public.address_delete(uuid) to authenticated;

-- ------------------------------------------------------------------ where a shop is and how it delivers
alter table public.vendors
  add column area_id uuid references public.areas(id),
  add column lat double precision check (lat is null or lat between -90 and 90),
  add column lng double precision check (lng is null or lng between -180 and 180),
  add column delivery_by text not null default 'creed' check (delivery_by in ('creed', 'shop')),
  add column max_delivery_km integer check (max_delivery_km is null or max_delivery_km between 1 and 60),
  add column free_delivery_over_kobo bigint check (free_delivery_over_kobo is null or free_delivery_over_kobo between 100000 and 100000000),
  add column commission_bps integer check (commission_bps is null or commission_bps between 0 and 3000),
  add constraint vendors_pin check ((lat is null) = (lng is null));
create index vendors_area_idx on public.vendors (area_id) where status = 'approved';
comment on column public.vendors.delivery_by is 'creed: a Creed rider carries it and Creed collects the fee. shop: the shop''s own rider carries it and the shop keeps the fee.';
comment on column public.vendors.delivery_fee_kobo is 'Only for shops with their own riders: a flat fee. Empty means the Creed distance price.';
comment on column public.vendors.commission_bps is 'A special commission for this shop. Empty means the normal rate in Settings.';

drop trigger if exists vendors_delivery_fee_from_application on public.vendors;
drop function app_private.vendor_delivery_fee_from_application();
drop function public.vendor_set_delivery_fee(uuid, integer);
alter table public.vendors drop constraint vendors_delivery_fee_kobo_check;
alter table public.vendors alter column delivery_fee_kobo drop not null, alter column delivery_fee_kobo drop default;
alter table public.vendors add constraint vendors_delivery_fee_kobo_check check (delivery_fee_kobo is null or delivery_fee_kobo between 0 and 2000000);
alter table public.vendor_applications drop column delivery_fee_kobo;
alter table public.vendor_applications
  add column area_id uuid references public.areas(id),
  add column delivery_by text not null default 'creed' check (delivery_by in ('creed', 'shop'));

create function app_private.shop_place_from_application() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_a record;
begin
  if new.area_id is not null then return new; end if;
  select a.area_id, a.delivery_by into v_a from public.vendor_applications a where a.applicant_id = new.owner_id order by a.created_at desc limit 1;
  if found then new.area_id := v_a.area_id; new.delivery_by := v_a.delivery_by; end if;
  return new;
end $$;
create trigger vendors_place_from_application before insert on public.vendors for each row execute function app_private.shop_place_from_application();

create function public.vendor_set_location(p_vendor uuid, p_area uuid, p_address text, p_lat double precision, p_lng double precision)
returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_area public.areas%rowtype;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  select * into v_area from public.areas where id = p_area and is_active;
  if not found then raise exception 'unknown_area' using errcode = '22023'; end if;
  if p_address is null or char_length(btrim(p_address)) not between 3 and 200 then raise exception 'invalid_address' using errcode = '22023'; end if;
  if (p_lat is null) <> (p_lng is null) then raise exception 'invalid_pin' using errcode = '22023'; end if;
  if p_lat is not null and app_private.haversine_m(p_lat, p_lng, v_area.lat, v_area.lng) > 8000 then raise exception 'pin_outside_area' using errcode = '22023'; end if;
  update public.vendors set area_id = p_area, pickup_location_text = btrim(p_address), lat = p_lat, lng = p_lng where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.location_set', 'vendor', p_vendor::text, jsonb_build_object('area', v_area.slug, 'pin', p_lat is not null));
end $$;
grant execute on function public.vendor_set_location(uuid, uuid, text, double precision, double precision) to authenticated;

create function public.vendor_set_delivery(p_vendor uuid, p_by text, p_fee_kobo bigint, p_max_km integer, p_free_over_kobo bigint)
returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_by is null or p_by not in ('creed', 'shop') then raise exception 'invalid_delivery' using errcode = '22023'; end if;
  if p_fee_kobo is not null and p_fee_kobo not between 0 and 2000000 then raise exception 'invalid_delivery_fee' using errcode = '22023'; end if;
  if p_max_km is not null and p_max_km not between 1 and 60 then raise exception 'invalid_distance' using errcode = '22023'; end if;
  if p_free_over_kobo is not null and p_free_over_kobo not between 100000 and 100000000 then raise exception 'invalid_free_delivery' using errcode = '22023'; end if;
  update public.vendors set delivery_by = p_by, delivery_fee_kobo = case when p_by = 'shop' then p_fee_kobo end,
         max_delivery_km = p_max_km, free_delivery_over_kobo = p_free_over_kobo where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.delivery_set', 'vendor', p_vendor::text,
    jsonb_build_object('by', p_by, 'fee_kobo', p_fee_kobo, 'max_km', p_max_km, 'free_over_kobo', p_free_over_kobo));
end $$;
grant execute on function public.vendor_set_delivery(uuid, text, bigint, integer, bigint) to authenticated;

create function public.admin_set_vendor_commission(p_vendor uuid, p_bps integer, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_old integer;
begin
  if p_bps is not null and p_bps not between 0 and 3000 then raise exception 'invalid_commission' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 500 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform app_private.require_fresh_code();
  select commission_bps into v_old from public.vendors where id = p_vendor for update;
  if not found then raise exception 'unknown vendor' using errcode = 'P0002'; end if;
  update public.vendors set commission_bps = p_bps where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.commission_set', 'vendor', p_vendor::text, jsonb_build_object('old', v_old, 'new', p_bps, 'reason', btrim(p_reason)));
end $$;
grant execute on function public.admin_set_vendor_commission(uuid, integer, text) to authenticated;

-- applying to open a shop now says where the shop is and who will carry its orders
drop function public.submit_vendor_application(text, text, uuid, text, text, boolean, uuid[], text);
create function public.submit_vendor_application(p_business_name text, p_phone text, p_category uuid, p_description text, p_pickup text, p_accept boolean,
  p_extra_categories uuid[] default '{}'::uuid[], p_other_category text default null, p_area uuid default null, p_delivery_by text default 'creed')
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_id uuid; v_extra uuid[];
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_accept is distinct from true then raise exception 'terms_not_accepted' using errcode = '22023'; end if;
  if exists (select 1 from public.vendor_staff vs where vs.user_id = v_actor) then raise exception 'already_a_vendor' using errcode = '23505'; end if;
  if not exists (select 1 from public.categories c where c.id = p_category and c.is_active) then raise exception 'unknown_category' using errcode = '22023'; end if;
  if p_area is not null and not exists (select 1 from public.areas a where a.id = p_area and a.is_active) then raise exception 'unknown_area' using errcode = '22023'; end if;
  if coalesce(p_delivery_by, 'creed') not in ('creed', 'shop') then raise exception 'invalid_delivery' using errcode = '22023'; end if;
  v_extra := coalesce((select array_agg(distinct c.id) from public.categories c
                        where c.id = any (coalesce(p_extra_categories, '{}')) and c.is_active and c.id <> p_category), '{}');
  if cardinality(coalesce(p_extra_categories, '{}')) > 8 then raise exception 'too_many_categories' using errcode = '22023'; end if;
  begin
    insert into public.vendor_applications (applicant_id, business_name, contact_phone, category_id, description, pickup_location_text,
                                            terms_accepted_at, extra_category_ids, other_category, area_id, delivery_by)
    values (v_actor, btrim(p_business_name), btrim(p_phone), p_category, btrim(p_description), btrim(p_pickup), now(),
            v_extra, nullif(btrim(coalesce(p_other_category, '')), ''), p_area, coalesce(p_delivery_by, 'creed'))
    returning id into v_id;
  exception when unique_violation then raise exception 'application_pending' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'vendor_application.submitted', 'vendor_application', v_id::text, jsonb_build_object('categories', 1 + cardinality(v_extra)));
  return v_id;
end $$;
grant execute on function public.submit_vendor_application(text, text, uuid, text, text, boolean, uuid[], text, uuid, text) to authenticated;

-- ------------------------------------------------------------------ what a delivery costs
-- One table of rules for settings: this migration adds the delivery and pay settings to it.
create or replace function app_private.setting_rule(p_key text) returns table(kind text, lo bigint, hi bigint, choices text[]) language sql immutable set search_path to '' as $$
  select r.kind, r.lo, r.hi, r.choices from (values
    ('platform_fee_bps', 'int', 0::bigint, 0::bigint, null::text[]),
    ('vendor_commission_bps', 'int', 0, 3000, null),
    ('unpaid_order_expiry_minutes', 'int', 5, 1440, null),
    ('max_cart_item_quantity', 'int', 1, 500, null),
    ('handover_token_ttl_minutes', 'int', 5, 720, null),
    ('location_max_accuracy_m', 'int', 5, 500, null),
    ('location_max_age_seconds', 'int', 5, 600, null),
    ('location_min_interval_seconds', 'int', 1, 60, null),
    ('location_stale_after_seconds', 'int', 10, 600, null),
    ('arrival_max_accuracy_m', 'int', 5, 200, null),
    ('arrival_max_age_seconds', 'int', 5, 120, null),
    ('default_geofence_radius_m', 'int', 10, 500, null),
    ('location_history_retention_hours', 'int', 1, 720, null),
    ('delivery_proof_ttl_minutes', 'int', 5, 120, null),
    ('refund_support_approval_limit_kobo', 'int', 0, 100000000, null),
    ('typed_signature_enabled', 'bool', null, null, null),
    ('refund_fee_policy', 'enum', null, null, array['none', 'proportional_service_fee']),
    ('return_policy', 'return_policy', null, null, null),
    ('mock_payments_enabled', 'locked', null, null, null),
    ('rider_terms_current_version', 'locked', null, null, null),
    ('location_send_interval_seconds', 'int', 5, 300, null),
    ('vendor_response_hours', 'int', 1, 48, null),
    ('pay_on_delivery_enabled', 'bool', null, null, null),
    ('pay_on_delivery_max_kobo', 'int', 100000, 100000000, null),
    ('ordering_open', 'bool', null, null, null),
    ('payment_split_enabled', 'bool', null, null, null),
    ('vendor_invite_only', 'bool', null, null, null),
    -- delivery price
    ('delivery_base_kobo', 'int', 0, 1000000, null),
    ('delivery_base_km', 'int', 0, 20, null),
    ('delivery_per_km_kobo', 'int', 0, 200000, null),
    ('delivery_max_km', 'int', 1, 100, null),
    ('rider_share_bps', 'int', 0, 10000, null),
    -- offers
    ('referral_enabled', 'bool', null, null, null),
    ('referral_give_kobo', 'int', 0, 1000000, null),
    ('referral_get_kobo', 'int', 0, 1000000, null),
    ('referral_min_order_kobo', 'int', 0, 100000000, null),
    ('boost_enabled', 'bool', null, null, null),
    ('boost_day_price_kobo', 'int', 10000, 10000000, null),
    ('cart_reminders_enabled', 'bool', null, null, null),
    ('birthday_gift_kobo', 'int', 0, 1000000, null),
    ('monthly_goal_kobo', 'int', 1000000, 999999999999, null),
    -- safety
    ('bank_change_wait_hours', 'int', 0, 168, null),
    ('staff_refund_day_kobo', 'int', 1000000, 10000000000, null)
  ) as r(key, kind, lo, hi, choices) where r.key = p_key
$$;
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_platform_setting';
  d := replace(d, '^[0-9]{1,9}$', '^[0-9]{1,12}$');
  execute d;
end $$;

insert into public.platform_settings (key, value, note) values
  ('delivery_base_kobo', '70000', 'Delivery price for a short trip, in kobo. 70000 is 700 naira.'),
  ('delivery_base_km', '2', 'How many kilometres the short-trip price covers.'),
  ('delivery_per_km_kobo', '13000', 'Added for every kilometre after that, in kobo. 13000 is 130 naira.'),
  ('delivery_max_km', '35', 'The longest delivery we take, in kilometres.'),
  ('rider_share_bps', '8000', 'The part of the delivery price that goes to the Creed rider. 8000 means 80%.');

-- The price of a trip. Rounded up to the next 50 naira, so nobody pays 1,387. Only arithmetic, so a list can ask it for every shop at once.
create function app_private.trip_price(p_metres double precision, p_base bigint, p_base_km bigint, p_per_km bigint) returns bigint
language sql immutable parallel safe as $$
  select (ceil((p_base + greatest(coalesce(p_metres, 0) / 1000.0 - p_base_km, 0) * p_per_km) / 5000.0) * 5000)::bigint
$$;
create function app_private.delivery_price(p_metres double precision) returns bigint language sql stable security definer set search_path to '' as $$
  select app_private.trip_price(p_metres, app_private.setting_int('delivery_base_kobo', 70000), app_private.setting_int('delivery_base_km', 2), app_private.setting_int('delivery_per_km_kobo', 13000))
$$;

-- By road a trip in Kaduna is about 1.3 times the straight line.
create function app_private.road_metres(p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
returns double precision language sql immutable parallel safe as $$
  -- the same as haversine_m * 1.3. Only arithmetic, and nothing "set": then Postgres works it out inside a query, which counts when a list asks it for every shop
  select round((2 * 6371000 * asin(least(1, sqrt(power(sin(radians(p_lat2 - p_lat1) / 2), 2)
           + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)))) * 1.3)::numeric)::double precision
$$;

create function app_private.shop_point(p_vendor uuid, out lat double precision, out lng double precision) language sql stable security definer set search_path to '' as $$
  select coalesce(v.lat, a.lat, 10.5175), coalesce(v.lng, a.lng, 7.4306) from public.vendors v left join public.areas a on a.id = v.area_id where v.id = p_vendor
$$;

create function app_private.address_point(p_address uuid, out lat double precision, out lng double precision, out kind text) language sql stable security definer set search_path to '' as $$
  select coalesce(c.lat, d.lat, a.lat), coalesce(c.lng, d.lng, a.lng), case when c.lat is not null then 'pin' when d.lat is not null then 'spot' else 'area' end
    from public.customer_addresses c join public.areas a on a.id = c.area_id left join public.approved_delivery_points d on d.id = c.spot_id where c.id = p_address
$$;

-- The delivery part of a bill: what it costs, what the customer pays, and what the shop pays when it offers free delivery.
create function app_private.delivery_quote(p_vendor uuid, p_lat double precision, p_lng double precision, p_goods_kobo bigint, p_shop_can_pay_kobo bigint)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; s record; v_m double precision; v_cost bigint; v_shop bigint := 0; v_fee bigint; v_max int;
begin
  select * into v from public.vendors where id = p_vendor;
  select * into s from app_private.shop_point(p_vendor);
  v_m := app_private.road_metres(s.lat, s.lng, p_lat, p_lng);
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

-- "How much to bring it to Barnawa?" for a shop page, before anybody signs in.
create function public.delivery_estimate(p_slug text, p_area uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_vendor uuid; a public.areas%rowtype;
begin
  select id into v_vendor from public.vendors where slug = p_slug and status = 'approved';
  select * into a from public.areas where id = p_area and is_active;
  if v_vendor is null or a.id is null then return null; end if;
  return app_private.delivery_quote(v_vendor, a.lat, a.lng, 0, 0) || jsonb_build_object('area', a.name);
end $$;
grant execute on function public.delivery_estimate(text, uuid) to anon, authenticated;
