-- The owner can make an approved shop "payment first only": pay on delivery is then not offered for it, and the part the shop asks for
-- is always paid before the shop gets the order. Other shops stay as they are.

alter table public.shop_premises add column upfront_only boolean not null default false;

create function public.admin_premises_only(p_vendor uuid, p_only boolean) returns void
 language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  update public.shop_premises set upfront_only = coalesce(p_only, false) where vendor_id = p_vendor and approved_at is not null;
  if not found then raise exception 'premises_not_approved' using errcode = '22023'; end if;
  perform app_private.audit_write(v_actor, case when p_only then 'shop.payment_first_only' else 'shop.pay_on_delivery_back' end, 'vendor', p_vendor::text, '{}'::jsonb);
end $$;
revoke all on function public.admin_premises_only(uuid, boolean) from public, anon;
grant execute on function public.admin_premises_only(uuid, boolean) to authenticated, service_role;

-- For the shop window: how much is paid before delivery at a shop that takes no other way, else nothing.
create function public.pays_first(p_vendor uuid) returns int
 language sql stable security definer set search_path to '' as $$
  select s.upfront_percent from public.shop_premises s join public.vendors v on v.id = s.vendor_id
   where s.vendor_id = p_vendor and s.upfront_only and s.approved_at is not null and v.status = 'approved'
$$;
revoke all on function public.pays_first(uuid) from public;
grant execute on function public.pays_first(uuid) to anon, authenticated, service_role;

create or replace function public.shop_premises(p_vendor uuid) returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then perform app_private.require_shop_reader(p_vendor); end if;
  return (select jsonb_build_object('address', s.address, 'shop_number', s.shop_number, 'percent', s.upfront_percent, 'approved_at', s.approved_at, 'only', s.upfront_only)
            from public.shop_premises s where s.vendor_id = p_vendor);
end $$;

create or replace function public.checkout_upfront(p_vendors uuid[]) returns jsonb
 language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(s.vendor_id, jsonb_build_object('percent', s.upfront_percent, 'only', s.upfront_only)) from public.shop_premises s
                    where s.approved_at is not null and s.vendor_id = any (p_vendors[1:50])), '{}'::jsonb);
end $$;

create or replace function public.create_orders(p_choices jsonb, p_address uuid, p_key text, p_pod boolean DEFAULT false, p_note text DEFAULT NULL::text, p_promo text DEFAULT NULL::text, p_credit boolean DEFAULT false, p_upfront boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid := (select auth.uid()); v_cart public.carts%rowtype; v_checkout uuid := gen_random_uuid(); q jsonb; g jsonb; a jsonb; l jsonb; v_problems jsonb; v_order uuid; vn public.vendors%rowtype;
  v_expiry int := app_private.setting_int('unpaid_order_expiry_minutes', 30)::int; v_n int := 0; v_out jsonb := '[]'::jsonb; v_no text; v_tot bigint; v_prev jsonb; v_open int; v_pod boolean; v_del boolean; v_promo jsonb; v_half int; v_up bigint; v_pct int; v_fee_part bigint;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key is null or char_length(p_key) not between 8 and 70 then raise exception 'invalid idempotency key' using errcode = '22023'; end if;
  if not app_private.setting_on('ordering_open') and not app_private.has_role('platform_admin') then raise exception 'ordering_closed' using errcode = '22023'; end if;
  if p_note is not null and char_length(btrim(p_note)) > 120 then raise exception 'note_too_long' using errcode = '22023'; end if;

  -- a repeated submit returns the orders already made
  select jsonb_build_object('checkout_id', min(o.checkout_id::text), 'orders', jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
           'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery' and o.upfront_kobo is null) order by o.created_at, o.id))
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
    -- part now, when the customer chose it and this shop may take it; else everything waits
    v_up := null; v_pct := null;
    if v_pod then
      select s.upfront_percent into v_pct from public.shop_premises s
       where s.vendor_id = vn.id and s.approved_at is not null and (coalesce(p_upfront, false) or s.upfront_only);
    end if;
    if v_pct is not null then
      v_fee_part := case when v_del then least((g ->> 'delivery_fee_kobo')::bigint, v_tot) else 0 end;
      -- Paystack takes no less than ₦150
      v_up := least(greatest(round((v_tot - v_fee_part) * v_pct / 100.0)::bigint, 15000), v_tot);
      -- when that is everything, it is simply an order paid now
      if v_up < v_tot then update public.orders set payment_timing = 'on_delivery', upfront_kobo = v_up where id = v_order; end if;
      v_pod := false;
    elsif v_pod then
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
