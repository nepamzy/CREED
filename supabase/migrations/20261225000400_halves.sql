-- Some things are bought by the half: half a mudu, one and a half yards, two and a half plates. A shop switches that on for an item.
--
-- The cart and the count of such an item are in half pieces, so every number stays a whole one. Prices stay per whole piece. An order writes
-- what was taken as one line, "1½ mudu", with the price of exactly that. Bills, refunds and messages therefore need to know nothing about halves.

alter table public.products add column halves boolean not null default false;
-- half pieces this line took from the count. Empty for an item that is bought whole.
alter table public.order_items add column half_pieces int check (half_pieces > 0);

-- A count as people say it: 5 half pieces are 2.5.
create function app_private.whole(p_n int, p_halves boolean) returns numeric language sql immutable set search_path to '' as $$
  select case when p_halves then trim_scale(p_n / 2.0) else p_n end
$$;
revoke all on function app_private.whole(int, boolean) from public;
create function app_private.half_words(p_n int, p_unit text) returns text language sql immutable set search_path to '' as $$
  select case when p_n = 1 then '½' else (p_n / 2)::text || case when p_n % 2 = 1 then '½' else '' end end || coalesce(' ' || p_unit, '')
$$;
revoke all on function app_private.half_words(int, text) from public;
-- What stands on the bag in the header. Half a mudu is one thing in it.
create function app_private.cart_pieces(p_user uuid) returns int language sql stable security definer set search_path to '' as $$
  select coalesce(sum(case when p.halves then 1 else i.quantity end), 0)::int from public.carts k join public.cart_items i on i.cart_id = k.id join public.products p on p.id = i.product_id where k.user_id = p_user
$$;
revoke all on function app_private.cart_pieces(uuid) from public;
create function public.cart_count() returns int language plpgsql stable security definer set search_path to '' as $$
begin
  return app_private.cart_pieces(app_private.require_customer());
end $$;
revoke all on function public.cart_count() from public, anon;
grant execute on function public.cart_count() to authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.price_lines(p_vendor uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record; p public.products%rowtype; v_lines jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; v_items bigint := 0; v_regular bigint := 0; v_pieces int := 0;
  v_opts jsonb; v_delta bigint; v_base bigint; v_prob text; v_max int := app_private.setting_int('max_cart_item_quantity', 100)::int; v_seen uuid[] := '{}';
  k public.product_variants%rowtype; v_usual bigint; v_left int; v_slot int; v_part int; v_photo bigint;
begin
  for r in
    select y.*, sum(y.quantity) over (partition by y.product_id) as together, sum(y.quantity) over (partition by y.product_id, y.kind_id) as of_kind from (
      select x.*, (app_private.kind_of(x.product_id, x.option_ids)).id as kind_id from (
      select e.n, nullif(e.v ->> 'item_id', '')::uuid as item_id, (e.v ->> 'product_id')::uuid as product_id, (e.v ->> 'quantity')::int as quantity,
             coalesce((select array_agg(o::uuid order by o) from jsonb_array_elements_text(case when jsonb_typeof(e.v -> 'option_ids') = 'array' then e.v -> 'option_ids' else '[]'::jsonb end) o), '{}'::uuid[]) as option_ids
        from jsonb_array_elements(p_items) with ordinality e(v, n)) x) y order by y.n
  loop
    select * into p from public.products where id = r.product_id and vendor_id = p_vendor;
    if not found then continue; end if;
    if p.status <> 'active' or not p.is_available then
      v_problems := v_problems || jsonb_build_object('code', 'unavailable', 'item_id', r.item_id, 'product_id', p.id, 'name', p.name);
    end if;
    if r.quantity is null or r.quantity < 1 or r.quantity > v_max then
      v_problems := v_problems || jsonb_build_object('code', 'invalid_quantity', 'item_id', r.item_id, 'product_id', p.id, 'name', p.name);
      continue;
    end if;
    v_prob := app_private.selection_problem(p.id, r.option_ids);
    if v_prob is not null then v_problems := v_problems || jsonb_build_object('code', v_prob, 'item_id', r.item_id, 'product_id', p.id, 'name', p.name); end if;
    v_part := case when p.halves then 2 else 1 end;
    if p.kinds > 0 then
      select * into k from public.product_variants v where v.id = r.kind_id;
      v_usual := coalesce(k.price_kobo, p.price_kobo); v_left := k.stock_quantity;
    else
      v_usual := p.price_kobo; v_left := p.stock_quantity;
    end if;
    if v_left is not null and r.of_kind > v_left and not coalesce(r.kind_id, p.id) = any (v_seen) then
      v_problems := v_problems || jsonb_build_object('code', 'out_of_stock', 'item_id', r.item_id, 'product_id', p.id, 'name', p.name, 'left', app_private.whole(v_left, p.halves));
      v_seen := v_seen || coalesce(r.kind_id, p.id);
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'group', g.name, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo) order by g.sort_order, o.sort_order, o.name), '[]'::jsonb),
           coalesce(sum(o.price_delta_kobo), 0) into v_opts, v_delta
      from public.product_options o join public.product_option_groups g on g.id = o.group_id where o.id = any (r.option_ids) and g.product_id = p.id;
    v_base := app_private.kind_price(p, v_usual, case when p.halves then r.together / 2 else r.together end::int);
    select o.photo_slot, extract(epoch from f.updated_at)::bigint into v_slot, v_photo from public.product_options o join public.product_photos f on f.product_id = p.id and f.slot = o.photo_slot
     where p.kinds > 0 and o.id = any (r.option_ids) limit 1;
    v_items := v_items + (v_base + v_delta) * r.quantity / v_part;
    v_regular := v_regular + (v_usual + v_delta) * r.quantity / v_part;
    v_pieces := v_pieces + case when p.halves then 1 else r.quantity end;
    v_lines := v_lines || jsonb_build_object('item_id', r.item_id, 'product_id', p.id, 'name', p.name, 'quantity', r.quantity, 'option_ids', to_jsonb(r.option_ids), 'options', v_opts,
      'variant_id', r.kind_id, 'regular_price_kobo', v_usual, 'base_price_kobo', v_base, 'unit_price_kobo', v_base + v_delta, 'line_total_kobo', (v_base + v_delta) * r.quantity / v_part, 'halves', p.halves, 'unit', p.unit,
      'line_regular_kobo', (v_usual + v_delta) * r.quantity / v_part, 'stock_left', case when v_left <= 10 * v_part then app_private.whole(v_left, p.halves) end, 'photo_slot', coalesce(v_slot, 0),
      'photo', coalesce(v_photo, (select extract(epoch from i.updated_at)::bigint from public.product_images i where i.product_id = p.id)));
  end loop;
  return jsonb_build_object('lines', v_lines, 'problems', v_problems, 'items_total_kobo', v_items, 'regular_total_kobo', v_regular, 'pieces', v_pieces);
