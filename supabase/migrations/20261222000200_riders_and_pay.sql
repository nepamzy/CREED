-- RIDERS AND PAY.
-- Creed has its own riders ("the pool"): an administrator approves them, they see every order that Creed delivers, and Creed pays them.
-- A shop may still bring its own riders with a code: they see only that shop's orders and the shop pays them.
-- What Creed owes riders and shops is a ledger: earnings are added by the system, payments are recorded by staff, the difference is owed.

create function app_private.naira(p_kobo bigint) returns text language sql immutable security definer set search_path to '' as $$
  select '₦' || case when p_kobo % 100 = 0 then to_char(p_kobo / 100, 'FM999,999,999,990') else to_char(p_kobo / 100.0, 'FM999,999,999,990.00') end
$$;

alter table public.rider_profiles
  add column in_pool boolean not null default true,
  add column vehicle_type text check (vehicle_type is null or vehicle_type in ('motorcycle', 'bicycle', 'tricycle', 'car', 'van', 'on_foot')),
  add column plate text check (plate is null or char_length(plate) between 3 and 15),
  add column area_id uuid references public.areas(id) on delete set null;
comment on column public.rider_profiles.in_pool is 'True: a Creed rider, may take any order Creed delivers. False: rides only for the shop that invited them.';
alter table public.rider_applications
  add column vehicle_type text check (vehicle_type is null or vehicle_type in ('motorcycle', 'bicycle', 'tricycle', 'car', 'van', 'on_foot')),
  add column plate text check (plate is null or char_length(plate) between 3 and 15),
  add column area_id uuid references public.areas(id) on delete set null;

drop function public.submit_rider_application(text, text, text, boolean);
create function public.submit_rider_application(p_name text, p_phone text, p_vehicle text, p_accept boolean, p_vehicle_type text default null, p_plate text default null, p_area uuid default null)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_id uuid; v_plate text := nullif(upper(btrim(coalesce(p_plate, ''))), '');
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_accept is distinct from true then raise exception 'terms_not_accepted' using errcode = '22023'; end if;
  if exists (select 1 from public.rider_profiles rp where rp.user_id = v_actor) then raise exception 'already_a_rider' using errcode = '23505'; end if;
  if p_vehicle_type is not null and p_vehicle_type not in ('motorcycle', 'bicycle', 'tricycle', 'car', 'van', 'on_foot') then raise exception 'invalid_vehicle' using errcode = '22023'; end if;
  if p_vehicle_type in ('motorcycle', 'tricycle', 'car', 'van') and v_plate is null then raise exception 'plate_required' using errcode = '22023'; end if;
  if v_plate is not null and char_length(v_plate) not between 3 and 15 then raise exception 'invalid_plate' using errcode = '22023'; end if;
  if p_area is not null and not exists (select 1 from public.areas where id = p_area and is_active) then raise exception 'unknown_area' using errcode = '22023'; end if;
  begin
    insert into public.rider_applications (applicant_id, full_name, contact_phone, vehicle_note, vehicle_type, plate, area_id)
    values (v_actor, btrim(p_name), btrim(p_phone), nullif(btrim(coalesce(p_vehicle, '')), ''), p_vehicle_type, v_plate, p_area) returning id into v_id;
  exception when unique_violation then raise exception 'application_pending' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'rider_application.submitted', 'rider_application', v_id::text, '{}'::jsonb);
  return v_id;
end $$;
grant execute on function public.submit_rider_application(text, text, text, boolean, text, text, uuid) to authenticated;

create or replace function public.decide_rider_application(p_application uuid, p_decision text, p_reason text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_app public.rider_applications%rowtype;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'invalid decision' using errcode = '22023'; end if;
  select * into v_app from public.rider_applications where id = p_application for update;
  if not found then raise exception 'unknown application' using errcode = 'P0002'; end if;
  if v_app.status <> 'pending' then raise exception 'already decided' using errcode = '23505'; end if;
  if v_app.applicant_id = v_actor then raise exception 'cannot decide your own application' using errcode = '42501'; end if;
  if p_decision = 'reject' then
    if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then raise exception 'a reason is required' using errcode = '22023'; end if;
    update public.rider_applications set status = 'rejected', decided_by = v_actor, decided_at = now(), decision_reason = btrim(p_reason) where id = p_application;
    perform app_private.audit_write(v_actor, 'rider_application.rejected', 'rider_application', p_application::text, '{}'::jsonb);
    perform app_private.notify(v_app.applicant_id, 'order', 'Your rider application', left('We could not approve it: ' || btrim(p_reason), 200), '/rider-apply', 'riderapp:' || p_application::text);
    return;
  end if;
  insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by, in_pool, vehicle_type, plate, area_id)
    values (v_app.applicant_id, v_app.full_name, v_app.contact_phone, v_actor, true, v_app.vehicle_type, v_app.plate, v_app.area_id);
  insert into public.role_assignments (user_id, role, granted_by) values (v_app.applicant_id, 'rider', v_actor)
    on conflict (user_id, role) where status = 'active' do nothing;
  update public.rider_applications set status = 'approved', decided_by = v_actor, decided_at = now(),
    decision_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_application;
  perform app_private.audit_write(v_actor, 'rider_application.approved', 'rider_application', p_application::text, '{}'::jsonb);
  perform app_private.notify(v_app.applicant_id, 'order', 'You are a Creed rider', 'You are approved. Open the rider page, go online and take your first delivery.', '/rider', 'riderapp:' || p_application::text);
end $$;

