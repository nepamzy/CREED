-- Small holes the tests found: who may read what, and what stays behind when an account is erased.

-- Personal details follow the same rule as every other table: a person who set up an authenticator must use it first.
create policy profile_details_mfa on public.profile_details as restrictive for all to authenticated
  using ((select app_private.mfa_satisfied())) with check ((select app_private.mfa_satisfied()));

-- These answer with an address, a phone number, a payment or an order, so they ask for the second step too.
do $$
declare r record; v text; w text;
begin
  for r in select unnest(array['public.checkout_summary(uuid)', 'public.customer_pickup_map(uuid)', 'public.order_destination(uuid)',
      'public.order_payment_view(uuid)', 'public.report_window_end(uuid)', 'public.rider_customer_contact(uuid)']) as fn
  loop
    v := pg_get_functiondef(r.fn::regprocedure);
    w := regexp_replace(v, '(if v_actor is null then raise exception ''authentication required'' using errcode = ''28000''; end if;)',
      E'\\1\n  if not app_private.is_aal2() then raise exception ''MFA (aal2) required'' using errcode = ''42501''; end if;');
    if w = v then raise exception '% has changed', r.fn; end if;
    execute w;
  end loop;
end $$;

-- An erased person also disappears from the shop's own list of riders, from the shops they follow and from the map.
create or replace function app_private.erase_identity_data() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  delete from public.user_signatures where user_id = new.user_id;
  delete from public.profile_details where user_id = new.user_id;
  delete from public.shop_follows where user_id = new.user_id;
  delete from public.customer_location_current where customer_id = new.user_id;
  update public.vendor_riders set name = 'Former rider', phone = null, email = null, code = null, revoked_at = coalesce(revoked_at, now()) where rider_user_id = new.user_id;
  update public.rider_profiles set plate = null, vehicle_type = null, area_id = null where user_id = new.user_id;
  update public.rider_applications set plate = null, vehicle_type = null, area_id = null where applicant_id = new.user_id;
  update public.rider_issues set note = null where rider_id = new.user_id;
  update public.orders set rider_note = null where customer_id = new.user_id;
  delete from app_private.known_devices where user_id = new.user_id;
  delete from app_private.sign_in_codes where user_id = new.user_id;
  delete from app_private.team_invites where user_id = new.user_id;
  delete from app_private.account_locks where user_id = new.user_id;
  update app_private.guard_signals set account = null, subject = null where account = new.user_id;
  return new;
end $$;

-- A form that is sent again for ANOTHER order is a mistake, not a repeat: say so instead of showing the first refund.
do $$
declare v text := pg_get_functiondef('public.staff_refund(uuid,jsonb,bigint,text,text,text,text,uuid)'::regprocedure); w text;
begin
  w := replace(v, 'if found then return jsonb_build_object(''id'', r.id, ''status'', r.status, ''amount_kobo'', r.amount_kobo, ''replayed'', true); end if;',
    'if found then' || chr(10)
    || '    if r.order_id <> p_order then raise exception ''idempotency_conflict'' using errcode = ''23505''; end if;' || chr(10)
    || '    return jsonb_build_object(''id'', r.id, ''status'', r.status, ''amount_kobo'', r.amount_kobo, ''replayed'', true);' || chr(10) || '  end if;');
  if w = v then raise exception 'staff_refund has changed'; end if;
  execute w;
end $$;

-- An account is not erased while Creed still owes that person money: pay them first (Admin, Money).
create or replace function app_private.erasure_blockers(p_user uuid)
returns text[]
language plpgsql stable security definer set search_path to ''
as $$
declare b text[] := '{}';
begin
  if exists (select 1 from public.role_assignments where user_id = p_user and status = 'active'
              and role in ('platform_admin', 'finance_admin', 'support_agent')) then b := array_append(b, 'staff_account'); end if;
  if exists (select 1 from public.orders where customer_id = p_user
              and status not in ('COMPLETED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR')) then b := array_append(b, 'open_orders'); end if;
  if exists (select 1 from public.refunds r join public.orders o on o.id = r.order_id
              where o.customer_id = p_user and r.status in ('requested', 'under_review', 'approved', 'processing', 'reconciliation_required')) then
    b := array_append(b, 'open_refunds'); end if;
  if exists (select 1 from public.support_cases where reporter_id = p_user and status <> 'closed') then b := array_append(b, 'open_reports'); end if;
  if exists (select 1 from public.return_requests where customer_id = p_user and status in ('requested', 'approved', 'received_by_vendor')) then
    b := array_append(b, 'open_returns'); end if;
  if exists (select 1 from public.delivery_assignments where rider_id = p_user and status in ('accepted', 'picked_up', 'en_route')) then
    b := array_append(b, 'active_deliveries'); end if;
  if exists (select 1 from public.rider_issues where rider_id = p_user and status = 'open') then b := array_append(b, 'open_rider_issues'); end if;
  if exists (select 1 from public.vendors where owner_id = p_user and status <> 'suspended') then b := array_append(b, 'owns_active_shop'); end if;
  if app_private.rider_balance(p_user) > 0
     or exists (select 1 from public.vendors v where v.owner_id = p_user and app_private.shop_balance(v.id) > 0) then b := array_append(b, 'money_owed'); end if;
  return b;
end $$;
