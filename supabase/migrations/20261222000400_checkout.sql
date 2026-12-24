-- CHECKOUT.
-- One function works out the whole bill (app_private.checkout_quote). The page shows its answer and placing the order uses the same answer,
-- so a customer is never charged anything they were not shown.
--
--   what the customer pays = goods - shop's discount - Creed's discount - store credit + delivery
--   what the shop earns    = goods - shop's discount - commission - free delivery it chose to pay for (+ the delivery fee when its own rider delivers)
--   what the rider earns   = a share of the real price of the trip

alter table public.orders rename column clothing_note to rider_note;
alter table public.orders
  add column promo_code text check (promo_code is null or promo_code ~ '^[A-Z0-9]{3,20}$'),
  add column creed_delivery_kobo bigint not null default 0 check (creed_delivery_kobo >= 0),
  add column gift_kobo bigint not null default 0 check (gift_kobo >= 0),
  add constraint orders_creed_discount_parts check (creed_delivery_kobo + gift_kobo <= creed_discount_kobo);
comment on column public.orders.creed_delivery_kobo is 'The part of creed_discount_kobo that paid for delivery. gift_kobo is the part that was a welcome gift.';
alter table public.order_items add column regular_price_kobo bigint check (regular_price_kobo is null or regular_price_kobo >= base_price_kobo);

-- a customer or a shop reads an order's own numbers; what Creed and the rider earn from it is not shown to them, and the note for the rider comes with
-- the address (order_destination), to those who may see that
revoke select on public.orders from anon, authenticated;
grant select (id, order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_point_label, area_id, pickup_location_snapshot, prep_minutes_snapshot, status,
  items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, creed_discount_kobo, creed_delivery_kobo, gift_kobo, credit_kobo, promo_code, total_kobo,
  expires_at, payment_timing, checkout_id, assigned_rider_id, delivery_by, distance_m, created_at, updated_at) on public.orders to authenticated;

-- ------------------------------------------------------------------ opening times
create function app_private.vendor_opens_at(p_vendor uuid, p_from timestamptz default now()) returns timestamptz language sql stable security definer set search_path to '' as $$
  select min(t.at) from (
    select ((((p_from at time zone 'Africa/Lagos')::date + g.d) + h.opens) at time zone 'Africa/Lagos') as at
      from generate_series(0, 7) g(d) join public.store_hours h
        on h.vendor_id = p_vendor and h.weekday = extract(dow from ((p_from at time zone 'Africa/Lagos')::date + g.d))::int) t
   where t.at > p_from
$$;

