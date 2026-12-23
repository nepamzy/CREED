-- Creed: everything a shop's own pages read, each page in one question to the database.
-- All of it is for people who work in that shop, signed in; a suspended shop can still read, it only cannot change anything.

create function app_private.require_shop_reader(p_vendor uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_role text;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select vs.staff_role into v_role from public.vendor_staff vs where vs.vendor_id = p_vendor and vs.user_id = (select auth.uid());
  if v_role is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_role;
end $$;

create function app_private.photo_version(p_product uuid) returns bigint
language sql stable security definer set search_path to '' as $$
  select extract(epoch from i.updated_at)::bigint from public.product_images i where i.product_id = p_product
$$;

-- An order the shop ever had to deal with: it was paid, or it is paid at the door.
create function app_private.order_reached_shop(p_order uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.order_status_history h where h.order_id = p_order and h.to_status = 'PAID')
$$;

-- The shop's first page: what needs doing now, how it is selling, and what would make it sell more.
create function public.shop_home(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_role text := app_private.require_shop_reader(p_vendor); v_today timestamptz; v_from timestamptz; v_week timestamptz; v_before timestamptz;
begin
  select * into v from public.vendors where id = p_vendor;
  v_today := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  v_from := v_today - interval '13 days'; v_week := v_today - interval '6 days'; v_before := v_week - interval '7 days';
  return (
    with sold as (select o.id, o.created_at, o.items_total_kobo - o.discount_kobo as kobo from public.orders o
                   where o.vendor_id = p_vendor and o.created_at >= v_today - interval '29 days' and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')),
         mine as (select p.*, exists (select 1 from public.product_images i where i.product_id = p.id) as has_photo from public.products p where p.vendor_id = p_vendor and p.status = 'active'),
         open_orders as (select o.id, o.status, o.fulfilment, o.created_at from public.orders o
                          where o.vendor_id = p_vendor and o.status in ('PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKUP_AWAITING_HANDOVER'))
    select jsonb_build_object(
      'shop', jsonb_build_object('name', v.name, 'slug', v.slug, 'status', v.status, 'role', v_role, 'paused', v.temporarily_closed,
        'open_now', app_private.vendor_is_open(v.id), 'opens_at', app_private.vendor_opens_at(v.id, now()),
        'rating_tenths', case when v.rating_count > 0 then round(v.rating_sum * 10.0 / v.rating_count)::int end, 'rating_count', v.rating_count,
        'followers', (select count(*) from public.shop_follows f where f.vendor_id = v.id),
        'saved', (select count(*) from public.wishlist_items w join mine m on m.id = w.product_id)),
      'today', (select jsonb_build_object('orders', count(*), 'sales_kobo', coalesce(sum(s.kobo), 0)) from sold s where s.created_at >= v_today),
      'week', (select jsonb_build_object('orders', count(*), 'sales_kobo', coalesce(sum(s.kobo), 0)) from sold s where s.created_at >= v_week),
      'week_before', (select jsonb_build_object('orders', count(*), 'sales_kobo', coalesce(sum(s.kobo), 0)) from sold s where s.created_at >= v_before and s.created_at < v_week),
      'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(x.n, 0), 'sales_kobo', coalesce(x.k, 0)) order by d)
                   from generate_series((v_from at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
                   left join (select (s.created_at at time zone 'Africa/Lagos')::date as day, count(*) as n, sum(s.kobo) as k from sold s group by 1) x on x.day = d::date),
      'balance_kobo', app_private.shop_balance(p_vendor),
      'todo', jsonb_build_object(
        'new', (select count(*) from open_orders o where o.status in ('PAID', 'VENDOR_REVIEW')),
        'waiting_since', (select min(o.created_at) from open_orders o where o.status in ('PAID', 'VENDOR_REVIEW')),
        'preparing', (select count(*) from open_orders o where o.status in ('ACCEPTED', 'PREPARING')),
        'pickups', (select count(*) from open_orders o where o.status = 'PICKUP_AWAITING_HANDOVER' or (o.status = 'READY' and o.fulfilment = 'pickup')),
        'riders', (select count(*) from open_orders o where o.fulfilment = 'delivery' and o.status in ('READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED')),
        'returns', (select count(*) from public.return_requests r join public.orders o on o.id = r.order_id where o.vendor_id = p_vendor and r.status = 'approved')),
      'setup', jsonb_build_object(
        'items', (select count(*) from mine), 'without_photo', (select count(*) from mine m where not m.has_photo),
        'hours', exists (select 1 from public.store_hours h where h.vendor_id = p_vendor),
        'bank', exists (select 1 from public.vendor_bank_accounts b where b.vendor_id = p_vendor),
        'banner', exists (select 1 from public.vendor_banners b where b.vendor_id = p_vendor),
        'pin', v.lat is not null,
        'deals', (select count(*) from mine m where m.deal_ends_at > now()),
        'codes', (select count(*) from public.promo_codes c where c.vendor_id = p_vendor and c.is_active and (c.ends_at is null or c.ends_at > now()))),
      'low', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'left', m.stock_quantity, 'photo', app_private.photo_version(m.id)) order by m.stock_quantity, m.sold_count desc)
                         from (select * from mine x where x.is_available and x.stock_quantity <= 3 order by x.stock_quantity, x.sold_count desc limit 6) m), '[]'::jsonb),
      'best', coalesce((select jsonb_agg(jsonb_build_object('id', b.product_id, 'name', b.name, 'pieces', b.pieces, 'sales_kobo', b.kobo, 'photo', app_private.photo_version(b.product_id)) order by b.kobo desc)
                          from (select i.product_id, max(i.product_name) as name, sum(i.quantity)::bigint as pieces, sum(i.line_total_kobo)::bigint as kobo
                                  from public.order_items i join sold s on s.id = i.order_id group by i.product_id order by sum(i.line_total_kobo) desc limit 5) b), '[]'::jsonb),
      -- words at least three searches used and no shop had: an idea of what to stock
      'wanted', coalesce((select jsonb_agg(jsonb_build_object('words', w.words, 'times', w.n) order by w.n desc, w.words)
                            from (select s.words, count(*) as n from public.search_log s where s.found = 0 and s.created_at > now() - interval '30 days' group by s.words having count(*) >= 3 order by count(*) desc, s.words limit 8) w), '[]'::jsonb)));
