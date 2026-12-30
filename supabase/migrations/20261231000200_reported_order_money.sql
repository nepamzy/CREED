-- The shop's money for an order is not paid out while a report on that order is not closed.

-- What the open reports keep back of a shop's money, in kobo.
create function app_private.reported_money(p_vendor uuid) returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce(sum(greatest(l.due_kobo - l.sent_kobo
           - coalesce((select sum(j.base_reversed_kobo - j.commission_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0), 0)), 0)::bigint
    from public.order_settlement_lines l
   where l.vendor_id = p_vendor and exists (select 1 from public.support_cases c where c.order_id = l.order_id and c.status <> 'closed')
$$;
revoke all on function app_private.reported_money(uuid) from public;

-- What of a balance is held back at the moment. Null: nothing is.
create or replace function app_private.money_held(p_vendor uuid, p_rider uuid, p_balance bigint) returns bigint
language sql stable security definer set search_path to '' as $$
  select case when h.n = 0 and r.kobo = 0 then null
              when h.everything then greatest(p_balance, 0)
              else least(h.kobo + r.kobo, greatest(p_balance, 0)) end
    from (select count(*) as n, coalesce(bool_or(x.amount_kobo is null), false) as everything, coalesce(sum(x.amount_kobo), 0)::bigint as kobo
            from app_private.money_holds x where x.lifted_at is null and (x.vendor_id = p_vendor or x.rider_id = p_rider)) h,
         (select app_private.reported_money(p_vendor) as kobo) r
$$;

create or replace function app_private.pay_brakes(p_vendor uuid, p_rider uuid, p_balance bigint, p_ready timestamptz) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('ready_at', case when p_ready > now() then p_ready end, 'held_kobo', app_private.money_held(p_vendor, p_rider, p_balance),
    'held_why', nullif(concat_ws('. ',
      (select string_agg(h.reason, '. ' order by h.since) from app_private.money_holds h where h.lifted_at is null and (h.vendor_id = p_vendor or h.rider_id = p_rider)),
      case when app_private.reported_money(p_vendor) > 0 then 'A report on an order is not closed' end), ''))
$$;