end $function$;

CREATE OR REPLACE FUNCTION public.create_orders(p_choices jsonb, p_address uuid, p_key text, p_pod boolean DEFAULT false, p_note text DEFAULT NULL::text, p_promo text DEFAULT NULL::text, p_credit boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid()); v_cart public.carts%rowtype; v_checkout uuid := gen_random_uuid(); q jsonb; g jsonb; a jsonb; l jsonb; v_problems jsonb; v_order uuid; vn public.vendors%rowtype;
  v_expiry int := app_private.setting_int('unpaid_order_expiry_minutes', 30)::int; v_n int := 0; v_out jsonb := '[]'::jsonb; v_no text; v_tot bigint; v_prev jsonb; v_open int; v_pod boolean; v_del boolean; v_promo jsonb; v_half int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key is null or char_length(p_key) not between 8 and 70 then raise exception 'invalid idempotency key' using errcode = '22023'; end if;
  if not app_private.setting_on('ordering_open') and not app_private.has_role('platform_admin') then raise exception 'ordering_closed' using errcode = '22023'; end if;
  if p_note is not null and char_length(btrim(p_note)) > 120 then raise exception 'note_too_long' using errcode = '22023'; end if;

  -- a repeated submit returns the orders already made
  select jsonb_build_object('checkout_id', min(o.checkout_id::text), 'orders', jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
           'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery') order by o.created_at, o.id))
    into v_prev from public.orders o where o.customer_id = v_actor and o.idempotency_key like replace(replace(p_key, '%', ''), '_', '\_') || ':%';
  if v_prev is not null and jsonb_typeof(v_prev -> 'orders') = 'array' then return v_prev; end if;

  select * into v_cart from public.carts where user_id = v_actor for update;
  if not found or not exists (select 1 from public.cart_items where cart_id = v_cart.id) then raise exception 'cart_empty' using errcode = '22023'; end if;
  perform 1 from public.products where id in (select product_id from public.cart_items where cart_id = v_cart.id) order by id for update;
  perform 1 from public.promo_codes where code = upper(regexp_replace(coalesce(p_promo, ''), '[^A-Za-z0-9]', '', 'g')) for update;

  q := app_private.checkout_quote(v_actor, p_choices, p_address, p_pod, p_promo, p_credit);
  if (q ->> 'empty')::boolean then raise exception 'cart_empty' using errcode = '22023'; end if;
  v_problems := q -> 'problems'; v_promo := q -> 'promo'; a := q -> 'address';
  if jsonb_typeof(v_promo) = 'object' and not (v_promo ->> 'ok')::boolean then v_problems := v_problems || jsonb_build_object('code', v_promo ->> 'problem'); end if;
  if jsonb_array_length(v_problems) > 0 then raise exception 'checkout_blocked' using detail = v_problems::text, errcode = 'P0001'; end if;

  for g in select * from jsonb_array_elements(q -> 'groups') loop
    v_n := v_n + 1; v_del := g ->> 'fulfilment' = 'delivery'; v_pod := g ->> 'pay_timing' = 'door';
    select * into vn from public.vendors where id = (g ->> 'vendor_id')::uuid;
    v_no := 'CRD-' || lpad(nextval('public.order_number_seq')::text, 6, '0');
    insert into public.orders (order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_point_id, delivery_point_label, area_id, pickup_location_snapshot, prep_minutes_snapshot,
      items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, creed_discount_kobo, creed_delivery_kobo, gift_kobo, credit_kobo, total_kobo, promo_code,
      delivery_by, distance_m, delivery_cost_kobo, shop_delivery_kobo, rider_pay_kobo, commission_bps, commission_kobo, vendor_due_kobo, idempotency_key, expires_at, checkout_id, rider_note)
    values (v_no, v_actor, vn.id, vn.name, g ->> 'fulfilment', case when v_del then (a ->> 'spot_id')::uuid end, case when v_del then a ->> 'area' end, case when v_del then (a ->> 'area_id')::uuid end,
      vn.pickup_location_text, vn.prep_minutes, (g ->> 'items_total_kobo')::bigint, (g ->> 'delivery_fee_kobo')::bigint, 0, (g ->> 'discount_kobo')::bigint, (g ->> 'creed_discount_kobo')::bigint,
      (g ->> 'creed_delivery_kobo')::bigint, (g ->> 'gift_kobo')::bigint, (g ->> 'credit_kobo')::bigint, (g ->> 'total_kobo')::bigint, case when (g ->> 'promo_kobo')::bigint > 0 then v_promo ->> 'code' end,
      g ->> 'delivery_by', (g ->> 'distance_m')::int, (g ->> 'delivery_cost_kobo')::bigint, (g ->> 'shop_delivery_kobo')::bigint, (g ->> 'rider_pay_kobo')::bigint, (g ->> 'commission_bps')::int,
      (g ->> 'commission_kobo')::bigint, (g ->> 'vendor_due_kobo')::bigint, p_key || ':' || v_n::text, now() + make_interval(mins => v_expiry), v_checkout, case when v_del then nullif(btrim(p_note), '') end)
    returning id, total_kobo into v_order, v_tot;
    if v_del then
      insert into public.order_destinations (order_id, area, zone, street, landmark, spot, instructions, receiver_name, receiver_phone_cipher, lat, lng, kind, radius_m)
        values (v_order, a ->> 'area', a ->> 'zone', a ->> 'street', a ->> 'landmark', a ->> 'spot', a ->> 'instructions', a ->> 'receiver_name', a ->> 'receiver_phone_cipher',
                (a ->> 'lat')::double precision, (a ->> 'lng')::double precision, a ->> 'kind', (a ->> 'radius_m')::int);
    end if;
    for l in select * from jsonb_array_elements(g -> 'lines') loop
      v_half := case when (l ->> 'halves')::boolean then (l ->> 'quantity')::int end;
      insert into public.order_items (order_id, product_id, variant_id, product_name, options, base_price_kobo, regular_price_kobo, unit_price_kobo, quantity, line_total_kobo, half_pieces)
      values (v_order, (l ->> 'product_id')::uuid, (l ->> 'variant_id')::uuid, l ->> 'name',
              case when v_half is null then l -> 'options' else (l -> 'options') || jsonb_build_object('group', 'How much', 'name', app_private.half_words(v_half, l ->> 'unit'), 'price_delta_kobo', 0) end,
              case when v_half is null then (l ->> 'base_price_kobo')::bigint else greatest(1, (l ->> 'base_price_kobo')::bigint * v_half / 2) end,
              case when v_half is null then (l ->> 'regular_price_kobo')::bigint else greatest(1, (l ->> 'regular_price_kobo')::bigint * v_half / 2) end,
              case when v_half is null then (l ->> 'unit_price_kobo')::bigint else (l ->> 'line_total_kobo')::bigint end,
              case when v_half is null then (l ->> 'quantity')::int else 1 end, (l ->> 'line_total_kobo')::bigint, v_half);
    end loop;
    if (g ->> 'promo_kobo')::bigint > 0 then
      insert into public.promo_redemptions (promo_id, order_id, checkout_id, user_id, amount_kobo) values ((v_promo ->> 'id')::uuid, v_order, v_checkout, v_actor, (g ->> 'promo_kobo')::bigint);
    end if;
    if (g ->> 'credit_kobo')::bigint > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, order_id) values (v_actor, -(g ->> 'credit_kobo')::bigint, 'order_spent', v_order);
    end if;
    insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values (v_order, null, 'PENDING_PAYMENT', v_actor, 'order_created');
    perform app_private.audit_write(v_actor, 'order.created', 'order', v_order::text, jsonb_build_object('vendor_id', vn.id, 'total_kobo', v_tot, 'checkout_id', v_checkout));
    if v_pod then
      -- a customer may have a few unpaid parcels on the way, not a pile of them
      select count(*) into v_open from public.orders x where x.customer_id = v_actor and x.payment_timing = 'on_delivery' and x.id <> v_order
         and x.status not in ('COMPLETED', 'CANCELLED', 'PENDING_PAYMENT') and not exists (select 1 from public.payment_transactions t where t.order_id = x.id and t.status = 'succeeded');
      if v_open >= 5 then raise exception 'too_many_unpaid' using errcode = '22023'; end if;
      update public.orders set payment_timing = 'on_delivery' where id = v_order;
      perform app_private.step_order(v_order, 'PENDING_PAYMENT', 'PAID', v_actor, 'pay_on_delivery');
    end if;
    v_out := v_out || jsonb_build_object('id', v_order, 'order_number', v_no, 'vendor_name', vn.name, 'total_kobo', v_tot, 'pay_on_delivery', v_pod);
  end loop;

  update public.products p set stock_quantity = p.stock_quantity - s.q
    from (select ci.product_id, sum(ci.quantity)::int as q from public.cart_items ci join public.products x on x.id = ci.product_id
           where ci.cart_id = v_cart.id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? x.vendor_id::text) group by ci.product_id) s
   where p.id = s.product_id and p.stock_quantity is not null and p.kinds = 0;
  update public.product_variants v set stock_quantity = v.stock_quantity - s.q
    from (select i.variant_id, sum(coalesce(i.half_pieces, i.quantity))::int as q from public.order_items i join public.orders o on o.id = i.order_id where o.checkout_id = v_checkout and i.variant_id is not null group by i.variant_id) s
   where v.id = s.variant_id and v.stock_quantity is not null;
  perform app_private.kinds_settle(s.id) from (select distinct i.product_id as id from public.order_items i join public.orders o on o.id = i.order_id where o.checkout_id = v_checkout and i.variant_id is not null order by 1) s;
  delete from public.cart_items ci using public.products x where ci.cart_id = v_cart.id and x.id = ci.product_id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? x.vendor_id::text);
  update public.carts set vendor_id = null, updated_at = now() where id = v_cart.id;
  return jsonb_build_object('checkout_id', v_checkout, 'orders', v_out);