end $$;

-- The shop's orders as cards. 'open' lists every unfinished order, oldest first, so none can be lost; 'done' lists the rest, newest first.
create function public.shop_orders(p_vendor uuid, p_view text default 'open', p_page integer default 1, p_search text default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_size int := case when p_view = 'done' then 20 else 60 end; v_off int; v_rows jsonb; v_n int; v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform app_private.require_shop_reader(p_vendor);
  select * into v from public.vendors where id = p_vendor;
  v_off := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * v_size;
  with picked as (
    select o.* from public.orders o
     where o.vendor_id = p_vendor and o.status <> 'PENDING_PAYMENT'
       and (o.status in ('COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR')) = (p_view = 'done')
       and (o.status <> 'CANCELLED' or app_private.order_reached_shop(o.id))
       and (v_q is null or o.order_number ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
            or exists (select 1 from public.order_items i where i.order_id = o.id and i.product_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'))
     order by case when p_view = 'done' then null else o.status <> 'PAID' end, case when p_view = 'done' then null else o.created_at end, o.created_at desc offset v_off limit v_size + 1)
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
      'id', o.id, 'number', o.order_number, 'status', o.status, 'fulfilment', o.fulfilment, 'placed_at', o.created_at,
      'paid_at', (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID'),
      'finished_at', case when p_view = 'done' then o.updated_at end,
      'prep_minutes', o.prep_minutes_snapshot,
      'auto_ready_at', case when o.status in ('ACCEPTED', 'PREPARING') and v.auto_ready_enabled then
         (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID') + make_interval(mins => v.auto_ready_minutes) end,
      'customer', coalesce((select d.full_name from public.profile_details d where d.user_id = o.customer_id), (select n.display_name from public.profiles n where n.id = o.customer_id)),
      'at_door', o.payment_timing = 'on_delivery',
      'paid', o.payment_timing <> 'on_delivery' or exists (select 1 from public.payment_transactions t where t.order_id = o.id and t.status = 'succeeded'),
      'total_kobo', o.total_kobo, 'goods_kobo', o.items_total_kobo, 'discount_kobo', o.discount_kobo, 'promo_code', case when o.discount_kobo > 0 then o.promo_code end,
      'commission_kobo', o.commission_kobo, 'shop_delivery_kobo', o.shop_delivery_kobo, 'delivery_fee_kobo', case when o.delivery_by = 'shop' then o.delivery_fee_kobo else 0 end, 'due_kobo', o.vendor_due_kobo,
      'delivery_by', o.delivery_by, 'note', case when o.delivery_by = 'shop' then o.rider_note end,
      'area', (select d.area from public.order_destinations d where d.order_id = o.id),
      'chosen_rider', o.assigned_rider_id,
      'rider', (select jsonb_build_object('name', r.full_name, 'status', a.status, 'vehicle', r.vehicle_type, 'plate', r.plate) from public.delivery_assignments a join public.rider_profiles r on r.user_id = a.rider_id
                 where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route', 'completed') order by a.assignment_no desc limit 1),
      'reason', case when o.status in ('CANCELLED', 'REFUND_PENDING', 'REFUNDED') then (select h.reason from public.order_status_history h where h.order_id = o.id and h.reason is not null order by h.id desc limit 1) end,
      'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'product_id', i.product_id, 'name', i.product_name, 'quantity', i.quantity, 'line_kobo', i.line_total_kobo, 'photo', app_private.photo_version(i.product_id),
                   'options', (select coalesce(jsonb_agg(x ->> 'name'), '[]'::jsonb) from jsonb_array_elements(case when jsonb_typeof(i.options) = 'array' then i.options else '[]'::jsonb end) x)) order by i.product_name)
                 from public.order_items i where i.order_id = o.id)
    ) order by case when p_view = 'done' then null else o.status <> 'PAID' end, case when p_view = 'done' then null else o.created_at end, o.created_at desc), '[]'::jsonb) into v_n, v_rows from picked o;
  return jsonb_build_object('rows', case when v_n > v_size then v_rows - v_size else v_rows end, 'more', v_n > v_size,
    -- all of them, whatever page is open: for the bell and for "how many are left"
    'new_ids', case when p_view = 'done' then '[]'::jsonb else (select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (select o.id from public.orders o where o.vendor_id = p_vendor and o.status = 'PAID' order by o.created_at desc limit 200) x) end,
    'to_do', case when p_view = 'done' then 0 else (select count(*) from public.orders o where o.vendor_id = p_vendor
                and o.status not in ('PENDING_PAYMENT', 'COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR')) end,
    'auto_ready', v.auto_ready_enabled);
