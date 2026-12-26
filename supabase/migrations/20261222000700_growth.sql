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
  return (with sold as materialized (
      select o.id, o.customer_id, o.vendor_name, o.area_id, o.total_kobo, (o.created_at at time zone 'Africa/Lagos')::date as day
        from public.orders o where o.created_at >= v_from and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED'))
  select jsonb_build_object(
    'days', v_days,
    'goal', jsonb_build_object('goal_kobo', v_goal, 'month_sales_kobo', v_month_sales, 'forecast_kobo', round(v_month_sales / v_share)::bigint, 'month_passed_percent', least(round(v_share * 100), 100)),
    'now', app_private.growth_block(v_from, now()),
    'before', app_private.growth_block(v_prev, v_from),
    'by_day', (select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(x.n, 0), 'sales_kobo', coalesce(x.s, 0)) order by d)
                 from generate_series((v_from at time zone 'Africa/Lagos')::date, (now() at time zone 'Africa/Lagos')::date, interval '1 day') d
                 left join (select s.day, count(*) as n, sum(s.total_kobo) as s from sold s group by s.day) x on x.day = d::date),
    'steps', jsonb_build_object(
      'visits', (select coalesce(sum(e.n), 0) from app_private.visit_counts e where e.kind = 'visit' and e.day >= (v_from at time zone 'Africa/Lagos')::date),
      'signups', (select count(*) from auth.users u where u.created_at >= v_from),
      'carts', (select count(*) from public.carts c where c.updated_at >= v_from and exists (select 1 from public.cart_items i where i.cart_id = c.id))
               + (select count(distinct o.customer_id) from public.orders o where o.created_at >= v_from),
      'buyers', (select count(distinct s.customer_id) from sold s)),
    'top_shops', coalesce((select jsonb_agg(to_jsonb(t)) from (select s.vendor_name as name, count(*) as orders, sum(s.total_kobo)::bigint as sales_kobo from sold s
        group by s.vendor_name order by sum(s.total_kobo) desc limit 8) t), '[]'::jsonb),
    'top_products', coalesce((select jsonb_agg(to_jsonb(t)) from (select i.product_name as name, sum(i.quantity)::bigint as pieces, sum(i.line_total_kobo)::bigint as sales_kobo from public.order_items i join sold s on s.id = i.order_id
        group by i.product_name order by sum(i.line_total_kobo) desc limit 8) t), '[]'::jsonb),
    'top_areas', coalesce((select jsonb_agg(to_jsonb(t)) from (select a.name, count(*) as orders from sold s join public.areas a on a.id = s.area_id group by a.name order by count(*) desc limit 8) t), '[]'::jsonb),
    -- what people looked for and did not find: shops to go and sign up
    'not_found', coalesce((select jsonb_agg(to_jsonb(t)) from (select s.words, sum(s.times) as times from app_private.search_counts s where s.day >= (v_from at time zone 'Africa/Lagos')::date and s.found = 0 group by s.words order by sum(s.times) desc, s.words limit 15) t), '[]'::jsonb),
    'searched', coalesce((select jsonb_agg(to_jsonb(t)) from (select s.words, sum(s.times) as times from app_private.search_counts s where s.day >= (v_from at time zone 'Africa/Lagos')::date and s.found > 0 group by s.words order by sum(s.times) desc, s.words limit 15) t), '[]'::jsonb),
    'shops_open', (select count(*) from public.vendors v where v.status = 'approved'),
    'riders_ready', (select count(*) from public.rider_profiles r where r.status = 'approved'),
    'products_live', (select count(*) from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved' where p.status = 'active')));
end $$;

-- Who bears a refund: the shop (its earnings go down) or Creed (the shop keeps what it earned, for example when a rider lost the parcel).
alter table public.refunds add column carried_by text not null default 'shop' check (carried_by in ('shop', 'creed'));

-- One period: orders, money and people. Only finished orders count as earned money.
create function app_private.growth_block(p_from timestamptz, p_to timestamptz) returns jsonb
language sql stable security definer set search_path to '' as $$
  with o as materialized (
    select x.customer_id, x.total_kobo, x.status in ('CANCELLED', 'REFUND_PENDING', 'REFUNDED') as lost, x.status in ('COMPLETED', 'PARTIALLY_REFUNDED') as done,
           x.commission_kobo, x.platform_fee_kobo, x.creed_discount_kobo, case when x.delivery_by = 'creed' and x.fulfilment = 'delivery' then x.delivery_cost_kobo - coalesce(x.rider_pay_kobo, 0) else 0 end as kept
      from public.orders x where x.created_at >= p_from and x.created_at < p_to and x.status <> 'PENDING_PAYMENT'),
  t as (select count(*) filter (where not o.lost) as placed, count(*) filter (where o.done) as finished, count(*) filter (where o.lost) as lost,
               coalesce(sum(o.total_kobo) filter (where not o.lost), 0)::bigint as sales, coalesce(sum(o.commission_kobo) filter (where o.done), 0)::bigint as commission,
               coalesce(sum(o.kept) filter (where o.done), 0)::bigint as kept, coalesce(sum(o.platform_fee_kobo) filter (where o.done), 0)::bigint as fee,
               coalesce(sum(o.creed_discount_kobo) filter (where o.done), 0)::bigint as discounts from o),
  ads as (select coalesce(sum(b.price_kobo), 0)::bigint as k from public.boosts b where b.status <> 'unpaid' and b.created_at >= p_from and b.created_at < p_to),
  given as (select t.discounts + (select coalesce(sum(c.amount_kobo), 0) from public.credit_entries c where c.reason in ('friend_reward', 'gift') and c.amount_kobo > 0 and c.created_at >= p_from and c.created_at < p_to)::bigint
             -- money that Creed itself gave back
             + (select coalesce(sum(r.amount_kobo), 0) from public.refunds r where r.carried_by = 'creed' and r.status = 'succeeded' and r.outcome_at >= p_from and r.outcome_at < p_to)::bigint as k from t),
  people as (select b.n, exists (select 1 from public.orders e where e.customer_id = b.customer_id and e.created_at < p_from and e.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED')) as known
               from (select o.customer_id, count(*) as n from o where not o.lost group by o.customer_id) b),
  buyers as (select count(*) as n, count(*) filter (where not p.known) as fresh, count(*) filter (where p.n > 1 or p.known) as back from people p)
  select jsonb_build_object(
    'orders', t.placed, 'finished', t.finished, 'not_completed', t.lost, 'sales_kobo', t.sales,
    'average_order_kobo', case when t.placed = 0 then 0 else round(t.sales::numeric / t.placed)::bigint end,
    'commission_kobo', t.commission, 'delivery_kept_kobo', t.kept, 'service_fee_kobo', t.fee, 'sponsored_kobo', ads.k, 'given_away_kobo', given.k,
    'creed_earned_kobo', t.commission + t.fee + t.kept + ads.k - given.k,
    'buyers', buyers.n, 'new_buyers', buyers.fresh, 'repeat_percent', case when buyers.n = 0 then 0 else round(100.0 * buyers.back / buyers.n) end)
    from t, ads, given, buyers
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