end $function$;

-- The shop may have switched halves on or off since the order was made, so the pieces are counted the way the item counts now.
create function app_private.pieces_now(p_line public.order_items, p_halves boolean) returns int language sql immutable set search_path to '' as $$
  select case when p_line.half_pieces is null then p_line.quantity * case when p_halves then 2 else 1 end when p_halves then p_line.half_pieces else (p_line.half_pieces + 1) / 2 end
$$;
revoke all on function app_private.pieces_now(public.order_items, boolean) from public;

CREATE OR REPLACE FUNCTION app_private.release_order_stock(p_order uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.products p where p.id in (select oi.product_id from public.order_items oi where oi.order_id = p_order) order by p.id for update;
  update public.products p set stock_quantity = least(p.stock_quantity + s.q, 100000)
    from (select oi.product_id, sum(app_private.pieces_now(oi, x.halves))::int as q from public.order_items oi join public.products x on x.id = oi.product_id
           where oi.order_id = p_order and oi.product_id is not null and oi.variant_id is null group by oi.product_id) s
   where p.id = s.product_id and p.stock_quantity is not null and p.kinds = 0;
  update public.product_variants v set stock_quantity = least(v.stock_quantity + s.q, 100000)
    from (select oi.variant_id, sum(app_private.pieces_now(oi, x.halves))::int as q from public.order_items oi join public.products x on x.id = oi.product_id where oi.order_id = p_order and oi.variant_id is not null group by oi.variant_id) s
   where v.id = s.variant_id and v.stock_quantity is not null;
  perform app_private.kinds_settle(s.id) from (select distinct oi.product_id as id from public.order_items oi where oi.order_id = p_order and oi.variant_id is not null and oi.product_id is not null order by 1) s;
end $function$;

CREATE OR REPLACE FUNCTION app_private.order_items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and old.product_id is not null and new.product_id is null
     and (new.id, new.order_id, new.variant_id, new.product_name, new.options, new.base_price_kobo, new.unit_price_kobo,
          new.quantity, new.half_pieces, new.line_total_kobo) is not distinct from
         (old.id, old.order_id, old.variant_id, old.product_name, old.options, old.base_price_kobo, old.unit_price_kobo,
          old.quantity, old.half_pieces, old.line_total_kobo) then
    return new;
  end if;
  raise exception '% on % is not allowed (immutable order snapshot)', tg_op, tg_table_name using errcode = '42501';
end $function$;

CREATE OR REPLACE FUNCTION public.order_again(p_order uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_actor uuid := app_private.require_customer(); r record; n int := 0; v_gone jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select i.product_id, i.product_name, coalesce((select app_private.pieces_now(i, x.halves) from public.products x where x.id = i.product_id), i.quantity) as quantity, coalesce((select array_agg((o ->> 'id')::uuid) from jsonb_array_elements(i.options) o where o ? 'id'), '{}'::uuid[]) as opts from public.order_items i where i.order_id = p_order order by i.id loop
    begin
      if r.product_id is null then raise exception 'gone'; end if;
      perform public.cart_add_item(r.product_id, r.quantity, r.opts, false);
      n := n + 1;
    exception when others then v_gone := v_gone || to_jsonb(r.product_name);
    end;
  end loop;
  return jsonb_build_object('added', n, 'gone', v_gone);
end $function$;

CREATE OR REPLACE FUNCTION app_private.cards(p_ids uuid[], p_here app_private.shop_here[])
 RETURNS TABLE(id uuid, place bigint, card jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
begin
  return query
  with s as materialized (select * from unnest(p_here))
  select p.id, x.i, jsonb_build_object(
    'id', p.id, 'name', p.name, 'unit', p.unit, 'condition', p.condition,
    'price_kobo', n.price, 'from', p.kinds > 0 and p.top_kobo > p.from_kobo, 'regular_kobo', case when n.price < n.usual then n.usual end,
    'deal_ends_at', case when n.price < n.usual then p.deal_ends_at end,
    'bulk', (select jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) from public.product_bulk_prices b
              where b.product_id = p.id and b.unit_price_kobo < n.price and p.kinds = 0 order by b.min_qty limit 1),
    'available', p.is_available and (p.stock_quantity is null or p.stock_quantity > 0),
    'stock_left', case when p.stock_quantity between 1 and case when p.halves then 10 else 5 end then app_private.whole(p.stock_quantity, p.halves) end, 'halves', p.halves,
    'photo', extract(epoch from p.photo_at)::bigint,
    'rating_tenths', case when p.rating_count > 0 then round(p.rating_sum * 10.0 / p.rating_count)::int end, 'rating_count', p.rating_count,
    'sold', case when p.sold_count >= 5 then p.sold_count end,
    'needs_choice', p.halves or exists (select 1 from public.product_option_groups g where g.product_id = p.id and g.min_select > 0),
    'section', p.section, 'category', c.slug, 'shop', v.name, 'shop_slug', v.slug, 'shop_area', a.name,
    'open_now', s.open_now, 'food', s.food, 'distance_m', s.metres, 'delivery_kobo', s.fee_kobo, 'too_far', coalesce(s.metres > s.reach, false),
    'free_over_kobo', v.free_delivery_over_kobo)
    from unnest(p_ids) with ordinality x(id, i) join public.products p on p.id = x.id join s on s.id = p.vendor_id
         join public.vendors v on v.id = p.vendor_id left join public.areas a on a.id = v.area_id left join public.categories c on c.id = coalesce(p.category_id, v.category_id)
         cross join lateral (select case when p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end as price, p.price_kobo as usual where p.kinds = 0
           union all select app_private.kind_price(p, p.from_kobo, 1), p.from_kobo where p.kinds > 0 offset 0) n;
end $function$;

CREATE OR REPLACE FUNCTION public.get_product(p_product uuid, p_area uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
declare p public.products%rowtype; v_here app_private.shop_here[]; v_cat uuid; v_more uuid[]; v_now bigint;
begin
  select x.* into p from public.products x join public.vendors v on v.id = x.vendor_id where x.id = p_product and x.status = 'active' and v.status = 'approved';
  if not found then return null; end if;
  v_here := app_private.shops_here(p_area, array[p.vendor_id]);
  v_now := app_private.unit_price(p, 1);
  v_cat := coalesce(p.category_id, (select v.category_id from public.vendors v where v.id = p.vendor_id));
  -- the best of the same shop: running deals first, then what sells and is liked
  v_more := array(select x.id from public.products x where x.status = 'active' and x.vendor_id = p.vendor_id and x.id <> p.id and x.is_available and (x.stock_quantity is null or x.stock_quantity > 0)
                   order by x.standing + case when x.deal_price_kobo is not null and now() >= x.deal_starts_at and now() < x.deal_ends_at then 2.5 else 0 end desc, x.id limit 8);
  return jsonb_build_object(
    'product', (app_private.card_list(array[p.id], v_here) -> 0) || jsonb_build_object(
      'description', p.description, 'category_name', (select c.name from public.categories c where c.id = v_cat), 'category', (select c.slug from public.categories c where c.id = v_cat),
      'photos', coalesce((select jsonb_agg(jsonb_build_object('slot', h.slot, 'photo', extract(epoch from h.updated_at)::bigint) order by h.slot) from public.product_photos h where h.product_id = p.id and h.slot <= 4), '[]'::jsonb),
      'bulk_prices', coalesce((select jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) order by b.min_qty) from public.product_bulk_prices b
                                where b.product_id = p.id and p.kinds = 0 and b.unit_price_kobo < v_now and b.min_qty > 1), '[]'::jsonb),
      'kinds', coalesce((select jsonb_agg(jsonb_build_object('a', k.option_a, 'b', k.option_b, 'price_kobo', n.price, 'regular_kobo', case when n.price < k.price_kobo then k.price_kobo end,
          'available', p.is_available and k.is_available and (k.stock_quantity is null or k.stock_quantity > 0), 'stock_left', case when k.stock_quantity between 1 and case when p.halves then 20 else 10 end then app_private.whole(k.stock_quantity, p.halves) end,
          'bulk', (select coalesce(jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', app_private.kind_price(p, k.price_kobo, b.min_qty)) order by b.min_qty), '[]'::jsonb)
                     from public.product_bulk_prices b where b.product_id = p.id and b.min_qty > 1 and b.unit_price_kobo < v_now)))
          from public.product_variants k cross join lateral (select app_private.kind_price(p, k.price_kobo, 1) as price) n where k.product_id = p.id), '[]'::jsonb),
      'options', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min', g.min_select, 'max', g.max_select, 'kind', g.is_kind,
          'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo, 'available', o.is_available,
                        'photo', (select jsonb_build_object('slot', f.slot, 'photo', extract(epoch from f.updated_at)::bigint) from public.product_photos f where f.product_id = p.id and f.slot = o.photo_slot)) order by o.sort_order, o.name), '[]'::jsonb)
                        from public.product_options o where o.group_id = g.id)) order by g.sort_order) from public.product_option_groups g where g.product_id = p.id), '[]'::jsonb)),
    'shop', app_private.shop_cards(array[p.vendor_id], v_here) -> 0,
    'area', (select jsonb_build_object('id', a.id, 'name', a.name) from public.areas a where a.id = p_area and a.is_active),
    'door', app_private.door_ok(p.vendor_id, v_now),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'rating', t.rating, 'comment', t.comment, 'created_at', t.created_at, 'area', t.area) order by t.created_at desc) from (
        select r.id, r.rating, r.comment, r.created_at, (select a.name from public.areas a where a.id = o.area_id) as area
          from public.reviews r join public.orders o on o.id = r.order_id
         where r.status = 'published' and r.order_id in (select i.order_id from public.order_items i where i.product_id = p.id) order by (r.comment is null), r.created_at desc limit 6) t), '[]'::jsonb),
    'more', app_private.card_list(v_more, v_here));