end $$;

-- The shop's items with everything the list shows.
create function public.shop_items(p_vendor uuid, p_search text default null, p_show text default 'all', p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_size int := 40; v_off int; v_q text := nullif(btrim(coalesce(p_search, '')), '');
begin
  perform app_private.require_shop_reader(p_vendor);
  v_off := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * v_size;
  return (
    with mine as (
      select p.*, app_private.photo_version(p.id) as photo, (p.deal_price_kobo is not null and p.deal_ends_at > now()) as deal,
             (not p.is_available or p.stock_quantity = 0) as gone
        from public.products p where p.vendor_id = p_vendor and p.status = 'active'),
    hit as (select * from mine m where (v_q is null or m.name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%' or m.section ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%')
              and case p_show when 'deals' then m.deal when 'gone' then m.gone when 'photo' then m.photo is null else true end),
    page as (select * from hit order by lower(coalesce(section, 'zzz')), lower(name), id offset v_off limit v_size)
    select jsonb_build_object(
      'counts', (select jsonb_build_object('all', count(*), 'deals', count(*) filter (where m.deal), 'gone', count(*) filter (where m.gone), 'photo', count(*) filter (where m.photo is null)) from mine m),
      'found', (select count(*) from hit),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'section', p.section, 'unit', p.unit, 'condition', p.condition,
          'category', (select c.name from public.categories c where c.id = p.category_id),
          'price_kobo', p.price_kobo, 'deal_kobo', case when p.deal then p.deal_price_kobo end, 'deal_starts_at', case when p.deal then p.deal_starts_at end, 'deal_ends_at', case when p.deal then p.deal_ends_at end,
          'available', p.is_available, 'stock', p.stock_quantity, 'photo', p.photo, 'sold', p.sold_count,
          'saved', (select count(*) from public.wishlist_items w where w.product_id = p.id),
          'rating_tenths', case when p.rating_count > 0 then round(p.rating_sum * 10.0 / p.rating_count)::int end,
          'sponsored_until', (select max(b.ends_at) from public.boosts b where b.product_id = p.id and b.status = 'active' and b.ends_at > now()))
          order by lower(coalesce(p.section, 'zzz')), lower(p.name), p.id) from page p), '[]'::jsonb)));
