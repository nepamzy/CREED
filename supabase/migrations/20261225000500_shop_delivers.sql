-- Every shop delivers: with a rider of its own, or in person. And one payment is shared three ways: the shop, the shop's rider,
-- and what is left for Creed.

-- ------------------------------------------------------------------ every shop brings its own orders
update public.vendors set delivery_by = 'shop' where delivery_by = 'creed';
update public.vendor_applications set delivery_by = 'shop' where delivery_by = 'creed' and vendor_id is null;

-- A shop without a rider can still deliver, because somebody at the shop can take the order there.
create or replace function app_private.rider_ready(p_vendor uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select case when (select v.delivery_by from public.vendors v where v.id = p_vendor) = 'shop' then true
    else exists (select 1 from public.rider_profiles rp where rp.in_pool and rp.status = 'approved') end
$$;

-- "I am delivering it": from here the order is handed over like a collection, with the customer's code, only at their door.
create function public.vendor_deliver_myself(p_order uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(o.vendor_id);
  select * into o from public.orders where id = p_order for update;
  if o.fulfilment <> 'delivery' or o.delivery_by <> 'shop' or o.status not in ('READY', 'AWAITING_RIDER')
     or exists (select 1 from public.delivery_assignments a where a.order_id = p_order and a.status in ('accepted', 'picked_up', 'en_route')) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  insert into public.pickup_codes (order_id, nonce, code_hash, expires_at)
    values (p_order, encode(extensions.gen_random_bytes(12), 'hex'), null, now() + interval '48 hours');
  perform app_private.step_order(p_order, o.status, 'PICKUP_AWAITING_HANDOVER', v_actor, 'shop_delivering');
  perform app_private.audit_write(v_actor, 'order.shop_delivering', 'order', p_order::text, '{}'::jsonb);
  perform app_private.notify(o.customer_id, 'order', 'Your order is on its way',
    o.vendor_name || ' is bringing order ' || o.order_number || '. Open it and show your code when it gets to you.',
    '/orders/' || p_order::text, 'onway:' || p_order::text);
end $$;
grant execute on function public.vendor_deliver_myself(uuid) to authenticated;

-- the handover by code or signature no longer asks whether it is a collection: only the two ways above reach this status
do $$ declare f text; d text; begin
  foreach f in array array['complete_pickup', 'complete_pickup_qr', 'customer_pickup_qr_confirm', 'vendor_pickup_qr_open'] loop
    select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    if position('v_o.fulfilment <> ''pickup'' or ' in d) = 0 then raise exception 'not replaced: %', f; end if;
    execute replace(d, 'v_o.fulfilment <> ''pickup'' or ', '');
  end loop;
  select pg_get_functiondef(p.oid) into strict d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'vendor_find_pickup_by_code';
  if position(' and o.fulfilment = ''pickup''' in d) = 0 then raise exception 'not replaced: vendor_find_pickup_by_code'; end if;
  execute replace(d, ' and o.fulfilment = ''pickup''', '');
end $$;

-- ------------------------------------------------------------------ which rider the delivery money goes to
alter table public.vendors add column delivery_rider_id uuid references auth.users(id) on delete set null;
create index vendors_delivery_rider_idx on public.vendors (delivery_rider_id) where delivery_rider_id is not null;

-- The one the owner chose, while still in the team; a team of one needs no choosing.
create function app_private.paid_rider(p_vendor uuid) returns uuid language sql stable security definer set search_path to '' as $$
  with team as (
    select vr.rider_user_id as id from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
     where vr.vendor_id = p_vendor and vr.claimed_at is not null and vr.revoked_at is null and rp.status = 'approved')
  select coalesce(
    (select t.id from team t join public.vendors v on v.delivery_rider_id = t.id where v.id = p_vendor limit 1),
    (select (array_agg(t.id))[1] from team t having count(*) = 1))
$$;

create function public.vendor_set_delivery_rider(p_vendor uuid, p_rider uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_rider is not null and not exists (select 1 from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
      where vr.vendor_id = p_vendor and vr.rider_user_id = p_rider and vr.claimed_at is not null and vr.revoked_at is null and rp.status = 'approved') then
    raise exception 'not_your_rider' using errcode = '22023';
  end if;
  update public.vendors set delivery_rider_id = p_rider where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.delivery_rider_set', 'vendor', p_vendor::text, jsonb_build_object('rider', p_rider));
end $$;
grant execute on function public.vendor_set_delivery_rider(uuid, uuid) to authenticated;

-- What the owner's page shows: who is paid now, and whether that rider has a bank account to be paid into.
create function public.vendor_delivery_rider(p_vendor uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_rider uuid;
begin
  perform app_private.require_vendor_actor(p_vendor);
  v_rider := app_private.paid_rider(p_vendor);
  return jsonb_build_object('rider_id', v_rider,
    'has_bank', exists (select 1 from public.rider_bank_accounts b where b.rider_id = v_rider and b.bank_code is not null),
    'splitting', app_private.setting_on('payment_split_enabled'));
end $$;
grant execute on function public.vendor_delivery_rider(uuid) to authenticated;

-- ------------------------------------------------------------------ a rider's Paystack sub-account
alter table public.rider_bank_accounts
  add column bank_code text check (bank_code ~ '^[0-9A-Za-z-]{2,12}$'),
  add column paystack_subaccount_code text check (paystack_subaccount_code ~ '^ACCT_[A-Za-z0-9]{6,40}$');

-- another account means another sub-account: the old one would pay the old number
create function app_private.rider_bank_moved() returns trigger language plpgsql set search_path to '' as $$
begin
  if (new.account_last4, new.bank_name, new.account_name) is distinct from (old.account_last4, old.bank_name, old.account_name)
     or new.account_cipher is distinct from old.account_cipher then
    new.paystack_subaccount_code := null;
    new.bank_code := null;
  end if;
  return new;
end $$;
create trigger rider_bank_moved before update of account_cipher, account_last4, bank_name, account_name on public.rider_bank_accounts
  for each row execute function app_private.rider_bank_moved();

create function public.payout_set_rider_bank_code(p_rider uuid, p_code text) returns void language sql security definer set search_path to '' as $$
  update public.rider_bank_accounts set bank_code = p_code where rider_id = p_rider
$$;
grant execute on function public.payout_set_rider_bank_code(uuid, text) to service_role;
create function public.payout_set_rider_subaccount(p_rider uuid, p_code text) returns void language sql security definer set search_path to '' as $$
  update public.rider_bank_accounts set paystack_subaccount_code = p_code where rider_id = p_rider
$$;
grant execute on function public.payout_set_rider_subaccount(uuid, text) to service_role;

-- the riders who would be paid by the payment of these shops' orders, and still have no sub-account
create function public.payout_riders_without_subaccount(p_vendors uuid[]) returns jsonb language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('rider_id', b.rider_id, 'name', r.full_name, 'bank_code', b.bank_code, 'account_cipher', b.account_cipher)), '[]'::jsonb)
    from public.rider_bank_accounts b join public.rider_profiles r on r.user_id = b.rider_id
   where b.rider_id in (select app_private.paid_rider(v) from unnest(p_vendors) v)
     and b.paystack_subaccount_code is null and b.bank_code is not null and b.account_cipher is not null
     and (b.ready_at is null or b.ready_at <= now())
$$;
grant execute on function public.payout_riders_without_subaccount(uuid[]) to service_role;

-- ------------------------------------------------------------------ the three shares of one payment
alter table public.payment_group_orders
  add column rider_id uuid references auth.users(id) on delete set null,
  add column rider_share_kobo bigint check (rider_share_kobo > 0);
create index payment_group_orders_rider_idx on public.payment_group_orders (rider_id) where rider_id is not null;

-- Run just after the shop's shares are written. Takes the delivery fee out of the shop's share and gives it to the rider.
create function app_private.split_rider_shares(p_group uuid) returns void language plpgsql security definer set search_path to '' as $$
begin
  with due as (
    select pgo.group_id, pgo.order_id, least(o.delivery_fee_kobo, o.total_kobo) as fee, r.rider_id
      from public.payment_group_orders pgo
      join public.orders o on o.id = pgo.order_id
      cross join lateral (select coalesce(
          (select a.rider_id from public.delivery_assignments a where a.order_id = o.id and a.status in ('accepted', 'picked_up', 'en_route', 'delivered') limit 1),
          o.assigned_rider_id, app_private.paid_rider(o.vendor_id)) as rider_id) r
      join public.rider_bank_accounts b on b.rider_id = r.rider_id
     where pgo.group_id = p_group and o.fulfilment = 'delivery' and o.delivery_by = 'shop' and o.delivery_fee_kobo > 0
       and o.status <> 'PICKUP_AWAITING_HANDOVER'          -- the shop is bringing it in person
       and b.paystack_subaccount_code is not null and coalesce(b.ready_at <= now(), true)
       and not exists (select 1 from app_private.money_holds h where h.vendor_id = o.vendor_id and h.lifted_at is null)
  )
  update public.payment_group_orders pgo
     set rider_id = due.rider_id, rider_share_kobo = due.fee,
         vendor_share_kobo = case when pgo.vendor_share_kobo is not null then greatest(least(pgo.vendor_share_kobo, pgo.amount_kobo) - due.fee, 0) end
    from due where pgo.group_id = due.group_id and pgo.order_id = due.order_id;
  -- the rider who was paid is the one the order is for
  update public.orders o set assigned_rider_id = pgo.rider_id
    from public.payment_group_orders pgo
   where pgo.group_id = p_group and pgo.rider_id is not null and o.id = pgo.order_id and o.assigned_rider_id is null;
end $$;

do $$ declare d text; k_before text; begin
  select pg_get_functiondef('app_private.payment_group_for(uuid,uuid[])'::regprocedure) into strict d;
  k_before := '  select coalesce(jsonb_agg(jsonb_build_object(''subaccount'', t.code, ''share_kobo'', t.share)), ''[]''::jsonb) into v_shares';
  if position(k_before in d) = 0 or position('group by b.paystack_subaccount_code) t;' in d) = 0 then raise exception 'not replaced'; end if;
  d := replace(d, k_before, '  if v_split then perform app_private.split_rider_shares(v_g.id); end if;
' || k_before);
  d := replace(d, 'group by b.paystack_subaccount_code) t;', 'group by b.paystack_subaccount_code
          union all
          select b.paystack_subaccount_code, sum(pgo.rider_share_kobo)::bigint
            from public.payment_group_orders pgo join public.rider_bank_accounts b on b.rider_id = pgo.rider_id
           where pgo.group_id = v_g.id and pgo.rider_share_kobo > 0
           group by b.paystack_subaccount_code) t;');
  execute d;

  -- what the rider already got is not owed to the shop
  select pg_get_functiondef('app_private.settle_order(uuid)'::regprocedure) into strict d;
  k_before := '  insert into public.order_settlement_lines';
  if position(k_before in d) = 0 then raise exception 'not replaced'; end if;
  execute replace(d, k_before, '  v_due := greatest(v_due - coalesce((select sum(go.rider_share_kobo) from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
                                    where go.order_id = o.id and g.status = ''succeeded'' and g.split_error is null), 0), 0);
' || k_before);
end $$;