-- a shop that is closed gets its full answering time after it opens again
create or replace function public.auto_decline_unanswered() returns integer language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0; v_hours int := least(greatest(app_private.setting_int('vendor_response_hours', 15)::int, 1), 48);
begin
  for r in
    select o.id from public.orders o
      cross join lateral (select max(h.created_at) as at from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID') p
     where o.status = 'PAID' and p.at is not null and now() >= p.at + make_interval(hours => v_hours)
       and now() >= (case when app_private.vendor_is_open(o.vendor_id, p.at) then p.at
                          else least(coalesce(app_private.vendor_opens_at(o.vendor_id, p.at), p.at), p.at + interval '3 days') end) + make_interval(hours => v_hours)
     order by o.updated_at limit 100
     for update of o skip locked
  loop
    perform app_private.step_order(r.id, 'PAID', 'CANCELLED', null, 'vendor_rejected: The shop did not answer in time');
    perform app_private.release_order_stock(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------------ the goods of one shop
create function app_private.price_lines(p_vendor uuid, p_items jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  r record; p public.products%rowtype; v_lines jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; v_items bigint := 0; v_regular bigint := 0; v_pieces int := 0;
  v_opts jsonb; v_delta bigint; v_base bigint; v_prob text; v_max int := app_private.setting_int('max_cart_item_quantity', 100)::int; v_seen uuid[] := '{}';
begin
  for r in
    select x.*, sum(x.quantity) over (partition by x.product_id) as together from (
      select e.n, nullif(e.v ->> 'item_id', '')::uuid as item_id, (e.v ->> 'product_id')::uuid as product_id, (e.v ->> 'quantity')::int as quantity,
             coalesce((select array_agg(o::uuid order by o) from jsonb_array_elements_text(case when jsonb_typeof(e.v -> 'option_ids') = 'array' then e.v -> 'option_ids' else '[]'::jsonb end) o), '{}'::uuid[]) as option_ids
        from jsonb_array_elements(p_items) with ordinality e(v, n)) x order by x.n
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
    if p.stock_quantity is not null and r.together > p.stock_quantity and not p.id = any (v_seen) then
      v_problems := v_problems || jsonb_build_object('code', 'out_of_stock', 'item_id', r.item_id, 'product_id', p.id, 'name', p.name, 'left', p.stock_quantity);
      v_seen := v_seen || p.id;
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'group', g.name, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo) order by g.sort_order, o.sort_order, o.name), '[]'::jsonb),
           coalesce(sum(o.price_delta_kobo), 0) into v_opts, v_delta
      from public.product_options o join public.product_option_groups g on g.id = o.group_id where o.id = any (r.option_ids) and g.product_id = p.id;
    v_base := app_private.unit_price(p, r.together::int);
    v_items := v_items + (v_base + v_delta) * r.quantity;
    v_regular := v_regular + (p.price_kobo + v_delta) * r.quantity;
    v_pieces := v_pieces + r.quantity;
    v_lines := v_lines || jsonb_build_object('item_id', r.item_id, 'product_id', p.id, 'name', p.name, 'quantity', r.quantity, 'option_ids', to_jsonb(r.option_ids), 'options', v_opts,
      'regular_price_kobo', p.price_kobo, 'base_price_kobo', v_base, 'unit_price_kobo', v_base + v_delta, 'line_total_kobo', (v_base + v_delta) * r.quantity,
      'line_regular_kobo', (p.price_kobo + v_delta) * r.quantity, 'stock_left', case when p.stock_quantity <= 10 then p.stock_quantity end,
      'photo', (select extract(epoch from i.updated_at)::bigint from public.product_images i where i.product_id = p.id));
  end loop;
  return jsonb_build_object('lines', v_lines, 'problems', v_problems, 'items_total_kobo', v_items, 'regular_total_kobo', v_regular, 'pieces', v_pieces);
end $$;

