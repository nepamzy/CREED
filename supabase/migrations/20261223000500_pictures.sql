-- One question for one picture. The version is part of a picture's address, and only the right one gets the picture: whoever makes up addresses to
-- keep Creed busy gets the right number back, and nothing is read or drawn for them. Hidden items and closed shops look like items without a picture.
create function public.item_photo(p_product uuid, p_slot integer, p_version bigint) returns jsonb
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
declare v_at timestamptz; v_jpeg bytea; v_now bigint;
begin
  if not exists (select 1 from public.products p join public.vendors v on v.id = p.vendor_id where p.id = p_product and p.status = 'active' and v.status in ('approved', 'pending')) then return null; end if;
  if coalesce(p_slot, 0) = 0 then
    select i.updated_at, i.jpeg into v_at, v_jpeg from public.product_images i where i.product_id = p_product;
  else
    select f.updated_at, f.jpeg into v_at, v_jpeg from public.product_photos f where f.product_id = p_product and f.slot = p_slot;
  end if;
  if v_at is null then return null; end if;
  v_now := extract(epoch from v_at)::bigint;
  return jsonb_build_object('v', v_now, 'jpeg', case when p_version is null or p_version = v_now then encode(v_jpeg, 'base64') end);
end $$;

create function public.shop_banner(p_slug text, p_version bigint) returns jsonb
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
declare v_at timestamptz; v_jpeg bytea; v_now bigint;
begin
  select b.updated_at, b.jpeg into v_at, v_jpeg from public.vendors v join public.vendor_banners b on b.vendor_id = v.id where v.slug = p_slug and v.status in ('approved', 'pending');
  if v_at is null then return null; end if;
  v_now := extract(epoch from v_at)::bigint;
  return jsonb_build_object('v', v_now, 'jpeg', case when p_version is null or p_version = v_now then encode(v_jpeg, 'base64') end);
end $$;
grant execute on function public.item_photo(uuid, integer, bigint), public.shop_banner(text, bigint) to service_role;
