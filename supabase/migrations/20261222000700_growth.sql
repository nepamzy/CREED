-- Creed: the numbers that show whether the business is growing.
-- Creed's own money = commission + delivery kept after riders + sponsored places + service fee, minus the discounts and credit Creed paid for.

create function public.admin_growth(p_days integer default 30) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_days int := least(greatest(coalesce(p_days, 30), 7), 365); v_from timestamptz; v_prev timestamptz; v_month timestamptz; v_goal bigint; v_month_sales bigint; v_share numeric;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  v_from := (date_trunc('day', now() at time zone 'Africa/Lagos') - make_interval(days => v_days - 1)) at time zone 'Africa/Lagos';
  v_prev := v_from - make_interval(days => v_days);
  v_month := date_trunc('month', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  v_goal := app_private.setting_int('monthly_goal_kobo', 100000000000);
  select coalesce(sum(o.total_kobo), 0) into v_month_sales from public.orders o where o.created_at >= v_month and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED');
  -- how much of this month has passed, so the forecast is fair on the 3rd as well as on the 28th
  v_share := greatest(extract(epoch from now() - v_month) / extract(epoch from interval '1 month'), 0.02);
  return jsonb_build_object(
    'days', v_days,
    'goal', jsonb_build_object('goal_kobo', v_goal, 'month_sales_kobo', v_month_sales, 'forecast_kobo', round(v_month_sales / v_share)::bigint, 'month_passed_percent', least(round(v_share * 100), 100)),
    'now', app_private.growth_block(v_from, now()),
    'before', app_private.growth_block(v_prev, v_from),
    'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(x.n, 0), 'sales_kobo', coalesce(x.s, 0)) order by d)
                 from generate_series((v_from at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
                 left join (select (o.created_at at time zone 'Africa/Lagos')::date as day, count(*) as n, sum(o.total_kobo) as s from public.orders o
                             where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') group by 1) x on x.day = d::date),
    'steps', jsonb_build_object(
      'visits', (select count(*) from public.analytics_events e where e.kind = 'visit' and e.created_at >= v_from),
      'signups', (select count(*) from auth.users u where u.created_at >= v_from),
      'carts', (select count(*) from public.carts c where c.updated_at >= v_from and exists (select 1 from public.cart_items i where i.cart_id = c.id))
               + (select count(distinct o.customer_id) from public.orders o where o.created_at >= v_from),
      'buyers', (select count(distinct o.customer_id) from public.orders o where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'))),
    'top_shops', coalesce((select jsonb_agg(to_jsonb(t)) from (select o.vendor_name as name, count(*) as orders, sum(o.total_kobo)::bigint as sales_kobo from public.orders o
        where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') group by o.vendor_name order by sum(o.total_kobo) desc limit 8) t), '[]'::jsonb),
    'top_products', coalesce((select jsonb_agg(to_jsonb(t)) from (select i.product_name as name, sum(i.quantity)::bigint as pieces, sum(i.line_total_kobo)::bigint as sales_kobo from public.order_items i join public.orders o on o.id = i.order_id
        where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') group by i.product_name order by sum(i.line_total_kobo) desc limit 8) t), '[]'::jsonb),
    'top_areas', coalesce((select jsonb_agg(to_jsonb(t)) from (select a.name, count(*) as orders from public.orders o join public.areas a on a.id = o.area_id
        where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') group by a.name order by count(*) desc limit 8) t), '[]'::jsonb),
    -- what people looked for and did not find: shops to go and sign up
    'not_found', coalesce((select jsonb_agg(to_jsonb(t)) from (select s.words, count(*) as times from public.search_log s where s.created_at >= v_from and s.found = 0 group by s.words order by count(*) desc, s.words limit 15) t), '[]'::jsonb),
    'searched', coalesce((select jsonb_agg(to_jsonb(t)) from (select s.words, count(*) as times from public.search_log s where s.created_at >= v_from and s.found > 0 group by s.words order by count(*) desc, s.words limit 15) t), '[]'::jsonb),
    'shops_open', (select count(*) from public.vendors v where v.status = 'approved'),
    'riders_ready', (select count(*) from public.rider_profiles r where r.status = 'approved'),
    'products_live', (select count(*) from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved' where p.status = 'active'));
end $$;

-- One period: orders, money and people. Only finished orders count as earned money.
create function app_private.growth_block(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security definer set search_path to '' as $$
  with placed as (select * from public.orders o where o.created_at >= p_from and o.created_at < p_to and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')),
  done as (select * from placed o where o.status in ('COMPLETED', 'PARTIALLY_REFUNDED')),
  ads as (select coalesce(sum(b.price_kobo), 0)::bigint as k from public.boosts b where b.status <> 'unpaid' and b.created_at >= p_from and b.created_at < p_to),
  given as (select (select coalesce(sum(o.creed_discount_kobo), 0) from done o)::bigint + (select coalesce(sum(c.amount_kobo), 0) from public.credit_entries c where c.reason in ('friend_reward', 'gift') and c.amount_kobo > 0 and c.created_at >= p_from and c.created_at < p_to)::bigint as k),
  people as (select p.customer_id, count(*) as n, min(p.created_at) as first_at from placed p group by p.customer_id)
  select jsonb_build_object(
    'orders', (select count(*) from placed), 'finished', (select count(*) from done),
    'sales_kobo', (select coalesce(sum(o.total_kobo), 0) from placed o),
    'average_order_kobo', (select coalesce(round(avg(o.total_kobo)), 0)::bigint from placed o),
    'commission_kobo', (select coalesce(sum(o.commission_kobo), 0) from done o),
    'delivery_kept_kobo', (select coalesce(sum(o.delivery_cost_kobo - coalesce(o.rider_pay_kobo, 0)), 0) from done o where o.delivery_by = 'creed' and o.fulfilment = 'delivery'),
    'service_fee_kobo', (select coalesce(sum(o.platform_fee_kobo), 0) from done o),
    'sponsored_kobo', (select k from ads), 'given_away_kobo', (select k from given),
    'creed_earned_kobo', (select coalesce(sum(o.commission_kobo + o.platform_fee_kobo + case when o.delivery_by = 'creed' and o.fulfilment = 'delivery' then o.delivery_cost_kobo - coalesce(o.rider_pay_kobo, 0) else 0 end), 0) from done o)
                         + (select k from ads) - (select k from given),
    'buyers', (select count(*) from people),
    'new_buyers', (select count(*) from people x where not exists (select 1 from public.orders o where o.customer_id = x.customer_id and o.created_at < p_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'))),
    'repeat_percent', (select case when count(*) = 0 then 0 else round(100.0 * count(*) filter (where x.n > 1 or exists (select 1 from public.orders o where o.customer_id = x.customer_id and o.created_at < p_from
                          and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'))) / count(*)) end from people x),
    'not_completed', (select count(*) from public.orders o where o.created_at >= p_from and o.created_at < p_to and o.status in ('CANCELLED', 'REFUND_PENDING', 'REFUNDED')))
$$;

grant execute on function public.admin_growth(integer) to authenticated;

-- The few numbers public pages quote (commission, delivery price, friend rewards), so a page never says 5% after the owner changed it.
create function public.creed_facts() returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'ordering_open', app_private.setting_on('ordering_open'),
    'invite_only', app_private.setting_on('vendor_invite_only'),
    'commission_bps', app_private.setting_int('vendor_commission_bps', 500),
    'rider_share_bps', app_private.setting_int('rider_share_bps', 8000),
    'door', app_private.setting_on('pay_on_delivery_enabled'),
    'door_max_kobo', app_private.setting_int('pay_on_delivery_max_kobo', 5000000),
    'delivery_base_kobo', app_private.setting_int('delivery_base_kobo', 70000),
    'delivery_base_km', app_private.setting_int('delivery_base_km', 2),
    'delivery_per_km_kobo', app_private.setting_int('delivery_per_km_kobo', 13000),
    'delivery_max_km', app_private.setting_int('delivery_max_km', 35),
    'boost', app_private.setting_on('boost_enabled'),
    'referral', app_private.setting_on('referral_enabled'),
    'referral_give_kobo', app_private.setting_int('referral_give_kobo', 50000),
    'referral_get_kobo', app_private.setting_int('referral_get_kobo', 50000),
    'referral_min_order_kobo', app_private.setting_int('referral_min_order_kobo', 500000))
$$;
grant execute on function public.creed_facts() to anon, authenticated;