create function app_private.rider_ready(p_vendor uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select case when (select v.delivery_by from public.vendors v where v.id = p_vendor) = 'shop'
    then exists (select 1 from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
                  where vr.vendor_id = p_vendor and vr.claimed_at is not null and vr.revoked_at is null and rp.status = 'approved')
    else exists (select 1 from public.rider_profiles rp where rp.in_pool and rp.status = 'approved') end
$$;

-- Food is always paid for before it is cooked. Anything else may be paid for when it arrives, up to the limit in the settings.
create or replace function app_private.door_ok(p_vendor uuid, p_total bigint) returns boolean language sql stable security definer set search_path to '' as $$
  select app_private.setting_on('pay_on_delivery_enabled') and not app_private.vendor_sells_food(p_vendor)
     and p_total <= app_private.setting_int('pay_on_delivery_max_kobo', 5000000)
$$;

-- ------------------------------------------------------------------ the bill
create function app_private.checkout_quote(p_user uuid, p_choices jsonb, p_address uuid, p_pod boolean, p_promo text, p_credit boolean)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare
  k_least constant bigint := 15000;   -- every order leaves at least this much to pay
  v record; g jsonb; q jsonb; d jsonb; c public.promo_codes%rowtype; ad record; pt record;
  v_code text := nullif(upper(regexp_replace(coalesce(p_promo, ''), '[^A-Za-z0-9]', '', 'g')), ''); v_promo_problem text; v_promo_base bigint := 0; v_promo_given bigint := 0;
  v_first jsonb := '[]'::jsonb; v_groups jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; v_probs jsonb; v_goods bigint := 0; v_n int; v_i int := 0; v_deliveries int := 0;
  v_pool bigint := 0; v_pool_left bigint; v_gift bigint := 0; v_gift_left bigint; v_free_left bigint := 0; v_balance bigint; v_credit_left bigint := 0;
  v_f text; v_items bigint; v_sdisc bigint; v_after bigint; v_bps int; v_comm bigint; v_fee bigint; v_cost bigint; v_shop bigint; v_dist int; v_by text; v_room bigint; v_x bigint;
  v_cdel bigint; v_cpromo bigint; v_cgift bigint; v_credit bigint; v_total bigint; v_due bigint; v_door boolean; v_now bigint := 0; v_doorsum bigint := 0; v_charge bigint;
  t_delivery bigint := 0; t_disc bigint := 0; t_creed bigint := 0; t_gift bigint := 0; t_credit bigint := 0; t_regular bigint := 0; t_pieces int := 0;
begin
  select x.*, a.name as area, a.zone, a.is_active, s.label as spot, s.instructions, s.geofence_radius_m into ad
    from public.customer_addresses x join public.areas a on a.id = x.area_id left join public.approved_delivery_points s on s.id = x.spot_id
   where x.id = p_address and x.user_id = p_user;
  select * into pt from app_private.address_point(ad.id);   -- always run: without a row its fields are empty, not unknown

  -- 1. the goods, shop by shop
  for v in
    select p.vendor_id, vn.name, vn.slug, vn.status, vn.temporarily_closed, vn.delivery_by, vn.free_delivery_over_kobo,
           jsonb_agg(jsonb_build_object('item_id', ci.id, 'product_id', ci.product_id, 'quantity', ci.quantity, 'option_ids', to_jsonb(ci.selected_option_ids)) order by ci.created_at, ci.id) as items
      from public.carts k join public.cart_items ci on ci.cart_id = k.id join public.products p on p.id = ci.product_id join public.vendors vn on vn.id = p.vendor_id
     where k.user_id = p_user and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text)
     group by p.vendor_id, vn.name, vn.slug, vn.status, vn.temporarily_closed, vn.delivery_by, vn.free_delivery_over_kobo order by vn.name, p.vendor_id
  loop
    v_f := case when p_choices ->> v.vendor_id::text = 'delivery' then 'delivery' else 'pickup' end;
    q := app_private.price_lines(v.vendor_id, v.items);
    v_goods := v_goods + (q ->> 'items_total_kobo')::bigint;
    if v_f = 'delivery' then v_deliveries := v_deliveries + 1; end if;
    v_first := v_first || (q || jsonb_build_object('vendor_id', v.vendor_id, 'vendor_name', v.name, 'vendor_slug', v.slug, 'fulfilment', v_f, 'delivery_by', v.delivery_by,
      'free_over_kobo', v.free_delivery_over_kobo, 'is_food', app_private.vendor_sells_food(v.vendor_id), 'open_now', app_private.vendor_is_open(v.vendor_id),
      'opens_at', app_private.vendor_opens_at(v.vendor_id), 'shop_ok', v.status = 'approved', 'shop_away', v.temporarily_closed, 'rider_available', app_private.rider_ready(v.vendor_id)));
  end loop;
  v_n := jsonb_array_length(v_first);
  if v_n = 0 then return jsonb_build_object('empty', true, 'groups', '[]'::jsonb, 'problems', '[]'::jsonb, 'pieces', 0); end if;

  -- 2. the code, the welcome gift and the store credit
  if v_code is not null then
    select * into c from public.promo_codes where code = v_code;
    v_promo_problem := app_private.promo_problem(c, p_user);
    if v_promo_problem is null then
      select coalesce(sum((e ->> 'items_total_kobo')::bigint), 0) into v_promo_base from jsonb_array_elements(v_first) e where c.vendor_id is null or (e ->> 'vendor_id')::uuid = c.vendor_id;
      v_promo_problem := case when v_promo_base = 0 then 'promo_wrong_shop' when v_promo_base < c.min_spend_kobo then 'promo_min_spend'
                              when c.kind = 'free_delivery' and v_deliveries = 0 then 'promo_needs_delivery' end;
    end if;
    if v_promo_problem is null then
      if c.kind = 'free_delivery' then v_free_left := coalesce(c.max_discount_kobo, 0);
      else v_pool := least(case when c.kind = 'percent' then v_promo_base * c.percent_bps / 10000 else c.amount_kobo end, coalesce(c.max_discount_kobo, 9000000000000), v_promo_base); end if;
    end if;
  end if;
  if v_code is null or v_promo_problem is not null or c.vendor_id is not null then v_gift := app_private.welcome_gift(p_user, v_goods); end if;
  v_pool_left := case when c.id is not null and v_promo_problem is null and c.vendor_id is null then v_pool else 0 end;
  v_gift_left := v_gift;
  v_balance := app_private.credit_balance(p_user);
  if coalesce(p_credit, false) then v_credit_left := v_balance; end if;

  -- 3. each shop's bill
  for g in select * from jsonb_array_elements(v_first) loop
    v_i := v_i + 1;
    v_f := g ->> 'fulfilment'; v_items := (g ->> 'items_total_kobo')::bigint; v_probs := g -> 'problems'; v_by := g ->> 'delivery_by';
    v_sdisc := 0; v_fee := 0; v_cost := 0; v_shop := 0; v_dist := null; v_cdel := 0; v_cpromo := 0; v_cgift := 0; v_credit := 0;
    if not (g ->> 'shop_ok')::boolean then v_probs := v_probs || jsonb_build_object('code', 'vendor_unavailable');
    elsif (g ->> 'shop_away')::boolean or ((g ->> 'is_food')::boolean and not (g ->> 'open_now')::boolean) then v_probs := v_probs || jsonb_build_object('code', 'vendor_closed'); end if;
    if c.id is not null and v_promo_problem is null and c.vendor_id = (g ->> 'vendor_id')::uuid then v_sdisc := greatest(least(v_pool, v_items - k_least), 0); end if;
    v_after := v_items - v_sdisc;
    v_bps := app_private.commission_rate((g ->> 'vendor_id')::uuid);
    v_comm := app_private.round_bps(v_after, v_bps);
    if v_f = 'delivery' then
      if ad.id is null then v_probs := v_probs || jsonb_build_object('code', 'address_missing');
      elsif not ad.is_active then v_probs := v_probs || jsonb_build_object('code', 'area_not_served', 'area', ad.area);
      else
        d := app_private.delivery_quote((g ->> 'vendor_id')::uuid, pt.lat, pt.lng, v_items, v_after - v_comm);
        v_fee := (d ->> 'fee_kobo')::bigint; v_cost := (d ->> 'cost_kobo')::bigint; v_shop := (d ->> 'shop_pays_kobo')::bigint; v_dist := (d ->> 'distance_m')::numeric::int;
        if (d ->> 'too_far')::boolean then v_probs := v_probs || jsonb_build_object('code', 'too_far', 'area', ad.area); end if;
      end if;
      if not (g ->> 'rider_available')::boolean then v_probs := v_probs || jsonb_build_object('code', 'no_rider'); end if;
    end if;
    v_room := greatest(v_after + v_fee - k_least, 0);
    if v_free_left > 0 then v_cdel := least(v_fee, v_free_left, v_room); v_free_left := v_free_left - v_cdel; v_room := v_room - v_cdel; end if;
    if v_pool_left > 0 then
      v_x := case when v_i = v_n then v_pool_left else least(v_pool * v_items / greatest(v_goods, 1), v_pool_left) end;
      v_pool_left := v_pool_left - v_x; v_cpromo := least(v_x, v_room); v_room := v_room - v_cpromo;
    end if;
    if v_gift_left > 0 then
      v_x := case when v_i = v_n then v_gift_left else least(v_gift * v_items / greatest(v_goods, 1), v_gift_left) end;
      v_gift_left := v_gift_left - v_x; v_cgift := least(v_x, v_room); v_room := v_room - v_cgift;
    end if;
    if v_credit_left > 0 then v_credit := least(v_credit_left, v_room); v_credit_left := v_credit_left - v_credit; end if;
    v_total := v_after + v_fee - v_cdel - v_cpromo - v_cgift - v_credit;
    v_due := greatest(v_after - v_comm - v_shop + case when v_by = 'shop' then v_fee else 0 end, 0);
    v_door := coalesce(p_pod, false) and app_private.door_ok((g ->> 'vendor_id')::uuid, v_total);
    if v_door then
      v_doorsum := v_doorsum + v_total;
      if v_total < k_least then v_probs := v_probs || jsonb_build_object('code', 'below_minimum'); end if;
    else v_now := v_now + v_total; end if;
    v_problems := v_problems || coalesce((select jsonb_agg(pr || jsonb_build_object('vendor_id', g -> 'vendor_id', 'vendor_name', g -> 'vendor_name')) from jsonb_array_elements(v_probs) pr), '[]'::jsonb);
    t_delivery := t_delivery + v_fee; t_disc := t_disc + v_sdisc; t_creed := t_creed + v_cdel + v_cpromo + v_cgift; t_gift := t_gift + v_cgift; t_credit := t_credit + v_credit;
    t_regular := t_regular + (g ->> 'regular_total_kobo')::bigint; t_pieces := t_pieces + (g ->> 'pieces')::int;
    if c.id is not null and v_promo_problem is null then v_promo_given := v_promo_given + v_sdisc + v_cdel + v_cpromo; end if;
    v_groups := v_groups || (g || jsonb_build_object('problems', v_probs, 'delivery_fee_kobo', v_fee, 'platform_fee_kobo', 0, 'discount_kobo', v_sdisc, 'creed_discount_kobo', v_cdel + v_cpromo + v_cgift,
      'creed_delivery_kobo', v_cdel, 'gift_kobo', v_cgift, 'credit_kobo', v_credit, 'total_kobo', v_total, 'distance_m', v_dist, 'delivery_cost_kobo', v_cost, 'shop_delivery_kobo', v_shop,
      'to_free_kobo', case when v_f = 'delivery' and (g ->> 'free_over_kobo') is not null then greatest((g ->> 'free_over_kobo')::bigint - v_items, 0) end,
      'commission_bps', v_bps, 'commission_kobo', v_comm, 'vendor_due_kobo', v_due, 'promo_kobo', v_sdisc + v_cdel + v_cpromo,
      'rider_pay_kobo', case when v_f = 'delivery' and v_by = 'creed' then app_private.round_bps(v_cost, app_private.setting_int('rider_share_bps', 8000)) else 0 end,
      'pay_timing', case when v_door then 'door' else 'now' end, 'door_allowed', app_private.door_ok((g ->> 'vendor_id')::uuid, v_total),
      'door_charge_kobo', case when v_door then app_private.paystack_charge(v_total) else 0 end));
  end loop;
  if v_now > 0 and v_now < k_least then v_problems := v_problems || jsonb_build_object('code', 'below_minimum'); end if;
  v_charge := app_private.paystack_charge(v_now);
  return jsonb_build_object('empty', false, 'groups', v_groups, 'problems', v_problems, 'pieces', t_pieces,
    'goods_kobo', v_goods, 'regular_kobo', t_regular, 'delivery_kobo', t_delivery, 'discount_kobo', t_disc, 'creed_discount_kobo', t_creed, 'gift_kobo', t_gift,
    'credit_kobo', t_credit, 'credit_balance_kobo', v_balance, 'total_kobo', v_now + v_doorsum,
    'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', v_charge, 'pay_now_total_kobo', v_now + v_charge, 'door_items_kobo', v_doorsum,
    'door_enabled', app_private.setting_on('pay_on_delivery_enabled'), 'door_max_kobo', app_private.setting_int('pay_on_delivery_max_kobo', 5000000),
    'promo', case when v_code is not null then jsonb_build_object('code', v_code, 'ok', v_promo_problem is null, 'problem', v_promo_problem, 'amount_kobo', v_promo_given, 'kind', c.kind,
      'by', case when c.id is null then null when c.vendor_id is null then 'creed' else 'shop' end, 'min_spend_kobo', c.min_spend_kobo, 'vendor_id', c.vendor_id, 'id', c.id) end,
    'address', case when ad.id is not null then jsonb_build_object('id', ad.id, 'label', ad.label, 'area_id', ad.area_id, 'area', ad.area, 'zone', ad.zone, 'street', ad.street, 'landmark', ad.landmark,
      'spot_id', ad.spot_id, 'spot', ad.spot, 'instructions', ad.instructions, 'radius_m', ad.geofence_radius_m, 'receiver_name', ad.receiver_name, 'receiver_phone_cipher', ad.receiver_phone_cipher,
      'lat', pt.lat, 'lng', pt.lng, 'kind', pt.kind) end);
