-- The shop's money for an order is not paid out while a report on that order is not closed, or while somebody at Creed holds it.

create table app_private.order_holds (
  order_id uuid primary key references public.orders (id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 3 and 300),
  held_by uuid not null,
  at timestamptz not null default now()
);
alter table app_private.order_holds enable row level security;

-- What open reports and holds on single orders keep back of a shop's money, in kobo.
create function app_private.reported_money(p_vendor uuid) returns bigint
language sql stable security definer set search_path to '' as $$
  select coalesce(sum(greatest(l.due_kobo - l.sent_kobo
           - coalesce((select sum(j.base_reversed_kobo - j.commission_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0), 0)), 0)::bigint
    from public.order_settlement_lines l
   where l.vendor_id = p_vendor and (exists (select 1 from public.support_cases c where c.order_id = l.order_id and c.status <> 'closed')
                                     or exists (select 1 from app_private.order_holds h where h.order_id = l.order_id))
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
      case when app_private.reported_money(p_vendor) > 0 then 'An order is on hold or has an open report' end), ''))
$$;

create function public.admin_order_hold(p_order uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare o public.orders%rowtype;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  select * into o from public.orders where id = p_order;
  if not found then return null; end if;
  return jsonb_build_object(
    'held', (select jsonb_build_object('reason', h.reason, 'at', h.at) from app_private.order_holds h where h.order_id = o.id),
    'reported', exists (select 1 from public.support_cases c where c.order_id = o.id and c.status <> 'closed'),
    -- what Paystack already sent to the shop's own bank when the customer paid: no hold reaches it
    'sent_kobo', coalesce((select sum(go.vendor_share_kobo) from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
                            where go.order_id = o.id and g.status = 'succeeded' and g.split_error is null), 0),
    'splits', app_private.setting_on('payment_split_enabled')
              and exists (select 1 from public.vendor_bank_accounts b where b.vendor_id = o.vendor_id and b.paystack_subaccount_code is not null));
end $$;
revoke all on function public.admin_order_hold(uuid) from public;
grant execute on function public.admin_order_hold(uuid) to authenticated;

create function public.admin_hold_order(p_order uuid, p_reason text) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 300 then raise exception 'reason_required' using errcode = '22023'; end if;
  if not exists (select 1 from public.orders where id = p_order) then raise exception 'unknown order' using errcode = 'P0002'; end if;
  insert into app_private.order_holds (order_id, reason, held_by) values (p_order, btrim(p_reason), v_actor) on conflict (order_id) do nothing;
  perform app_private.audit_write(v_actor, 'order.money_held', 'order', p_order::text, jsonb_build_object('why', btrim(p_reason)));
end $$;
revoke all on function public.admin_hold_order(uuid, text) from public;
grant execute on function public.admin_hold_order(uuid, text) to authenticated;

create function public.admin_free_order(p_order uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  delete from app_private.order_holds where order_id = p_order;
  if found then perform app_private.audit_write(v_actor, 'order.money_freed', 'order', p_order::text, '{}'::jsonb); end if;
end $$;
revoke all on function public.admin_free_order(uuid) from public;
grant execute on function public.admin_free_order(uuid) to authenticated;