end $function$;

CREATE OR REPLACE FUNCTION public.shop_item(p_product uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.products%rowtype;
begin
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into p from public.products where id = p_product and status = 'active';
  if not found then return null; end if;
  perform app_private.require_shop_reader(p.vendor_id);
  return jsonb_build_object('id', p.id, 'vendor_id', p.vendor_id, 'name', p.name, 'description', p.description, 'section', p.section, 'price_kobo', p.price_kobo,
    'available', p.is_available, 'stock', app_private.whole(p.stock_quantity, p.halves), 'halves', p.halves, 'category_id', p.category_id, 'condition', p.condition, 'unit', p.unit,
    'sold', p.sold_count, 'saved', (select count(*) from public.wishlist_items w where w.product_id = p.id),
    'price_raised_at', case when p.price_raised_at > now() - interval '7 days' then p.price_raised_at end,
    'deal', case when p.deal_price_kobo is not null and p.deal_ends_at > now() then jsonb_build_object('price_kobo', p.deal_price_kobo, 'starts_at', p.deal_starts_at, 'ends_at', p.deal_ends_at) end,
    'photos', (select coalesce(jsonb_object_agg(x.slot, x.v), '{}'::jsonb) from (
        select 0 as slot, extract(epoch from i.updated_at)::bigint as v from public.product_images i where i.product_id = p.id
        union all select f.slot, extract(epoch from f.updated_at)::bigint from public.product_photos f where f.product_id = p.id and f.slot <= 4) x),
    'bulk', (select coalesce(jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) order by b.min_qty), '[]'::jsonb) from public.product_bulk_prices b where b.product_id = p.id),
    'kinds', (select coalesce(jsonb_agg(jsonb_build_object('a', k.option_a, 'b', k.option_b, 'price_kobo', k.price_kobo, 'stock', app_private.whole(k.stock_quantity, p.halves), 'available', k.is_available)), '[]'::jsonb)
                from public.product_variants k where k.product_id = p.id),
    'groups', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.is_kind, 'name', g.name, 'min', g.min_select, 'max', g.max_select,
        'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'price_kobo', o.price_delta_kobo, 'available', o.is_available,
            'photo', (select jsonb_build_object('slot', f.slot, 'photo', extract(epoch from f.updated_at)::bigint) from public.product_photos f where f.product_id = p.id and f.slot = o.photo_slot)) order by o.sort_order), '[]'::jsonb) from public.product_options o where o.group_id = g.id))
        order by g.sort_order), '[]'::jsonb) from public.product_option_groups g where g.product_id = p.id));