end $$;

drop function public.create_order(text, uuid, text);
drop function public.create_orders(jsonb, uuid, text, boolean, text);
drop function public.cart_quote_multi(jsonb, uuid, boolean);
drop function public.customer_choose_pay_on_delivery(uuid);
drop function app_private.quote_v(uuid, uuid, text, uuid);
drop function app_private.price_cart_v(uuid, uuid, text, uuid);

create function public.checkout_preview(p_choices jsonb default '{}'::jsonb, p_address uuid default null, p_pod boolean default false, p_promo text default null, p_credit boolean default false)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare q jsonb := app_private.checkout_quote(app_private.require_customer(), p_choices, p_address, p_pod, p_promo, p_credit);
begin
  -- what the shop, the rider and Creed earn is not the customer's business
  return (q - 'groups') || jsonb_build_object('groups', (select coalesce(jsonb_agg(e - array['commission_bps', 'commission_kobo', 'vendor_due_kobo', 'rider_pay_kobo', 'delivery_cost_kobo', 'shop_ok']), '[]'::jsonb)
                                                            from jsonb_array_elements(q -> 'groups') e));
end $$;
grant execute on function public.checkout_preview(jsonb, uuid, boolean, text, boolean) to authenticated;

create function public.create_orders(p_choices jsonb, p_address uuid, p_key text, p_pod boolean default false, p_note text default null, p_promo text default null, p_credit boolean default false)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare
  v_actor uuid := (select auth.uid()); v_cart public.carts%rowtype; v_checkout uuid := gen_random_uuid(); q jsonb; g jsonb; a jsonb; l jsonb; v_problems jsonb; v_order uuid; vn public.vendors%rowtype;
  v_expiry int := app_private.setting_int('unpaid_order_expiry_minutes', 30)::int; v_n int := 0; v_out jsonb := '[]'::jsonb; v_no text; v_tot bigint; v_prev jsonb; v_open int; v_pod boolean; v_del boolean; v_promo jsonb;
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
      insert into public.order_items (order_id, product_id, product_name, options, base_price_kobo, regular_price_kobo, unit_price_kobo, quantity, line_total_kobo)
      values (v_order, (l ->> 'product_id')::uuid, l ->> 'name', l -> 'options', (l ->> 'base_price_kobo')::bigint, (l ->> 'regular_price_kobo')::bigint, (l ->> 'unit_price_kobo')::bigint,
              (l ->> 'quantity')::int, (l ->> 'line_total_kobo')::bigint);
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
   where p.id = s.product_id and p.stock_quantity is not null;
  delete from public.cart_items ci using public.products x where ci.cart_id = v_cart.id and x.id = ci.product_id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? x.vendor_id::text);
  update public.carts set vendor_id = null, updated_at = now() where id = v_cart.id;
  return jsonb_build_object('checkout_id', v_checkout, 'orders', v_out);
