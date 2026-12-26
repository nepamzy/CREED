-- How many pieces come in one of what is sold: 12 in a pack of yogurt, 6 in a box. One number for the item, and one for each size when it
-- has sizes (the last of the choices that make its kinds). Empty means the shop did not say.

alter table public.products add column pack_count int check (pack_count between 1 and 10000);
alter table public.product_options add column pack_count int check (pack_count between 1 and 10000);

-- p_sizes is { "size name": number }. It is saved after the item itself, so it says everything anew: what is not named is emptied.
create function public.product_packs_set(p_product uuid, p_item int, p_sizes jsonb) returns void
 language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid; v_group uuid; v_sizes jsonb;
begin
  select vendor_id into v_vendor from public.products where id = p_product and status = 'active';
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  p_sizes := coalesce(p_sizes, '{}'::jsonb);
  if jsonb_typeof(p_sizes) <> 'object' or (select count(*) from jsonb_object_keys(p_sizes)) > 20 then
    raise exception 'invalid_pack' using errcode = '22023'; end if;
  if p_item not between 1 and 10000 or exists (select 1 from jsonb_each_text(p_sizes) e where e.value !~ '^[1-9][0-9]{0,3}$|^10000$') then
    raise exception 'invalid_pack' using errcode = '22023'; end if;
  v_sizes := coalesce((select jsonb_object_agg(lower(btrim(e.key)), e.value) from jsonb_each_text(p_sizes) e), '{}'::jsonb);
  update public.products set pack_count = p_item where id = p_product;
  select g.id into v_group from public.product_option_groups g where g.product_id = p_product and g.is_kind order by g.sort_order desc limit 1;
  update public.product_options o set pack_count = case when o.group_id = v_group then (v_sizes ->> lower(o.name))::int end
   where o.group_id in (select g.id from public.product_option_groups g where g.product_id = p_product);
end $$;
revoke all on function public.product_packs_set(uuid, int, jsonb) from public, anon;
grant execute on function public.product_packs_set(uuid, int, jsonb) to authenticated, service_role;

-- Read by the item's page, and by the shop's own form also before the shop is approved.
create function public.product_packs(p_product uuid) returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
declare p public.products%rowtype;
begin
  select x.* into p from public.products x join public.vendors v on v.id = x.vendor_id
   where x.id = p_product and x.status = 'active' and (v.status = 'approved' or x.vendor_id in (select app_private.my_shop_ids()));
  if not found then return null; end if;
  return jsonb_build_object('item', p.pack_count, 'sizes', coalesce((select jsonb_object_agg(o.id, o.pack_count) from public.product_options o
      join public.product_option_groups g on g.id = o.group_id where g.product_id = p.id and o.pack_count is not null), '{}'::jsonb));
end $$;
revoke all on function public.product_packs(uuid) from public;
grant execute on function public.product_packs(uuid) to anon, authenticated, service_role;