end $function$;

CREATE OR REPLACE FUNCTION public.shop_items(p_vendor uuid, p_search text DEFAULT NULL::text, p_show text DEFAULT 'all'::text, p_page integer DEFAULT 1)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          'kinds', p.kinds, 'from', p.kinds > 0 and p.top_kobo > p.from_kobo, 'available', p.is_available, 'stock', app_private.whole(p.stock_quantity, p.halves), 'photo', p.photo, 'sold', p.sold_count,
          'saved', (select count(*) from public.wishlist_items w where w.product_id = p.id),
          'rating_tenths', case when p.rating_count > 0 then round(p.rating_sum * 10.0 / p.rating_count)::int end,
          'sponsored_until', (select max(b.ends_at) from public.boosts b where b.product_id = p.id and b.status = 'active' and b.ends_at > now()))
          order by lower(coalesce(p.section, 'zzz')), lower(p.name), p.id) from page p), '[]'::jsonb)));
end $function$;

CREATE OR REPLACE FUNCTION public.shop_home(p_vendor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      'low', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'left', app_private.whole(m.stock_quantity, m.halves), 'photo', app_private.photo_version(m.id)) order by m.stock_quantity, m.sold_count desc)
                         from (select * from mine x where x.is_available and x.stock_quantity <= case when x.halves then 6 else 3 end order by x.stock_quantity, x.sold_count desc limit 6) m), '[]'::jsonb),
      'best', coalesce((select jsonb_agg(jsonb_build_object('id', b.product_id, 'name', b.name, 'pieces', b.pieces, 'sales_kobo', b.kobo, 'photo', app_private.photo_version(b.product_id)) order by b.kobo desc)
                          from (select i.product_id, max(i.product_name) as name, sum(i.quantity)::bigint as pieces, sum(i.line_total_kobo)::bigint as kobo
                                  from public.order_items i join sold s on s.id = i.order_id group by i.product_id order by sum(i.line_total_kobo) desc limit 5) b), '[]'::jsonb),
      -- words at least three searches used and no shop had: an idea of what to stock
      'wanted', coalesce((select jsonb_agg(jsonb_build_object('words', w.words, 'times', w.n) order by w.n desc, w.words)
                            from (select s.words, sum(s.times) as n from app_private.search_counts s where s.found = 0 and s.day > (now() at time zone 'Africa/Lagos')::date - 30 group by s.words having sum(s.times) >= 3 order by sum(s.times) desc, s.words limit 8) w), '[]'::jsonb)));