end $$;
grant execute on function public.create_orders(jsonb, uuid, text, boolean, text, text, boolean) to authenticated;

-- ------------------------------------------------------------------ paying: each shop's share goes to its own account when that is switched on
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname = 'payment_group_for';
  d := replace(d, 'then greatest((o.items_total_kobo - o.discount_kobo + o.delivery_fee_kobo) - app_private.round_bps(o.items_total_kobo - o.discount_kobo + o.delivery_fee_kobo, v_bps), 0)',
                  'then least(coalesce(o.vendor_due_kobo, 0), o.total_kobo)');
  d := replace(d, 'v_split boolean; v_bps bigint; v_shares jsonb;', 'v_split boolean; v_shares jsonb;');
  d := replace(d, '  v_bps := app_private.setting_int(''vendor_commission_bps'', 450);
', '');
  d := replace(d, '  -- When "pay each shop through its own Paystack sub-account" is on, each order that has a shop sub-account carries the shop''s
  -- share: the product value after any discount, less Creed''s commission (the same sum the settlement uses).
', '  -- When "pay each shop through its own Paystack sub-account" is on, the shop''s share of each order goes straight to it. If a Creed
  -- discount or store credit makes the payment smaller than that share, the rest stays on the shop''s balance and Creed pays it.
');
  if position('vendor_due_kobo' in d) = 0 or position('v_bps' in d) > 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;

-- ------------------------------------------------------------------ refunds give back what was paid: money as money, store credit as store credit
alter table public.credit_entries add column refund_id uuid references public.refunds(id) on delete restrict;
drop index public.credit_entries_once_per_order;
create unique index credit_entries_once_per_order on public.credit_entries (order_id, reason) where order_id is not null and refund_id is null and reason in ('order_spent', 'order_returned');
create unique index credit_entries_once_per_refund on public.credit_entries (refund_id) where refund_id is not null;

create or replace function app_private.refund_item_amount(p_item uuid, p_qty integer) returns bigint language plpgsql stable security definer set search_path to '' as $$
declare i public.order_items%rowtype; o public.orders%rowtype; v_paid bigint;
begin
  select * into i from public.order_items where id = p_item;
  select * into o from public.orders where id = i.order_id;
  if o.items_total_kobo <= 0 then return 0; end if;
  v_paid := greatest(o.items_total_kobo - o.discount_kobo - (o.creed_discount_kobo - o.creed_delivery_kobo) - o.credit_kobo, 0);
  return (i.unit_price_kobo * p_qty) * v_paid / o.items_total_kobo;
end $$;

create or replace function app_private.refunds_settle() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_goods bigint; v_back bigint;
begin
  if new.status = 'succeeded' and old.status is distinct from 'succeeded' then
    perform app_private.settle_refund(new.id);
    select * into o from public.orders where id = new.order_id;
    if o.credit_kobo > 0 and o.items_total_kobo > 0 then
      select coalesce(sum(i.unit_price_kobo * ri.quantity), 0) into v_goods from public.refund_items ri join public.order_items i on i.id = ri.order_item_id where ri.refund_id = new.id;
      v_back := least(o.credit_kobo * v_goods / o.items_total_kobo,
                      o.credit_kobo - coalesce((select sum(e.amount_kobo) from public.credit_entries e where e.order_id = o.id and e.reason = 'order_returned'), 0));
      if v_back > 0 then
        insert into public.credit_entries (user_id, amount_kobo, reason, order_id, refund_id) values (o.customer_id, v_back, 'order_returned', o.id, new.id) on conflict do nothing;
      end if;
    end if;
  end if;
  return new;
end $$;

do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname = 'order_offers_finish';
  d := replace(d, 'if o.credit_kobo > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, order_id) values (o.customer_id, o.credit_kobo, ''order_returned'', o.id) on conflict do nothing;
    end if;', 'v_get := o.credit_kobo - coalesce((select sum(e.amount_kobo) from public.credit_entries e where e.order_id = o.id and e.reason = ''order_returned''), 0);
    if v_get > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, order_id) values (o.customer_id, v_get, ''order_returned'', o.id) on conflict do nothing;
    end if;');
  if position('v_get := o.credit_kobo' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rider_customer_contact';
  execute replace(d, '''clothing_note'', v_o.clothing_note', '''note'', v_o.rider_note');
end $$;

-- ------------------------------------------------------------------ a cart before signing in, and buying the same things again
create function public.price_guest_cart(p_items jsonb) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v record; q jsonb; v_groups jsonb := '[]'::jsonb; v_goods bigint := 0; v_regular bigint := 0; v_pieces int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 30 then raise exception 'invalid_cart' using errcode = '22023'; end if;
  begin
    for v in
      select vn.id, vn.name, vn.slug, vn.free_delivery_over_kobo, jsonb_agg(e.v order by e.n) as items from jsonb_array_elements(p_items) with ordinality e(v, n)
        join public.products p on p.id = (e.v ->> 'product_id')::uuid join public.vendors vn on vn.id = p.vendor_id and vn.status = 'approved'
       group by vn.id, vn.name, vn.slug, vn.free_delivery_over_kobo order by vn.name
    loop
      q := app_private.price_lines(v.id, v.items);
      v_goods := v_goods + (q ->> 'items_total_kobo')::bigint; v_regular := v_regular + (q ->> 'regular_total_kobo')::bigint; v_pieces := v_pieces + (q ->> 'pieces')::int;
      v_groups := v_groups || (q || jsonb_build_object('vendor_id', v.id, 'vendor_name', v.name, 'vendor_slug', v.slug, 'free_over_kobo', v.free_delivery_over_kobo,
        'open_now', app_private.vendor_is_open(v.id), 'opens_at', app_private.vendor_opens_at(v.id), 'is_food', app_private.vendor_sells_food(v.id)));
    end loop;
  exception when invalid_text_representation or numeric_value_out_of_range then raise exception 'invalid_cart' using errcode = '22023';
  end;
  return jsonb_build_object('empty', v_pieces = 0, 'groups', v_groups, 'goods_kobo', v_goods, 'regular_kobo', v_regular, 'pieces', v_pieces);
end $$;
grant execute on function public.price_guest_cart(jsonb) to anon, authenticated;

create function public.cart_merge(p_items jsonb) returns integer language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); e jsonb; n int := 0;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 30 then return 0; end if;
  for e in select * from jsonb_array_elements(p_items) loop
    begin
      perform public.cart_add_item((e ->> 'product_id')::uuid, (e ->> 'quantity')::int,
        coalesce((select array_agg(o::uuid) from jsonb_array_elements_text(case when jsonb_typeof(e -> 'option_ids') = 'array' then e -> 'option_ids' else '[]'::jsonb end) o), '{}'::uuid[]), false);
      n := n + 1;
    exception when others then null;   -- a thing that has gone since is left behind, the rest still comes along
    end;
  end loop;
  return n;
end $$;
grant execute on function public.cart_merge(jsonb) to authenticated;

create function public.order_again(p_order uuid) returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); r record; n int := 0; v_gone jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then raise exception 'forbidden' using errcode = '42501'; end if;
  for r in select i.product_id, i.product_name, i.quantity, coalesce((select array_agg((o ->> 'id')::uuid) from jsonb_array_elements(i.options) o where o ? 'id'), '{}'::uuid[]) as opts from public.order_items i where i.order_id = p_order order by i.id loop
    begin
      if r.product_id is null then raise exception 'gone'; end if;
      perform public.cart_add_item(r.product_id, r.quantity, r.opts, false);
      n := n + 1;
    exception when others then v_gone := v_gone || to_jsonb(r.product_name);
    end;
  end loop;
  return jsonb_build_object('added', n, 'gone', v_gone);
end $$;
grant execute on function public.order_again(uuid) to authenticated;

-- what a shop earns from one of its orders
create function public.vendor_order_money(p_order uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where id = p_order;
  if not found or not app_private.is_vendor_member(o.vendor_id) or not app_private.is_aal2() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object('goods_kobo', o.items_total_kobo, 'discount_kobo', o.discount_kobo, 'commission_bps', o.commission_bps, 'commission_kobo', o.commission_kobo,
    'shop_delivery_kobo', o.shop_delivery_kobo, 'delivery_fee_kobo', case when o.delivery_by = 'shop' then o.delivery_fee_kobo else 0 end, 'due_kobo', o.vendor_due_kobo, 'delivery_by', o.delivery_by);
end $$;
grant execute on function public.vendor_order_money(uuid) to authenticated;