-- a rider who joins with a shop's code rides for that shop only (unless Creed has approved them too)
do $$ declare d text; r record; begin
  for r in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('rider_join_with_code', 'rider_claim_code') loop
    d := pg_get_functiondef(r.oid);
    d := replace(d, 'insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by, status)', 'insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by, status, in_pool)');
    d := replace(d, 'v_owner, ''approved'')', 'v_owner, ''approved'', false)');
    if position('''approved'', false)' in d) = 0 then raise exception 'not replaced in %', r.proname; end if;
    execute d;
  end loop;
end $$;

create function public.admin_set_rider_pool(p_rider uuid, p_in_pool boolean) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  update public.rider_profiles set in_pool = coalesce(p_in_pool, false) where user_id = p_rider;
  if not found then raise exception 'unknown rider' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'rider.pool_changed', 'rider', p_rider::text, jsonb_build_object('in_pool', coalesce(p_in_pool, false)));
end $$;
grant execute on function public.admin_set_rider_pool(uuid, boolean) to authenticated;

-- a shop that removes its rider does not end a Creed rider's work
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'vendor_rider_revoke';
  d := replace(d, 'if v_r.claimed_at is not null and v_r.rider_user_id is not null then',
                  'if v_r.claimed_at is not null and v_r.rider_user_id is not null
     and not exists (select 1 from public.rider_profiles rp where rp.user_id = v_r.rider_user_id and rp.in_pool) then');
  if position('rp.in_pool' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;

-- ------------------------------------------------------------------ what an order carries about its delivery and its money
alter table public.orders
  add column area_id uuid references public.areas(id),
  add column delivery_by text not null default 'creed' check (delivery_by in ('creed', 'shop')),
  add column distance_m integer check (distance_m is null or distance_m between 0 and 300000),
  add column delivery_cost_kobo bigint not null default 0 check (delivery_cost_kobo >= 0),
  add column shop_delivery_kobo bigint not null default 0 check (shop_delivery_kobo >= 0),
  add column rider_pay_kobo bigint not null default 0 check (rider_pay_kobo >= 0),
  add column creed_discount_kobo bigint not null default 0 check (creed_discount_kobo >= 0),
  add column credit_kobo bigint not null default 0 check (credit_kobo >= 0),
  add column commission_bps integer check (commission_bps is null or commission_bps between 0 and 3000),
  add column commission_kobo bigint check (commission_kobo is null or commission_kobo >= 0),
  add column vendor_due_kobo bigint check (vendor_due_kobo is null or vendor_due_kobo >= 0);
alter table public.orders drop constraint orders_total_matches;
alter table public.orders add constraint orders_total_matches check
  (total_kobo = items_total_kobo + platform_fee_kobo - discount_kobo - creed_discount_kobo - credit_kobo + delivery_fee_kobo);
create index orders_awaiting_rider_idx on public.orders (updated_at) where status = 'AWAITING_RIDER';
comment on column public.orders.delivery_cost_kobo is 'The real price of the trip. delivery_fee_kobo is the part the customer pays, shop_delivery_kobo the part the shop pays (free delivery).';
comment on column public.orders.discount_kobo is 'Money off paid by the shop. creed_discount_kobo is money off paid by Creed, credit_kobo is store credit the customer spent.';
comment on column public.orders.vendor_due_kobo is 'What the shop earns from this order, fixed when the order is placed.';

-- Where an order goes. Kept apart from the order so a shop never sees a customer's street or phone unless it delivers the order itself.
create table public.order_destinations (
  order_id uuid primary key references public.orders(id) on delete restrict,
  area text not null check (char_length(area) between 2 and 60),
  zone text not null check (char_length(zone) between 2 and 40),
  street text not null check (char_length(street) between 1 and 160),
  landmark text check (landmark is null or char_length(landmark) <= 120),
  spot text check (spot is null or char_length(spot) <= 80),
  instructions text check (instructions is null or char_length(instructions) <= 200),
  receiver_name text check (receiver_name is null or char_length(receiver_name) <= 80),
  receiver_phone_cipher text,
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  kind text not null default 'area' check (kind in ('pin', 'spot', 'area')),
  radius_m integer check (radius_m is null or radius_m between 10 and 500),
  created_at timestamptz not null default now()
);
alter table public.order_destinations enable row level security;

create function public.order_destination(p_order uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; d public.order_destinations%rowtype; v_phone boolean;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into o from public.orders where id = p_order;
  if not found then return null; end if;
  select * into d from public.order_destinations where order_id = p_order;
  if not found then return null; end if;
  v_phone := o.customer_id = v_actor
    or exists (select 1 from public.delivery_assignments a where a.order_id = p_order and a.rider_id = v_actor and a.status in ('accepted', 'picked_up', 'en_route'))
    or (o.delivery_by = 'shop' and exists (select 1 from public.vendor_staff vs where vs.vendor_id = o.vendor_id and vs.user_id = v_actor)
        and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'COMPLETED', 'REFUNDED'));
  if not v_phone and not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then return null; end if;
  return jsonb_build_object('area', d.area, 'zone', d.zone, 'street', d.street, 'landmark', d.landmark, 'spot', d.spot, 'instructions', d.instructions, 'note', o.rider_note,
    'receiver_name', d.receiver_name, 'receiver_phone_cipher', case when v_phone then d.receiver_phone_cipher end,
    'lat', d.lat, 'lng', d.lng, 'kind', d.kind);
end $$;
grant execute on function public.order_destination(uuid) to authenticated;

-- ------------------------------------------------------------------ rider earnings and payments
create table public.rider_earnings (
  id bigint generated always as identity primary key,
  rider_id uuid not null references auth.users(id) on delete restrict,
  order_id uuid references public.orders(id) on delete restrict,
  assignment_id uuid unique references public.delivery_assignments(id) on delete restrict,
  kind text not null default 'delivery' check (kind in ('delivery', 'bonus', 'correction')),
  amount_kobo bigint not null check (amount_kobo <> 0 and abs(amount_kobo) <= 100000000),
  note text check (note is null or char_length(note) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index rider_earnings_rider_idx on public.rider_earnings (rider_id, created_at desc);
create table public.rider_payments (
  id uuid primary key default gen_random_uuid(),
  rider_id uuid not null references auth.users(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  note text check (note is null or char_length(note) <= 200),
  paid_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index rider_payments_rider_idx on public.rider_payments (rider_id, created_at desc);
create table public.shop_payments (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo > 0),
  note text check (note is null or char_length(note) <= 200),
  paid_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index shop_payments_vendor_idx on public.shop_payments (vendor_id, created_at desc);
alter table public.rider_earnings enable row level security;
alter table public.rider_payments enable row level security;
alter table public.shop_payments enable row level security;
create trigger rider_earnings_append_only before delete or update on public.rider_earnings for each row execute function app_private.deny_mutation();
create trigger rider_payments_append_only before delete or update on public.rider_payments for each row execute function app_private.deny_mutation();
create trigger shop_payments_append_only before delete or update on public.shop_payments for each row execute function app_private.deny_mutation();

create function app_private.rider_earned() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype;
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    select * into o from public.orders where id = new.order_id;
    if o.delivery_by = 'creed' and o.rider_pay_kobo > 0 then
      insert into public.rider_earnings (rider_id, order_id, assignment_id, amount_kobo) values (new.rider_id, new.order_id, new.id, o.rider_pay_kobo)
        on conflict (assignment_id) do nothing;
    end if;
  end if;
  return new;
end $$;
create trigger delivery_assignments_earned after update of status on public.delivery_assignments for each row execute function app_private.rider_earned();

create function app_private.rider_balance(p_rider uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce((select sum(amount_kobo) from public.rider_earnings where rider_id = p_rider), 0)::bigint
       - coalesce((select sum(amount_kobo) from public.rider_payments where rider_id = p_rider), 0)::bigint
$$;

-- The same for all riders at once: a list never asks one rider at a time.
create function app_private.rider_balances() returns table (rider_id uuid, deliveries bigint, paid_kobo bigint, last_paid_at timestamptz, balance_kobo bigint)
language sql stable security definer set search_path to '' as $$
  with e as (select x.rider_id, sum(x.amount_kobo) as earned, count(*) filter (where x.kind = 'delivery') as n from public.rider_earnings x group by x.rider_id),
  p as (select x.rider_id, sum(x.amount_kobo) as paid, max(x.created_at) as last_at from public.rider_payments x group by x.rider_id)
  select r.user_id, coalesce(e.n, 0), coalesce(p.paid, 0)::bigint, p.last_at, (coalesce(e.earned, 0) - coalesce(p.paid, 0))::bigint
    from public.rider_profiles r left join e on e.rider_id = r.user_id left join p on p.rider_id = r.user_id
$$;

create function public.my_rider_pay() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider(); v_day timestamptz := date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
begin
  return jsonb_build_object(
    'in_pool', (select in_pool from public.rider_profiles where user_id = v_actor),
    'balance_kobo', app_private.rider_balance(v_actor),
    'today_kobo', coalesce((select sum(amount_kobo) from public.rider_earnings where rider_id = v_actor and created_at >= v_day), 0),
    'week_kobo', coalesce((select sum(amount_kobo) from public.rider_earnings where rider_id = v_actor and created_at >= v_day - interval '6 days'), 0),
    'total_kobo', coalesce((select sum(amount_kobo) from public.rider_earnings where rider_id = v_actor), 0),
    'deliveries', (select count(*) from public.rider_earnings where rider_id = v_actor and kind = 'delivery'),
    'earnings', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select e.id, e.kind, e.amount_kobo, e.note, e.created_at, o.order_number, o.vendor_name, o.delivery_point_label as area
          from public.rider_earnings e left join public.orders o on o.id = e.order_id where e.rider_id = v_actor order by e.created_at desc limit 50) x), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select p.id, p.amount_kobo, p.note, p.created_at from public.rider_payments p where p.rider_id = v_actor order by p.created_at desc limit 20) x), '[]'::jsonb));
end $$;
grant execute on function public.my_rider_pay() to authenticated;

create function public.admin_rider_pay(p_q text default null, p_page integer default 1) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_q text := nullif(lower(btrim(coalesce(p_q, ''))), ''); v_size int := 20; v_off int := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * 20;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  return (with b as materialized (select x.*, rp.full_name as name, rp.contact_phone as phone, rp.status from app_private.rider_balances() x join public.rider_profiles rp on rp.user_id = x.rider_id),
    owed as (select b.* from b where b.balance_kobo > 0 and (v_q is null or position(v_q in lower(b.name)) > 0)),
    shown as (select o.* from owed o order by o.balance_kobo desc, o.name, o.rider_id offset v_off limit v_size)
    select jsonb_build_object(
      'to_pay_kobo', (select coalesce(sum(b.balance_kobo), 0) from b where b.balance_kobo > 0), 'waiting', (select count(*) from b where b.balance_kobo > 0),
      'paid_kobo', (select coalesce(sum(b.paid_kobo), 0) from b), 'deliveries', (select coalesce(sum(b.deliveries), 0) from b),
      'found', (select count(*) from owed), 'more', (select count(*) from owed) > v_off + v_size, 'stopped', app_private.guard_on('payouts'),
      'rows', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('bank_name', a.bank_name, 'account_cipher', a.account_cipher, 'account_last4', a.account_last4, 'account_name', a.account_name)
                                           || app_private.pay_brakes(null, s.rider_id, s.balance_kobo, a.ready_at)
                                         order by s.balance_kobo desc, s.name, s.rider_id)
                          from shown s left join public.rider_bank_accounts a on a.rider_id = s.rider_id), '[]'::jsonb)));
end $$;
grant execute on function public.admin_rider_pay(text, integer) to authenticated;

create function public.admin_pay_rider(p_rider uuid, p_amount_kobo bigint, p_note text) returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]); v_id uuid; v_bal bigint;
begin
  perform app_private.lock_rider(p_rider);
  v_bal := app_private.rider_balance(p_rider);
  if p_amount_kobo is null or p_amount_kobo <= 0 or p_amount_kobo > v_bal then raise exception 'amount_over_balance' using errcode = '22023'; end if;
  if p_rider = v_actor then raise exception 'cannot pay yourself' using errcode = '42501'; end if;
  perform app_private.may_be_paid(null, p_rider, p_amount_kobo, v_bal);
  insert into public.rider_payments (rider_id, amount_kobo, note, paid_by) values (p_rider, p_amount_kobo, nullif(btrim(coalesce(p_note, '')), ''), v_actor) returning id into v_id;
  perform app_private.audit_write(v_actor, 'rider.paid', 'rider', p_rider::text, jsonb_build_object('payment', v_id, 'amount_kobo', p_amount_kobo));
  perform app_private.notify(p_rider, 'order', 'You have been paid', 'Creed sent you ' || app_private.naira(p_amount_kobo) || '.', '/rider/payments', 'riderpay:' || v_id::text);
  return v_id;
end $$;
grant execute on function public.admin_pay_rider(uuid, bigint, text) to authenticated;

create function public.admin_adjust_rider_pay(p_rider uuid, p_amount_kobo bigint, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  if p_amount_kobo is null or p_amount_kobo = 0 or abs(p_amount_kobo) > 10000000 then raise exception 'invalid_amount' using errcode = '22023'; end if;
  if p_note is null or char_length(btrim(p_note)) not between 5 and 200 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_rider = v_actor then raise exception 'cannot pay yourself' using errcode = '42501'; end if;
  if not exists (select 1 from public.rider_profiles where user_id = p_rider) then raise exception 'unknown rider' using errcode = 'P0002'; end if;
  perform app_private.require_fresh_code();
  insert into public.rider_earnings (rider_id, kind, amount_kobo, note, created_by)
    values (p_rider, case when p_amount_kobo > 0 then 'bonus' else 'correction' end, p_amount_kobo, btrim(p_note), v_actor);
  perform app_private.audit_write(v_actor, 'rider.pay_adjusted', 'rider', p_rider::text, jsonb_build_object('amount_kobo', p_amount_kobo, 'note', btrim(p_note)));
end $$;
grant execute on function public.admin_adjust_rider_pay(uuid, bigint, text) to authenticated;

-- ------------------------------------------------------------------ settlement: what the shop earned, what Paystack already sent, what is left
alter table public.order_settlement_lines
  add column due_kobo bigint not null default 0 check (due_kobo >= 0),
  add column sent_kobo bigint not null default 0 check (sent_kobo >= 0);
alter table public.order_settlement_lines drop constraint order_settlement_lines_commission_bps_check;
alter table public.order_settlement_lines add constraint order_settlement_lines_commission_bps_check check (commission_bps between 0 and 3000);

create function app_private.commission_rate(p_vendor uuid) returns integer language sql stable security definer set search_path to '' as $$
  select coalesce((select v.commission_bps from public.vendors v where v.id = p_vendor), app_private.setting_int('vendor_commission_bps', 500)::int)
$$;

create or replace function app_private.settle_completed_order() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_bps int; v_base bigint; v_comm bigint; v_due bigint; v_sent bigint; v_line uuid; r record;
begin
  if new.to_status <> 'COMPLETED' then return new; end if;
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_base := o.items_total_kobo - o.discount_kobo;
  v_bps := coalesce(o.commission_bps, app_private.commission_rate(o.vendor_id));
  v_comm := coalesce(o.commission_kobo, app_private.round_bps(v_base, v_bps));
  v_due := coalesce(o.vendor_due_kobo, greatest(v_base - v_comm, 0));
  select coalesce(sum(go.vendor_share_kobo), 0) into v_sent from public.payment_group_orders go join public.payment_groups g on g.id = go.group_id
   where go.order_id = o.id and g.status = 'succeeded' and g.split_error is null;
  insert into public.order_settlement_lines (order_id, vendor_id, base_kobo, commission_bps, commission_kobo, delivery_fee_kobo, due_kobo, sent_kobo)
    values (o.id, o.vendor_id, v_base, v_bps, v_comm, o.delivery_fee_kobo, v_due, least(v_sent, v_due))
    on conflict (order_id) do nothing returning id into v_line;
  if v_line is not null then
    for r in select id from public.refunds where order_id = o.id and status = 'succeeded' order by created_at, id loop
      perform app_private.settle_refund(r.id);              -- refunds that succeeded before completion are applied now
    end loop;
  end if;
  return new;
end $$;

create function app_private.shop_balance(p_vendor uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select coalesce((select sum(l.due_kobo - l.sent_kobo) from public.order_settlement_lines l where l.vendor_id = p_vendor), 0)::bigint
       - coalesce((select sum(j.base_reversed_kobo - j.commission_reversed_kobo) from public.order_settlement_adjustments j
                     join public.order_settlement_lines l on l.id = j.line_id where l.vendor_id = p_vendor), 0)::bigint
       - coalesce((select sum(p.amount_kobo) from public.shop_payments p where p.vendor_id = p_vendor), 0)::bigint
$$;

-- The same for all shops at once.
create function app_private.shop_balances() returns table (vendor_id uuid, orders bigint, sales_kobo bigint, commission_kobo bigint, sent_kobo bigint, paid_kobo bigint, last_paid_at timestamptz, balance_kobo bigint)
language sql stable security definer set search_path to '' as $$
  with l as (select x.vendor_id, count(*) as n, sum(x.base_kobo) as base, sum(x.commission_kobo) as comm, sum(x.sent_kobo) as sent, sum(x.due_kobo) as due from public.order_settlement_lines x group by x.vendor_id),
  j as (select x.vendor_id, sum(a.base_reversed_kobo - a.commission_reversed_kobo) as back from public.order_settlement_adjustments a join public.order_settlement_lines x on x.id = a.line_id group by x.vendor_id),
  p as (select x.vendor_id, sum(x.amount_kobo) as paid, max(x.created_at) as last_at from public.shop_payments x group by x.vendor_id)
  select v.id, coalesce(l.n, 0), coalesce(l.base, 0)::bigint, coalesce(l.comm, 0)::bigint, coalesce(l.sent, 0)::bigint, coalesce(p.paid, 0)::bigint, p.last_at,
         (coalesce(l.due, 0) - coalesce(l.sent, 0) - coalesce(j.back, 0) - coalesce(p.paid, 0))::bigint
    from public.vendors v left join l on l.vendor_id = v.id left join j on j.vendor_id = v.id left join p on p.vendor_id = v.id
$$;

create function public.admin_shop_pay(p_q text default null, p_page integer default 1) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_q text := nullif(lower(btrim(coalesce(p_q, ''))), ''); v_size int := 20; v_off int := (least(greatest(coalesce(p_page, 1), 1), 500) - 1) * 20;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  return (with b as materialized (select x.*, v.name from app_private.shop_balances() x join public.vendors v on v.id = x.vendor_id),
    owed as (select b.* from b where b.balance_kobo > 0 and (v_q is null or position(v_q in lower(b.name)) > 0)),
    shown as (select o.* from owed o order by o.balance_kobo desc, o.name, o.vendor_id offset v_off limit v_size)
    select jsonb_build_object(
      'to_pay_kobo', (select coalesce(sum(b.balance_kobo), 0) from b where b.balance_kobo > 0), 'waiting', (select count(*) from b where b.balance_kobo > 0),
      'paid_kobo', (select coalesce(sum(b.paid_kobo + b.sent_kobo), 0) from b), 'kept_kobo', (select coalesce(sum(b.commission_kobo), 0) from b),
      'found', (select count(*) from owed), 'more', (select count(*) from owed) > v_off + v_size, 'stopped', app_private.guard_on('payouts'),
      'rows', coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object('bank_name', a.bank_name, 'account_cipher', a.account_cipher, 'account_last4', a.account_last4, 'account_name', a.account_name)
                                           || app_private.pay_brakes(s.vendor_id, null, s.balance_kobo, a.ready_at)
                                         order by s.balance_kobo desc, s.name, s.vendor_id)
                          from shown s left join public.vendor_bank_accounts a on a.vendor_id = s.vendor_id), '[]'::jsonb),
      'behind', coalesce((select jsonb_agg(jsonb_build_object('vendor_id', t.vendor_id, 'name', t.name, 'balance_kobo', t.balance_kobo) order by t.balance_kobo)
                            from (select b.vendor_id, b.name, b.balance_kobo from b where b.balance_kobo < 0 order by b.balance_kobo limit 50) t), '[]'::jsonb)));
end $$;
grant execute on function public.admin_shop_pay(text, integer) to authenticated;

create function public.admin_pay_shop(p_vendor uuid, p_amount_kobo bigint, p_note text) returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]); v_id uuid; v_bal bigint;
begin
  perform 1 from public.vendors where id = p_vendor for update;
  if not found then raise exception 'unknown vendor' using errcode = 'P0002'; end if;
  v_bal := app_private.shop_balance(p_vendor);
  if p_amount_kobo is null or p_amount_kobo <= 0 or p_amount_kobo > v_bal then raise exception 'amount_over_balance' using errcode = '22023'; end if;
  if exists (select 1 from public.vendor_staff vs where vs.vendor_id = p_vendor and vs.user_id = v_actor) then raise exception 'cannot pay yourself' using errcode = '42501'; end if;
  perform app_private.may_be_paid(p_vendor, null, p_amount_kobo, v_bal);
  insert into public.shop_payments (vendor_id, amount_kobo, note, paid_by) values (p_vendor, p_amount_kobo, nullif(btrim(coalesce(p_note, '')), ''), v_actor) returning id into v_id;
  perform app_private.audit_write(v_actor, 'vendor.paid', 'vendor', p_vendor::text, jsonb_build_object('payment', v_id, 'amount_kobo', p_amount_kobo));
  perform app_private.notify_vendor_members(p_vendor, 'You have been paid', 'Creed sent your shop ' || app_private.naira(p_amount_kobo) || '.', '/vendor/earnings', 'shoppay:' || v_id::text);
  return v_id;
end $$;
grant execute on function public.admin_pay_shop(uuid, bigint, text) to authenticated;

create or replace function public.vendor_settlement_summary(p_vendor uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_bps bigint := app_private.commission_rate(p_vendor); v_pend_base bigint; v_pend_n bigint; v_pend_due bigint;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.is_vendor_member(p_vendor) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.base, p.n into v_pend_base, v_pend_n from app_private.vendor_pending_sales(p_vendor) p;
  select coalesce(sum(coalesce(o.vendor_due_kobo, 0)), 0) into v_pend_due from public.orders o
   where o.vendor_id = p_vendor and o.status not in ('PENDING_PAYMENT', 'CANCELLED', 'COMPLETED', 'REFUNDED')
     and not exists (select 1 from public.order_settlement_lines x where x.order_id = o.id);
  return jsonb_build_object(
    'rates', jsonb_build_object('commission_bps', v_bps),
    'balance_kobo', app_private.shop_balance(p_vendor),
    'finalised', (select jsonb_build_object('orders', count(*), 'gross_sales_kobo', coalesce(sum(l.base_kobo), 0), 'commission_kobo', coalesce(sum(l.commission_kobo), 0),
        'refunded_sales_kobo', coalesce(sum(a.base), 0), 'commission_reversed_kobo', coalesce(sum(a.comm), 0),
        'payable_kobo', coalesce(sum(l.due_kobo - coalesce(a.base, 0) + coalesce(a.comm, 0)), 0), 'sent_kobo', coalesce(sum(l.sent_kobo), 0),
        'delivery_fees_kobo', coalesce(sum(l.delivery_fee_kobo), 0))
      from public.order_settlement_lines l
      left join lateral (select sum(base_reversed_kobo) as base, sum(commission_reversed_kobo) as comm from public.order_settlement_adjustments j where j.line_id = l.id) a on true
     where l.vendor_id = p_vendor),
    'paid_kobo', coalesce((select sum(p.amount_kobo) from public.shop_payments p where p.vendor_id = p_vendor), 0),
    'payments', coalesce((select jsonb_agg(to_jsonb(x)) from (select p.id, p.amount_kobo, p.note, p.created_at from public.shop_payments p
                            where p.vendor_id = p_vendor order by p.created_at desc limit 20) x), '[]'::jsonb),
    'pending', jsonb_build_object('orders', v_pend_n, 'gross_sales_kobo', v_pend_base, 'estimated_commission_kobo', app_private.round_bps(v_pend_base, v_bps), 'due_kobo', v_pend_due),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object(
        'order_id', z.order_id, 'order_number', z.order_number, 'completed_at', z.created_at, 'gross_kobo', z.base_kobo, 'commission_kobo', z.commission_kobo,
        'commission_bps', z.commission_bps, 'refunded_kobo', z.rb, 'commission_reversed_kobo', z.rc, 'payable_kobo', z.due_kobo - z.rb + z.rc, 'sent_kobo', z.sent_kobo,
        'delivery_fee_kobo', z.delivery_fee_kobo, 'shop_delivery_kobo', z.shop_delivery_kobo, 'delivery_by', z.delivery_by, 'fulfilment', z.fulfilment) order by z.created_at desc), '[]'::jsonb)
      from (select l.*, o.order_number, o.shop_delivery_kobo, o.delivery_by, o.fulfilment,
                   coalesce((select sum(base_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0) as rb,
                   coalesce((select sum(commission_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0) as rc
              from public.order_settlement_lines l join public.orders o on o.id = l.order_id
             where l.vendor_id = p_vendor order by l.created_at desc limit 50) z));
end $$;

create or replace function public.vendor_commission_terms() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  return jsonb_build_object('commission_bps', coalesce(
    (select v.commission_bps from public.vendor_staff vs join public.vendors v on v.id = vs.vendor_id where vs.user_id = (select auth.uid()) limit 1),
    app_private.setting_int('vendor_commission_bps', 500)));
end $$;

-- ------------------------------------------------------------------ taking a delivery
create function app_private.rider_may_take(p_rider uuid, o public.orders) returns boolean language sql stable security definer set search_path to '' as $$
  select case when o.delivery_by = 'creed'
    then exists (select 1 from public.rider_profiles rp where rp.user_id = p_rider and rp.in_pool and rp.status = 'approved')
    else exists (select 1 from public.vendor_riders vr where vr.rider_user_id = p_rider and vr.revoked_at is null and vr.claimed_at is not null and vr.vendor_id = o.vendor_id)
  end and (o.assigned_rider_id is null or o.assigned_rider_id = p_rider) and o.customer_id <> p_rider
$$;

create or replace function public.list_delivery_offers() returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider(); l public.rider_location_current%rowtype;
begin
  if not exists (select 1 from public.rider_shifts where rider_id = v_actor and ended_at is null) then raise exception 'not_active' using errcode = '22023'; end if;
  select * into l from public.rider_location_current where rider_id = v_actor;
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.to_shop_m nulls last, x.offered_at), '[]'::jsonb) from (
    select o.id as order_id, o.order_number, o.vendor_name, o.pickup_location_snapshot as pickup, a.name as pickup_area, o.delivery_point_label as deliver_to,
           o.distance_m, case when o.delivery_by = 'creed' then o.rider_pay_kobo end as pay_kobo, o.updated_at as offered_at, o.delivery_by,
           o.payment_timing = 'on_delivery' as pay_on_delivery, (select coalesce(sum(i.quantity), 0) from public.order_items i where i.order_id = o.id) as pieces,
           case when l.rider_id is not null then app_private.road_metres(l.lat, l.lng, sp.lat, sp.lng) end as to_shop_m
      from public.orders o join public.vendors v on v.id = o.vendor_id left join public.areas a on a.id = v.area_id
      cross join lateral app_private.shop_point(o.vendor_id) sp
     where o.fulfilment = 'delivery' and o.status = 'AWAITING_RIDER' and app_private.rider_may_take(v_actor, o)
       and not exists (select 1 from public.delivery_assignments d where d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route'))
     order by o.updated_at limit 40) x);
end $$;

do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rider_accept_order';
  d := replace(d, '  -- a rider linked to a shop only delivers that shop''s orders
  if not exists (select 1 from public.vendor_riders vr where vr.rider_user_id = v_rider and vr.revoked_at is null and vr.claimed_at is not null and vr.vendor_id = v_o.vendor_id)
     or (v_o.assigned_rider_id is not null and v_o.assigned_rider_id <> v_rider) then', '  if not app_private.rider_may_take(v_rider, v_o) then');
  d := replace(d, 'v_dp public.approved_delivery_points%rowtype;', 'v_dp public.order_destinations%rowtype;');
  d := replace(d, 'select * into v_dp from public.approved_delivery_points where id = v_o.delivery_point_id;', 'select * into v_dp from public.order_destinations where order_id = p_order;');
  -- an address without a pin is only the middle of its area: no automatic arrival there, the rider taps "I have arrived"
  d := replace(d, 'v_dp.lat, v_dp.lng,
            case when v_dp.lat is null then null else coalesce(v_dp.geofence_radius_m, app_private.setting_int(''default_geofence_radius_m'', 60)::int) end)',
    'case when v_dp.kind <> ''area'' then v_dp.lat end, case when v_dp.kind <> ''area'' then v_dp.lng end,
            case when v_dp.kind <> ''area'' and v_dp.lat is not null then coalesce(v_dp.radius_m, app_private.setting_int(''default_geofence_radius_m'', 60)::int) end)');
  if position('rider_may_take' in d) = 0 or position('approved_delivery_points' in d) > 0 or position('geofence_radius_m,' in d) > 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;

do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'vendor_assign_rider';
  d := replace(d, 'if v_o.fulfilment <> ''delivery'' or', 'if v_o.delivery_by <> ''shop'' then raise exception ''creed_delivers'' using errcode = ''22023''; end if;
  if v_o.fulfilment <> ''delivery'' or');
  if position('creed_delivers' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;

create or replace function public.my_assignments() returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'assignment_id', d.id, 'order_id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name, 'pickup', o.pickup_location_snapshot,
            'pickup_area', a.name, 'pickup_lat', v.lat, 'pickup_lng', v.lng, 'deliver_to', o.delivery_point_label, 'status', d.status, 'order_status', o.status,
            'slot', d.slot, 'sequence', d.seq, 'arrival_detected_at', d.arrival_detected_at, 'distance_m', o.distance_m,
            'pay_kobo', case when o.delivery_by = 'creed' then o.rider_pay_kobo end, 'delivery_by', o.delivery_by,
            'street', t.street, 'landmark', t.landmark, 'spot', t.spot, 'instructions', t.instructions, 'receiver_name', t.receiver_name,
            'dest_lat', t.lat, 'dest_lng', t.lng, 'dest_kind', t.kind) order by d.seq), '[]'::jsonb)
          from (select x.*, row_number() over (order by x.accepted_at) as seq from public.delivery_assignments x
                 where x.rider_id = v_actor and x.status in ('accepted', 'picked_up', 'en_route')) d
          join public.orders o on o.id = d.order_id join public.vendors v on v.id = o.vendor_id left join public.areas a on a.id = v.area_id
          left join public.order_destinations t on t.order_id = o.id);
end $$;

create or replace function public.rider_delivery_history(p_limit integer default 25, p_offset integer default 0) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_rider();
begin
  return jsonb_build_object(
    'completed', (select count(*) from public.delivery_assignments a where a.rider_id = v_actor and a.status = 'completed'),
    'released', (select count(*) from public.delivery_assignments a where a.rider_id = v_actor and a.status = 'released'),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.finished_at desc) from (
        select a.id as assignment_id, o.order_number, o.vendor_name, o.delivery_point_label as deliver_to, a.status,
               coalesce(a.completed_at, a.released_at) as finished_at, a.accepted_at, a.release_reason, o.distance_m,
               (select e.amount_kobo from public.rider_earnings e where e.assignment_id = a.id) as earned_kobo
        from public.delivery_assignments a join public.orders o on o.id = a.order_id
        where a.rider_id = v_actor and a.status in ('completed', 'released')
        order by coalesce(a.completed_at, a.released_at) desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

-- the person who will receive the order may not be the person who paid for it
create or replace function public.rider_customer_contact(p_assignment uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_a public.delivery_assignments%rowtype; v_o public.orders%rowtype; v_cipher text; v_name text; t public.order_destinations%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_a from public.delivery_assignments where id = p_assignment;
  if not found or v_a.rider_id <> v_actor or v_a.status not in ('accepted', 'picked_up', 'en_route') then return null; end if;
  select * into v_o from public.orders where id = v_a.order_id;
  select * into t from public.order_destinations where order_id = v_a.order_id;
  select d.phone_cipher, coalesce(d.full_name, p.display_name) into v_cipher, v_name from public.profiles p left join public.profile_details d on d.user_id = p.id where p.id = v_o.customer_id;
  return jsonb_build_object('phone_cipher', coalesce(t.receiver_phone_cipher, v_cipher), 'name', coalesce(t.receiver_name, v_name), 'clothing_note', v_o.clothing_note,
    'buyer_phone_cipher', case when t.receiver_phone_cipher is not null then v_cipher end, 'buyer_name', case when t.receiver_name is not null then v_name end);
end $$;

-- maps: the shop's own pin is used when the shop is not sharing a live position
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app_private' and p.proname = 'tracking_payload';
  d := replace(d, 'v_dp public.approved_delivery_points%rowtype;', 'v_dp public.order_destinations%rowtype;');
  d := replace(d, 'select * into v_dp from public.approved_delivery_points where id = v_o.delivery_point_id;', 'select * into v_dp from public.order_destinations where order_id = p_order;');
  d := replace(d, '''lat'', v_a.dest_lat, ''lng'', v_a.dest_lng, ''synthetic'', coalesce(v_dp.is_synthetic, true)', '''lat'', v_dp.lat, ''lng'', v_dp.lng, ''approximate'', coalesce(v_dp.kind, ''area'') = ''area''');
  d := replace(d, '''lat'', v_a.dest_lat, ''lng'', v_a.dest_lng,
                                      ''radius_m'', v_a.dest_radius_m, ''synthetic'', coalesce(v_dp.is_synthetic, true)', '''lat'', v_dp.lat, ''lng'', v_dp.lng,
                                      ''radius_m'', v_a.dest_radius_m, ''approximate'', coalesce(v_dp.kind, ''area'') = ''area''');
  if position('synthetic' in d) > 0 or position('approved_delivery_points' in d) > 0 then raise exception 'not replaced'; end if;
  execute d;

  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rider_job_map';
  d := replace(d, 'v_before_pickup boolean;', 'v_before_pickup boolean; t public.order_destinations%rowtype; vn public.vendors%rowtype;');
  d := replace(d, 'select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;', 'select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;
  select * into t from public.order_destinations where order_id = v_a.order_id;
  select * into vn from public.vendors where id = v_o.vendor_id;');
  d := replace(d, '''lat'', v_a.dest_lat, ''lng'', v_a.dest_lng) end,', '''lat'', t.lat, ''lng'', t.lng, ''approximate'', coalesce(t.kind, ''area'') = ''area'') end,');
  d := replace(d, 'case when not v_before_pickup or v_v.vendor_id is null then null
                 else', 'case when not v_before_pickup or (v_v.vendor_id is null and vn.lat is null) then null
                 when v_v.vendor_id is null then jsonb_build_object(''label'', v_o.vendor_name, ''lat'', vn.lat, ''lng'', vn.lng, ''age_seconds'', null)
                 else');
  if position('vn.lat, ''lng''' in d) = 0 or position('t.lat' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;

  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'customer_pickup_map';
  d := replace(d, 'v_v public.vendor_location_current%rowtype;', 'v_v public.vendor_location_current%rowtype; vn public.vendors%rowtype;');
  d := replace(d, 'select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;', 'select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;
  select * into vn from public.vendors where id = v_o.vendor_id;');
  d := replace(d, 'case when v_v.vendor_id is null then null
', 'case when v_v.vendor_id is null and vn.lat is null then null
                 when v_v.vendor_id is null then jsonb_build_object(''lat'', vn.lat, ''lng'', vn.lng, ''age_seconds'', null)
');
  if position('vn.lat, ''lng''' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;

-- ------------------------------------------------------------------ tell riders when a parcel is ready
create function app_private.notify_riders_of_offer() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; v_from text; r record; v_body text;
begin
  if new.to_status <> 'AWAITING_RIDER' then return new; end if;
  select * into o from public.orders where id = new.order_id;
  select a.name into v_from from public.vendors v left join public.areas a on a.id = v.area_id where v.id = o.vendor_id;
  v_body := left(o.vendor_name || case when v_from is not null then ' (' || v_from || ')' else '' end || ' to ' || coalesce(o.delivery_point_label, 'the customer')
              || case when o.delivery_by = 'creed' and o.rider_pay_kobo > 0 then '. You earn ' || app_private.naira(o.rider_pay_kobo) || '.' else '.' end, 200);
  for r in select s.rider_id from public.rider_shifts s where s.ended_at is null and app_private.rider_may_take(s.rider_id, o) order by s.started_at limit 60 loop
    perform app_private.notify(r.rider_id, 'order', 'New delivery', v_body, '/rider', 'offer:' || new.id::text);
  end loop;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('offer:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;
create trigger order_status_offer_riders after insert on public.order_status_history for each row execute function app_private.notify_riders_of_offer();

-- links a notification may open
alter table public.notifications drop constraint notifications_link_check;
alter table public.notifications add constraint notifications_link_check check
  (link is null or link ~ '^/(orders|cases|vendor|vendors|products|deals|cart|account|admin|rider|rider-apply|notifications)(/[A-Za-z0-9_/-]{0,100})?$');
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('order', 'refund', 'return', 'case', 'review', 'admin', 'offer'));

-- ------------------------------------------------------------------ erasing an account also clears its addresses
do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_erase_account';
  d := replace(d, '  delete from public.carts where user_id = p_user;', '  delete from public.carts where user_id = p_user;
  delete from public.customer_addresses where user_id = p_user;
  update public.order_destinations set street = ''(erased)'', landmark = null, spot = null, instructions = null, receiver_name = null, receiver_phone_cipher = null, lat = null, lng = null, kind = ''area''
   where order_id in (select o.id from public.orders o where o.customer_id = p_user);');
  if position('order_destinations' in d) = 0 then raise exception 'not replaced'; end if;
  execute d;
end $$;