end $function$;

CREATE OR REPLACE FUNCTION public.admin_list_products(p_q text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_pat text;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
  if p_status is not null and p_status not in ('active', 'archived', 'hidden') then raise exception 'invalid status' using errcode = '22023'; end if;
  v_pat := case when p_q is null or btrim(p_q) = '' then null else '%' || app_private.like_escape(left(lower(btrim(p_q)), 60)) || '%' end;
  return jsonb_build_object(
    'total', (select count(*) from public.products p join public.vendors v on v.id = p.vendor_id
               where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like v_pat escape '\' or lower(v.name) like v_pat escape '\')),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
        select p.id, p.name, p.price_kobo, p.status, p.is_available, app_private.whole(p.stock_quantity, p.halves) as stock_quantity, p.created_at, p.vendor_id, v.name as vendor_name, v.status as vendor_status, c.slug as category,
               app_private.photo_version(p.id) as photo
        from public.products p join public.vendors v on v.id = p.vendor_id left join public.categories c on c.id = p.category_id
        where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like v_pat escape '\' or lower(v.name) like v_pat escape '\')
        order by p.created_at desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.who_am_i()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_me uuid := (select auth.uid()); v jsonb;
begin
  if v_me is null then return null; end if;
  v := jsonb_build_object(
    'roles', (select coalesce(jsonb_agg(r.role order by r.role), '[]'::jsonb) from public.role_assignments r where r.user_id = v_me and r.status = 'active'),
    'factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_me and f.status = 'verified'));
  -- somebody who still owes the second step learns nothing more
  if not app_private.is_aal2() then return v; end if;
  return v || jsonb_build_object(
    'unread', (select count(*) from (select 1 from public.notifications n where n.user_id = v_me and n.read_at is null limit 100) x),
    'bell', (select n.id from public.notifications n where n.user_id = v_me and n.read_at is null order by n.created_at desc, n.id desc limit 1),
    'cart', app_private.cart_pieces(v_me),
    'saved', (select coalesce(jsonb_agg(x.product_id), '[]'::jsonb) from (select w.product_id from public.wishlist_items w where w.user_id = v_me order by w.created_at desc limit 500) x),
    'follows', (select coalesce(jsonb_agg(x.vendor_id), '[]'::jsonb) from (select f.vendor_id from public.shop_follows f where f.user_id = v_me limit 500) x));
end $function$;

-- Counts come in the pieces the item counts in: half pieces when it is sold by the half.
drop function public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb, uuid, text, text, jsonb, boolean);
CREATE OR REPLACE FUNCTION public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb, p_category uuid DEFAULT NULL::uuid, p_condition text DEFAULT 'new'::text, p_unit text DEFAULT NULL::text, p_kinds jsonb DEFAULT NULL::jsonb, p_keep_stock boolean DEFAULT false, p_halves boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare g jsonb; o jsonb; r record; v_id uuid := p_product; v_group uuid; v_opt uuid; v_gi int := 0; v_oi int; v_min int; v_max int; v_kind boolean; v_places int[]; v_a uuid[] := '{}'; v_b uuid[] := '{}'; v_ids uuid[];
        v_groups uuid[] := '{}'; v_kept uuid[] := '{}'; v_kinds int; v_raised boolean := false; v_wrong boolean; v_before boolean; v_one uuid;
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  p_options := coalesce(p_options, '[]'::jsonb); p_kinds := coalesce(nullif(p_kinds, 'null'::jsonb), '[]'::jsonb);
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) > 10 then raise exception 'invalid options' using errcode = '22023'; end if;
  if p_category is not null and not exists (select 1 from public.categories c where c.id = p_category and c.is_active) then raise exception 'unknown_category' using errcode = '22023'; end if;
  if jsonb_typeof(p_kinds) <> 'array' or jsonb_array_length(p_kinds) > 100 then raise exception 'invalid_kinds' using errcode = '22023'; end if;
  -- the groups that make kinds come first, there are at most two of them, and together they make exactly the rows that were sent
  v_places := array(select case when jsonb_typeof(e.v -> 'options') = 'array' then jsonb_array_length(e.v -> 'options') else 0 end from jsonb_array_elements(p_options) with ordinality e(v, n) where (e.v ->> 'kind')::boolean order by e.n);
  v_kinds := jsonb_array_length(p_kinds);
  v_wrong := cardinality(v_places) > 2 or v_kinds <> case cardinality(v_places) when 0 then 0 when 1 then v_places[1] else v_places[1] * v_places[2] end
     or exists (select 1 from jsonb_array_elements(p_options) with ordinality e(v, n) where (e.v ->> 'kind')::boolean and e.n > cardinality(v_places))
     or v_kinds <> (select count(distinct (k ->> 'a', k ->> 'b')) from jsonb_array_elements(p_kinds) k
                     where (k ->> 'a')::int between 0 and v_places[1] - 1 and case when cardinality(v_places) = 2 then (k ->> 'b')::int between 0 and v_places[2] - 1 else k ->> 'b' is null end and (k ->> 'price_kobo')::bigint >= 1);
  if v_wrong then raise exception 'invalid_kinds' using errcode = '22023'; end if;
  if v_kinds > 0 then p_price := (select min((k ->> 'price_kobo')::bigint) from jsonb_array_elements(p_kinds) k); end if;
  if v_id is null then
    if (select count(*) from public.products x where x.vendor_id = p_vendor and x.status = 'active') >= 5000 then raise exception 'too_many_products' using errcode = '22023'; end if;
    insert into public.products (vendor_id, name, description, section, price_kobo, is_available, stock_quantity, category_id, condition, unit, halves)
    values (p_vendor, btrim(p_name), nullif(btrim(p_description), ''), nullif(btrim(p_section), ''), p_price, coalesce(p_available, true), case when v_kinds = 0 then p_stock end, p_category, coalesce(p_condition, 'new'), nullif(btrim(p_unit), ''), coalesce(p_halves, false))
    returning id into v_id;
  else
    -- switched on or off: what is counted and what lies in carts keeps its meaning
    select halves into v_before from public.products where id = v_id and vendor_id = p_vendor and status = 'active' for update;
    if v_before is distinct from coalesce(p_halves, false) and v_before is not null then
      update public.products set stock_quantity = least(100000, case when v_before then stock_quantity / 2 else stock_quantity * 2 end) where id = v_id;
      update public.product_variants set stock_quantity = least(100000, case when v_before then stock_quantity / 2 else stock_quantity * 2 end) where product_id = v_id;
      update public.cart_items set quantity = least(100, case when v_before then (quantity + 1) / 2 else quantity * 2 end) where product_id = v_id;
    end if;
    update public.products set halves = coalesce(p_halves, false), name = btrim(p_name), description = nullif(btrim(p_description), ''), section = nullif(btrim(p_section), ''), price_kobo = p_price,
      is_available = coalesce(p_available, true), stock_quantity = case when v_kinds > 0 or (p_keep_stock and kinds = 0) then stock_quantity else p_stock end,
      kinds = v_kinds, from_kobo = case when v_kinds > 0 then p_price end, top_kobo = case when v_kinds > 0 then p_price end,
      category_id = p_category, condition = coalesce(p_condition, 'new'), unit = nullif(btrim(p_unit), '')
     where id = v_id and vendor_id = p_vendor and status = 'active';
    if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  end if;
  for g in select * from jsonb_array_elements(p_options) loop
    v_min := coalesce((g->>'min')::int, 0); v_max := coalesce((g->>'max')::int, 1); v_kind := coalesce((g->>'kind')::boolean, false);
    if jsonb_typeof(g->'options') <> 'array' or jsonb_array_length(g->'options') not between 1 and 20 then raise exception 'each option group needs 1-20 options' using errcode = '22023'; end if;
    if v_min > v_max or v_max > jsonb_array_length(g->'options') or (v_kind and (v_min <> 1 or v_max <> 1)) then raise exception 'invalid option group limits' using errcode = '22023'; end if;
    if v_kind and (select count(distinct lower(btrim(x->>'name'))) from jsonb_array_elements(g->'options') x) <> jsonb_array_length(g->'options') then raise exception 'invalid_kinds' using errcode = '22023'; end if;
    select x.id into v_group from public.product_option_groups x where x.product_id = v_id and x.is_kind = v_kind and not x.id = any (v_groups) and (x.id::text = g->>'id' or lower(x.name) = lower(btrim(g->>'name')))
     order by x.id::text = g->>'id' desc nulls last, x.sort_order limit 1;
    if v_group is null then
      insert into public.product_option_groups (product_id, name, min_select, max_select, sort_order, is_kind) values (v_id, btrim(g->>'name'), v_min, v_max, v_gi, v_kind) returning id into v_group;
    else
      update public.product_option_groups set name = btrim(g->>'name'), min_select = v_min, max_select = v_max, sort_order = v_gi where id = v_group;
    end if;
    v_groups := v_groups || v_group; v_oi := 0; v_ids := '{}';
    for o in select * from jsonb_array_elements(g->'options') loop
      -- a name another line of this form claims by its id is not taken from it
      select x.id into v_opt from public.product_options x where x.group_id = v_group and not x.id = any (v_ids)
         and (x.id::text = o->>'id' or (lower(x.name) = lower(btrim(o->>'name')) and not exists (select 1 from jsonb_array_elements(g->'options') y where y->>'id' = x.id::text)))
       order by x.id::text = o->>'id' desc nulls last, x.sort_order limit 1;
      if v_opt is null then
        insert into public.product_options (group_id, name, price_delta_kobo, is_available, sort_order)
        values (v_group, btrim(o->>'name'), case when v_kind then 0 else coalesce((o->>'price_delta_kobo')::bigint, 0) end, v_kind or coalesce((o->>'available')::boolean, true), v_oi) returning id into v_opt;
      else
        update public.product_options set name = btrim(o->>'name'), price_delta_kobo = case when v_kind then 0 else coalesce((o->>'price_delta_kobo')::bigint, 0) end,
          is_available = v_kind or coalesce((o->>'available')::boolean, true), sort_order = v_oi where id = v_opt;
      end if;
      v_ids := v_ids || v_opt; v_oi := v_oi + 1;
    end loop;
    delete from public.product_options where group_id = v_group and not id = any (v_ids);
    if v_kind and v_gi = 0 then v_a := v_ids; elsif v_kind then v_b := v_ids; end if;
    v_gi := v_gi + 1;
  end loop;
  delete from public.product_option_groups where product_id = v_id and not id = any (v_groups);
  -- photos belong to the first choice only
  update public.product_options set photo_slot = null where group_id = any (v_groups) and photo_slot is not null and not id = any (v_a);
  delete from public.product_photos f where f.product_id = v_id and f.slot >= 11 and not exists (select 1 from public.product_options x where x.id = any (v_a) and x.photo_slot = f.slot);

  for r in select (k ->> 'a')::int + 1 as a, (k ->> 'b')::int + 1 as b, (k ->> 'price_kobo')::bigint as price, (k ->> 'stock')::int as stock, coalesce((k ->> 'available')::boolean, true) as available, coalesce((k ->> 'keep')::boolean, false) as keep
             from jsonb_array_elements(p_kinds) k loop
    v_raised := v_raised or exists (select 1 from public.product_variants v where v.product_id = v_id and v.option_a = v_a[r.a] and v.option_b is not distinct from v_b[r.b] and v.price_kobo < r.price);
    insert into public.product_variants as v (product_id, option_a, option_b, price_kobo, stock_quantity, is_available) values (v_id, v_a[r.a], v_b[r.b], r.price, r.stock, r.available)
      on conflict (product_id, option_a, option_b) do update set price_kobo = excluded.price_kobo, is_available = excluded.is_available, stock_quantity = case when r.keep then v.stock_quantity else excluded.stock_quantity end
      returning v.id into v_one;
    v_kept := v_kept || v_one;
  end loop;
  delete from public.product_variants where product_id = v_id and not id = any (v_kept);
  if v_kinds > 0 then perform app_private.kinds_settle(v_id); end if;
  -- a kind that became dearer counts as a raised price: no "deal" can start from it for a week
  if v_raised then update public.products set price_raised_at = now(), deal_price_kobo = null, deal_starts_at = null, deal_ends_at = null where id = v_id; end if;
  perform app_private.audit_write((select auth.uid()), case when p_product is null then 'product.created' else 'product.updated' end, 'product', v_id::text, jsonb_build_object('vendor_id', p_vendor, 'kinds', v_kinds));
  return v_id;
end $function$;
revoke all on function public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb, uuid, text, text, jsonb, boolean, boolean) from public, anon;
grant execute on function public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb, uuid, text, text, jsonb, boolean, boolean) to authenticated, service_role;