end $$;

-- One item for the editor.
create function public.shop_item(p_product uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare p public.products%rowtype;
begin
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into p from public.products where id = p_product and status = 'active';
  if not found then return null; end if;
  perform app_private.require_shop_reader(p.vendor_id);
  return jsonb_build_object('id', p.id, 'vendor_id', p.vendor_id, 'name', p.name, 'description', p.description, 'section', p.section, 'price_kobo', p.price_kobo,
    'available', p.is_available, 'stock', p.stock_quantity, 'category_id', p.category_id, 'condition', p.condition, 'unit', p.unit,
    'sold', p.sold_count, 'saved', (select count(*) from public.wishlist_items w where w.product_id = p.id),
    'price_raised_at', case when p.price_raised_at > now() - interval '7 days' then p.price_raised_at end,
    'deal', case when p.deal_price_kobo is not null and p.deal_ends_at > now() then jsonb_build_object('price_kobo', p.deal_price_kobo, 'starts_at', p.deal_starts_at, 'ends_at', p.deal_ends_at) end,
    'photos', (select coalesce(jsonb_object_agg(x.slot, x.v), '{}'::jsonb) from (
        select 0 as slot, extract(epoch from i.updated_at)::bigint as v from public.product_images i where i.product_id = p.id
        union all select f.slot, extract(epoch from f.updated_at)::bigint from public.product_photos f where f.product_id = p.id) x),
    'bulk', (select coalesce(jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) order by b.min_qty), '[]'::jsonb) from public.product_bulk_prices b where b.product_id = p.id),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'min', g.min_select, 'max', g.max_select,
        'options', (select coalesce(jsonb_agg(jsonb_build_object('name', o.name, 'price_kobo', o.price_delta_kobo, 'available', o.is_available) order by o.sort_order), '[]'::jsonb) from public.product_options o where o.group_id = g.id))
        order by g.sort_order), '[]'::jsonb) from public.product_option_groups g where g.product_id = p.id));
end $$;

-- The people who work in the shop. Only the owner sees e-mail addresses.
create function public.shop_team(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_role text := app_private.require_shop_reader(p_vendor);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('user_id', vs.user_id, 'role', vs.staff_role, 'since', vs.created_at, 'me', vs.user_id = (select auth.uid()),
            'name', coalesce((select d.full_name from public.profile_details d where d.user_id = vs.user_id), (select p.display_name from public.profiles p where p.id = vs.user_id)),
            'email', case when v_role = 'owner' then (select u.email from auth.users u where u.id = vs.user_id) end) order by vs.created_at), '[]'::jsonb)
            from public.vendor_staff vs where vs.vendor_id = p_vendor);
end $$;

create index if not exists orders_vendor_created_idx on public.orders (vendor_id, created_at desc);
create index if not exists search_log_not_found_idx on public.search_log (created_at) where found = 0;

grant execute on function public.shop_home(uuid) to authenticated;
grant execute on function public.shop_orders(uuid, text, integer, text) to authenticated;
grant execute on function public.shop_items(uuid, text, text, integer) to authenticated;
grant execute on function public.shop_item(uuid) to authenticated;
grant execute on function public.shop_team(uuid) to authenticated;

create function public.shop_banner_version(p_vendor uuid) returns bigint
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_shop_reader(p_vendor);
  return (select extract(epoch from b.updated_at)::bigint from public.vendor_banners b where b.vendor_id = p_vendor);
end $$;
grant execute on function public.shop_banner_version(uuid) to authenticated;
