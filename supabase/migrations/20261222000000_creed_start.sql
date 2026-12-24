-- CREED: the starting database.
-- One marketplace: customers, shops, riders and staff, with orders, payments, deliveries, refunds and support.
-- Every rule (who can see what, what may change, what an order costs) lives here, not in the browser.
--
-- Rules that hold everywhere:
--   * money is whole kobo (bigint); 100 kobo = 1 naira
--   * people never write to a table directly: they call a function, and the function checks who they are
--   * nothing is reachable from the internet unless a migration says so (see the default privileges below)

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- While the objects are created nothing is granted by default. The explicit grants further down are the whole list.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;

set check_function_bodies = false;
select pg_catalog.set_config('search_path', '', false);

CREATE SCHEMA app_private;

-- type: app_role
CREATE TYPE public.app_role AS ENUM (
    'customer',
    'vendor_owner',
    'vendor_staff',
    'rider',
    'support_agent',
    'finance_admin',
    'platform_admin'
);

-- type: role_status
CREATE TYPE public.role_status AS ENUM (
    'active',
    'revoked'
);

-- function: audit_write(uuid, text, text, text, jsonb)
CREATE FUNCTION app_private.audit_write(p_actor uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  insert into public.audit_events (actor_id, action, entity_type, entity_id, details)
  values (p_actor, p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb))
$$;

-- function: cancel_order_and_release(uuid, uuid, text)
CREATE FUNCTION app_private.cancel_order_and_release(p_order uuid, p_actor uuid, p_reason text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_status text;
begin
  select status into v_status from public.orders where id = p_order for update;
  if v_status is distinct from 'PENDING_PAYMENT' then return false; end if;
  update public.orders set status = 'CANCELLED' where id = p_order;
  insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
    values (p_order, 'PENDING_PAYMENT', 'CANCELLED', p_actor, p_reason);
  perform app_private.release_order_stock(p_order);
  return true;
end $$;

-- function: case_log(uuid, uuid, text, text, text, text)
CREATE FUNCTION app_private.case_log(p_case uuid, p_actor uuid, p_action text, p_from text, p_to text, p_note text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ insert into public.case_events (case_id, actor_id, action, from_status, to_status, note) values (p_case, p_actor, p_action, p_from, p_to, left(p_note, 500)) $$;

-- function: case_party(uuid)
CREATE FUNCTION app_private.case_party(p_case uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); c public.support_cases%rowtype; o public.orders%rowtype;
begin
  select * into c from public.support_cases where id = p_case;
  if not found then return null; end if;
  if app_private.has_any_role(array['support_agent', 'platform_admin']::public.app_role[]) then return 'support'; end if;
  if c.reporter_id = v_actor then return 'customer'; end if;
  select * into o from public.orders where id = c.order_id;
  if app_private.is_vendor_member(o.vendor_id) then return 'vendor'; end if;
  if exists (select 1 from public.delivery_assignments d where d.order_id = c.order_id and d.rider_id = v_actor) then return 'rider'; end if;
  return null;
end $$;

-- function: clear_customer_location()
CREATE FUNCTION app_private.clear_customer_location() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status not in ('accepted', 'picked_up', 'en_route') then
    delete from public.customer_location_current where order_id = new.order_id;
  end if;
  return new;
end $$;

-- table: delivery_assignments
CREATE TABLE public.delivery_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    rider_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    slot smallint NOT NULL,
    assignment_no integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'accepted'::text NOT NULL,
    dest_lat double precision,
    dest_lng double precision,
    dest_radius_m integer,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    picked_up_at timestamp with time zone,
    en_route_at timestamp with time zone,
    arrival_detected_at timestamp with time zone,
    released_at timestamp with time zone,
    release_reason text,
    completed_at timestamp with time zone,
    arrival_source text,
    CONSTRAINT delivery_assignments_arrival_source_check CHECK (((arrival_source IS NULL) OR (arrival_source = ANY (ARRAY['gps'::text, 'rider_tap'::text])))),
    CONSTRAINT delivery_assignments_complete_shape CHECK (((status = 'completed'::text) = (completed_at IS NOT NULL))),
    CONSTRAINT delivery_assignments_release_shape CHECK (((status = 'released'::text) = (released_at IS NOT NULL))),
    CONSTRAINT delivery_assignments_slot_check CHECK (((slot >= 1) AND (slot <= 5))),
    CONSTRAINT delivery_assignments_status_check CHECK ((status = ANY (ARRAY['accepted'::text, 'picked_up'::text, 'en_route'::text, 'released'::text, 'completed'::text])))
);

-- function: close_delivery(uuid, public.delivery_assignments, uuid, text, uuid)
CREATE FUNCTION app_private.close_delivery(p_order uuid, p_assignment public.delivery_assignments, p_actor uuid, p_channel text, p_session uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.delivery_assignments set status = 'completed', completed_at = now() where id = p_assignment.id;
  perform app_private.step_order(p_order, 'AWAITING_RECIPIENT_PROOF', 'DELIVERED', p_actor, 'recipient_confirmed_' || p_channel);
  perform app_private.step_order(p_order, 'DELIVERED', 'COMPLETED', p_actor, 'delivery_completed');
  if not exists (select 1 from public.delivery_assignments d where d.rider_id = p_assignment.rider_id
                  and d.status in ('accepted', 'picked_up', 'en_route')) then
    delete from public.rider_location_current where rider_id = p_assignment.rider_id;
  end if;
  perform app_private.audit_write(p_actor, 'delivery.completed', 'order', p_order::text,
    jsonb_build_object('assignment', p_assignment.id, 'channel', p_channel, 'session', p_session));
end $$;

-- function: create_refund(uuid, uuid, text, jsonb, text, text, uuid)
CREATE FUNCTION app_private.create_refund(p_order uuid, p_actor uuid, p_source text, p_items jsonb, p_reason text, p_key text, p_case uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_existing public.refunds%rowtype; v_amount bigint := 0; v_id uuid; v_item jsonb; v_oi uuid; v_q int; v_a bigint; v_balance bigint;
begin
  perform app_private.lock_order_row(p_order);
  if p_key is not null then
    select * into v_existing from public.refunds where requested_by = p_actor and idempotency_key = p_key;
    if found then
      if v_existing.order_id <> p_order then raise exception 'idempotency_conflict' using errcode = '23505'; end if;
      return jsonb_build_object('id', v_existing.id, 'status', v_existing.status, 'amount_kobo', v_existing.amount_kobo, 'replayed', true);
    end if;
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  v_balance := app_private.order_received(p_order) - app_private.refund_active_total(p_order);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    v_amount := v_balance; -- everything still refundable
  else
    if jsonb_array_length(p_items) > 50 then raise exception 'refund_invalid_item' using errcode = '22023'; end if;
    for v_item in select * from jsonb_array_elements(p_items) loop
      begin
        v_oi := (v_item ->> 'order_item_id')::uuid;
        v_q := (v_item ->> 'quantity')::int;
      exception when others then
        raise exception 'refund_invalid_item' using errcode = '22023';
      end;
      if v_q is null or v_q < 1 then raise exception 'refund_invalid_item' using errcode = '22023'; end if;
      if not exists (select 1 from public.order_items where id = v_oi and order_id = p_order) then
        raise exception 'refund_invalid_item' using errcode = '22023';
      end if;
      v_amount := v_amount + app_private.refund_item_amount(v_oi, v_q);
    end loop;
  end if;
  if v_amount <= 0 then raise exception 'nothing_to_refund' using errcode = '22023'; end if;
  if v_amount > v_balance then raise exception 'refund_exceeds_received' using errcode = '22023'; end if;
  perform app_private.test_seam('refund_after_balance_check');
  insert into public.refunds (order_id, transaction_id, amount_kobo, reason, requested_by, source, case_id, idempotency_key)
    values (p_order, (select transaction_id from public.ledger_entries where order_id = p_order and entry_type = 'payment_received' order by id limit 1),
            v_amount, btrim(p_reason), p_actor, p_source, p_case, p_key)
    returning id into v_id;
  if p_items is not null and jsonb_typeof(p_items) = 'array' then
    for v_item in select * from jsonb_array_elements(p_items) loop
      v_oi := (v_item ->> 'order_item_id')::uuid; v_q := (v_item ->> 'quantity')::int;
      v_a := app_private.refund_item_amount(v_oi, v_q);
      insert into public.refund_items (refund_id, order_item_id, quantity, amount_kobo) values (v_id, v_oi, v_q, v_a);
    end loop;
  end if;
  perform app_private.refund_log(v_id, p_actor, 'requested', null, 'requested', p_source || ': ' || btrim(p_reason));
  perform app_private.audit_write(p_actor, 'refund.requested', 'order', p_order::text,
    jsonb_build_object('refund', v_id, 'amount_kobo', v_amount, 'source', p_source));
  return jsonb_build_object('id', v_id, 'status', 'requested', 'amount_kobo', v_amount, 'replayed', false);
end $$;

-- function: create_return(uuid, uuid, uuid, jsonb, text, text, uuid, boolean)
CREATE FUNCTION app_private.create_return(p_order uuid, p_customer uuid, p_actor uuid, p_items jsonb, p_reason text, p_key text, p_case uuid, p_approve boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_ex public.return_requests%rowtype; v_id uuid; v_item jsonb; v_oi uuid; v_q int; v_rule text;
begin
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if p_key is not null then
    select * into v_ex from public.return_requests where customer_id = p_customer and idempotency_key = p_key;
    if found then
      if v_ex.order_id <> p_order then raise exception 'idempotency_conflict' using errcode = '23505'; end if;
      return jsonb_build_object('id', v_ex.id, 'status', v_ex.status, 'replayed', true);
    end if;
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'return_invalid_item' using errcode = '22023';
  end if;
  v_rule := app_private.return_rule_for_order(p_order);
  if p_approve and v_rule = 'not_returnable' then raise exception 'return_not_permitted' using errcode = '22023'; end if;
  insert into public.return_requests (order_id, customer_id, case_id, reason, prior_order_status, idempotency_key, status, decided_by, decided_at, decision_reason)
    values (p_order, p_customer, p_case, btrim(p_reason), v_o.status, p_key, case when p_approve then 'approved' else 'requested' end,
            case when p_approve then p_actor end, case when p_approve then now() end, case when p_approve then left(btrim(p_reason), 500) end)
    returning id into v_id;
  for v_item in select * from jsonb_array_elements(p_items) loop
    begin
      v_oi := (v_item ->> 'order_item_id')::uuid; v_q := (v_item ->> 'quantity')::int;
    exception when others then raise exception 'return_invalid_item' using errcode = '22023';
    end;
    if v_q is null or v_q < 1 then raise exception 'return_invalid_item' using errcode = '22023'; end if;
    insert into public.return_request_items (return_id, order_item_id, quantity) values (v_id, v_oi, v_q);
  end loop;
  perform app_private.try_step_order(p_order, array['COMPLETED', 'DELIVERED', 'DISPUTED'], case when p_approve then 'RETURN_IN_PROGRESS' else 'RETURN_REQUESTED' end,
                                     p_actor, 'return:' || v_id);
  perform app_private.audit_write(p_actor, 'return.requested', 'order', p_order::text, jsonb_build_object('return', v_id, 'approved', p_approve));
  return jsonb_build_object('id', v_id, 'status', case when p_approve then 'approved' else 'requested' end, 'replayed', false);
end $$;

-- function: current_terms_version()
CREATE FUNCTION app_private.current_terms_version() RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select (s.value #>> '{}') from public.platform_settings s where s.key = 'rider_terms_current_version' $$;

-- function: deny_mutation()
CREATE FUNCTION app_private.deny_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$ begin raise exception '% on % is not allowed (append-only)', tg_op, tg_table_name using errcode = '42501'; end $$;

-- function: door_ok(uuid, bigint)
CREATE FUNCTION app_private.door_ok(p_vendor uuid, p_total bigint) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'pay_on_delivery_enabled'), false)
     and not app_private.vendor_sells_food(p_vendor)
$$;

-- function: erase_identity_data()
CREATE FUNCTION app_private.erase_identity_data() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  delete from public.user_signatures where user_id = new.user_id;
  delete from public.profile_details where user_id = new.user_id;
  return new;
end $$;

-- function: erasure_blockers(uuid)
CREATE FUNCTION app_private.erasure_blockers(p_user uuid) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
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
  return b;
end $$;

-- function: handle_new_user()
CREATE FUNCTION app_private.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  insert into public.profiles (id, adult_declared_at)
  values (new.id, case when jsonb_typeof(new.raw_user_meta_data -> 'adult_declared') = 'boolean'
                        and (new.raw_user_meta_data ->> 'adult_declared') = 'true' then now() end);
  insert into public.role_assignments (user_id, role) values (new.id, 'customer');
  insert into public.audit_events (actor_id, action, entity_type, entity_id)
  values (new.id, 'account.created', 'user', new.id::text);
  return new;
end $$;

-- function: has_any_role(public.app_role[])
CREATE FUNCTION app_private.has_any_role(p_roles public.app_role[]) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.role_assignments ra
    where ra.user_id = (select auth.uid()) and ra.role = any (p_roles) and ra.status = 'active'
  )
$$;

-- function: has_privileged_role()
CREATE FUNCTION app_private.has_privileged_role() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.role_assignments ra
    where ra.user_id = (select auth.uid()) and ra.status = 'active'
      and ra.role in ('platform_admin', 'finance_admin', 'support_agent')
  )
$$;

-- function: has_role(public.app_role)
CREATE FUNCTION app_private.has_role(p_role public.app_role) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.role_assignments ra
    where ra.user_id = (select auth.uid()) and ra.role = p_role and ra.status = 'active'
  )
$$;

-- function: haversine_m(double precision, double precision, double precision, double precision)
CREATE FUNCTION app_private.haversine_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) RETURNS double precision
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO ''
    AS $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

-- function: is_aal2()
CREATE FUNCTION app_private.is_aal2() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_me uuid := auth.uid(); v_second boolean := coalesce(auth.jwt() ->> 'aal' = 'aal2', false); v_team boolean;
begin
  if v_me is null then return v_second; end if;
  v_team := app_private.has_privileged_role();
  -- Creed's own team types the code of the authenticator app again after twelve hours
  if v_second then return not v_team or coalesce(app_private.code_typed_at() > now() - interval '12 hours', false); end if;
  return not v_team and not exists (select 1 from auth.mfa_factors f where f.user_id = v_me and f.status = 'verified');
end $$;

-- function: is_platform_admin()
CREATE FUNCTION app_private.is_platform_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select app_private.has_role('platform_admin') $$;

-- function: is_vendor_member(uuid)
CREATE FUNCTION app_private.is_vendor_member(p_vendor uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1 from public.vendor_staff vs
    where vs.vendor_id = p_vendor and vs.user_id = (select auth.uid())
  )
$$;

-- function: my_shop_ids(), for access rules: one question per request instead of one per row
CREATE FUNCTION app_private.my_shop_ids() RETURNS SETOF uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select vs.vendor_id from public.vendor_staff vs where vs.user_id = (select auth.uid()) $$;

-- function: job_expectations()
CREATE FUNCTION app_private.job_expectations() RETURNS TABLE(job text, max_age_minutes integer)
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select * from (values ('expire-orders', 1560), ('process-notifications', 1560), ('purge-location', 1560), ('settle-refunds', 1560)) as v(job, max_age_minutes) $$;

-- function: job_problems()
CREATE FUNCTION app_private.job_problems() RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(p order by p ->> 'job', p ->> 'kind'), '[]'::jsonb) from (
    select jsonb_build_object('job', e.job, 'kind', 'never_run') p
      from app_private.job_expectations() e where not exists (select 1 from public.job_runs r where r.job = e.job)
    union all
    select jsonb_build_object('job', e.job, 'kind', 'stale', 'last_ok_at', (select max(r.finished_at) from public.job_runs r where r.job = e.job and r.ok))
      from app_private.job_expectations() e
     where exists (select 1 from public.job_runs r where r.job = e.job)
       and coalesce((select max(r.finished_at) from public.job_runs r where r.job = e.job and r.ok), '-infinity'::timestamptz) < now() - make_interval(mins => e.max_age_minutes)
    union all
    select jsonb_build_object('job', e.job, 'kind', 'last_run_failed')
      from app_private.job_expectations() e
     where (select r.ok from public.job_runs r where r.job = e.job order by r.finished_at desc, r.id desc limit 1) is false
    union all
    select jsonb_build_object('job', e.job, 'kind', 'repeated_failures', 'failures_24h', f.n)
      from app_private.job_expectations() e
      cross join lateral (select count(*) n from public.job_runs r where r.job = e.job and not r.ok and r.finished_at > now() - interval '24 hours') f
     where f.n >= 3
    union all
    select jsonb_build_object('job', 'process-notifications', 'kind', 'notifications_dead', 'count', n)
      from (select count(*) n from public.notification_outbox where status = 'dead') d where n > 0
    union all
    select jsonb_build_object('job', 'process-notifications', 'kind', 'notifications_stuck', 'count', n)
      from (select count(*) n from public.notification_outbox where status = 'processing' and locked_at < now() - interval '5 minutes') d where n > 0
    union all
    select jsonb_build_object('job', 'process-notifications', 'kind', 'notifications_backlog', 'oldest_seconds', extract(epoch from now() - min(created_at))::int)
      from public.notification_outbox where status = 'pending' and created_at < now() - interval '15 minutes' having count(*) > 0
    union all
    select jsonb_build_object('job', 'process-notifications', 'kind', 'write_errors', 'count', n)
      from (select count(*) n from public.notification_errors where created_at > now() - interval '24 hours') d where n > 0
  ) x
$$;

-- function: like_escape(text)
CREATE FUNCTION app_private.like_escape(p text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select replace(replace(replace(p, '\', '\\'), '%', '\%'), '_', '\_') $$;

-- function: lock_order_row(uuid)
CREATE FUNCTION app_private.lock_order_row(p_order uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ select 1 from public.orders where id = p_order for update $$;

-- function: lock_rider(uuid)
CREATE FUNCTION app_private.lock_rider(p_rider uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ select 1 from public.rider_profiles where user_id = p_rider for update $$;

-- function: mask_account(text)
CREATE FUNCTION app_private.mask_account(p_number text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select case when p_number is null then null else repeat('*', greatest(char_length(p_number) - 4, 0)) || right(p_number, 4) end $$;

-- function: mask_last4(text)
CREATE FUNCTION app_private.mask_last4(p_last4 text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select case when p_last4 is null then null else repeat('*', 6) || p_last4 end $$;

-- function: mfa_satisfied()
CREATE FUNCTION app_private.mfa_satisfied() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ begin return app_private.is_aal2(); end $$;

-- function: notify(uuid, text, text, text, text, text)
CREATE FUNCTION app_private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid; v_email boolean;
begin
  begin
    insert into public.notifications (user_id, kind, title, body, link, event_key)
      values (p_user, p_kind, p_title, p_body, p_link, p_key)
      on conflict (user_id, event_key) do nothing returning id into v_id;
    if v_id is not null then
      select coalesce((select email_enabled from public.notification_preferences where user_id = p_user), false) into v_email;
      insert into public.notification_outbox (notification_id, status) values (v_id, case when v_email then 'pending' else 'suppressed' end);
    end if;
  exception when others then
    -- the business event must succeed even if its notification cannot be written; the failure stays visible
    insert into public.notification_errors (event_key, user_id, error) values (left(p_key, 120), p_user, left(sqlerrm, 300));
  end;
end $$;

-- function: notify_case_event()
CREATE FUNCTION app_private.notify_case_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare c public.support_cases%rowtype;
begin
  if new.action not in ('opened', 'opened_by_support', 'review_started', 'decided', 'closed') then return new; end if;
  select * into c from public.support_cases where id = new.case_id;
  if new.action = 'opened' then
    perform app_private.notify_roles(array['support_agent', 'platform_admin']::public.app_role[], 'New report', 'A customer report is waiting for review.',
                                     '/admin/cases/' || c.id, 'case-new:' || new.id::text);
    return new;
  end if;
  perform app_private.notify(c.reporter_id, 'case', 'Report update', 'There is an update on your report. Open it to read more.', '/cases/' || c.id, 'case:' || new.id::text);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('case:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

-- function: notify_case_statement()
CREATE FUNCTION app_private.notify_case_statement() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare c public.support_cases%rowtype;
begin
  if new.party <> 'support' or new.visibility <> 'parties' then return new; end if;
  select * into c from public.support_cases where id = new.case_id;
  perform app_private.notify(c.reporter_id, 'case', 'Report update', 'Support added a message to your report.', '/cases/' || c.id, 'case-msg:' || new.id::text);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('case-msg:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

-- function: notify_order_status()
CREATE FUNCTION app_private.notify_order_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.orders%rowtype; v_title text; v_body text; v_key text;
begin
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_key := 'order:' || new.id::text;
  if new.to_status = 'PAID' and new.reason = 'pay_on_delivery' then
    perform app_private.notify(o.customer_id, 'order', 'Order placed', 'The shop will review your order. You pay when you receive it.', '/orders/' || o.id, v_key);
    perform app_private.notify_vendor_members(o.vendor_id, 'New order', 'A new order is waiting for you. The customer pays when they receive it.', '/vendor/orders', v_key);
    return new;
  end if;
  if new.to_status = 'PAID' then
    perform app_private.notify(o.customer_id, 'order', 'Order received', 'Your payment was received. The shop will review your order.', '/orders/' || o.id, v_key);
    perform app_private.notify_vendor_members(o.vendor_id, 'New order', 'A new paid order is waiting for you.', '/vendor/orders', v_key);
    return new;
  end if;
  if new.to_status = 'EN_ROUTE' and exists (select 1 from public.order_status_history h
                                             where h.order_id = new.order_id and h.to_status = 'PICKED_UP_BY_RIDER') then
    return new;
  end if;
  v_title := case new.to_status
    when 'ACCEPTED' then 'Order accepted'
    when 'CANCELLED' then 'Order cancelled'
    when 'PICKUP_AWAITING_HANDOVER' then 'Ready for pickup'
    when 'RIDER_ASSIGNED' then 'Rider assigned'
    when 'PICKED_UP_BY_RIDER' then 'Your rider is on the move'
    when 'EN_ROUTE' then 'On its way'
    when 'ARRIVAL_DETECTED' then 'Your rider has arrived'
    when 'COMPLETED' then 'Order complete'
    when 'DISPUTED' then 'Order under review'
    when 'RETURN_REQUESTED' then 'Return update'
    when 'RETURN_IN_PROGRESS' then 'Return update'
    when 'RETURNED_TO_VENDOR' then 'Return update'
    else null end;
  if v_title is null then return new; end if;
  v_body := case new.to_status
    when 'PICKED_UP_BY_RIDER' then 'Your rider has your order. Open it to follow the rider on the map.'
    when 'ARRIVAL_DETECTED' then case when o.payment_timing = 'on_delivery'
      then 'Your rider is here. Open your order to pay, then confirm that you received it.'
      else 'Open your order to confirm that you received it.' end
    when 'CANCELLED' then 'Your order was cancelled. Open it to see what happens next.'
    when 'PICKUP_AWAITING_HANDOVER' then case when o.payment_timing = 'on_delivery'
      then 'Your order is ready. Open it to pay and see your pickup details.'
      else 'Your order is ready. Open it to see your pickup details.' end
    else 'Open your order to see the latest status.' end;
  perform app_private.notify(o.customer_id, 'order', v_title, v_body, '/orders/' || o.id, v_key);
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(v_key, 120), left(sqlerrm, 300));
  return new;
end $$;

-- function: notify_refund_event()
CREATE FUNCTION app_private.notify_refund_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r public.refunds%rowtype; o public.orders%rowtype;
begin
  if new.action not in ('review_started', 'approve', 'reject', 'execution_started', 'succeeded', 'failed', 'outcome_unknown') then return new; end if;
  select * into r from public.refunds where id = new.refund_id;
  select * into o from public.orders where id = r.order_id;
  perform app_private.notify(o.customer_id, 'refund', 'Refund update', 'There is an update on your refund request. Open it to see the status.',
                             '/orders/' || o.id || '/help', 'refund:' || new.id::text);
  if new.action = 'approve' then
    perform app_private.notify_roles(array['finance_admin', 'platform_admin']::public.app_role[], 'Refund waiting', 'An approved refund is waiting for execution.',
                                     '/admin/refunds', 'refund-wait:' || new.id::text);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('refund:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

-- function: notify_return_status()
CREATE FUNCTION app_private.notify_return_status() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.orders%rowtype;
begin
  if new.status = old.status or new.status not in ('approved', 'rejected', 'received_by_vendor') then return new; end if;
  select * into o from public.orders where id = new.order_id;
  perform app_private.notify(new.customer_id, 'return', 'Return update', 'There is an update on your return. Open it to see the status.',
                             '/orders/' || o.id || '/help', 'return:' || new.id::text || ':' || new.status);
  if new.status = 'approved' then
    perform app_private.notify_vendor_members(o.vendor_id, 'Return approved', 'A return was approved for your shop.', '/vendor/returns', 'return-vendor:' || new.id::text);
  end if;
  return new;
exception when others then
  insert into public.notification_errors (event_key, error) values ('return:' || new.id::text, left(sqlerrm, 300));
  return new;
end $$;

-- function: notify_roles(public.app_role[], text, text, text, text)
CREATE FUNCTION app_private.notify_roles(p_roles public.app_role[], p_title text, p_body text, p_link text, p_key text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r record;
begin
  for r in select distinct user_id from public.role_assignments where status = 'active' and role = any (p_roles) limit 500 loop
    perform app_private.notify(r.user_id, 'admin', p_title, p_body, p_link, p_key);
  end loop;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(p_key, 120), left(sqlerrm, 300));
end $$;

-- function: notify_vendor_members(uuid, text, text, text, text)
CREATE FUNCTION app_private.notify_vendor_members(p_vendor uuid, p_title text, p_body text, p_link text, p_key text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r record;
begin
  for r in select user_id from public.vendor_staff where vendor_id = p_vendor loop
    perform app_private.notify(r.user_id, 'order', p_title, p_body, p_link, p_key);
  end loop;
exception when others then
  insert into public.notification_errors (event_key, error) values (left(p_key, 120), left(sqlerrm, 300));
end $$;

-- function: one_business_role()
CREATE FUNCTION app_private.one_business_role() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status <> 'active' then return new; end if;
  if new.role in ('vendor_owner', 'vendor_staff') and exists (
    select 1 from public.role_assignments r
     where r.user_id = new.user_id and r.status = 'active' and r.role = 'rider'
  ) then
    raise exception 'one_business_role: this account is already a rider' using errcode = '23514';
  end if;
  if new.role = 'rider' and exists (
    select 1 from public.role_assignments r
     where r.user_id = new.user_id and r.status = 'active' and r.role in ('vendor_owner', 'vendor_staff')
  ) then
    raise exception 'one_business_role: this account already runs a shop' using errcode = '23514';
  end if;
  return new;
end $$;

-- function: open_pending_shop()
CREATE FUNCTION app_private.open_pending_shop() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_slug text; v_base text; v_vendor uuid; v_try int := 0;
begin
  if new.vendor_id is not null or new.status <> 'pending' then return new; end if;
  v_base := trim(both '-' from lower(regexp_replace(new.business_name, '[^a-zA-Z0-9]+', '-', 'g')));
  if v_base = '' then v_base := 'vendor'; end if;
  v_base := left(v_base, 50);
  loop
    v_slug := v_base || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 4);
    exit when not exists (select 1 from public.vendors where slug = v_slug);
    v_try := v_try + 1;
    if v_try > 10 then raise exception 'could not allocate slug'; end if;
  end loop;
  insert into public.vendors (name, slug, status, description, category_id, contact_phone, pickup_location_text, owner_id)
  values (new.business_name, v_slug, 'pending', new.description, new.category_id, new.contact_phone,
          new.pickup_location_text, new.applicant_id)
  returning id into v_vendor;
  update public.vendors set other_category = new.other_category where id = v_vendor;
  insert into public.vendor_categories (vendor_id, category_id)
    select v_vendor, x from unnest(array[new.category_id] || coalesce(new.extra_category_ids, '{}')) as x on conflict do nothing;
  insert into public.vendor_staff (vendor_id, user_id, staff_role) values (v_vendor, new.applicant_id, 'owner');
  -- without opening hours a shop counts as closed, so it starts with ordinary ones; the owner changes them in My shop
  insert into public.store_hours (vendor_id, weekday, opens, closes) select v_vendor, d, '08:00', '20:00' from generate_series(0, 6) d;
  insert into public.role_assignments (user_id, role, granted_by) values (new.applicant_id, 'vendor_owner', new.applicant_id)
  on conflict (user_id, role) where status = 'active' do nothing;
  update public.vendor_applications set vendor_id = v_vendor where id = new.id;
  return new;
end $$;

-- function: order_items_guard()
CREATE FUNCTION app_private.order_items_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'UPDATE' and old.product_id is not null and new.product_id is null
     and (new.id, new.order_id, new.product_name, new.options, new.base_price_kobo, new.unit_price_kobo,
          new.quantity, new.line_total_kobo) is not distinct from
         (old.id, old.order_id, old.product_name, old.options, old.base_price_kobo, old.unit_price_kobo,
          old.quantity, old.line_total_kobo) then
    return new;
  end if;
  raise exception '% on % is not allowed (immutable order snapshot)', tg_op, tg_table_name using errcode = '42501';
end $$;

-- function: order_received(uuid)
CREATE FUNCTION app_private.order_received(p_order uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select coalesce(sum(amount_kobo), 0)::bigint from public.ledger_entries where order_id = p_order and entry_type = 'payment_received' $$;

-- function: pay_at_door_window(text)
CREATE FUNCTION app_private.pay_at_door_window(p_status text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select p_status in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', 'PICKUP_AWAITING_HANDOVER') $$;

-- function: payment_group_for(uuid, uuid[])
CREATE FUNCTION app_private.payment_group_for(p_customer uuid, p_orders uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_items bigint; v_charge bigint; v_g public.payment_groups%rowtype; v_ref text; v_first text; v_split boolean; v_bps bigint; v_shares jsonb;
begin
  select coalesce(sum(o.total_kobo), 0), min(o.order_number) into v_items, v_first from public.orders o where o.id = any (p_orders);
  if v_items <= 0 then raise exception 'order_not_payable' using errcode = '22023'; end if;
  v_charge := app_private.paystack_charge(v_items);
  v_split := coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'payment_split_enabled'), false) and not app_private.guard_on('payouts');
  v_bps := app_private.setting_int('vendor_commission_bps', 450);
  -- always a fresh reference: Paystack refuses to start the same reference twice
  v_ref := 'CRG-' || encode(extensions.gen_random_bytes(6), 'hex');
  insert into public.payment_groups (customer_id, reference, items_kobo, fee_kobo, amount_kobo)
    values (p_customer, v_ref, v_items, v_charge, v_items + v_charge) returning * into v_g;
  -- When "pay each shop through its own Paystack sub-account" is on, each order that has a shop sub-account carries the shop's
  -- share: the product value after any discount, less Creed's commission (the same sum the settlement uses).
  insert into public.payment_group_orders (group_id, order_id, amount_kobo, vendor_share_kobo)
    select v_g.id, o.id, o.total_kobo,
           case when v_split and b.paystack_subaccount_code is not null and coalesce(b.ready_at <= now(), true) -- money that is held back stays with Creed
                     and not exists (select 1 from app_private.money_holds h where h.vendor_id = o.vendor_id and h.lifted_at is null)
                then greatest((o.items_total_kobo - o.discount_kobo + o.delivery_fee_kobo) - app_private.round_bps(o.items_total_kobo - o.discount_kobo + o.delivery_fee_kobo, v_bps), 0)
           end
      from public.orders o left join public.vendor_bank_accounts b on b.vendor_id = o.vendor_id
     where o.id = any (p_orders);
  select coalesce(jsonb_agg(jsonb_build_object('subaccount', t.code, 'share_kobo', t.share)), '[]'::jsonb) into v_shares
    from (select b.paystack_subaccount_code as code, sum(pgo.vendor_share_kobo)::bigint as share
            from public.payment_group_orders pgo join public.orders o on o.id = pgo.order_id
            join public.vendor_bank_accounts b on b.vendor_id = o.vendor_id
           where pgo.group_id = v_g.id and pgo.vendor_share_kobo is not null and pgo.vendor_share_kobo > 0
           group by b.paystack_subaccount_code) t;
  return jsonb_build_object('reference', v_g.reference, 'amount_kobo', v_g.amount_kobo, 'items_kobo', v_g.items_kobo, 'fee_kobo', v_g.fee_kobo,
    'currency', v_g.currency, 'order_number', v_first, 'order_count', coalesce(array_length(p_orders, 1), 0), 'access_code', v_g.access_code, 'split_shares', v_shares);
end $$;

-- function: paystack_charge(bigint)
CREATE FUNCTION app_private.paystack_charge(p_items bigint) RETURNS bigint
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
declare t bigint := p_items; nt bigint; n int := 0;
begin
  if p_items is null or p_items <= 0 then return 0; end if;
  while n < 12 loop
    nt := p_items + app_private.paystack_fee(t);
    exit when nt = t;
    t := nt;
    n := n + 1;
  end loop;
  while t - app_private.paystack_fee(t) < p_items loop t := t + 1; end loop;
  return t - p_items;
end $$;

-- function: paystack_fee(bigint)
CREATE FUNCTION app_private.paystack_fee(p_total bigint) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select least(200000::bigint, ceil(p_total * 0.015)::bigint + case when p_total >= 250000 then 10000 else 0 end) $$;

-- function: platform_fee(bigint, bigint)
CREATE FUNCTION app_private.platform_fee(p_items bigint, p_bps bigint) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select 0::bigint $$;

-- function: price_cart_v(uuid, uuid, text, uuid)
CREATE FUNCTION app_private.price_cart_v(p_user uuid, p_vendor uuid, p_fulfilment text, p_delivery_point uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_cart public.carts%rowtype; v_vendor public.vendors%rowtype; r record;
  v_lines jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb;
  v_items bigint := 0; v_delivery bigint := 0; v_fee bigint; v_unit bigint; v_delta bigint; v_opts jsonb;
  v_prob text; v_label text; v_max int := app_private.setting_int('max_cart_item_quantity', 20)::int;
begin
  if p_fulfilment not in ('pickup', 'delivery') then raise exception 'invalid_fulfilment' using errcode = '22023'; end if;
  select * into v_cart from public.carts where user_id = p_user;
  if not found or not exists (select 1 from public.cart_items ci join public.products pp on pp.id = ci.product_id where ci.cart_id = v_cart.id and pp.vendor_id = p_vendor) then
    return jsonb_build_object('empty', true, 'fulfilment', p_fulfilment, 'lines', '[]'::jsonb, 'problems', '[]'::jsonb,
      'items_total_kobo', 0, 'delivery_fee_kobo', 0, 'platform_fee_kobo', 0, 'discount_kobo', 0, 'total_kobo', 0);
  end if;
  select * into v_vendor from public.vendors where id = p_vendor;
  if not found or v_vendor.status <> 'approved' then
    v_problems := v_problems || jsonb_build_object('code', 'vendor_unavailable');
  elsif not app_private.vendor_is_open(v_vendor.id) then
    v_problems := v_problems || jsonb_build_object('code', 'vendor_closed');
  end if;

  for r in
    select ci.id as item_id, ci.product_id, ci.quantity, ci.selected_option_ids, p.name, p.price_kobo, p.is_available,
           p.status, p.vendor_id
    from public.cart_items ci join public.products p on p.id = ci.product_id
    where ci.cart_id = v_cart.id and p.vendor_id = p_vendor order by ci.created_at, ci.id
  loop
    if r.status <> 'active' or not r.is_available then
      v_problems := v_problems || jsonb_build_object('code', 'unavailable', 'item_id', r.item_id, 'product_id', r.product_id);
    end if;
    if r.quantity < 1 or r.quantity > v_max then
      v_problems := v_problems || jsonb_build_object('code', 'invalid_quantity', 'item_id', r.item_id);
    end if;
    v_prob := app_private.selection_problem(r.product_id, r.selected_option_ids);
    if v_prob is not null then
      v_problems := v_problems || jsonb_build_object('code', v_prob, 'item_id', r.item_id, 'product_id', r.product_id);
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'group', g.name, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo)
                              order by g.sort_order, o.sort_order, o.name), '[]'::jsonb),
           coalesce(sum(o.price_delta_kobo), 0)
      into v_opts, v_delta
      from public.product_options o join public.product_option_groups g on g.id = o.group_id
     where o.id = any (r.selected_option_ids) and g.product_id = r.product_id;
    v_unit := r.price_kobo + v_delta;
    v_items := v_items + v_unit * r.quantity;
    v_lines := v_lines || jsonb_build_object('item_id', r.item_id, 'product_id', r.product_id, 'name', r.name,
      'quantity', r.quantity, 'base_price_kobo', r.price_kobo, 'unit_price_kobo', v_unit,
      'line_total_kobo', v_unit * r.quantity, 'options', v_opts);
  end loop;

  for r in
    select ci.product_id, sum(ci.quantity) as q, p.stock_quantity
    from public.cart_items ci join public.products p on p.id = ci.product_id
    where ci.cart_id = v_cart.id and p.vendor_id = p_vendor group by ci.product_id, p.stock_quantity
    having p.stock_quantity is not null and sum(ci.quantity) > p.stock_quantity
  loop
    v_problems := v_problems || jsonb_build_object('code', 'out_of_stock', 'product_id', r.product_id);
  end loop;

  if p_fulfilment = 'delivery' then
    select dp.label into v_label from public.approved_delivery_points dp where dp.id = p_delivery_point and dp.is_active;
    if v_label is null then
      v_problems := v_problems || jsonb_build_object('code', 'delivery_point_invalid');
    end if;
    v_delivery := least(greatest(coalesce(v_vendor.delivery_fee_kobo, 50000), 0), 50000);
  end if;
  v_fee := app_private.platform_fee(v_items, app_private.setting_int('platform_fee_bps', 0));

  return jsonb_build_object('empty', false, 'fulfilment', p_fulfilment, 'vendor_id', p_vendor,
    'vendor_name', v_vendor.name, 'delivery_point_label', v_label, 'lines', v_lines, 'problems', v_problems,
    'items_total_kobo', v_items, 'delivery_fee_kobo', v_delivery, 'platform_fee_kobo', v_fee, 'discount_kobo', 0,
    'total_kobo', v_items + v_delivery + v_fee);
end $$;

-- function: quote_v(uuid, uuid, text, uuid)
CREATE FUNCTION app_private.quote_v(p_user uuid, p_vendor uuid, p_fulfilment text, p_point uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare q jsonb := app_private.price_cart_v(p_user, p_vendor, p_fulfilment, p_point);
begin
  if coalesce((q ->> 'empty')::boolean, false) then return q; end if;
  return q || jsonb_build_object('is_food', app_private.vendor_sells_food(p_vendor),
    'rider_available', exists (select 1 from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
                                where vr.vendor_id = p_vendor and vr.claimed_at is not null and vr.revoked_at is null and rp.status = 'approved'));
end $$;

-- function: ready_order(uuid, uuid, text)
CREATE FUNCTION app_private.ready_order(p_order uuid, p_actor uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_nonce text;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.status = 'ACCEPTED' then
    perform app_private.step_order(p_order, 'ACCEPTED', 'PREPARING', p_actor, 'vendor_preparing');
  end if;
  perform app_private.step_order(p_order, 'PREPARING', 'READY', p_actor, p_reason);
  if v_o.fulfilment = 'pickup' then
    v_nonce := encode(extensions.gen_random_bytes(12), 'hex');
    insert into public.pickup_codes (order_id, nonce, code_hash, expires_at) values (p_order, v_nonce, null, now() + interval '48 hours');
    perform app_private.step_order(p_order, 'READY', 'PICKUP_AWAITING_HANDOVER', p_actor, 'pickup_code_issued');
  else
    perform app_private.step_order(p_order, 'READY', 'AWAITING_RIDER', p_actor, 'awaiting_rider');
  end if;
end $$;

-- function: record_delivery_location()
CREATE FUNCTION app_private.record_delivery_location() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.orders%rowtype; a public.delivery_assignments%rowtype; l public.rider_location_current%rowtype;
begin
  if new.to_status <> 'DELIVERED' then return new; end if;
  select * into o from public.orders where id = new.order_id;
  if not found or o.fulfilment <> 'delivery' then return new; end if;
  select * into a from public.delivery_assignments where order_id = new.order_id order by assignment_no desc limit 1;
  if a.rider_id is not null then
    select * into l from public.rider_location_current where rider_id = a.rider_id;
  end if;
  if l.rider_id is not null and l.observed_at > now() - interval '30 minutes' then
    insert into public.delivery_locations (order_id, assignment_id, rider_id, vendor_id, lat, lng, accuracy_m, observed_at, point_label, source)
      values (o.id, a.id, a.rider_id, o.vendor_id, l.lat, l.lng, l.accuracy_m, l.observed_at, o.delivery_point_label, 'rider_phone')
      on conflict (order_id) do nothing;
  else
    insert into public.delivery_locations (order_id, assignment_id, rider_id, vendor_id, lat, lng, point_label, source)
      values (o.id, a.id, a.rider_id, o.vendor_id, a.dest_lat, a.dest_lng, o.delivery_point_label,
              case when a.dest_lat is null then 'none' else 'delivery_point' end)
      on conflict (order_id) do nothing;
  end if;
  return new;
end $$;

-- function: refund_active_total(uuid, uuid)
CREATE FUNCTION app_private.refund_active_total(p_order uuid, p_except uuid DEFAULT NULL::uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(sum(amount_kobo), 0)::bigint from public.refunds
   where order_id = p_order and (p_except is null or id <> p_except)
     and status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required')
$$;

-- function: refund_item_amount(uuid, integer)
CREATE FUNCTION app_private.refund_item_amount(p_item uuid, p_qty integer) RETURNS bigint
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare i public.order_items%rowtype; o public.orders%rowtype; v_gross bigint; v_disc bigint; v_net bigint; v_fee bigint := 0;
begin
  select * into i from public.order_items where id = p_item;
  select * into o from public.orders where id = i.order_id;
  v_gross := i.unit_price_kobo * p_qty;
  v_disc := case when o.items_total_kobo > 0 then (v_gross * o.discount_kobo) / o.items_total_kobo else 0 end;
  v_net := v_gross - v_disc;
  if (select (s.value #>> '{}') from public.platform_settings s where s.key = 'refund_fee_policy') = 'proportional_service_fee'
     and o.items_total_kobo - o.discount_kobo > 0 then
    v_fee := (o.platform_fee_kobo * v_net) / (o.items_total_kobo - o.discount_kobo);
  end if;
  return v_net + v_fee;
end $$;

-- function: refund_item_base(uuid, integer)
CREATE FUNCTION app_private.refund_item_base(p_item uuid, p_qty integer) RETURNS bigint
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare i public.order_items%rowtype; o public.orders%rowtype; v_gross bigint; v_disc bigint;
begin
  select * into i from public.order_items where id = p_item;
  select * into o from public.orders where id = i.order_id;
  v_gross := i.unit_price_kobo * p_qty;
  v_disc := case when o.items_total_kobo > 0 then (v_gross * o.discount_kobo) / o.items_total_kobo else 0 end;
  return v_gross - v_disc;
end $$;

-- function: refund_items_cap_guard()
CREATE FUNCTION app_private.refund_items_cap_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_order uuid; v_bought int; v_used int;
begin
  select order_id into v_order from public.refunds where id = new.refund_id;
  perform 1 from public.orders where id = v_order for update;
  select quantity into v_bought from public.order_items where id = new.order_item_id and order_id = v_order;
  if v_bought is null then raise exception 'refund_invalid_item' using errcode = '22023'; end if;
  select coalesce(sum(ri.quantity), 0) into v_used from public.refund_items ri join public.refunds r on r.id = ri.refund_id
   where ri.order_item_id = new.order_item_id and ri.id <> new.id
     and r.status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required');
  if v_used + new.quantity > v_bought then raise exception 'refund_quantity_exceeds_purchased' using errcode = '22023'; end if;
  return new;
end $$;

-- function: refund_log(uuid, uuid, text, text, text, text)
CREATE FUNCTION app_private.refund_log(p_refund uuid, p_actor uuid, p_action text, p_from text, p_to text, p_note text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ insert into public.refund_events (refund_id, actor_id, action, from_status, to_status, note) values (p_refund, p_actor, p_action, p_from, p_to, left(p_note, 500)) $$;

-- function: refund_outcome_core(uuid, text, text, text, uuid)
CREATE FUNCTION app_private.refund_outcome_core(p_refund uuid, p_outcome text, p_ref text, p_detail text, p_actor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_r public.refunds%rowtype; v_received bigint; v_paid bigint; v_tell boolean;
begin
  if p_outcome not in ('succeeded', 'failed', 'unknown', 'needs_account') then raise exception 'invalid outcome' using errcode = '22023'; end if;
  select * into v_r from public.refunds where id = p_refund for update;
  if not found then raise exception 'unknown refund' using errcode = 'P0002'; end if;
  perform app_private.lock_order_row(v_r.order_id);
  if v_r.status in ('succeeded', 'failed') then
    -- the news may come first and Paystack's own number of the refund a moment later
    if p_outcome = 'succeeded' and v_r.status = 'succeeded' and p_ref is not null and v_r.provider_refund_ref = 'paystack-refund-' || p_refund then
      update public.refunds set provider_refund_ref = btrim(p_ref) where id = p_refund returning * into v_r;
    end if;
    if (p_outcome = 'succeeded' and v_r.status = 'succeeded' and (p_ref is null or p_ref in (v_r.provider_refund_ref, 'paystack-refund-' || p_refund)))
       or (p_outcome = 'failed' and v_r.status = 'failed') or p_outcome in ('unknown', 'needs_account') then
      return jsonb_build_object('ok', true, 'replayed', true, 'status', v_r.status);
    end if;
    insert into public.reconciliation_flags (order_id, reason, details)
      values (v_r.order_id, 'refund_outcome_conflict', jsonb_build_object('refund', p_refund, 'had', v_r.status, 'reported', p_outcome));
    perform app_private.refund_log(p_refund, p_actor, 'conflicting_outcome', v_r.status, v_r.status, 'reported: ' || p_outcome);
    return jsonb_build_object('ok', false, 'conflict', true, 'status', v_r.status);
  end if;
  if v_r.status not in ('processing', 'reconciliation_required') then raise exception 'refund_invalid_transition' using errcode = '22023'; end if;
  if p_outcome = 'unknown' then
    if v_r.status = 'reconciliation_required' then return jsonb_build_object('ok', true, 'replayed', true, 'status', v_r.status); end if;
    update public.refunds set status = 'reconciliation_required', outcome_at = now(), outcome_detail = left(p_detail, 300) where id = p_refund;
    insert into public.reconciliation_flags (order_id, reason, details)
      values (v_r.order_id, 'refund_outcome_unknown', jsonb_build_object('refund', p_refund));
    perform app_private.refund_log(p_refund, p_actor, 'outcome_unknown', v_r.status, 'reconciliation_required', p_detail);
    return jsonb_build_object('ok', true, 'status', 'reconciliation_required');
  end if;
  -- whatever the answer is: the questions about this refund that stand on the administrators' list are answered with it
  if p_outcome in ('succeeded', 'failed') then
    update public.reconciliation_flags f set resolved_at = now(), resolved_by = p_actor, resolution_note = 'Paystack answered: ' || p_outcome
     where f.order_id = v_r.order_id and f.resolved_at is null and f.details ->> 'refund' = p_refund::text
       and (f.reason = 'refund_needs_account' or (f.reason = 'refund_outcome_unknown' and p_actor is null));
  end if;
  if p_outcome = 'failed' then
    update public.refunds set status = 'failed', outcome_at = now(), outcome_detail = left(p_detail, 300) where id = p_refund;
    perform app_private.refund_log(p_refund, p_actor, 'failed', v_r.status, 'failed', p_detail);
    -- somebody has to know, because the customer still waits for this money. A person who sees the answer on the screen needs no second message.
    v_tell := p_actor is null and (v_r.source = 'auto' or v_r.provider_refund_ref is not null);
    if v_tell then
      insert into public.reconciliation_flags (order_id, reason, details)
        values (v_r.order_id, 'refund_failed', jsonb_build_object('refund', p_refund, 'amount_kobo', v_r.amount_kobo, 'why', left(p_detail, 200)));
    end if;
    return jsonb_build_object('ok', true, 'status', 'failed', 'tell', v_tell, 'order_id', v_r.order_id);
  end if;
  -- After a bank transfer Paystack may not know where to send the money. The refund goes on as soon as a person types the account in Paystack.
  if p_outcome = 'needs_account' then
    v_tell := not exists (select 1 from public.reconciliation_flags f
                           where f.reason = 'refund_needs_account' and f.resolved_at is null and f.details ->> 'refund' = p_refund::text);
    if v_tell then
      insert into public.reconciliation_flags (order_id, reason, details)
        values (v_r.order_id, 'refund_needs_account', jsonb_build_object('refund', p_refund, 'amount_kobo', v_r.amount_kobo));
      perform app_private.refund_log(p_refund, p_actor, 'needs_account', v_r.status, v_r.status, p_detail);
    end if;
    return jsonb_build_object('ok', true, 'status', v_r.status, 'tell', v_tell, 'order_id', v_r.order_id);
  end if;
  if p_actor is null then p_ref := coalesce(v_r.provider_refund_ref, nullif(btrim(p_ref), ''), 'paystack-refund-' || p_refund); end if;
  if p_ref is null or char_length(btrim(p_ref)) < 3 then raise exception 'provider_reference_required' using errcode = '22023'; end if;
  update public.refunds set status = 'succeeded', provider_refund_ref = btrim(p_ref), outcome_at = now(), outcome_detail = left(p_detail, 300)
   where id = p_refund;
  insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo, refund_id)
    values (v_r.order_id, v_r.transaction_id, 'refund_paid', v_r.amount_kobo, p_refund);
  perform app_private.refund_log(p_refund, p_actor, 'succeeded', v_r.status, 'succeeded', 'provider ref ' || btrim(p_ref) || ' (' || v_r.provider_mode || ')');
  -- money that could not go back before has gone now
  update public.reconciliation_flags f set resolved_at = now(), resolved_by = p_actor, resolution_note = 'The money went back'
   where f.order_id = v_r.order_id and f.resolved_at is null and f.reason = 'refund_failed'
     and (f.details ->> 'amount_kobo')::bigint <= v_r.amount_kobo;
  -- the order shows the money position, but only for orders that finished their journey (never forces other states)
  v_received := app_private.order_received(v_r.order_id);
  select coalesce(sum(amount_kobo), 0) into v_paid from public.ledger_entries where order_id = v_r.order_id and entry_type = 'refund_paid';
  perform app_private.try_step_order(v_r.order_id, array['COMPLETED', 'DELIVERED', 'DISPUTED', 'RETURNED_TO_VENDOR', 'PARTIALLY_REFUNDED', 'REFUND_PENDING'],
    case when v_paid >= v_received then 'REFUNDED' else 'PARTIALLY_REFUNDED' end, p_actor, 'refund_succeeded');
  return jsonb_build_object('ok', true, 'status', 'succeeded');
end $$;

-- function: refunds_cap_guard()
CREATE FUNCTION app_private.refunds_cap_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required') then
    perform 1 from public.orders where id = new.order_id for update;
    if new.amount_kobo + app_private.refund_active_total(new.order_id, new.id) > app_private.order_received(new.order_id) then
      raise exception 'refund_exceeds_received' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;

-- function: refunds_only_automatic()
CREATE FUNCTION app_private.refunds_only_automatic() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  -- the switch exists only so the database's own tests can still exercise the old refund machinery; nothing in the app sets it
  if new.source is distinct from 'auto' and coalesce(current_setting('app.allow_manual_refunds', true), '') <> 'on' then
    raise exception 'refunds_not_available' using errcode = '22023';
  end if;
  return new;
end $$;

-- function: refunds_settle()
CREATE FUNCTION app_private.refunds_settle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.status = 'succeeded' and old.status is distinct from 'succeeded' then perform app_private.settle_refund(new.id); end if;
  return new;
end $$;

-- function: refunds_state_guard()
CREATE FUNCTION app_private.refunds_state_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.amount_kobo <> old.amount_kobo or new.order_id <> old.order_id or new.requested_by <> old.requested_by then
    raise exception 'refund_core_immutable' using errcode = '42501';
  end if;
  if new.status = old.status then return new; end if;
  if not ((old.status, new.status) in (
      ('requested', 'under_review'), ('requested', 'approved'), ('requested', 'rejected'),
      ('under_review', 'approved'), ('under_review', 'rejected'),
      ('approved', 'processing'),
      ('processing', 'succeeded'), ('processing', 'failed'), ('processing', 'reconciliation_required'),
      ('reconciliation_required', 'succeeded'), ('reconciliation_required', 'failed'))) then
    raise exception 'refund_invalid_transition' using errcode = '22023';
  end if;
  return new;
end $$;

-- function: release_assignment(uuid, text, uuid)
CREATE FUNCTION app_private.release_assignment(p_assignment uuid, p_reason text, p_actor uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_a public.delivery_assignments%rowtype;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment for update;
  if not found or v_a.status <> 'accepted' then raise exception 'assignment_not_releasable' using errcode = '22023'; end if;
  update public.delivery_assignments set status = 'released', released_at = now(), release_reason = left(p_reason, 100)
   where id = p_assignment;
  update public.assignment_tokens set invalidated_at = now()
   where assignment_id = p_assignment and used_at is null and invalidated_at is null;
  perform app_private.step_order(v_a.order_id, 'RIDER_ASSIGNED', 'AWAITING_RIDER', p_actor, 'rider_released:' || left(p_reason, 60));
end $$;

-- function: release_order_stock(uuid)
CREATE FUNCTION app_private.release_order_stock(p_order uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.products p set stock_quantity = p.stock_quantity + s.q
    from (select oi.product_id, sum(oi.quantity)::int as q from public.order_items oi
           where oi.order_id = p_order and oi.product_id is not null group by oi.product_id) s
   where p.id = s.product_id and p.stock_quantity is not null
$$;

-- function: report_window_end(timestamp with time zone)
CREATE FUNCTION app_private.report_window_end(p_from timestamp with time zone) RETURNS timestamp with time zone
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select (date_trunc('day', p_from at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos' $$;

-- function: requeue_problem(uuid)
CREATE FUNCTION app_private.requeue_problem(p_outbox uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.notification_outbox%rowtype; n public.notifications%rowtype;
begin
  select * into o from public.notification_outbox where id = p_outbox;
  if not found then return 'not_found'; end if;
  if o.status <> 'dead' then return 'not_dead'; end if;
  if o.created_at > now() - interval '10 minutes' then return 'too_recent'; end if;
  if (select count(*) from public.notification_requeues where outbox_id = o.id) >= 2 then return 'requeue_limit_reached'; end if;
  if exists (select 1 from public.notification_deliveries where outbox_id = o.id) then return 'already_delivered'; end if;
  select * into n from public.notifications where id = o.notification_id;
  if not found then return 'notification_gone'; end if;
  if n.created_at < now() - interval '7 days' then return 'notification_expired'; end if;
  if not exists (select 1 from auth.users u where u.id = n.user_id) then return 'recipient_gone'; end if;
  if not coalesce((select p.email_enabled from public.notification_preferences p where p.user_id = n.user_id), false) then return 'recipient_opted_out'; end if;
  return null;
end $$;

-- function: require_approved_terms()
CREATE FUNCTION app_private.require_approved_terms() RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_ver text := app_private.current_terms_version();
begin
  if v_ver is null or not exists (select 1 from public.rider_terms_versions t where t.version = v_ver and not t.is_placeholder) then
    raise exception 'terms_not_approved' using errcode = '22023';
  end if;
  return v_ver;
end $$;

-- function: require_customer()
CREATE FUNCTION app_private.require_customer() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.mfa_satisfied() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_actor;
end $$;

-- function: require_finance()
CREATE FUNCTION app_private.require_finance() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_actor;
end $$;

-- function: require_ops()
CREATE FUNCTION app_private.require_ops() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_actor;
end $$;

-- function: require_platform_admin()
CREATE FUNCTION app_private.require_platform_admin() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('platform_admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_actor;
end $$;

-- function: require_rider()
CREATE FUNCTION app_private.require_rider() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('rider') then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from public.rider_profiles rp where rp.user_id = v_actor and rp.status = 'approved') then
    raise exception 'rider_not_approved' using errcode = '42501';
  end if;
  return v_actor;
end $$;

-- function: require_staff(public.app_role[])
CREATE FUNCTION app_private.require_staff(p_roles public.app_role[]) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_any_role(p_roles) then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_actor;
end $$;

-- function: require_terms_ack(uuid)
CREATE FUNCTION app_private.require_terms_ack(p_rider uuid) RETURNS void
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_ver text := app_private.require_approved_terms();
begin
  if not exists (select 1 from public.rider_terms_acknowledgements a where a.user_id = p_rider and a.version = v_ver) then
    raise exception 'terms_not_acknowledged' using errcode = '22023';
  end if;
end $$;

-- function: require_vendor_actor(uuid, boolean)
CREATE FUNCTION app_private.require_vendor_actor(p_vendor uuid, p_owner_only boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_role text; v_status text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select vs.staff_role into v_role from public.vendor_staff vs where vs.vendor_id = p_vendor and vs.user_id = v_actor;
  if v_role is null or (p_owner_only and v_role <> 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select v.status into v_status from public.vendors v where v.id = p_vendor;
  if v_status is null or v_status not in ('approved', 'pending') then
    raise exception 'vendor is not active' using errcode = '42501';
  end if;
end $$;

-- function: return_items_cap_guard()
CREATE FUNCTION app_private.return_items_cap_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_order uuid; v_bought int; v_used int;
begin
  select order_id into v_order from public.return_requests where id = new.return_id;
  perform 1 from public.orders where id = v_order for update;
  select quantity into v_bought from public.order_items where id = new.order_item_id and order_id = v_order;
  if v_bought is null then raise exception 'return_invalid_item' using errcode = '22023'; end if;
  select coalesce(sum(ri.quantity), 0) into v_used from public.return_request_items ri join public.return_requests r on r.id = ri.return_id
   where ri.order_item_id = new.order_item_id and ri.id <> new.id and r.status <> 'rejected';
  if v_used + new.quantity > v_bought then raise exception 'return_quantity_exceeds_purchased' using errcode = '22023'; end if;
  return new;
end $$;

-- function: return_rule_for_order(uuid)
CREATE FUNCTION app_private.return_rule_for_order(p_order uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(
    (select s.value -> 'categories' ->> cat.slug from public.platform_settings s where s.key = 'return_policy'),
    (select s.value ->> 'default' from public.platform_settings s where s.key = 'return_policy'),
    'case_by_case')
  from public.orders o join public.vendors v on v.id = o.vendor_id join public.categories cat on cat.id = v.category_id where o.id = p_order
$$;

-- function: return_state_guard()
CREATE FUNCTION app_private.return_state_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.order_id <> old.order_id or new.customer_id <> old.customer_id then raise exception 'return_core_immutable' using errcode = '42501'; end if;
  if new.status = old.status then return new; end if;
  if not ((old.status, new.status) in (('requested', 'approved'), ('requested', 'rejected'), ('approved', 'received_by_vendor'), ('received_by_vendor', 'closed'))) then
    raise exception 'return_invalid_transition' using errcode = '22023';
  end if;
  return new;
end $$;

-- function: reviews_guard()
CREATE FUNCTION app_private.reviews_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if new.order_id <> old.order_id or new.vendor_id <> old.vendor_id or new.customer_id <> old.customer_id
     or new.rating <> old.rating or new.comment is distinct from old.comment or new.created_at <> old.created_at then
    raise exception 'review_immutable' using errcode = '42501';
  end if;
  return new;
end $$;

-- function: round_bps(bigint, bigint)
CREATE FUNCTION app_private.round_bps(p_amount bigint, p_bps bigint) RETURNS bigint
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$ select (p_amount * p_bps + 5000) / 10000 $$;

-- function: search_rank(text, text, text, text, text, text)
CREATE FUNCTION app_private.search_rank(p_q text, p_name text, p_desc text, p_section text, p_vendor text, p_cats text) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_name text := lower(coalesce(p_name, ''));
  v_ctx text := lower(coalesce(p_section, '') || ' ' || coalesce(p_vendor, '') || ' ' || coalesce(p_cats, ''));
  v_desc text := lower(coalesce(p_desc, ''));
  v_all text := v_name || ' ' || v_desc || ' ' || v_ctx;
  v_tok text; v_alt text[]; v_x text; v_score int := 0; v_t int; v_hit boolean;
begin
  for v_tok in
    select distinct t from unnest(regexp_split_to_array(lower(btrim(coalesce(left(p_q, 60), ''))), '[^a-z0-9]+')) t
     where t <> '' and t not in ('and', 'the', 'of', 'with', 'a', 'in', 'for', 'to', 'an')
  loop
    v_alt := array[v_tok];
    if length(v_tok) > 3 and right(v_tok, 1) = 's' then v_alt := v_alt || left(v_tok, length(v_tok) - 1); end if;
    if length(v_tok) > 2 and right(v_tok, 1) <> 's' then v_alt := v_alt || (v_tok || 's'); end if;
    v_t := 0; v_hit := false;
    foreach v_x in array v_alt loop
      if position(v_x in v_name) > 0 then v_t := greatest(v_t, 10); v_hit := true;
      elsif position(v_x in v_ctx) > 0 then v_t := greatest(v_t, 5); v_hit := true;
      elsif position(v_x in v_desc) > 0 then v_t := greatest(v_t, 3); v_hit := true;
      end if;
    end loop;
    if not v_hit then
      -- related words ("food" finds rice)
      for v_x in select unnest(s.expands) from public.search_synonyms s where s.term = v_tok loop
        if position(v_x in v_all) > 0 then v_t := greatest(v_t, 4); v_hit := true; end if;
      end loop;
    end if;
    if not v_hit and length(v_tok) >= 4 then
      -- a small spelling slip ("jolof")
      if extensions.word_similarity(v_tok, v_all) >= 0.5 then v_t := 2; v_hit := true; end if;
    end if;
    if not v_hit then return 0; end if;
    v_score := v_score + v_t;
  end loop;
  return greatest(v_score, 1);
end $$;

-- function: selection_problem(uuid, uuid[])
CREATE FUNCTION app_private.selection_problem(p_product uuid, p_option_ids uuid[]) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare g record; v_cnt int; v_total int;
begin
  p_option_ids := coalesce(p_option_ids, '{}');
  if (select count(distinct x) from unnest(p_option_ids) x) <> coalesce(array_length(p_option_ids, 1), 0) then
    return 'invalid_option';
  end if;
  select count(*) into v_cnt from public.product_options o join public.product_option_groups gr on gr.id = o.group_id
   where gr.product_id = p_product and o.id = any (p_option_ids);
  if v_cnt <> coalesce(array_length(p_option_ids, 1), 0) then return 'invalid_option'; end if;
  if exists (select 1 from public.product_options o where o.id = any (p_option_ids) and not o.is_available) then
    return 'option_unavailable';
  end if;
  for g in select gr.id, gr.min_select, gr.max_select from public.product_option_groups gr where gr.product_id = p_product loop
    select count(*) into v_total from public.product_options o where o.group_id = g.id and o.id = any (p_option_ids);
    if v_total < g.min_select or v_total > g.max_select then return 'option_selection_invalid'; end if;
  end loop;
  return null;
end $$;

-- function: setting_int(text, bigint)
CREATE FUNCTION app_private.setting_int(p_key text, p_default bigint) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select coalesce((select (s.value #>> '{}')::bigint from public.platform_settings s where s.key = p_key), p_default) $$;

-- function: setting_rule(text)
CREATE FUNCTION app_private.setting_rule(p_key text) RETURNS TABLE(kind text, lo bigint, hi bigint, choices text[])
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  select r.kind, r.lo, r.hi, r.choices from (values
    ('platform_fee_bps', 'int', 0::bigint, 0::bigint, null::text[]),
    ('vendor_commission_bps', 'int', 0, 2000, null),
    ('unpaid_order_expiry_minutes', 'int', 5, 1440, null),
    ('max_cart_item_quantity', 'int', 1, 500, null),
    ('handover_token_ttl_minutes', 'int', 5, 720, null),
    ('location_max_accuracy_m', 'int', 5, 500, null),
    ('location_max_age_seconds', 'int', 5, 600, null),
    ('location_min_interval_seconds', 'int', 1, 60, null),
    ('location_stale_after_seconds', 'int', 10, 600, null),
    ('arrival_max_accuracy_m', 'int', 5, 200, null),
    ('arrival_max_age_seconds', 'int', 5, 120, null),
    ('default_geofence_radius_m', 'int', 10, 500, null),
    ('location_history_retention_hours', 'int', 1, 720, null),
    ('delivery_proof_ttl_minutes', 'int', 5, 120, null),
    ('refund_support_approval_limit_kobo', 'int', 0, 100000000, null),
    ('typed_signature_enabled', 'bool', null, null, null),
    ('refund_fee_policy', 'enum', null, null, array['none', 'proportional_service_fee']),
    ('return_policy', 'return_policy', null, null, null),
    ('mock_payments_enabled', 'locked', null, null, null),
    ('rider_terms_current_version', 'locked', null, null, null),
    ('location_send_interval_seconds', 'int', 5, 300, null),
    ('vendor_response_hours', 'int', 1, 48, null),
    ('pay_on_delivery_enabled', 'bool', null, null, null),
    ('pay_on_delivery_max_kobo', 'int', 100000, 100000000, null),
    ('ordering_open', 'bool', null, null, null),
    ('payment_split_enabled', 'bool', null, null, null),
    ('vendor_invite_only', 'bool', null, null, null)
  ) as r(key, kind, lo, hi, choices) where r.key = p_key
$$;

-- function: settings_known_key()
CREATE FUNCTION app_private.settings_known_key() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if not exists (select 1 from app_private.setting_rule(new.key)) then
    raise exception 'unknown_setting' using errcode = '22023';
  end if;
  return new;
end $$;

-- function: settle_completed_order()
CREATE FUNCTION app_private.settle_completed_order() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.orders%rowtype; v_bps bigint; v_base bigint; v_line uuid; r record;
begin
  if new.to_status <> 'COMPLETED' then return new; end if;
  select * into o from public.orders where id = new.order_id;
  if not found then return new; end if;
  v_bps := app_private.setting_int('vendor_commission_bps', 500);
  v_base := o.items_total_kobo - o.discount_kobo;
  insert into public.order_settlement_lines (order_id, vendor_id, base_kobo, commission_bps, commission_kobo, delivery_fee_kobo)
    values (o.id, o.vendor_id, v_base, v_bps, app_private.round_bps(v_base, v_bps), o.delivery_fee_kobo)
    on conflict (order_id) do nothing returning id into v_line;
  if v_line is not null then
    for r in select id from public.refunds where order_id = o.id and status = 'succeeded' order by created_at, id loop
      perform app_private.settle_refund(r.id);              -- refunds that succeeded before completion are applied now
    end loop;
  end if;
  return new;
end $$;

-- function: settle_refund(uuid)
CREATE FUNCTION app_private.settle_refund(p_refund uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r public.refunds%rowtype; l public.order_settlement_lines%rowtype; v_prior_base bigint; v_prior_comm bigint; v_rev_base bigint; v_comm_after bigint;
begin
  select * into r from public.refunds where id = p_refund;
  if not found or r.status <> 'succeeded' then return; end if;
  select * into l from public.order_settlement_lines where order_id = r.order_id;
  if not found then return; end if;                       -- order not completed yet: the line is created later, with this refund applied
  if exists (select 1 from public.order_settlement_adjustments where refund_id = p_refund) then return; end if;
  select coalesce(sum(base_reversed_kobo), 0), coalesce(sum(commission_reversed_kobo), 0)
    into v_prior_base, v_prior_comm from public.order_settlement_adjustments where line_id = l.id;
  select coalesce(sum(app_private.refund_item_base(ri.order_item_id, ri.quantity)), 0) into v_rev_base
    from public.refund_items ri where ri.refund_id = p_refund;
  -- a refund with no item breakdown is applied to product sales first: delivery is never part of the commission base
  if not exists (select 1 from public.refund_items where refund_id = p_refund) then v_rev_base := r.amount_kobo; end if;
  v_rev_base := least(v_rev_base, l.base_kobo - v_prior_base);       -- never reverse more product sales than were counted
  if v_rev_base <= 0 then return; end if;
  v_comm_after := app_private.round_bps(l.base_kobo - v_prior_base - v_rev_base, l.commission_bps);
  insert into public.order_settlement_adjustments (line_id, order_id, refund_id, base_reversed_kobo, commission_reversed_kobo, reason)
    values (l.id, l.order_id, p_refund, v_rev_base, (l.commission_kobo - v_prior_comm) - v_comm_after, 'refund_succeeded')
    on conflict (refund_id) do nothing;
end $$;

-- function: signup_age_gate()
CREATE FUNCTION app_private.signup_age_gate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if session_user = 'supabase_auth_admin' and not app_private.signup_declaration_ok(new.id) then
    raise exception 'adult_declaration_required' using errcode = '22023';
  end if;
  return null;
end $$;

-- function: signup_declaration_ok(uuid)
CREATE FUNCTION app_private.signup_declaration_ok(p_user uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select not exists (
    select 1 from auth.users u
     where u.id = p_user
       and u.email_confirmed_at is null
       and u.invited_at is null
       and coalesce(u.is_sso_user, false) = false
       and coalesce(u.is_anonymous, false) = false
       and not coalesce(jsonb_typeof(u.raw_user_meta_data -> 'adult_declared') = 'boolean'
                and (u.raw_user_meta_data ->> 'adult_declared') = 'true', false))
$$;

-- function: step_order(uuid, text, text, uuid, text)
CREATE FUNCTION app_private.step_order(p_order uuid, p_from text, p_to text, p_actor uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_to in ('DELIVERED', 'COMPLETED')
     and exists (select 1 from public.orders o where o.id = p_order and o.payment_timing = 'on_delivery')
     and not exists (select 1 from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded') then
    raise exception 'payment_due' using errcode = '22023';
  end if;
  update public.orders set status = p_to where id = p_order and status = p_from;
  if not found then raise exception 'invalid_transition' using errcode = '22023'; end if;
  insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
    values (p_order, p_from, p_to, p_actor, p_reason);
end $$;

-- function: sync_main_category()
CREATE FUNCTION app_private.sync_main_category() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.category_id is not null then
    insert into public.vendor_categories (vendor_id, category_id) values (new.id, new.category_id) on conflict do nothing;
  end if;
  return new;
end $$;

-- function: test_seam(text)
CREATE FUNCTION app_private.test_seam(p_name text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ select 1 $$;

-- function: touch_updated_at()
CREATE FUNCTION app_private.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$ begin new.updated_at = now(); return new; end $$;

-- function: tracking_payload(uuid)
CREATE FUNCTION app_private.tracking_payload(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype; v_l public.rider_location_current%rowtype;
        v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int; v_age double precision; v_dp public.approved_delivery_points%rowtype;
begin
  select * into v_o from public.orders where id = p_order;
  if v_o.status not in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED') then
    return jsonb_build_object('tracking', false, 'reason', 'not_in_transit', 'status', v_o.status);
  end if;
  select * into v_a from public.delivery_assignments where order_id = p_order and status in ('picked_up', 'en_route');
  if not found then return jsonb_build_object('tracking', false, 'reason', 'no_active_assignment', 'status', v_o.status); end if;
  if not exists (select 1 from public.rider_shifts s where s.id = v_a.shift_id and s.ended_at is null) then
    return jsonb_build_object('tracking', false, 'reason', 'rider_not_sharing', 'status', v_o.status);
  end if;
  select * into v_l from public.rider_location_current where rider_id = v_a.rider_id and shift_id = v_a.shift_id;
  select * into v_dp from public.approved_delivery_points where id = v_o.delivery_point_id;
  if v_l.rider_id is null then
    return jsonb_build_object('tracking', false, 'reason', 'no_location_yet', 'status', v_o.status,
      'destination', jsonb_build_object('label', v_o.delivery_point_label, 'lat', v_a.dest_lat, 'lng', v_a.dest_lng, 'synthetic', coalesce(v_dp.is_synthetic, true)));
  end if;
  v_age := extract(epoch from (now() - v_l.observed_at));
  return jsonb_build_object('tracking', true, 'status', v_o.status,
    'rider', jsonb_build_object('lat', v_l.lat, 'lng', v_l.lng, 'accuracy_m', v_l.accuracy_m, 'observed_at', v_l.observed_at,
                                 'age_seconds', round(v_age), 'stale', v_age > v_stale),
    'destination', jsonb_build_object('label', v_o.delivery_point_label, 'lat', v_a.dest_lat, 'lng', v_a.dest_lng,
                                      'radius_m', v_a.dest_radius_m, 'synthetic', coalesce(v_dp.is_synthetic, true)),
    'arrival_detected', v_a.arrival_detected_at is not null);
end $$;

-- function: try_step_order(uuid, text[], text, uuid, text)
CREATE FUNCTION app_private.try_step_order(p_order uuid, p_from text[], p_to text, p_actor uuid, p_reason text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_cur text;
begin
  select status into v_cur from public.orders where id = p_order;
  if v_cur is null or not (v_cur = any (p_from)) then return false; end if;
  perform app_private.step_order(p_order, v_cur, p_to, p_actor, p_reason);
  return true;
end $$;

-- function: used_proof_session(uuid, uuid, uuid)
CREATE FUNCTION app_private.used_proof_session(p_order uuid, p_assignment uuid, p_actor uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid;
begin
  update public.delivery_proof_sessions set invalidated_at = now()
   where assignment_id = p_assignment and used_at is null and invalidated_at is null;
  insert into public.delivery_proof_sessions (order_id, assignment_id, created_by, token_hash, expires_at, used_at)
    values (p_order, p_assignment, p_actor, encode(extensions.digest(encode(extensions.gen_random_bytes(16), 'hex'), 'sha256'), 'hex'),
            now(), now())
    returning id into v_id;
  return v_id;
end $$;

-- function: vendor_apply_guard()
CREATE FUNCTION app_private.vendor_apply_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'vendor_invite_only'), true)
     and not exists (select 1 from public.vendor_invites i where i.used_by = new.applicant_id)
     and not exists (select 1 from public.role_assignments r where r.user_id = new.applicant_id and r.role = 'platform_admin' and r.status = 'active') then
    raise exception 'invite_required' using errcode = '42501';
  end if;
  return new;
end $$;

-- function: vendor_cat_text(uuid)
CREATE FUNCTION app_private.vendor_cat_text(p_vendor uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select lower(coalesce(string_agg(distinct c.name || ' ' || c.slug, ' '), ''))
    from (
      select cc.name, cc.slug from public.vendor_categories vc join public.categories cc on cc.id = vc.category_id where vc.vendor_id = p_vendor
      union
      select cc.name, cc.slug from public.vendors v join public.categories cc on cc.id = v.category_id where v.id = p_vendor
    ) c
$$;

-- function: vendor_delivery_fee_from_application()
CREATE FUNCTION app_private.vendor_delivery_fee_from_application() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_fee integer;
begin
  select a.delivery_fee_kobo into v_fee from public.vendor_applications a
   where a.applicant_id = new.owner_id and a.delivery_fee_kobo is not null order by a.created_at desc limit 1;
  if v_fee is not null then new.delivery_fee_kobo := least(greatest(v_fee, 0), 50000); end if;
  return new;
end $$;

-- function: vendor_is_open(uuid, timestamp with time zone)
CREATE FUNCTION app_private.vendor_is_open(p_vendor uuid, p_at timestamp with time zone DEFAULT now()) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce((
    select v.status = 'approved' and not v.temporarily_closed and exists (
      select 1 from public.store_hours h
      where h.vendor_id = v.id
        and (
          (h.opens < h.closes and h.weekday = n.d and n.t >= h.opens and n.t < h.closes)
          or (h.opens >= h.closes and (
                (h.weekday = n.d and n.t >= h.opens)
                or (h.weekday = (n.d + 6) % 7 and n.t < h.closes)))
        ))
    from public.vendors v,
         lateral (select extract(dow from (p_at at time zone 'Africa/Lagos'))::int as d,
                         (p_at at time zone 'Africa/Lagos')::time as t) n
    where v.id = p_vendor), false)
$$;

-- function: vendor_pending_sales(uuid)
CREATE FUNCTION app_private.vendor_pending_sales(p_vendor uuid) RETURNS TABLE(base bigint, n bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(sum(o.items_total_kobo - o.discount_kobo), 0)::bigint, count(*)::bigint
    from public.orders o
   where o.vendor_id = p_vendor
     and o.status in ('PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER',
                      'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', 'DELIVERED', 'PICKUP_AWAITING_HANDOVER')
     and not exists (select 1 from public.order_settlement_lines x where x.order_id = o.id)
$$;

-- function: vendor_sells_food(uuid)
CREATE FUNCTION app_private.vendor_sells_food(p_vendor uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.vendors v join public.categories c on c.id = v.category_id where v.id = p_vendor and c.is_food)
      or exists (select 1 from public.vendor_categories vc join public.categories c on c.id = vc.category_id where vc.vendor_id = p_vendor and c.is_food)
$$;

-- function: vendor_take_auto_ready()
CREATE FUNCTION app_private.vendor_take_auto_ready() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_a public.vendor_applications%rowtype;
begin
  select * into v_a from public.vendor_applications where applicant_id = new.owner_id and auto_ready_enabled order by created_at desc limit 1;
  if found then new.auto_ready_enabled := true; new.auto_ready_minutes := v_a.auto_ready_minutes; end if;
  return new;
end $$;

-- function: admin_analytics(integer)
CREATE FUNCTION public.admin_analytics(p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_days int := least(greatest(coalesce(p_days, 30), 7), 90); v_since timestamptz;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  v_since := now() - make_interval(days => v_days);
  return jsonb_build_object(
    'days', v_days,
    'visits', (select coalesce(sum(n), 0) from app_private.visit_counts where kind = 'visit' and day >= v_since::date),
    'app_installs', (select coalesce(sum(n), 0) from app_private.visit_counts where kind = 'app_installed' and day >= v_since::date),
    'app_opens', (select coalesce(sum(n), 0) from app_private.visit_counts where kind = 'app_opened' and day >= v_since::date),
    'new_users', (select count(*) from auth.users where created_at >= v_since),
    'users_total', (select count(*) from auth.users),
    'users_with_alerts', (select count(distinct user_id) from public.push_subscriptions),
    'orders', (select count(*) from public.orders where created_at >= v_since),
    'buyers', (select count(distinct customer_id) from public.orders where created_at >= v_since),
    'sales_kobo', (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where entry_type = 'payment_received' and created_at >= v_since),
    'visits_by_source', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select source, sum(n) as n from app_private.visit_counts
        where kind = 'visit' and day >= v_since::date group by source order by sum(n) desc limit 10) t), '[]'::jsonb),
    'visits_by_device', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select device, sum(n) as n from app_private.visit_counts
        where kind = 'visit' and day >= v_since::date group by device order by sum(n) desc limit 4) t), '[]'::jsonb),
    'installs_by_device', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select device, sum(n) as n from app_private.visit_counts
        where kind = 'app_installed' and day >= v_since::date group by device order by sum(n) desc limit 4) t), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d::date, 'visits', coalesce(ev.visits, 0),
          'installs', coalesce(ev.installs, 0), 'signups', coalesce(us.n, 0)) order by d)
        from generate_series(v_since::date, now()::date, interval '1 day') d
        left join (select e.day, sum(e.n) filter (where e.kind = 'visit') as visits, sum(e.n) filter (where e.kind = 'app_installed') as installs
                   from app_private.visit_counts e where e.day >= v_since::date group by 1) ev on ev.day = d::date
        left join (select u.created_at::date as day, count(*) as n from auth.users u
                   where u.created_at >= v_since group by 1) us on us.day = d::date), '[]'::jsonb),
    'top_vendors', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select o.vendor_name, count(*) as orders from public.orders o
        where o.created_at >= v_since group by o.vendor_name order by count(*) desc limit 5) t), '[]'::jsonb));
end $$;

-- function: admin_create_vendor_invites(integer, text)
CREATE FUNCTION public.admin_create_vendor_invites(p_count integer, p_label text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); v_label text := nullif(btrim(coalesce(p_label, '')), ''); v_out jsonb := '[]'::jsonb; i int; v_tok text; v_id uuid;
begin
  if p_count is null or p_count < 1 or p_count > 200 then raise exception 'invalid count' using errcode = '22023'; end if;
  if v_label is not null and char_length(v_label) > 60 then raise exception 'label too long' using errcode = '22023'; end if;
  for i in 1..p_count loop
    v_tok := encode(extensions.gen_random_bytes(12), 'hex');
    insert into public.vendor_invites (token, label, created_by)
      values (v_tok, case when v_label is null then null when p_count = 1 then v_label else v_label || ' #' || i end, v_actor)
      returning id into v_id;
    v_out := v_out || jsonb_build_object('id', v_id, 'token', v_tok);
  end loop;
  perform app_private.audit_write(v_actor, 'vendor_invites.created', 'vendor_invite', 'batch', jsonb_build_object('count', p_count));
  return v_out;
end $$;

-- function: admin_dashboard()
CREATE FUNCTION public.admin_dashboard() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_money boolean := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  return jsonb_build_object(
    'orders_total', (select count(*) from public.orders),
    'orders_7d', (select count(*) from public.orders where created_at > now() - interval '7 days'),
    'orders_active', (select count(*) from public.orders where status not in ('COMPLETED', 'CANCELLED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR', 'PENDING_PAYMENT')),
    'payments_received_kobo', case when v_money then (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where entry_type = 'payment_received') end,
    'payments_received_7d_kobo', case when v_money then (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where entry_type = 'payment_received' and created_at > now() - interval '7 days') end,
    'vendors_approved', (select count(*) from public.vendors where status = 'approved'),
    'vendors_pending', (select count(*) from public.vendor_applications where status = 'pending'),
    'riders_approved', (select count(*) from public.rider_profiles where status = 'approved'),
    'users_total', (select count(*) from auth.users u where u.deleted_at is null and not exists (select 1 from public.account_erasures e where e.user_id = u.id)),
    'new_users_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'orders_by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(c.n, 0)) order by d)
        from generate_series((now() - interval '13 days')::date, now()::date, interval '1 day') d
        left join (select created_at::date as day, count(*) as n from public.orders where created_at > now() - interval '14 days' group by 1) c on c.day = d::date), '[]'::jsonb),
    'recent_orders', coalesce((select jsonb_agg(to_jsonb(r)) from (
        select o.id, o.order_number, o.vendor_name, o.status, o.total_kobo, o.created_at from public.orders o order by o.created_at desc limit 8) r), '[]'::jsonb));
end $$;

-- function: admin_erase_account(uuid, text, uuid)
CREATE FUNCTION public.admin_erase_account(p_user uuid, p_reason text, p_data_request uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid; v_reason text := btrim(coalesce(p_reason, '')); v_blockers text[]; v_prior public.account_erasures%rowtype;
  v_retained jsonb := '["orders and order items","payments, ledger, refunds and settlement lines","audit trail (pseudonymous user id only)","receipts (names replaced)","dispute and report records and append-only notes","published reviews (no identity shown)"]'::jsonb;
begin
  v_actor := app_private.require_staff(array['platform_admin']::public.app_role[]);
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then raise exception 'a reason of 10 to 500 characters is required' using errcode = '22023'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'unknown account' using errcode = 'P0002'; end if;
  if p_user = v_actor then raise exception 'administrators cannot erase their own account' using errcode = '42501'; end if;
  perform app_private.require_fresh_code();

  select * into v_prior from public.account_erasures where user_id = p_user;
  if found then return jsonb_build_object('erased', true, 'already_erased', true, 'erased_at', v_prior.erased_at, 'retained', v_prior.retained); end if;

  v_blockers := app_private.erasure_blockers(p_user);
  if cardinality(v_blockers) > 0 then
    perform app_private.audit_write(v_actor, 'account.erasure_refused', 'user', p_user::text, jsonb_build_object('blockers', to_jsonb(v_blockers)));
    return jsonb_build_object('erased', false, 'blockers', to_jsonb(v_blockers));
  end if;

  -- 1. access: no sessions, factors, identities or roles; the account cannot sign in again
  delete from auth.sessions where user_id = p_user;
  delete from auth.mfa_factors where user_id = p_user;
  delete from auth.identities where user_id = p_user;
  update auth.users set email = 'erased-' || p_user::text || '@erased.invalid', phone = null, encrypted_password = '',
         raw_user_meta_data = '{}'::jsonb, banned_until = 'infinity', email_confirmed_at = null, updated_at = now() where id = p_user;
  update public.role_assignments set status = 'revoked', revoked_by = v_actor, revoked_at = now() where user_id = p_user and status = 'active';
  delete from public.vendor_staff where user_id = p_user;

  -- 2. personal data
  update public.profiles set display_name = null where id = p_user;
  delete from public.rider_bank_accounts where rider_id = p_user;
  update public.rider_profiles set full_name = 'Former rider', contact_phone = '0000000000', status = 'suspended' where user_id = p_user;
  update public.rider_applications set full_name = 'Erased', contact_phone = '0000000', vehicle_note = null where applicant_id = p_user;
  update public.vendor_applications set contact_phone = '0000000' where applicant_id = p_user;
  delete from public.rider_location_current where rider_id = p_user;
  delete from public.rider_location_history where rider_id = p_user;
  delete from public.carts where user_id = p_user;
  delete from public.notification_preferences where user_id = p_user;
  delete from public.wishlist_items where user_id = p_user;
  delete from public.push_subscriptions where user_id = p_user;
  delete from public.password_reset_codes where user_id = p_user;
  update public.contact_messages set name = 'Erased', email = 'erased@example.invalid', subject = 'Erased', message = 'Erased by request', user_id = null where user_id = p_user;
  update public.notifications set title = 'Erased', body = 'Erased', link = null where user_id = p_user;
  update public.data_requests set detail = null where user_id = p_user;

  insert into public.account_erasures (user_id, erased_by, reason, data_request_id, retained) values (p_user, v_actor, v_reason, p_data_request, v_retained);
  if p_data_request is not null then
    update public.data_requests set status = 'completed', handled_by = v_actor, handled_at = now(),
           response_note = 'Account erased. Records the business must keep (payments, orders, audit trail) were kept without personal details.'
     where id = p_data_request and user_id = p_user and status in ('open', 'in_progress');
  end if;
  perform app_private.audit_write(v_actor, 'account.erased', 'user', p_user::text, jsonb_build_object('reason', v_reason, 'data_request', p_data_request));
  return jsonb_build_object('erased', true, 'already_erased', false, 'retained', v_retained);
end $$;

-- function: admin_erasure_preview(uuid)
CREATE FUNCTION public.admin_erasure_preview(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return jsonb_build_object('erased', exists (select 1 from public.account_erasures where user_id = p_user),
                            'blockers', to_jsonb(app_private.erasure_blockers(p_user)));
end $$;

-- function: admin_job_health()
CREATE FUNCTION public.admin_job_health() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return jsonb_build_object(
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object(
        'job', j.job,
        'max_age_minutes', j.max_age_minutes,
        'last_run_at', (select max(finished_at) from public.job_runs r where r.job = j.job),
        'last_ok_at', (select max(finished_at) from public.job_runs r where r.job = j.job and r.ok),
        'last_run_ok', (select r.ok from public.job_runs r where r.job = j.job order by r.finished_at desc, r.id desc limit 1),
        'failures_24h', (select count(*) from public.job_runs r where r.job = j.job and not r.ok and r.finished_at > now() - interval '24 hours')) order by j.job), '[]'::jsonb)
      from app_private.job_expectations() j),
    'notifications', jsonb_build_object(
        'pending', (select count(*) from public.notification_outbox where status = 'pending'),
        'processing', (select count(*) from public.notification_outbox where status = 'processing'),
        'stuck', (select count(*) from public.notification_outbox where status = 'processing' and locked_at < now() - interval '5 minutes'),
        'retrying', (select count(*) from public.notification_outbox where status = 'pending' and attempts > 0),
        'dead', (select count(*) from public.notification_outbox where status = 'dead'),
        'sent', (select count(*) from public.notification_outbox where status = 'sent'),
        'suppressed', (select count(*) from public.notification_outbox where status = 'suppressed'),
        'oldest_pending_seconds', (select extract(epoch from now() - min(created_at))::int from public.notification_outbox where status = 'pending'),
        'write_errors_24h', (select count(*) from public.notification_errors where created_at > now() - interval '24 hours')),
    'problems', app_private.job_problems());
end $$;

-- function: admin_list_categories()
CREATE FUNCTION public.admin_list_categories() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_platform_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'sort_order', c.sort_order,
            'is_active', c.is_active) order by c.sort_order, c.name), '[]'::jsonb) from public.categories c);
end $$;

-- function: admin_list_data_requests(text)
CREATE FUNCTION public.admin_list_data_requests(p_status text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  if p_status is not null and p_status not in ('open', 'in_progress', 'completed', 'declined') then raise exception 'invalid_status' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'detail', r.detail,
            'response_note', r.response_note, 'created_at', r.created_at, 'handled_at', r.handled_at, 'user_id', r.user_id,
            'erased', exists (select 1 from public.account_erasures e where e.user_id = r.user_id),
            'requester', (select u.email from auth.users u where u.id = r.user_id)) order by r.created_at), '[]'::jsonb)
            from (select * from public.data_requests where (p_status is null or status = p_status) order by created_at limit 50) r);
end $$;

-- function: admin_list_dead_notifications(integer)
CREATE FUNCTION public.admin_list_dead_notifications(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_limit int := least(greatest(coalesce(p_limit, 20), 1), 20);
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'kind', x.kind, 'attempts', x.attempts, 'last_error', x.last_error, 'created_at', x.created_at,
      'requeues', x.requeues, 'eligible', x.problem is null, 'blocked_by', x.problem) order by x.created_at), '[]'::jsonb)
    from (select o.id, n.kind, o.attempts, o.last_error, o.created_at,
                 (select count(*) from public.notification_requeues q where q.outbox_id = o.id) as requeues,
                 app_private.requeue_problem(o.id) as problem
            from public.notification_outbox o join public.notifications n on n.id = o.notification_id
           where o.status = 'dead' order by o.created_at limit v_limit) x);
end $$;

-- function: admin_list_delivery_locations(integer)
CREATE FUNCTION public.admin_list_delivery_locations(p_limit integer DEFAULT 200) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_platform_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('order_id', t.order_id, 'order_number', t.order_number, 'vendor_name', t.vendor_name,
            'rider_name', t.rider_name, 'point_label', t.point_label, 'lat', t.lat, 'lng', t.lng, 'accuracy_m', t.accuracy_m,
            'source', t.source, 'recorded_at', t.recorded_at) order by t.recorded_at desc)
          from (select dl.*, o.order_number, o.vendor_name, rp.full_name as rider_name
                  from public.delivery_locations dl join public.orders o on o.id = dl.order_id
                  left join public.rider_profiles rp on rp.user_id = dl.rider_id
                 order by dl.recorded_at desc limit least(greatest(coalesce(p_limit, 200), 1), 500)) t), '[]'::jsonb);
end $$;

-- function: admin_list_products(text, text, integer, integer)
CREATE FUNCTION public.admin_list_products(p_q text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_pat text;
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
  if p_status is not null and p_status not in ('active', 'archived', 'hidden') then raise exception 'invalid status' using errcode = '22023'; end if;
  v_pat := case when p_q is null or btrim(p_q) = '' then null else '%' || app_private.like_escape(left(btrim(p_q), 60)) || '%' end;
  return jsonb_build_object(
    'total', (select count(*) from public.products p join public.vendors v on v.id = p.vendor_id
               where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like lower(v_pat) escape '\' or lower(v.name) like lower(v_pat) escape '\')),
    'rows', coalesce((select jsonb_agg(to_jsonb(r)) from (
        select p.id, p.name, p.price_kobo, p.status, p.is_available, p.stock_quantity, p.created_at, v.name as vendor_name, v.slug as vendor_slug
        from public.products p join public.vendors v on v.id = p.vendor_id
        where (p_status is null or p.status = p_status) and (v_pat is null or lower(p.name) like lower(v_pat) escape '\' or lower(v.name) like lower(v_pat) escape '\')
        order by p.created_at desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

-- function: admin_list_users(text, text, integer, integer)
CREATE FUNCTION public.admin_list_users(p_q text DEFAULT NULL::text, p_role text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_pat text;
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  v_pat := case when p_q is null or btrim(p_q) = '' then null else '%' || app_private.like_escape(left(btrim(p_q), 80)) || '%' end;
  return jsonb_build_object(
    'total', (select count(*) from auth.users u left join public.profiles pr on pr.id = u.id
               where (v_pat is null or lower(u.email) like lower(v_pat) escape '\' or lower(coalesce(pr.display_name, '')) like lower(v_pat) escape '\')
                 and (p_role is null or exists (select 1 from public.role_assignments ra where ra.user_id = u.id and ra.status = 'active' and ra.role::text = p_role))),
    'rows', coalesce((select jsonb_agg(to_jsonb(r)) from (
        select u.id, u.email, pr.display_name, u.created_at, u.last_sign_in_at,
               (app_private.account_locked(u.id) or (u.banned_until is not null and u.banned_until > now())) as suspended,
               coalesce((select jsonb_agg(ra.role::text order by ra.role::text) from public.role_assignments ra where ra.user_id = u.id and ra.status = 'active'), '[]'::jsonb) as roles
        from auth.users u left join public.profiles pr on pr.id = u.id
        where (v_pat is null or lower(u.email) like lower(v_pat) escape '\' or lower(coalesce(pr.display_name, '')) like lower(v_pat) escape '\')
          and (p_role is null or exists (select 1 from public.role_assignments ra where ra.user_id = u.id and ra.status = 'active' and ra.role::text = p_role))
        order by u.created_at desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

-- function: admin_list_vendor_invites()
CREATE FUNCTION public.admin_list_vendor_invites() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_platform_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'token', t.token, 'label', t.label, 'created_at', t.created_at,
            'used_at', t.used_at, 'revoked_at', t.revoked_at, 'used_by_name', t.nm) order by t.created_at desc, t.id)
          from (select i.*, d.full_name as nm from public.vendor_invites i left join public.profile_details d on d.user_id = i.used_by
                 order by i.created_at desc limit 500) t), '[]'::jsonb);
end $$;

-- function: admin_overview()
CREATE FUNCTION public.admin_overview() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_out jsonb := '{}'::jsonb; v_admin boolean := app_private.has_role('platform_admin');
        v_support boolean := app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[]);
        v_fin boolean := app_private.has_any_role(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent', 'finance_admin']::public.app_role[]);
  if v_support then
    v_out := v_out || jsonb_build_object(
      'cases_open', (select count(*) from public.support_cases where status in ('open', 'under_review')),
      'cases_awaiting_close', (select count(*) from public.support_cases where status = 'decided'),
      'returns_waiting', (select count(*) from public.return_requests where status = 'requested'),
      'review_reports_open', (select count(*) from public.review_reports where status = 'open'),
      'rider_issues_open', (select count(*) from public.rider_issues where status = 'open'),
      'deliveries_in_flight', (select count(*) from public.orders where status in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF')));
  end if;
  if v_fin then
    v_out := v_out || jsonb_build_object(
      'refunds_requested', (select count(*) from public.refunds where status in ('requested', 'under_review')),
      'refunds_awaiting_execution', (select count(*) from public.refunds where status = 'approved'),
      'refunds_need_reconciliation', (select count(*) from public.refunds where status = 'reconciliation_required'),
      'payment_flags_open', (select count(*) from public.reconciliation_flags where resolved_at is null));
  end if;
  if v_admin then
    v_out := v_out || jsonb_build_object(
      'vendor_applications_pending', (select count(*) from public.vendor_applications where status = 'pending'),
      'rider_applications_pending', (select count(*) from public.rider_applications where status = 'pending'),
      'notifications_dead', (select count(*) from public.notification_outbox where status = 'dead'),
      'notifications_stuck', (select count(*) from public.notification_outbox where status = 'processing' and locked_at < now() - interval '5 minutes'));
  end if;
  return v_out;
end $$;

-- function: admin_report(integer)
CREATE FUNCTION public.admin_report(p_days integer DEFAULT 30) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_days int := least(greatest(coalesce(p_days, 30), 7), 90); v_since timestamptz;
begin
  perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  v_since := now() - make_interval(days => v_days);
  return jsonb_build_object(
    'days', v_days,
    'orders', (select count(*) from public.orders where created_at >= v_since),
    'orders_completed', (select count(*) from public.orders where created_at >= v_since and status = 'COMPLETED'),
    'orders_cancelled', (select count(*) from public.orders where created_at >= v_since and status = 'CANCELLED'),
    'payments_received_kobo', (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where entry_type = 'payment_received' and created_at >= v_since),
    'refunds_paid_kobo', (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where entry_type = 'refund_paid' and created_at >= v_since),
    'new_users', (select count(*) from auth.users where created_at >= v_since),
    'by_status', coalesce((select jsonb_agg(jsonb_build_object('status', status, 'n', n) order by n desc) from
        (select status, count(*) as n from public.orders where created_at >= v_since group by 1) s), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d::date, 'orders', coalesce(oc.n, 0), 'received_kobo', coalesce(lc.k, 0)) order by d)
        from generate_series(v_since::date, now()::date, interval '1 day') d
        left join (select o.created_at::date as day, count(*) as n from public.orders o
                   where o.created_at >= v_since group by 1) oc on oc.day = d::date
        left join (select l.created_at::date as day, sum(l.amount_kobo) as k from public.ledger_entries l
                   where l.entry_type = 'payment_received' and l.created_at >= v_since group by 1) lc on lc.day = d::date), '[]'::jsonb),
    'top_vendors', coalesce((select jsonb_agg(to_jsonb(t)) from (
        select o.vendor_name, count(*) as orders, coalesce(sum(o.items_total_kobo) filter (where o.status = 'COMPLETED'), 0) as completed_items_kobo
        from public.orders o where o.created_at >= v_since group by o.vendor_name order by count(*) desc limit 5) t), '[]'::jsonb));
end $$;

-- function: admin_requeue_notification(uuid, text)
CREATE FUNCTION public.admin_requeue_notification(p_outbox uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid; v_reason text := btrim(coalesce(p_reason, '')); o public.notification_outbox%rowtype; v_problem text;
begin
  v_actor := app_private.require_staff(array['platform_admin']::public.app_role[]);
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then
    raise exception 'a reason of 10 to 500 characters is required' using errcode = '22023';
  end if;
  select * into o from public.notification_outbox where id = p_outbox for update;
  if not found then raise exception 'unknown notification' using errcode = 'P0002'; end if;
  v_problem := app_private.requeue_problem(p_outbox);
  if v_problem is not null then
    perform app_private.audit_write(v_actor, 'notification.requeue_refused', 'notification_outbox', p_outbox::text,
      jsonb_build_object('blocked_by', v_problem, 'reason', v_reason));
    return jsonb_build_object('requeued', false, 'blocked_by', v_problem);
  end if;
  insert into public.notification_requeues (outbox_id, actor_id, reason, previous_status, previous_attempts, previous_error)
    values (o.id, v_actor, v_reason, o.status, o.attempts, o.last_error);
  update public.notification_outbox set status = 'pending', attempts = 3, next_attempt_at = now(), locked_at = null, last_error = null
   where id = o.id;
  perform app_private.audit_write(v_actor, 'notification.requeued', 'notification_outbox', o.id::text,
    jsonb_build_object('previous_attempts', o.attempts, 'previous_error', o.last_error, 'reason', v_reason));
  return jsonb_build_object('requeued', true);
end $$;

-- function: admin_resolve_data_request(uuid, text, text)
CREATE FUNCTION public.admin_resolve_data_request(p_id uuid, p_status text, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid; v_note text := btrim(coalesce(p_note, '')); r public.data_requests%rowtype;
begin
  v_actor := app_private.require_staff(array['platform_admin']::public.app_role[]);
  if p_status not in ('in_progress', 'completed', 'declined') then raise exception 'invalid_status' using errcode = '22023'; end if;
  if char_length(v_note) < 10 or char_length(v_note) > 500 then raise exception 'a note of 10 to 500 characters is required' using errcode = '22023'; end if;
  select * into r from public.data_requests where id = p_id for update;
  if not found then raise exception 'unknown request' using errcode = 'P0002'; end if;
  if r.status in ('completed', 'declined') then raise exception 'already_resolved' using errcode = '22023'; end if;
  update public.data_requests set status = p_status, response_note = v_note, handled_by = v_actor,
         handled_at = case when p_status in ('completed', 'declined') then now() end where id = p_id;
  perform app_private.audit_write(v_actor, 'data_request.' || p_status, 'data_request', p_id::text, jsonb_build_object('kind', r.kind));
end $$;

-- function: admin_revoke_vendor_invite(uuid)
CREATE FUNCTION public.admin_revoke_vendor_invite(p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  update public.vendor_invites set revoked_at = now() where id = p_id and used_at is null and revoked_at is null;
  perform app_private.audit_write(v_actor, 'vendor_invite.revoked', 'vendor_invite', p_id::text, '{}'::jsonb);
end $$;

-- function: admin_set_product_visibility(uuid, boolean, text)
CREATE FUNCTION public.admin_set_product_visibility(p_product uuid, p_hidden boolean, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v_status text;
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 300 then raise exception 'a reason of 5 to 300 characters is required' using errcode = '22023'; end if;
  select status into v_status from public.products where id = p_product for update;
  if v_status is null then raise exception 'unknown product' using errcode = 'P0002'; end if;
  if coalesce(p_hidden, false) then
    if v_status <> 'active' then raise exception 'product_not_active' using errcode = '22023'; end if;
    update public.products set status = 'hidden' where id = p_product;
  else
    if v_status <> 'hidden' then raise exception 'product_not_hidden' using errcode = '22023'; end if;
    update public.products set status = 'active' where id = p_product;
  end if;
  perform app_private.audit_write(v_actor, case when coalesce(p_hidden, false) then 'product.hidden_by_admin' else 'product.shown_by_admin' end,
    'product', p_product::text, jsonb_build_object('reason', btrim(p_reason)));
end $$;

-- function: admin_set_user_suspended(uuid, boolean, text)
CREATE FUNCTION public.admin_set_user_suspended(p_user uuid, p_suspended boolean, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v_lock boolean := coalesce(p_suspended, false); v_team boolean; v_name text;
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 300 then raise exception 'a reason of 5 to 300 characters is required' using errcode = '22023'; end if;
  if p_user = v_actor then raise exception 'you cannot suspend your own account' using errcode = '42501'; end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'unknown account' using errcode = 'P0002'; end if;
  v_team := exists (select 1 from public.role_assignments where user_id = p_user and status = 'active' and role in ('platform_admin', 'finance_admin', 'support_agent'));
  -- closing a customer's account in a hurry needs nothing more; opening one again, or closing one of the team, needs a fresh code
  if v_team or not v_lock then perform app_private.require_fresh_code(); end if;
  if v_lock then
    insert into app_private.account_locks (user_id, reason, locked_by) values (p_user, btrim(p_reason), v_actor)
      on conflict (user_id) do update set reason = excluded.reason, locked_by = excluded.locked_by, locked_at = now(), until = null;
    delete from auth.sessions where user_id = p_user;
  else
    delete from app_private.account_locks where user_id = p_user;
  end if;
  perform app_private.audit_write(v_actor, case when v_lock then 'user.suspended' else 'user.reinstated' end, 'user', p_user::text, jsonb_build_object('reason', btrim(p_reason)));
  if v_team and v_lock then
    select coalesce(p.display_name, 'Somebody') into v_name from public.profiles p where p.id = p_user;
    perform app_private.notify(p_user, 'safety', 'Your account on Creed''s team was locked', 'An administrator locked it: ' || left(btrim(p_reason), 120), '/account/security', 'locked:' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), true);
    perform app_private.guard_report('team_locked', 'danger', p_user::text, 'A team account was locked', format('%s was locked and signed out. The reason given: %s', coalesce(v_name, 'Somebody'), left(btrim(p_reason), 200)), null, '/admin/users/' || p_user::text);
  end if;
end $$;

-- function: admin_settlement_overview()
CREATE FUNCTION public.admin_settlement_overview() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_staff(array['finance_admin', 'platform_admin']::public.app_role[]);
  return jsonb_build_object(
    'totals', (select jsonb_build_object('orders', count(*), 'gross_sales_kobo', coalesce(sum(l.base_kobo), 0),
                 'commission_kobo', coalesce(sum(l.commission_kobo), 0),
                 'commission_reversed_kobo', coalesce((select sum(commission_reversed_kobo) from public.order_settlement_adjustments), 0))
                 from public.order_settlement_lines l),
    'vendors', (select coalesce(jsonb_agg(jsonb_build_object('vendor_id', x.vendor_id, 'vendor_name', x.name, 'orders', x.n, 'gross_sales_kobo', x.base,
                 'commission_kobo', x.comm, 'payable_kobo', x.base - x.comm - x.rb + x.rc) order by x.base desc), '[]'::jsonb)
                from (select l.vendor_id, v.name, count(*) as n, sum(l.base_kobo) as base, sum(l.commission_kobo) as comm,
                             coalesce(sum(j.rb), 0) as rb, coalesce(sum(j.rc), 0) as rc
                        from public.order_settlement_lines l join public.vendors v on v.id = l.vendor_id
                        left join (select a.line_id, sum(a.base_reversed_kobo) as rb, sum(a.commission_reversed_kobo) as rc from public.order_settlement_adjustments a group by a.line_id) j on j.line_id = l.id
                       group by l.vendor_id, v.name order by sum(l.base_kobo) desc limit 100) x));
end $$;

-- function: admin_unlock_vendor_bank(uuid, text)
CREATE FUNCTION public.admin_unlock_vendor_bank(p_vendor uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform app_private.require_fresh_code();
  delete from public.vendor_bank_accounts where vendor_id = p_vendor;
  if not found then raise exception 'unknown vendor bank' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'vendor.bank_unlocked', 'vendor', p_vendor::text,
    jsonb_build_object('reason', left(btrim(p_reason), 300)));
end $$;

-- function: admin_user_detail(uuid)
CREATE FUNCTION public.admin_user_detail(p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v jsonb;
begin
  select jsonb_build_object('id', u.id, 'email', u.email, 'display_name', pr.display_name, 'created_at', u.created_at,
           'last_sign_in_at', u.last_sign_in_at, 'email_confirmed', u.email_confirmed_at is not null,
           'suspended', (u.banned_until is not null and u.banned_until > now()),
           'has_authenticator', exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status = 'verified'),
           'roles', coalesce((select jsonb_agg(ra.role::text order by ra.role::text) from public.role_assignments ra where ra.user_id = u.id and ra.status = 'active'), '[]'::jsonb),
           'orders_as_customer', (select count(*) from public.orders o where o.customer_id = u.id),
           'vendor', (select jsonb_build_object('name', ve.name, 'status', ve.status) from public.vendor_staff vs join public.vendors ve on ve.id = vs.vendor_id where vs.user_id = u.id limit 1),
           'rider_status', (select rp.status from public.rider_profiles rp where rp.user_id = u.id))
    into v from auth.users u left join public.profiles pr on pr.id = u.id where u.id = p_user;
  if v is null then raise exception 'unknown account' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'admin.user_viewed', 'user', p_user::text, '{}'::jsonb);
  return v;
end $$;

-- function: application_set_auto_ready(boolean, integer)
CREATE FUNCTION public.application_set_auto_ready(p_enabled boolean, p_minutes integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if p_enabled and (p_minutes is null or p_minutes not in (30, 60, 90, 120, 180)) then raise exception 'invalid_minutes' using errcode = '22023'; end if;
  select id into v_id from public.vendor_applications where applicant_id = v_actor and status = 'pending' order by created_at desc limit 1;
  if v_id is null then raise exception 'no_pending_application' using errcode = '22023'; end if;
  update public.vendor_applications set auto_ready_enabled = coalesce(p_enabled, false), auto_ready_minutes = case when p_enabled then p_minutes end where id = v_id;
end $$;

-- function: auth_user_id_by_email(text)
CREATE FUNCTION public.auth_user_id_by_email(p_email text) RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select id from auth.users where lower(email) = lower(p_email) and deleted_at is null limit 1 $$;

-- function: auto_decline_unanswered()
CREATE FUNCTION public.auto_decline_unanswered() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r record; n int := 0; v_hours int := least(greatest(app_private.setting_int('vendor_response_hours', 15)::int, 1), 48);
begin
  for r in
    select o.id from public.orders o
     where o.status = 'PAID'
       and now() >= (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID') + make_interval(hours => v_hours)
     order by o.updated_at limit 100
     for update of o skip locked
  loop
    perform app_private.step_order(r.id, 'PAID', 'CANCELLED', null, 'vendor_rejected: The shop did not answer in time');
    perform app_private.release_order_stock(r.id);
    n := n + 1;
  end loop;
  return n;
end $$;

-- function: auto_ready_run()
CREATE FUNCTION public.auto_ready_run() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r record; n int := 0;
begin
  for r in
    select o.id from public.orders o join public.vendors v on v.id = o.vendor_id
     where o.status = 'PREPARING' and v.auto_ready_enabled and v.auto_ready_minutes is not null
       and now() >= (select max(h.created_at) from public.order_status_history h where h.order_id = o.id and h.to_status = 'PAID')
                    + make_interval(mins => v.auto_ready_minutes)
     order by o.updated_at limit 100
     for update of o skip locked
  loop
    perform app_private.ready_order(r.id, null, 'auto_ready');
    n := n + 1;
  end loop;
  return n;
end $$;

-- function: browse_products(text, text, boolean, bigint, text, integer, integer)
CREATE FUNCTION public.browse_products(p_q text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_open_only boolean DEFAULT false, p_max_price bigint DEFAULT NULL::bigint, p_sort text DEFAULT 'recommended'::text, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_sort text := coalesce(p_sort, 'recommended'); v_has boolean := p_q is not null and btrim(p_q) <> ''; v_out jsonb;
begin
  if v_sort not in ('recommended', 'price_asc', 'price_desc', 'name', 'newest') then v_sort := 'recommended'; end if;
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.ord), '[]'::jsonb) into v_out
  from (
    select y.id, y.name, y.price_kobo, y.available, y.vendor_slug, y.vendor_name, y.category_slug, y.category_name, y.open_now,
           row_number() over (order by
             case when v_sort = 'recommended' then (not y.open_now)::int end,
             case when v_sort = 'recommended' and v_has then -y.rank end,
             case when v_sort = 'price_asc' then y.price_kobo end,
             case when v_sort = 'price_desc' then y.price_kobo end desc,
             case when v_sort = 'newest' then y.created_at end desc,
             lower(y.name), y.id) as ord
    from (
      select p.id, p.name, p.price_kobo, p.is_available and (p.stock_quantity is null or p.stock_quantity > 0) as available,
             v.slug as vendor_slug, v.name as vendor_name, c.slug as category_slug, c.name as category_name,
             app_private.vendor_is_open(v.id) as open_now, p.created_at,
             case when v_has then app_private.search_rank(p_q, p.name, p.description, p.section, v.name, app_private.vendor_cat_text(v.id)) else 1 end as rank
        from public.products p
        join public.vendors v on v.id = p.vendor_id
        left join public.categories c on c.id = v.category_id
       where p.status = 'active' and v.status = 'approved'
         and (p_category is null or exists (select 1 from public.vendor_categories vc join public.categories cc on cc.id = vc.category_id where vc.vendor_id = v.id and cc.slug = p_category))
         and (p_max_price is null or p.price_kobo <= p_max_price)
         and (not coalesce(p_open_only, false) or app_private.vendor_is_open(v.id))
    ) y where y.rank > 0
  ) t
  where t.ord > greatest(coalesce(p_offset, 0), 0)
    and t.ord <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 24), 1), 50);
  return v_out;
end $$;

-- function: browse_vendors(text, text, boolean, integer, integer)
CREATE FUNCTION public.browse_vendors(p_q text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_open_only boolean DEFAULT false, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_has boolean := p_q is not null and btrim(p_q) <> ''; v_out jsonb;
begin
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.open_now desc, t.name), '[]'::jsonb) into v_out
  from (
    select v.id, v.slug, v.name, v.description, c.slug as category_slug, c.name as category_name,
           v.prep_minutes, v.temporarily_closed, app_private.vendor_is_open(v.id) as open_now
    from public.vendors v left join public.categories c on c.id = v.category_id
    where v.status = 'approved'
      and (p_category is null or exists (select 1 from public.vendor_categories vc join public.categories cc on cc.id = vc.category_id where vc.vendor_id = v.id and cc.slug = p_category))
      and (not v_has
           or app_private.search_rank(p_q, v.name, v.description, '', v.name, app_private.vendor_cat_text(v.id)) > 0
           or exists (select 1 from public.products p where p.vendor_id = v.id and p.status = 'active'
                       and app_private.search_rank(p_q, p.name, p.description, p.section, v.name, app_private.vendor_cat_text(v.id)) > 0))
      and (not coalesce(p_open_only, false) or app_private.vendor_is_open(v.id))
    order by app_private.vendor_is_open(v.id) desc, v.name
    limit least(greatest(coalesce(p_limit, 24), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
  ) t;
  return v_out;
end $$;

-- function: cancel_unpaid_order(uuid)
CREATE FUNCTION public.cancel_unpaid_order(p_order uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_customer uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select customer_id into v_customer from public.orders where id = p_order;
  if v_customer is distinct from v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if not app_private.cancel_order_and_release(p_order, v_actor, 'customer_cancelled') then
    raise exception 'order_not_cancellable' using errcode = '22023';
  end if;
  perform app_private.audit_write(v_actor, 'order.cancelled', 'order', p_order::text, '{}'::jsonb);
end $$;

-- function: cart_add_item(uuid, integer, uuid[], boolean)
CREATE FUNCTION public.cart_add_item(p_product uuid, p_qty integer, p_options uuid[], p_replace boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid := app_private.require_customer(); v_p public.products%rowtype; v_cart public.carts%rowtype;
  v_opts uuid[]; v_prob text; v_max int := app_private.setting_int('max_cart_item_quantity', 20)::int; v_existing public.cart_items%rowtype;
begin
  if p_qty is null or p_qty < 1 or p_qty > v_max then raise exception 'invalid_quantity' using errcode = '22023'; end if;
  select * into v_p from public.products where id = p_product and status = 'active' and is_available;
  if not found or not exists (select 1 from public.vendors v where v.id = v_p.vendor_id and v.status = 'approved') then
    raise exception 'product_unavailable' using errcode = 'P0002';
  end if;
  select coalesce(array_agg(x order by x), '{}') into v_opts from unnest(coalesce(p_options, '{}')) x;
  v_prob := app_private.selection_problem(p_product, v_opts);
  if v_prob is not null then raise exception '%', v_prob using errcode = '22023'; end if;

  insert into public.carts (user_id) values (v_actor) on conflict (user_id) do nothing;
  select * into v_cart from public.carts where user_id = v_actor for update;
  if (select count(*) from public.cart_items where cart_id = v_cart.id) >= 30 then
    raise exception 'cart_full' using errcode = '22023';
  end if;
  select * into v_existing from public.cart_items
   where cart_id = v_cart.id and product_id = p_product and selected_option_ids = v_opts;
  if found then
    update public.cart_items set quantity = least(quantity + p_qty, v_max) where id = v_existing.id;
  else
    insert into public.cart_items (cart_id, product_id, quantity, selected_option_ids) values (v_cart.id, p_product, p_qty, v_opts);
  end if;
  update public.carts set updated_at = now(),
         vendor_id = (select case when count(distinct p.vendor_id) = 1 then (array_agg(distinct p.vendor_id))[1] end
                        from public.cart_items ci join public.products p on p.id = ci.product_id where ci.cart_id = v_cart.id)
   where id = v_cart.id;
  return jsonb_build_object('status', 'added');
end $$;

-- function: cart_clear()
CREATE FUNCTION public.cart_clear() RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_customer();
begin
  delete from public.cart_items where cart_id in (select id from public.carts where user_id = v_actor);
  update public.carts set vendor_id = null, updated_at = now() where user_id = v_actor;
end $$;

-- function: cart_quote_multi(jsonb, uuid, boolean)
CREATE FUNCTION public.cart_quote_multi(p_choices jsonb, p_point uuid, p_pod boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid := app_private.require_customer(); v record; q jsonb; v_f text; v_door boolean;
  v_groups jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; v_now bigint := 0; v_doortot bigint := 0; v_charge bigint;
begin
  for v in
    select p.vendor_id, min(ci.created_at) as first_at, max(vn.name) as vendor_name
      from public.carts c join public.cart_items ci on ci.cart_id = c.id
      join public.products p on p.id = ci.product_id join public.vendors vn on vn.id = p.vendor_id
     where c.user_id = v_actor and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text) group by p.vendor_id order by max(vn.name), p.vendor_id
  loop
    v_f := coalesce(p_choices ->> v.vendor_id::text, 'pickup');
    if v_f not in ('pickup', 'delivery') then v_f := 'pickup'; end if;
    q := app_private.quote_v(v_actor, v.vendor_id, v_f, p_point);
    v_door := app_private.door_ok(v.vendor_id, (q ->> 'total_kobo')::bigint);
    if v_door then v_doortot := v_doortot + (q ->> 'total_kobo')::bigint; else v_now := v_now + (q ->> 'total_kobo')::bigint; end if;
    v_problems := v_problems || coalesce((select jsonb_agg(pr || jsonb_build_object('vendor_id', v.vendor_id)) from jsonb_array_elements(q -> 'problems') pr), '[]'::jsonb);
    v_groups := v_groups || (q || jsonb_build_object('fulfilment', v_f, 'pay_timing', case when v_door then 'door' else 'now' end,
      'door_charge_kobo', case when v_door then app_private.paystack_charge((q ->> 'total_kobo')::bigint) else 0 end));
  end loop;
  v_charge := app_private.paystack_charge(v_now);
  return jsonb_build_object('empty', jsonb_array_length(v_groups) = 0, 'groups', v_groups, 'problems', v_problems,
    'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', v_charge, 'pay_now_total_kobo', v_now + v_charge,
    'door_items_kobo', v_doortot,
    'door_enabled', coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'pay_on_delivery_enabled'), false),
    'door_max_kobo', app_private.setting_int('pay_on_delivery_max_kobo', 2000000));
end $$;

-- function: cart_set_quantity(uuid, integer)
CREATE FUNCTION public.cart_set_quantity(p_item uuid, p_qty integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_customer(); v_cart uuid; v_max int := app_private.setting_int('max_cart_item_quantity', 20)::int;
begin
  select c.id into v_cart from public.carts c join public.cart_items i on i.cart_id = c.id
   where i.id = p_item and c.user_id = v_actor;
  if v_cart is null then raise exception 'unknown item' using errcode = 'P0002'; end if;
  if p_qty is null or p_qty < 0 or p_qty > v_max then raise exception 'invalid_quantity' using errcode = '22023'; end if;
  if p_qty = 0 then delete from public.cart_items where id = p_item;
  else update public.cart_items set quantity = p_qty where id = p_item; end if;
  if not exists (select 1 from public.cart_items where cart_id = v_cart) then
    update public.carts set vendor_id = null, updated_at = now() where id = v_cart;
  else
    update public.carts set updated_at = now() where id = v_cart;
  end if;
end $$;

-- function: case_add_statement(uuid, text, boolean)
CREATE FUNCTION public.case_add_statement(p_case uuid, p_body text, p_internal boolean DEFAULT false) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_party text; c public.support_cases%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  v_party := app_private.case_party(p_case);
  if v_party is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into c from public.support_cases where id = p_case for update;
  if c.status = 'closed' then raise exception 'case_closed' using errcode = '22023'; end if;
  if p_body is null or char_length(btrim(p_body)) < 3 or char_length(p_body) > 1000 then raise exception 'statement_required' using errcode = '22023'; end if;
  if coalesce(p_internal, false) and v_party <> 'support' then raise exception 'forbidden' using errcode = '42501'; end if;
  if (select count(*) from public.case_statements s where s.case_id = p_case and s.author_id = v_actor) >= 20 then
    raise exception 'too_many_statements' using errcode = '22023';
  end if;
  insert into public.case_statements (case_id, author_id, party, visibility, body)
    values (p_case, v_actor, v_party, case when coalesce(p_internal, false) then 'internal' else 'parties' end, btrim(p_body));
  perform app_private.case_log(p_case, v_actor, 'statement_added', c.status, c.status, v_party);
end $$;

-- function: case_close(uuid, text)
CREATE FUNCTION public.case_close(p_case uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]); c public.support_cases%rowtype;
begin
  select * into c from public.support_cases where id = p_case for update;
  if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
  if c.status <> 'decided' then raise exception 'case_invalid_transition' using errcode = '22023'; end if;
  update public.support_cases set status = 'closed', closed_at = now() where id = p_case;
  -- hand the order back to the state it was flagged from, unless a refund or return already moved it
  if c.prior_order_status in ('COMPLETED', 'DELIVERED') and not exists (
       select 1 from public.support_cases x where x.order_id = c.order_id and x.id <> c.id and x.status in ('open', 'under_review', 'decided')) then
    perform app_private.try_step_order(c.order_id, array['DISPUTED'], 'COMPLETED', v_actor, 'case_closed:' || c.case_no);
  end if;
  perform app_private.case_log(p_case, v_actor, 'closed', 'decided', 'closed', p_note);
end $$;

-- function: case_decide(uuid, text, text, jsonb)
CREATE FUNCTION public.case_decide(p_case uuid, p_decision text, p_reason text, p_items jsonb DEFAULT NULL::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]);
        c public.support_cases%rowtype; v_refund jsonb; v_ret jsonb;
begin
  if p_decision not in ('full_refund', 'partial_refund', 'replacement', 'return', 'reject', 'no_action') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 10 or char_length(p_reason) > 1000 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into c from public.support_cases where id = p_case for update;
  if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
  if c.reporter_id = v_actor then raise exception 'cannot decide your own case' using errcode = '42501'; end if;
  if c.status not in ('open', 'under_review') then raise exception 'case_invalid_transition' using errcode = '22023'; end if;
  if p_decision = 'full_refund' then
    v_refund := app_private.create_refund(c.order_id, v_actor, 'case', null, 'Case ' || c.case_no || ': ' || btrim(p_reason), 'case-' || c.id || '-full', p_case);
  elsif p_decision = 'partial_refund' then
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'refund_invalid_item' using errcode = '22023'; end if;
    v_refund := app_private.create_refund(c.order_id, v_actor, 'case', p_items, 'Case ' || c.case_no || ': ' || btrim(p_reason), 'case-' || c.id || '-part', p_case);
  elsif p_decision = 'return' then
    if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'return_invalid_item' using errcode = '22023'; end if;
    v_ret := app_private.create_return(c.order_id, c.reporter_id, v_actor, p_items, 'Case ' || c.case_no || ': ' || btrim(p_reason), 'case-' || c.id || '-ret', p_case, true);
  end if;
  update public.support_cases set status = 'decided', decision = p_decision, decision_reason = btrim(p_reason), decided_by = v_actor, decided_at = now(),
         assigned_to = coalesce(assigned_to, v_actor) where id = p_case;
  perform app_private.case_log(p_case, v_actor, 'decided', c.status, 'decided', p_decision || ': ' || btrim(p_reason));
  perform app_private.audit_write(v_actor, 'case.decided', 'order', c.order_id::text, jsonb_build_object('case', p_case, 'decision', p_decision));
  return jsonb_build_object('decision', p_decision, 'refund', v_refund, 'return', v_ret);
end $$;

-- function: case_start_review(uuid)
CREATE FUNCTION public.case_start_review(p_case uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]); c public.support_cases%rowtype;
begin
  select * into c from public.support_cases where id = p_case for update;
  if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
  if c.reporter_id = v_actor then raise exception 'cannot review your own case' using errcode = '42501'; end if;
  if c.status <> 'open' then raise exception 'case_invalid_transition' using errcode = '22023'; end if;
  update public.support_cases set status = 'under_review', assigned_to = v_actor where id = p_case;
  perform app_private.case_log(p_case, v_actor, 'review_started', 'open', 'under_review', null);
end $$;

-- function: category_upsert(uuid, text, text, integer, boolean)
CREATE FUNCTION public.category_upsert(p_category uuid, p_slug text, p_name text, p_sort integer, p_active boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); v_id uuid;
begin
  if p_category is null then
    insert into public.categories (slug, name, sort_order, is_active)
    values (p_slug, btrim(p_name), coalesce(p_sort, 0), coalesce(p_active, true)) returning id into v_id;
  else
    update public.categories set slug = p_slug, name = btrim(p_name), sort_order = coalesce(p_sort, 0),
      is_active = coalesce(p_active, true) where id = p_category returning id into v_id;
    if v_id is null then raise exception 'unknown category' using errcode = 'P0002'; end if;
  end if;
  perform app_private.audit_write(v_actor, 'category.saved', 'category', v_id::text, jsonb_build_object('slug', p_slug));
  return v_id;
end $$;

-- function: checkout_summary(uuid)
CREATE FUNCTION public.checkout_summary(p_checkout uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_now bigint; v_ids int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select coalesce(sum(o.total_kobo), 0), count(*) into v_now, v_ids from public.orders o
   where o.checkout_id = p_checkout and o.customer_id = v_actor and o.payment_timing = 'now' and o.status = 'PENDING_PAYMENT' and o.expires_at > now();
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
        'fulfilment', o.fulfilment, 'status', o.status, 'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery',
        'is_food', app_private.vendor_sells_food(o.vendor_id), 'paid', exists (select 1 from public.payment_transactions t where t.order_id = o.id and t.status = 'succeeded'),
        'door_charge_kobo', case when o.payment_timing = 'on_delivery' then app_private.paystack_charge(o.total_kobo) else 0 end)
        order by o.created_at, o.id) from public.orders o where o.checkout_id = p_checkout and o.customer_id = v_actor), '[]'::jsonb),
    'pay_now_count', v_ids, 'pay_now_items_kobo', v_now, 'pay_now_charge_kobo', app_private.paystack_charge(v_now),
    'pay_now_total_kobo', v_now + app_private.paystack_charge(v_now));
end $$;

-- function: complete_delivery(uuid, text, text, bytea, text)
CREATE FUNCTION public.complete_delivery(p_order uuid, p_token text, p_recipient text, p_signature bytea, p_method text DEFAULT 'drawn'::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_s public.delivery_proof_sessions%rowtype; v_hash text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.fulfilment <> 'delivery' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if v_o.status in ('DELIVERED', 'COMPLETED') and exists (select 1 from public.handover_evidence e
                                                          where e.order_id = p_order and e.evidence_kind = 'delivery') then
    return jsonb_build_object('ok', false, 'reason', 'already_completed');
  end if;
  if v_o.status <> 'AWAITING_RECIPIENT_PROOF' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  -- the proof must be a DRAWN signature; typed acknowledgement is not accepted for deliveries (owner decision K27)
  if p_method = 'typed_acknowledgement' then raise exception 'typed_signature_disabled' using errcode = '42501'; end if;
  if p_method is distinct from 'drawn' then raise exception 'signature_required' using errcode = '22023'; end if;
  if p_recipient is null or char_length(btrim(p_recipient)) not between 2 and 80 then
    raise exception 'recipient_required' using errcode = '22023';
  end if;
  if p_signature is null or octet_length(p_signature) not between 300 and 400000
     or get_byte(p_signature, 0) <> 137 or get_byte(p_signature, 1) <> 80 or get_byte(p_signature, 2) <> 78 or get_byte(p_signature, 3) <> 71 then
    raise exception 'signature_required' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;
  if not found or v_a.status <> 'en_route' or v_a.arrival_detected_at is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if v_a.rider_id = v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.test_seam('after_proof_checks');

  select * into v_s from public.delivery_proof_sessions
   where order_id = p_order and assignment_id = v_a.id and used_at is null and invalidated_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'proof_unavailable'); end if;
  if v_s.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'proof_expired'); end if;
  if v_s.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'proof_locked'); end if;
  v_hash := encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex');
  if v_hash <> v_s.token_hash then
    update public.delivery_proof_sessions set failed_attempts = failed_attempts + 1 where id = v_s.id;
    perform app_private.audit_write(v_actor, 'delivery_proof.wrong_token', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_proof', 'attempts_left', greatest(0, 4 - v_s.failed_attempts));
  end if;

  update public.delivery_proof_sessions set used_at = now() where id = v_s.id;
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method,
                                        evidence_kind, assignment_id, proof_session_id, arrival_detected_at)
    values (p_order, btrim(p_recipient), p_signature, encode(extensions.digest(p_signature, 'sha256'), 'hex'), v_actor, 'drawn',
            'delivery', v_a.id, v_s.id, v_a.arrival_detected_at);
  update public.delivery_assignments set status = 'completed', completed_at = now() where id = v_a.id;
  perform app_private.step_order(p_order, 'AWAITING_RECIPIENT_PROOF', 'DELIVERED', v_actor, 'recipient_signed');
  perform app_private.step_order(p_order, 'DELIVERED', 'COMPLETED', v_actor, 'delivery_completed');
  -- location sharing is only for riders with a parcel: drop the stored position when no active work remains
  if not exists (select 1 from public.delivery_assignments d where d.rider_id = v_a.rider_id
                  and d.status in ('accepted', 'picked_up', 'en_route')) then
    delete from public.rider_location_current where rider_id = v_a.rider_id;
  end if;
  perform app_private.audit_write(v_actor, 'delivery.completed', 'order', p_order::text,
    jsonb_build_object('assignment', v_a.id, 'method', 'drawn', 'session', v_s.id));
  return jsonb_build_object('ok', true);
end $$;

-- function: complete_pickup(uuid, text, text, bytea, text, text)
CREATE FUNCTION public.complete_pickup(p_order uuid, p_code text, p_recipient text, p_signature bytea, p_method text DEFAULT 'drawn'::text, p_typed text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_c public.pickup_codes%rowtype; v_hash text;
        v_typed_ok boolean;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_o from public.orders where id = p_order for update;
  if v_o.fulfilment <> 'pickup' or v_o.status <> 'PICKUP_AWAITING_HANDOVER' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if p_recipient is null or char_length(btrim(p_recipient)) not between 2 and 80 then
    raise exception 'recipient_required' using errcode = '22023';
  end if;
  if p_method = 'drawn' then
    if p_signature is null or octet_length(p_signature) not between 300 and 400000
       or get_byte(p_signature, 0) <> 137 or get_byte(p_signature, 1) <> 80 or get_byte(p_signature, 2) <> 78 or get_byte(p_signature, 3) <> 71 then
      raise exception 'signature_required' using errcode = '22023';
    end if;
  elsif p_method = 'typed_acknowledgement' then
    select coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'typed_signature_enabled'), false)
      into v_typed_ok;
    if not v_typed_ok then raise exception 'typed_signature_disabled' using errcode = '42501'; end if;
    if p_typed is null or char_length(btrim(p_typed)) not between 2 and 120 or p_signature is not null then
      raise exception 'signature_required' using errcode = '22023';
    end if;
  else
    raise exception 'signature_required' using errcode = '22023';
  end if;
  select * into v_c from public.pickup_codes where order_id = p_order for update;
  if not found or v_c.used_at is not null or v_c.expires_at <= now() or v_c.code_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
  end if;
  if v_c.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'code_locked'); end if;
  v_hash := encode(extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256'), 'hex');
  if v_hash <> v_c.code_hash then
    update public.pickup_codes set failed_attempts = failed_attempts + 1 where order_id = p_order;
    perform app_private.audit_write(v_actor, 'pickup.wrong_code', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_code', 'attempts_left', greatest(0, 4 - v_c.failed_attempts));
  end if;
  update public.pickup_codes set used_at = now() where order_id = p_order;
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method, typed_text)
    values (p_order, btrim(p_recipient), case when p_method = 'drawn' then p_signature end,
            case when p_method = 'drawn' then encode(extensions.digest(p_signature, 'sha256'), 'hex')
                 else encode(extensions.digest(btrim(p_typed), 'sha256'), 'hex') end,
            v_actor, p_method, case when p_method = 'typed_acknowledgement' then btrim(p_typed) end);
  perform app_private.step_order(p_order, 'PICKUP_AWAITING_HANDOVER', 'COMPLETED', v_actor, 'pickup_completed:' || p_method);
  perform app_private.audit_write(v_actor, 'pickup.completed', 'order', p_order::text, jsonb_build_object('method', p_method));
  return jsonb_build_object('ok', true);
end $$;

-- function: complete_pickup_qr(uuid, text)
CREATE FUNCTION public.complete_pickup_qr(p_order uuid, p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_c public.pickup_codes%rowtype; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_o from public.orders where id = p_order for update;
  if v_o.fulfilment <> 'pickup' or v_o.status <> 'PICKUP_AWAITING_HANDOVER' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_c from public.pickup_codes where order_id = p_order for update;
  if not found or v_c.used_at is not null or v_c.expires_at <= now() or v_c.code_hash is null then
    return jsonb_build_object('ok', false, 'reason', 'code_unavailable');
  end if;
  if v_c.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'code_locked'); end if;
  if encode(extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256'), 'hex') <> v_c.code_hash then
    update public.pickup_codes set failed_attempts = failed_attempts + 1 where order_id = p_order;
    perform app_private.audit_write(v_actor, 'pickup.wrong_code', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_code', 'attempts_left', greatest(0, 4 - v_c.failed_attempts));
  end if;
  update public.pickup_codes set used_at = now() where order_id = p_order;
  update public.pickup_qr_codes set invalidated_at = now() where order_id = p_order and used_at is null and invalidated_at is null;
  select coalesce(nullif(btrim(p.display_name), ''), 'Customer') into v_name from public.profiles p where p.id = v_o.customer_id;
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method, confirmation_channel)
    values (p_order, coalesce(v_name, 'Customer'), null, v_c.code_hash, v_actor, 'qr', 'qr');
  perform app_private.step_order(p_order, 'PICKUP_AWAITING_HANDOVER', 'COMPLETED', v_actor, 'pickup_completed:shop_scanned_qr');
  perform app_private.audit_write(v_actor, 'pickup.completed', 'order', p_order::text, jsonb_build_object('method', 'qr'));
  return jsonb_build_object('ok', true);
end $$;

-- function: create_order(text, uuid, text)
CREATE FUNCTION public.create_order(p_fulfilment text, p_delivery_point uuid, p_idempotency_key text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_vendors uuid[]; v_res jsonb;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if p_fulfilment is null or p_fulfilment not in ('pickup', 'delivery') then raise exception 'invalid_fulfilment' using errcode = '22023'; end if;
  select array_agg(distinct p.vendor_id) into v_vendors
    from public.carts c join public.cart_items ci on ci.cart_id = c.id join public.products p on p.id = ci.product_id where c.user_id = v_actor;
  if v_vendors is not null and array_length(v_vendors, 1) > 1 then raise exception 'multiple_vendors' using errcode = '22023'; end if;
  v_res := public.create_orders(
    case when v_vendors is null then '{}'::jsonb else jsonb_build_object(v_vendors[1]::text, p_fulfilment) end,
    p_delivery_point, p_idempotency_key, false, null);
  return ((v_res -> 'orders' -> 0) ->> 'id')::uuid;
end $$;

-- function: create_orders(jsonb, uuid, text, boolean, text)
CREATE FUNCTION public.create_orders(p_choices jsonb, p_point uuid, p_key text, p_pod boolean DEFAULT false, p_clothing text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid := (select auth.uid()); v_cart public.carts%rowtype; v_checkout uuid := gen_random_uuid(); v record; v_q jsonb; v_f text;
  v_quotes jsonb := '[]'::jsonb; v_problems jsonb := '[]'::jsonb; e jsonb; v_order uuid; v_vendor public.vendors%rowtype; v_line jsonb;
  v_expiry int := app_private.setting_int('unpaid_order_expiry_minutes', 30)::int; v_n int := 0; v_out jsonb := '[]'::jsonb;
  v_pod boolean; v_no text; v_tot bigint; v_prev jsonb; v_open int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_key is null or char_length(p_key) not between 8 and 80 then raise exception 'invalid idempotency key' using errcode = '22023'; end if;
  -- The launch switch. While it is off only a platform administrator (testing) can place orders.
  if coalesce((select s.value #>> '{}' from public.platform_settings s where s.key = 'ordering_open'), 'false') <> 'true'
     and not app_private.has_role('platform_admin') then
    raise exception 'ordering_closed' using errcode = '22023';
  end if;
  if p_clothing is not null and char_length(btrim(p_clothing)) > 120 then raise exception 'clothing_too_long' using errcode = '22023'; end if;

  -- a repeated submit returns the orders already made
  select jsonb_build_object('checkout_id', min(o.checkout_id::text), 'orders', jsonb_agg(jsonb_build_object('id', o.id, 'order_number', o.order_number,
           'vendor_name', o.vendor_name, 'total_kobo', o.total_kobo, 'pay_on_delivery', o.payment_timing = 'on_delivery') order by o.created_at, o.id))
    into v_prev from public.orders o where o.customer_id = v_actor and o.idempotency_key like p_key || ':%';
  if v_prev is not null and jsonb_typeof(v_prev -> 'orders') = 'array' then return v_prev; end if;

  select * into v_cart from public.carts where user_id = v_actor for update;
  if not found or not exists (select 1 from public.cart_items where cart_id = v_cart.id) then raise exception 'cart_empty' using errcode = '22023'; end if;
  perform 1 from public.products where id in (select product_id from public.cart_items where cart_id = v_cart.id) order by id for update;

  for v in
    select p.vendor_id, max(vn.name) as vendor_name from public.cart_items ci join public.products p on p.id = ci.product_id
      join public.vendors vn on vn.id = p.vendor_id where ci.cart_id = v_cart.id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text) group by p.vendor_id order by max(vn.name), p.vendor_id
  loop
    v_f := coalesce(p_choices ->> v.vendor_id::text, 'pickup');
    if v_f not in ('pickup', 'delivery') then v_f := 'pickup'; end if;
    v_q := app_private.quote_v(v_actor, v.vendor_id, v_f, p_point);
    -- delivery needs one of the shop's own riders
    if v_f = 'delivery' and not coalesce((v_q ->> 'rider_available')::boolean, false) then
      v_problems := v_problems || jsonb_build_array(jsonb_build_object('code', 'no_rider', 'vendor_id', v.vendor_id));
    end if;
    v_problems := v_problems || coalesce((select jsonb_agg(pr || jsonb_build_object('vendor_id', v.vendor_id)) from jsonb_array_elements(v_q -> 'problems') pr), '[]'::jsonb);
    v_quotes := v_quotes || jsonb_build_object('vendor_id', v.vendor_id, 'fulfilment', v_f, 'quote', v_q);
  end loop;
  if jsonb_array_length(v_problems) > 0 then
    raise exception 'checkout_blocked' using detail = v_problems::text, errcode = 'P0001';
  end if;

  for e in select * from jsonb_array_elements(v_quotes) loop
    v_n := v_n + 1;
    v_q := e -> 'quote';
    v_f := e ->> 'fulfilment';
    select * into v_vendor from public.vendors where id = (e ->> 'vendor_id')::uuid;
    v_no := 'CRD-' || lpad(nextval('public.order_number_seq')::text, 6, '0');
    insert into public.orders (order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_point_id, delivery_point_label,
      pickup_location_snapshot, prep_minutes_snapshot, items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, total_kobo,
      idempotency_key, expires_at, checkout_id, clothing_note)
    values (v_no, v_actor, v_vendor.id, v_vendor.name, v_f, case when v_f = 'delivery' then p_point end, v_q ->> 'delivery_point_label',
      v_vendor.pickup_location_text, v_vendor.prep_minutes, (v_q ->> 'items_total_kobo')::bigint, (v_q ->> 'delivery_fee_kobo')::bigint,
      (v_q ->> 'platform_fee_kobo')::bigint, (v_q ->> 'discount_kobo')::bigint, (v_q ->> 'total_kobo')::bigint,
      p_key || ':' || v_n::text, now() + make_interval(mins => v_expiry), v_checkout,
      case when v_f = 'delivery' then nullif(btrim(p_clothing), '') end)
    returning id, total_kobo into v_order, v_tot;
    for v_line in select * from jsonb_array_elements(v_q -> 'lines') loop
      insert into public.order_items (order_id, product_id, product_name, options, base_price_kobo, unit_price_kobo, quantity, line_total_kobo)
      values (v_order, (v_line ->> 'product_id')::uuid, v_line ->> 'name', v_line -> 'options', (v_line ->> 'base_price_kobo')::bigint,
              (v_line ->> 'unit_price_kobo')::bigint, (v_line ->> 'quantity')::int, (v_line ->> 'line_total_kobo')::bigint);
    end loop;
    insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values (v_order, null, 'PENDING_PAYMENT', v_actor, 'order_created');
    perform app_private.audit_write(v_actor, 'order.created', 'order', v_order::text,
      jsonb_build_object('vendor_id', v_vendor.id, 'total_kobo', v_tot, 'checkout_id', v_checkout));
    -- Pay when received is the rule for every shop that does not sell food (unless the setting is switched off).
    -- Food is always paid before it arrives. A customer may have a few unpaid orders at a time.
    v_pod := app_private.door_ok(v_vendor.id, v_tot);
    if v_pod then
      select count(*) into v_open from public.orders x
       where x.customer_id = v_actor and x.payment_timing = 'on_delivery' and x.id <> v_order
         and x.status not in ('COMPLETED', 'CANCELLED', 'PENDING_PAYMENT')
         and not exists (select 1 from public.payment_transactions t where t.order_id = x.id and t.status = 'succeeded');
      if v_open >= 5 then raise exception 'too_many_unpaid' using errcode = '22023'; end if;
      update public.orders set payment_timing = 'on_delivery' where id = v_order;
      perform app_private.step_order(v_order, 'PENDING_PAYMENT', 'PAID', v_actor, 'pay_on_delivery');
      perform app_private.audit_write(v_actor, 'order.pay_on_delivery', 'order', v_order::text, jsonb_build_object('total_kobo', v_tot, 'rule', 'required'));
    end if;
    v_out := v_out || jsonb_build_object('id', v_order, 'order_number', v_no, 'vendor_name', v_vendor.name, 'total_kobo', v_tot, 'pay_on_delivery', v_pod);
  end loop;

  update public.products p set stock_quantity = p.stock_quantity - s.q
    from (select ci2.product_id, sum(ci2.quantity)::int as q from public.cart_items ci2 join public.products p on p.id = ci2.product_id where ci2.cart_id = v_cart.id and (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text) group by ci2.product_id) s
   where p.id = s.product_id and p.stock_quantity is not null;
  delete from public.cart_items where cart_id = v_cart.id and product_id in (select p.id from public.products p where (p_choices is null or p_choices = '{}'::jsonb or p_choices ? p.vendor_id::text));
  update public.carts set vendor_id = null, updated_at = now() where id = v_cart.id;
  return jsonb_build_object('checkout_id', v_checkout, 'orders', v_out);
end $$;

-- function: create_review(uuid, integer, text)
CREATE FUNCTION public.create_review(p_order uuid, p_rating integer, p_comment text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; v_comment text; v_id uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order;
  if not found or o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if app_private.is_vendor_member(o.vendor_id) then raise exception 'review_own_shop' using errcode = '42501'; end if;
  if o.status not in ('COMPLETED', 'PARTIALLY_REFUNDED') then raise exception 'review_not_eligible' using errcode = '22023'; end if;
  if p_rating is null or p_rating not between 1 and 5 then raise exception 'review_invalid_rating' using errcode = '22023'; end if;
  v_comment := nullif(btrim(regexp_replace(coalesce(p_comment, ''), '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]', '', 'g')), '');
  if v_comment is not null and (char_length(v_comment) < 3 or char_length(v_comment) > 500) then raise exception 'review_invalid_comment' using errcode = '22023'; end if;
  if (select count(*) from public.reviews r where r.customer_id = v_actor and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many_reviews' using errcode = '22023';
  end if;
  begin
    insert into public.reviews (order_id, vendor_id, customer_id, rating, comment) values (p_order, o.vendor_id, v_actor, p_rating, v_comment) returning id into v_id;
  exception when unique_violation then
    raise exception 'review_exists' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'review.created', 'order', p_order::text, jsonb_build_object('review', v_id, 'rating', p_rating));
  return jsonb_build_object('id', v_id);
end $$;

-- function: customer_choose_pay_on_delivery(uuid)
CREATE FUNCTION public.customer_choose_pay_on_delivery(p_order uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_open int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.status <> 'PENDING_PAYMENT' or v_o.expires_at <= now() then raise exception 'order_not_payable' using errcode = '22023'; end if;
  if coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'pay_on_delivery_enabled'), false) is not true then
    raise exception 'pay_on_delivery_off' using errcode = '22023';
  end if;
  if v_o.total_kobo > app_private.setting_int('pay_on_delivery_max_kobo', 2000000) then
    raise exception 'pay_on_delivery_too_large' using errcode = '22023';
  end if;
  select count(*) into v_open from public.orders x
   where x.customer_id = v_actor and x.payment_timing = 'on_delivery' and x.id <> p_order
     and x.status not in ('COMPLETED', 'CANCELLED', 'PENDING_PAYMENT')
     and not exists (select 1 from public.payment_transactions t where t.order_id = x.id and t.status = 'succeeded');
  if v_open >= 2 then raise exception 'too_many_unpaid' using errcode = '22023'; end if;
  update public.orders set payment_timing = 'on_delivery' where id = p_order;
  perform app_private.step_order(p_order, 'PENDING_PAYMENT', 'PAID', v_actor, 'pay_on_delivery');
  perform app_private.audit_write(v_actor, 'order.pay_on_delivery', 'order', p_order::text, jsonb_build_object('total_kobo', v_o.total_kobo));
end $$;

-- function: customer_pickup_map(uuid)
CREATE FUNCTION public.customer_pickup_map(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_v public.vendor_location_current%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order and customer_id = v_actor;
  if not found or v_o.fulfilment <> 'pickup'
     or v_o.status not in ('PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'PICKUP_AWAITING_HANDOVER') then
    return jsonb_build_object('active', false);
  end if;
  select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;
  return jsonb_build_object('active', true, 'shop_name', v_o.vendor_name, 'address', v_o.pickup_location_snapshot,
    'shop', case when v_v.vendor_id is null then null
                 else jsonb_build_object('lat', v_v.lat, 'lng', v_v.lng,
                      'age_seconds', round(extract(epoch from (now() - v_v.observed_at)))) end);
end $$;

-- function: customer_pickup_qr_confirm(uuid, text)
CREATE FUNCTION public.customer_pickup_qr_confirm(p_order uuid, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_q public.pickup_qr_codes%rowtype; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.status = 'COMPLETED' and exists (select 1 from public.handover_evidence e where e.order_id = p_order and e.evidence_kind = 'pickup') then
    return jsonb_build_object('ok', false, 'reason', 'already_completed');
  end if;
  if v_o.fulfilment <> 'pickup' or v_o.status <> 'PICKUP_AWAITING_HANDOVER' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_q from public.pickup_qr_codes where order_id = p_order and used_at is null and invalidated_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'qr_unavailable'); end if;
  if v_q.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'qr_expired'); end if;
  if v_q.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'qr_locked'); end if;
  if encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex') <> v_q.token_hash then
    update public.pickup_qr_codes set failed_attempts = failed_attempts + 1 where id = v_q.id;
    perform app_private.audit_write(v_actor, 'pickup_qr.wrong_token', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_qr');
  end if;
  update public.pickup_qr_codes set used_at = now() where id = v_q.id;
  update public.pickup_codes set used_at = now() where order_id = p_order and used_at is null;
  select coalesce(nullif(btrim(p.display_name), ''), 'Customer') into v_name from public.profiles p where p.id = v_actor;
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method, confirmation_channel)
    values (p_order, coalesce(v_name, 'Customer'), null, v_q.token_hash, v_actor, 'qr', 'qr');
  perform app_private.step_order(p_order, 'PICKUP_AWAITING_HANDOVER', 'COMPLETED', v_actor, 'pickup_completed:customer_scanned_qr');
  perform app_private.audit_write(v_actor, 'pickup.completed', 'order', p_order::text, jsonb_build_object('method', 'qr'));
  return jsonb_build_object('ok', true);
end $$;

-- function: customer_post_location(uuid, double precision, double precision, double precision)
CREATE FUNCTION public.customer_post_location(p_order uuid, p_lat double precision, p_lng double precision, p_accuracy double precision) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null or p_accuracy is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or p_accuracy < 0 then
    return jsonb_build_object('accepted', false, 'reason', 'invalid');
  end if;
  if p_accuracy > 5000 then return jsonb_build_object('accepted', false, 'reason', 'inaccurate'); end if;
  if not exists (select 1 from public.delivery_assignments where order_id = p_order and status in ('picked_up', 'en_route')) then
    delete from public.customer_location_current where order_id = p_order;
    return jsonb_build_object('accepted', false, 'reason', 'no_active_delivery');
  end if;
  insert into public.customer_location_current (order_id, customer_id, lat, lng, accuracy_m, observed_at)
    values (p_order, v_actor, p_lat, p_lng, p_accuracy, now())
  on conflict (order_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, observed_at = now();
  return jsonb_build_object('accepted', true);
end $$;

-- function: customer_qr_confirm(uuid, text)
CREATE FUNCTION public.customer_qr_confirm(p_order uuid, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_q public.delivery_qr_codes%rowtype; v_s uuid; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.status in ('DELIVERED', 'COMPLETED') and exists (select 1 from public.handover_evidence e
                                                          where e.order_id = p_order and e.evidence_kind = 'delivery') then
    return jsonb_build_object('ok', false, 'reason', 'already_completed');
  end if;
  if v_o.fulfilment <> 'delivery' or v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status = 'en_route' and arrival_detected_at is not null for update;
  if not found then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if v_a.rider_id = v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_q from public.delivery_qr_codes
   where order_id = p_order and assignment_id = v_a.id and created_by = v_a.rider_id
     and used_at is null and invalidated_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'qr_unavailable'); end if;
  if v_q.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'qr_expired'); end if;
  if v_q.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'qr_locked'); end if;
  if encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex') <> v_q.token_hash then
    update public.delivery_qr_codes set failed_attempts = failed_attempts + 1 where id = v_q.id;
    perform app_private.audit_write(v_actor, 'delivery_qr.wrong_token', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_qr');
  end if;
  update public.delivery_qr_codes set used_at = now() where id = v_q.id;
  select coalesce(nullif(btrim(p.display_name), ''), 'Customer') into v_name from public.profiles p where p.id = v_actor;
  if v_o.status = 'ARRIVAL_DETECTED' then
    perform app_private.step_order(p_order, 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', v_actor, 'recipient_scanned_qr');
  end if;
  v_s := app_private.used_proof_session(p_order, v_a.id, v_actor);
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method,
                                        evidence_kind, assignment_id, proof_session_id, arrival_detected_at, confirmation_channel)
    values (p_order, coalesce(v_name, 'Customer'), null, v_q.token_hash, v_actor, 'qr',
            'delivery', v_a.id, v_s, v_a.arrival_detected_at, 'qr');
  perform app_private.close_delivery(p_order, v_a, v_actor, 'qr', v_s);
  return jsonb_build_object('ok', true);
end $$;

-- function: customer_qr_open(uuid)
CREATE FUNCTION public.customer_qr_open(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_token text; v_exp timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.fulfilment <> 'delivery' or v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status = 'en_route' and arrival_detected_at is not null for update;
  if not found then raise exception 'invalid_transition' using errcode = '22023'; end if;
  update public.delivery_qr_codes set invalidated_at = now()
   where assignment_id = v_a.id and used_at is null and invalidated_at is null;
  v_token := upper(encode(extensions.gen_random_bytes(10), 'hex'));
  v_exp := now() + interval '10 minutes';
  insert into public.delivery_qr_codes (order_id, assignment_id, created_by, token_hash, expires_at)
    values (p_order, v_a.id, v_actor, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp);
  perform app_private.audit_write(v_actor, 'delivery_qr.customer_opened', 'order', p_order::text, '{}'::jsonb);
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: customer_request_refund(uuid, jsonb, text, text)
CREATE FUNCTION public.customer_request_refund(p_order uuid, p_items jsonb, p_reason text, p_key text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.status not in ('COMPLETED', 'DELIVERED', 'CANCELLED', 'DISPUTED', 'RETURN_REQUESTED', 'RETURN_IN_PROGRESS',
                        'RETURNED_TO_VENDOR', 'PARTIALLY_REFUNDED', 'REFUND_PENDING') then
    raise exception 'order_not_refundable' using errcode = '22023';
  end if;
  if app_private.order_received(p_order) <= 0 then raise exception 'order_not_refundable' using errcode = '22023'; end if;
  return app_private.create_refund(p_order, v_actor, 'customer', p_items, p_reason, p_key, null);
end $$;

-- function: customer_request_return(uuid, jsonb, text, text)
CREATE FUNCTION public.customer_request_return(p_order uuid, p_items jsonb, p_reason text, p_key text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.status not in ('COMPLETED', 'DELIVERED', 'DISPUTED', 'RETURN_REQUESTED', 'RETURN_IN_PROGRESS', 'RETURNED_TO_VENDOR',
                        'PARTIALLY_REFUNDED') then
    raise exception 'order_not_returnable' using errcode = '22023';
  end if;
  return app_private.create_return(p_order, v_actor, v_actor, p_items, p_reason, p_key, null, false);
end $$;

-- function: customer_stop_location(uuid)
CREATE FUNCTION public.customer_stop_location(p_order uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if p_order is null then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.customer_location_current where order_id = p_order and customer_id = v_actor;
end $$;

-- function: decide_rider_application(uuid, text, text)
CREATE FUNCTION public.decide_rider_application(p_application uuid, p_decision text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); v_app public.rider_applications%rowtype;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'invalid decision' using errcode = '22023'; end if;
  select * into v_app from public.rider_applications where id = p_application for update;
  if not found then raise exception 'unknown application' using errcode = 'P0002'; end if;
  if v_app.status <> 'pending' then raise exception 'already decided' using errcode = '23505'; end if;
  if v_app.applicant_id = v_actor then raise exception 'cannot decide your own application' using errcode = '42501'; end if;
  if p_decision = 'reject' then
    if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then
      raise exception 'a reason is required' using errcode = '22023';
    end if;
    update public.rider_applications set status = 'rejected', decided_by = v_actor, decided_at = now(),
      decision_reason = btrim(p_reason) where id = p_application;
    perform app_private.audit_write(v_actor, 'rider_application.rejected', 'rider_application', p_application::text, '{}'::jsonb);
    return;
  end if;
  insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by)
    values (v_app.applicant_id, v_app.full_name, v_app.contact_phone, v_actor);
  insert into public.role_assignments (user_id, role, granted_by) values (v_app.applicant_id, 'rider', v_actor)
    on conflict (user_id, role) where status = 'active' do nothing;
  update public.rider_applications set status = 'approved', decided_by = v_actor, decided_at = now(),
    decision_reason = nullif(btrim(coalesce(p_reason, '')), '') where id = p_application;
  perform app_private.audit_write(v_actor, 'rider_application.approved', 'rider_application', p_application::text, '{}'::jsonb);
end $$;

-- function: decide_vendor_application(uuid, text, text)
CREATE FUNCTION public.decide_vendor_application(p_application uuid, p_decision text, p_reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid := app_private.require_platform_admin();
  v_app public.vendor_applications%rowtype;
  v_slug text; v_base text; v_vendor uuid; v_try int := 0;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is not null and char_length(p_reason) > 500 then raise exception 'reason too long' using errcode = '22023'; end if;
  select * into v_app from public.vendor_applications where id = p_application for update;
  if not found then raise exception 'unknown application' using errcode = 'P0002'; end if;
  if v_app.status <> 'pending' then raise exception 'already decided' using errcode = '23505'; end if;
  if v_app.applicant_id = v_actor then raise exception 'cannot decide your own application' using errcode = '42501'; end if;

  if p_decision = 'reject' then
    if p_reason is null or char_length(btrim(p_reason)) < 5 then
      raise exception 'a reason is required' using errcode = '22023';
    end if;
    update public.vendor_applications
       set status = 'rejected', decided_by = v_actor, decided_at = now(), decision_reason = btrim(p_reason)
     where id = p_application;
    perform app_private.audit_write(v_actor, 'vendor_application.rejected', 'vendor_application', p_application::text,
      jsonb_build_object('reason', btrim(p_reason)));
    if v_app.vendor_id is not null then
      update public.role_assignments set status = 'revoked', revoked_at = now(), revoked_by = v_actor
       where user_id = v_app.applicant_id and role = 'vendor_owner' and status = 'active';
      begin
        delete from public.vendors where id = v_app.vendor_id;
      exception when others then
        update public.vendors set status = 'suspended' where id = v_app.vendor_id;
      end;
    end if;
    return null;
  end if;

  if v_app.vendor_id is not null then
    update public.vendors set status = 'approved' where id = v_app.vendor_id;
    update public.vendor_applications
       set status = 'approved', decided_by = v_actor, decided_at = now(), decision_reason = nullif(btrim(p_reason), '')
     where id = p_application;
    perform app_private.audit_write(v_actor, 'vendor_application.approved', 'vendor_application', p_application::text,
      jsonb_build_object('vendor_id', v_app.vendor_id));
    return v_app.vendor_id;
  end if;

  v_base := trim(both '-' from lower(regexp_replace(v_app.business_name, '[^a-zA-Z0-9]+', '-', 'g')));
  if v_base = '' then v_base := 'vendor'; end if;
  v_base := left(v_base, 50);
  loop
    v_slug := v_base || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 4);
    exit when not exists (select 1 from public.vendors where slug = v_slug);
    v_try := v_try + 1;
    if v_try > 10 then raise exception 'could not allocate slug'; end if;
  end loop;
  insert into public.vendors (name, slug, status, description, category_id, contact_phone, pickup_location_text, owner_id)
  values (v_app.business_name, v_slug, 'approved', v_app.description, v_app.category_id, v_app.contact_phone,
          v_app.pickup_location_text, v_app.applicant_id)
  returning id into v_vendor;
  update public.vendors set other_category = v_app.other_category where id = v_vendor;
  insert into public.vendor_categories (vendor_id, category_id)
    select v_vendor, x from unnest(array[v_app.category_id] || v_app.extra_category_ids) as x on conflict do nothing;
  insert into public.vendor_staff (vendor_id, user_id, staff_role) values (v_vendor, v_app.applicant_id, 'owner');
  insert into public.role_assignments (user_id, role, granted_by) values (v_app.applicant_id, 'vendor_owner', v_actor)
  on conflict (user_id, role) where status = 'active' do nothing;
  update public.vendor_applications
     set status = 'approved', decided_by = v_actor, decided_at = now(), decision_reason = nullif(btrim(p_reason), ''),
         vendor_id = v_vendor
   where id = p_application;
  perform app_private.audit_write(v_actor, 'vendor_application.approved', 'vendor_application', p_application::text,
    jsonb_build_object('vendor_id', v_vendor));
  return v_vendor;
end $$;

-- function: delivery_point_set_geo(uuid, double precision, double precision, integer, boolean)
CREATE FUNCTION public.delivery_point_set_geo(p_id uuid, p_lat double precision, p_lng double precision, p_radius integer, p_real boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or p_lat = 'NaN' or p_lng = 'NaN' then
    raise exception 'invalid_coordinates' using errcode = '22023';
  end if;
  if p_radius is null or p_radius not between 10 and 500 then
    raise exception 'invalid_radius' using errcode = '22023';
  end if;
  update public.approved_delivery_points
     set lat = p_lat, lng = p_lng, geofence_radius_m = p_radius, is_synthetic = not coalesce(p_real, false)
   where id = p_id;
  if not found then raise exception 'unknown delivery point' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'delivery_point.geo_set', 'delivery_point', p_id::text,
    jsonb_build_object('radius_m', p_radius, 'real_place', coalesce(p_real, false)));
end $$;

-- function: delivery_point_upsert(uuid, text, text, boolean, integer)
CREATE FUNCTION public.delivery_point_upsert(p_id uuid, p_label text, p_instructions text, p_active boolean, p_sort integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); v_id uuid;
begin
  if p_id is null then
    insert into public.approved_delivery_points (label, instructions, is_active, sort_order)
    values (btrim(p_label), nullif(btrim(p_instructions), ''), coalesce(p_active, true), coalesce(p_sort, 0)) returning id into v_id;
  else
    update public.approved_delivery_points set label = btrim(p_label), instructions = nullif(btrim(p_instructions), ''),
      is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, 0) where id = p_id returning id into v_id;
    if v_id is null then raise exception 'unknown delivery point' using errcode = 'P0002'; end if;
  end if;
  perform app_private.audit_write(v_actor, 'delivery_point.saved', 'delivery_point', v_id::text, '{}'::jsonb);
  return v_id;
end $$;

-- function: delivery_proof_begin(uuid)
CREATE FUNCTION public.delivery_proof_begin(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_token text; v_exp timestamptz; v_id uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if v_o.fulfilment <> 'delivery' or v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;
  if not found or v_a.status <> 'en_route' or v_a.arrival_detected_at is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if v_a.rider_id = v_actor then raise exception 'forbidden' using errcode = '42501'; end if; -- nobody confirms their own delivery
  update public.delivery_proof_sessions set invalidated_at = now()
   where assignment_id = v_a.id and used_at is null and invalidated_at is null;
  if v_o.status = 'ARRIVAL_DETECTED' then
    perform app_private.step_order(p_order, 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', v_actor, 'recipient_started_confirmation');
  end if;
  v_token := upper(encode(extensions.gen_random_bytes(6), 'hex'));
  v_exp := now() + make_interval(mins => app_private.setting_int('delivery_proof_ttl_minutes', 20)::int);
  insert into public.delivery_proof_sessions (order_id, assignment_id, created_by, token_hash, expires_at)
    values (p_order, v_a.id, v_actor, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp) returning id into v_id;
  perform app_private.audit_write(v_actor, 'delivery_proof.started', 'order', p_order::text, jsonb_build_object('session', v_id));
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: dispatch_claim(integer)
CREATE FUNCTION public.dispatch_claim(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50); v_out jsonb;
begin
  with cand as (
    select n.id from public.notifications n
     where n.created_at > now() - interval '3 days'
       and not exists (select 1 from public.notification_dispatch d where d.notification_id = n.id)
     order by n.created_at
     limit v_limit),
  fresh as (
    insert into public.notification_dispatch (notification_id)
      select id from cand
      on conflict (notification_id) do nothing
      returning notification_id, attempts, email_status, push_status),
  stuck as (
    update public.notification_dispatch d set attempts = d.attempts + 1, claimed_at = now()
     where d.notification_id in (
       select s.notification_id from public.notification_dispatch s
        where s.done_at is null and s.claimed_at < now() - interval '10 minutes' and s.attempts < 3
        order by s.claimed_at
        limit v_limit
        for update skip locked)
     returning d.notification_id, d.attempts, d.email_status, d.push_status),
  picked as (
    select * from fresh
    union all
    select * from stuck)
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', n.id, 'user_id', n.user_id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'link', n.link,
           'attempts', p.attempts, 'email_status', p.email_status, 'push_status', p.push_status
         ) order by n.created_at), '[]'::jsonb)
    into v_out
    from picked p
    join public.notifications n on n.id = p.notification_id;
  return v_out;
end $$;

-- function: expire_unpaid_orders()
CREATE FUNCTION public.expire_unpaid_orders() RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare r record; v_n int := 0;
begin
  for r in select id from public.orders where status = 'PENDING_PAYMENT' and expires_at <= now() order by expires_at limit 500 loop
    if app_private.cancel_order_and_release(r.id, null, 'expired') then v_n := v_n + 1; end if;
  end loop;
  if v_n > 0 then
    perform app_private.audit_write(null, 'order.expired_batch', 'order', null, jsonb_build_object('count', v_n));
  end if;
  return v_n;
end $$;

-- function: get_case(uuid)
CREATE FUNCTION public.get_case(p_case uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_party text; c public.support_cases%rowtype; o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  v_party := app_private.case_party(p_case);
  if v_party is null then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into c from public.support_cases where id = p_case;
  select * into o from public.orders where id = c.order_id;
  return jsonb_build_object(
    'id', c.id, 'case_no', c.case_no, 'viewer', v_party, 'order_id', o.id, 'order_number', o.order_number,
    'case_type', c.case_type, 'status', c.status, 'created_at', c.created_at,
    'description', case when v_party in ('customer', 'support') then c.description end,
    'decision', c.decision, 'decision_reason', case when c.status in ('decided', 'closed') then c.decision_reason end,
    'statements', (select coalesce(jsonb_agg(jsonb_build_object('party', s.party, 'body', s.body, 'visibility', s.visibility, 'at', s.created_at) order by s.id), '[]'::jsonb)
                     from public.case_statements s where s.case_id = c.id
                      and (v_party = 'support' or s.party = v_party or (s.party = 'support' and s.visibility = 'parties'))),
    'timeline', (select coalesce(jsonb_agg(jsonb_build_object('action', e.action, 'to', e.to_status, 'at', e.created_at) order by e.id), '[]'::jsonb)
                   from public.case_events e where e.case_id = c.id and e.action <> 'statement_added'),
    'order_progress', (select coalesce(jsonb_agg(jsonb_build_object('status', h.to_status, 'at', h.created_at) order by h.id), '[]'::jsonb)
                         from public.order_status_history h where h.order_id = c.order_id));
end $$;

-- function: get_notification_preferences()
CREATE FUNCTION public.get_notification_preferences() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_row public.notification_preferences;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_row from public.notification_preferences where user_id = v_actor;
  return jsonb_build_object('email_enabled', coalesce(v_row.email_enabled, false), 'saved', v_row.user_id is not null);
end $$;

-- function: get_order_tracking(uuid)
CREATE FUNCTION public.get_order_tracking(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_customer uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select customer_id into v_customer from public.orders where id = p_order;
  if v_customer is distinct from v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  return app_private.tracking_payload(p_order);
end $$;

-- function: get_pickup_code(uuid)
CREATE FUNCTION public.get_pickup_code(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_c public.pickup_codes%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_c from public.pickup_codes where order_id = p_order;
  if not found or v_c.used_at is not null or v_c.expires_at <= now() or v_o.status <> 'PICKUP_AWAITING_HANDOVER' then
    return jsonb_build_object('available', false);
  end if;
  -- The server turns (order, nonce) into the code with its secret; the database never sees the code itself.
  return jsonb_build_object('available', true, 'nonce', v_c.nonce, 'registered', v_c.code_hash is not null,
                            'expires_at', v_c.expires_at);
end $$;

-- function: get_product(uuid)
CREATE FUNCTION public.get_product(p_product uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_slug text; v_menu jsonb; v_p jsonb;
begin
  select v.slug into v_slug from public.products p join public.vendors v on v.id = p.vendor_id
   where p.id = p_product and p.status = 'active' and v.status = 'approved';
  if v_slug is null then return null; end if;
  v_menu := public.get_vendor_menu(v_slug);
  select e into v_p from jsonb_array_elements(v_menu->'products') e where (e->>'id')::uuid = p_product;
  return jsonb_build_object('vendor', v_menu->'vendor', 'product', v_p);
end $$;

-- function: get_vendor_menu(text)
CREATE FUNCTION public.get_vendor_menu(p_slug text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.vendors%rowtype; v_cat text; v_hours jsonb; v_products jsonb;
begin
  select * into v from public.vendors where slug = p_slug and status = 'approved';
  if not found then return null; end if;
  select c.name into v_cat from public.categories c where c.id = v.category_id;
  select coalesce(jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI'))
                  order by h.weekday, h.opens), '[]'::jsonb) into v_hours from public.store_hours h where h.vendor_id = v.id;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'description', p.description, 'section', p.section, 'price_kobo', p.price_kobo,
      'available', p.is_available and (p.stock_quantity is null or p.stock_quantity > 0),
      'options', (select coalesce(jsonb_agg(jsonb_build_object(
          'id', g.id, 'name', g.name, 'min', g.min_select, 'max', g.max_select,
          'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name,
                        'price_delta_kobo', o.price_delta_kobo, 'available', o.is_available) order by o.sort_order, o.name), '[]'::jsonb)
                      from public.product_options o where o.group_id = g.id)) order by g.sort_order), '[]'::jsonb)
                      from public.product_option_groups g where g.product_id = p.id)
    ) order by p.section nulls last, p.sort_order, p.name), '[]'::jsonb) into v_products
  from public.products p where p.vendor_id = v.id and p.status = 'active';
  return jsonb_build_object(
    'vendor', jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'description', v.description,
       'category', v_cat, 'open_now', app_private.vendor_is_open(v.id), 'temporarily_closed', v.temporarily_closed,
       'prep_minutes', v.prep_minutes, 'pickup_location_text', v.pickup_location_text),
    'hours', v_hours, 'products', v_products);
end $$;

-- function: get_vendor_reviews(text, integer, integer)
CREATE FUNCTION public.get_vendor_reviews(p_slug text, p_limit integer DEFAULT 10, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v public.vendors%rowtype; v_limit int := least(greatest(coalesce(p_limit, 10), 1), 50); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 5000);
begin
  select * into v from public.vendors where slug = p_slug and status = 'approved';
  if not found then return null; end if;
  return jsonb_build_object(
    'count', (select count(*) from public.reviews where vendor_id = v.id and status = 'published'),
    'average_tenths', (select case when count(*) = 0 then null else round(sum(rating) * 10.0 / count(*))::int end from public.reviews where vendor_id = v.id and status = 'published'),
    'reviews', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'rating', x.rating, 'comment', x.comment, 'created_at', x.created_at) order by x.created_at desc), '[]'::jsonb)
                from (select * from public.reviews r where r.vendor_id = v.id and r.status = 'published' order by r.created_at desc limit v_limit offset v_offset) x));
end $$;

-- function: grant_role(uuid, public.app_role)
CREATE FUNCTION public.grant_role(p_user uuid, p_role public.app_role) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('platform_admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user = v_actor then raise exception 'cannot change your own roles' using errcode = '42501'; end if;
  perform app_private.require_fresh_code();
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'unknown user' using errcode = 'P0002';
  end if;
  insert into public.role_assignments (user_id, role, granted_by) values (p_user, p_role, v_actor)
  on conflict (user_id, role) where status = 'active' do nothing;
  perform app_private.audit_write(v_actor, 'role.granted', 'user', p_user::text,
    jsonb_build_object('role', p_role));
end $$;

-- function: job_health_check()
CREATE FUNCTION public.job_health_check() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$ select jsonb_build_object('ok', jsonb_array_length(p) = 0, 'problems', p) from (select app_private.job_problems() p) x $$;

-- function: list_categories()
CREATE FUNCTION public.list_categories() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name) order by c.sort_order, c.name), '[]'::jsonb)
  from public.categories c where c.is_active
$$;

-- function: list_delivery_offers()
CREATE FUNCTION public.list_delivery_offers() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider();
begin
  if not exists (select 1 from public.rider_shifts where rider_id = v_actor and ended_at is null) then
    raise exception 'not_active' using errcode = '22023';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('order_id', o.id, 'order_number', o.order_number,
            'vendor_name', o.vendor_name, 'pickup', o.pickup_location_snapshot, 'deliver_to', o.delivery_point_label,
            'offered_at', o.updated_at) order by o.updated_at), '[]'::jsonb)
          from (select * from public.orders where fulfilment = 'delivery' and status = 'AWAITING_RIDER'
                 and not exists (select 1 from public.delivery_assignments d where d.order_id = orders.id
                                  and d.status in ('accepted', 'picked_up', 'en_route'))
                 and exists (select 1 from public.vendor_riders vr where vr.rider_user_id = v_actor and vr.revoked_at is null and vr.claimed_at is not null
                              and vr.vendor_id = orders.vendor_id)
                 and (orders.assigned_rider_id is null or orders.assigned_rider_id = v_actor)
                 order by updated_at limit 20) o);
end $$;

-- function: list_delivery_points()
CREATE FUNCTION public.list_delivery_points() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'label', d.label, 'instructions', d.instructions)
                                    order by d.sort_order, d.label), '[]'::jsonb)
          from public.approved_delivery_points d where d.is_active);
end $$;

-- function: list_my_cases()
CREATE FUNCTION public.list_my_cases() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'case_no', c.case_no, 'order_number', o.order_number, 'case_type', c.case_type,
            'status', c.status, 'created_at', c.created_at, 'role', app_private.case_party(c.id)) order by c.created_at desc), '[]'::jsonb)
          from public.support_cases c join public.orders o on o.id = c.order_id
         where app_private.case_party(c.id) is not null and not app_private.has_any_role(array['support_agent', 'platform_admin']::public.app_role[]));
end $$;

-- function: list_my_notifications(integer, integer, boolean)
CREATE FUNCTION public.list_my_notifications(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_unread_only boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 5000);
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.notifications n where n.user_id = v_actor and n.read_at is null),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'title', x.title, 'body', x.body, 'link', x.link,
                'read', x.read_at is not null, 'created_at', x.created_at) order by x.created_at desc), '[]'::jsonb)
              from (select * from public.notifications n where n.user_id = v_actor and (not coalesce(p_unread_only, false) or n.read_at is null)
                     order by n.created_at desc limit v_limit offset v_offset) x));
end $$;

-- function: list_reconciliation_flags(boolean)
CREATE FUNCTION public.list_reconciliation_flags(p_include_resolved boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_finance();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'order_id', f.order_id, 'order_number', o.order_number,
            'reason', f.reason, 'details', f.details, 'created_at', f.created_at, 'resolved_at', f.resolved_at,
            'resolution_note', f.resolution_note) order by f.created_at desc), '[]'::jsonb)
          from (select * from public.reconciliation_flags where p_include_resolved or resolved_at is null order by created_at desc limit 200) f
          left join public.orders o on o.id = f.order_id);
end $$;

-- function: list_returns(uuid, integer, integer)
CREATE FUNCTION public.list_returns(p_order uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_staff boolean;
        v_limit int := least(greatest(coalesce(p_limit, 50), 1), 100); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 10000);
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  v_staff := app_private.has_any_role(array['support_agent', 'platform_admin']::public.app_role[]);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'order_id', x.order_id, 'order_number', x.order_number, 'status', x.status, 'reason', x.reason,
            'decision_reason', x.decision_reason, 'vendor_condition', x.vendor_condition, 'created_at', x.created_at,
            'return_rule', app_private.return_rule_for_order(x.order_id),
            'items', (select coalesce(jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', ri.quantity)), '[]'::jsonb)
                        from public.return_request_items ri join public.order_items oi on oi.id = ri.order_item_id where ri.return_id = x.id)) order by x.created_at desc), '[]'::jsonb)
          from (select r.*, o.order_number from public.return_requests r join public.orders o on o.id = r.order_id
                 where (p_order is null or r.order_id = p_order)
                   and (r.customer_id = v_actor or v_staff or app_private.is_vendor_member(o.vendor_id))
                 order by r.created_at desc limit v_limit offset v_offset) x);
end $$;

-- function: list_rider_issues()
CREATE FUNCTION public.list_rider_issues() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_ops();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'order_id', x.order_id, 'order_status', x.order_status, 'order_number', x.order_number,
            'reason', x.reason, 'note', x.note, 'created_at', x.created_at, 'assignment_id', x.assignment_id, 'assignment_status', x.assignment_status)
            order by x.created_at), '[]'::jsonb)
          from (select i.id, i.order_id, o.status as order_status, o.order_number, i.reason, i.note, i.created_at, i.assignment_id, d.status as assignment_status
                  from public.rider_issues i join public.orders o on o.id = i.order_id
                  left join public.delivery_assignments d on d.id = i.assignment_id
                 where i.status = 'open' order by i.created_at limit 100) x);
end $$;

-- function: mock_pay_order(uuid)
CREATE FUNCTION public.mock_pay_order(p_order uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = 'mock_payments_enabled'), false) is not true then
    raise exception 'mock_payments_disabled' using errcode = '42501';
  end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.status = 'PAID' then return; end if; -- idempotent
  if v_o.status <> 'PENDING_PAYMENT' or v_o.expires_at <= now() then raise exception 'order_not_payable' using errcode = '22023'; end if;
  insert into public.payment_attempts (order_id, provider, amount_kobo, status, idempotency_key)
    values (p_order, 'mock', v_o.total_kobo, 'succeeded', 'mock-' || p_order::text);
  update public.orders set status = 'PAID' where id = p_order;
  insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
    values (p_order, 'PENDING_PAYMENT', 'PAID', v_actor, 'mock_payment');
  perform app_private.audit_write(v_actor, 'order.mock_paid', 'order', p_order::text, jsonb_build_object('total_kobo', v_o.total_kobo));
end $$;

-- function: moderate_review_report(uuid, text, text)
CREATE FUNCTION public.moderate_review_report(p_report uuid, p_action text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
        rr public.review_reports%rowtype; rv public.reviews%rowtype;
begin
  if p_action not in ('hide', 'dismiss') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 10 or char_length(p_reason) > 500 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into rr from public.review_reports where id = p_report for update;
  if not found then raise exception 'unknown report' using errcode = 'P0002'; end if;
  if rr.status <> 'open' then raise exception 'report_already_resolved' using errcode = '23505'; end if;
  select * into rv from public.reviews where id = rr.review_id for update;
  if rv.customer_id = v_actor or rr.reporter_id = v_actor then raise exception 'cannot moderate your own review or report' using errcode = '42501'; end if;
  if p_action = 'hide' then
    update public.reviews set status = 'hidden', hidden_reason = btrim(p_reason), hidden_by = v_actor, hidden_at = now() where id = rv.id and status = 'published';
    update public.review_reports set status = 'upheld', resolved_by = v_actor, resolved_at = now(), resolution_reason = btrim(p_reason)
     where review_id = rv.id and status = 'open';
  else
    update public.review_reports set status = 'dismissed', resolved_by = v_actor, resolved_at = now(), resolution_reason = btrim(p_reason) where id = p_report;
  end if;
  perform app_private.audit_write(v_actor, case p_action when 'hide' then 'review.hidden' else 'review.report_dismissed' end, 'review', rv.id::text,
                                  jsonb_build_object('report', p_report, 'reason', left(btrim(p_reason), 200)));
end $$;

-- function: my_assignments()
CREATE FUNCTION public.my_assignments() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'assignment_id', d.id, 'order_id', o.id, 'order_number', o.order_number, 'vendor_name', o.vendor_name,
            'pickup', o.pickup_location_snapshot, 'deliver_to', o.delivery_point_label, 'status', d.status,
            'order_status', o.status, 'slot', d.slot, 'sequence', d.seq, 'arrival_detected_at', d.arrival_detected_at,
            'dest_lat', d.dest_lat, 'dest_lng', d.dest_lng, 'dest_synthetic', true) order by d.seq), '[]'::jsonb)
          from (select a.*, row_number() over (order by a.accepted_at) as seq from public.delivery_assignments a
                 where a.rider_id = v_actor and a.status in ('accepted', 'picked_up', 'en_route')) d
          join public.orders o on o.id = d.order_id);
end $$;

-- function: my_data_requests()
CREATE FUNCTION public.my_data_requests() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'status', r.status, 'response_note', r.response_note,
            'created_at', r.created_at, 'handled_at', r.handled_at) order by r.created_at desc), '[]'::jsonb)
            from (select * from public.data_requests where user_id = v_user order by created_at desc limit 50) r);
end $$;

-- function: my_notification_delivery_summary()
CREATE FUNCTION public.my_notification_delivery_summary() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_user uuid := (select auth.uid());
begin
  if v_user is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
      'queued', count(*) filter (where o.status in ('pending', 'processing')),
      'delivered_to_test_sink', count(*) filter (where o.status = 'sent'),
      'failed', count(*) filter (where o.status = 'dead'),
      'not_requested', count(*) filter (where o.status = 'suppressed'))
    from public.notification_outbox o join public.notifications n on n.id = o.notification_id
   where n.user_id = v_user and n.created_at > now() - interval '30 days');
end $$;

-- function: my_order_item_balances(uuid)
CREATE FUNCTION public.my_order_item_balances(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.product_name, 'bought', i.quantity,
      'unit_price_kobo', i.unit_price_kobo,
      'refund_left', i.quantity - coalesce((select sum(ri.quantity) from public.refund_items ri join public.refunds r on r.id = ri.refund_id
          where ri.order_item_id = i.id and r.status in ('requested', 'under_review', 'approved', 'processing', 'succeeded', 'reconciliation_required')), 0),
      'return_left', i.quantity - coalesce((select sum(qi.quantity) from public.return_request_items qi join public.return_requests q on q.id = qi.return_id
          where qi.order_item_id = i.id and q.status <> 'rejected'), 0)) order by i.product_name), '[]'::jsonb)
    from public.order_items i where i.order_id = p_order);
end $$;

-- function: my_order_refunds(uuid)
CREATE FUNCTION public.my_order_refunds(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'refundable_kobo', greatest(0, app_private.order_received(p_order) - app_private.refund_active_total(p_order)),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount_kobo', r.amount_kobo, 'status', r.status, 'reason', r.reason,
                  'decision_reason', r.decision_reason, 'provider_mode', r.provider_mode, 'created_at', r.created_at) order by r.created_at desc), '[]'::jsonb)
                from public.refunds r where r.order_id = p_order));
end $$;

-- function: my_order_review(uuid)
CREATE FUNCTION public.my_order_review(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); o public.orders%rowtype; r public.reviews%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order;
  if not found or o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into r from public.reviews where order_id = p_order;
  if found then
    return jsonb_build_object('can_review', false, 'reason', 'already_reviewed', 'review', jsonb_build_object('rating', r.rating, 'comment', r.comment, 'status', r.status));
  end if;
  if app_private.is_vendor_member(o.vendor_id) then return jsonb_build_object('can_review', false, 'reason', 'own_shop'); end if;
  if o.status not in ('COMPLETED', 'PARTIALLY_REFUNDED') then return jsonb_build_object('can_review', false, 'reason', 'not_finished'); end if;
  return jsonb_build_object('can_review', true);
end $$;

-- function: my_rider()
CREATE FUNCTION public.my_rider() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider(); v_ver text; v_shift public.rider_shifts%rowtype;
begin
  select (s.value #>> '{}') into v_ver from public.platform_settings s where s.key = 'rider_terms_current_version';
  select * into v_shift from public.rider_shifts where rider_id = v_actor and ended_at is null;
  return jsonb_build_object(
    'full_name', (select full_name from public.rider_profiles where user_id = v_actor),
    'terms_version', v_ver,
    'terms_title', (select title from public.rider_terms_versions where version = v_ver),
    'terms_body', (select body from public.rider_terms_versions where version = v_ver),
    'terms_is_placeholder', coalesce((select is_placeholder from public.rider_terms_versions where version = v_ver), true),
    'terms_approved', exists (select 1 from public.rider_terms_versions where version = v_ver and not is_placeholder),
    'terms_acknowledged', exists (select 1 from public.rider_terms_acknowledgements a where a.user_id = v_actor and a.version = v_ver),
    'active', v_shift.id is not null,
    'shift_started_at', v_shift.started_at,
    'active_deliveries', (select count(*) from public.delivery_assignments d where d.rider_id = v_actor
                           and d.status in ('accepted', 'picked_up', 'en_route')));
end $$;

-- function: my_rider_bank_details()
CREATE FUNCTION public.my_rider_bank_details() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); b public.rider_bank_accounts%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('rider') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into b from public.rider_bank_accounts where rider_id = v_actor;
  if not found then return jsonb_build_object('set', false); end if;
  return jsonb_build_object('set', true, 'bank_name', b.bank_name, 'account_name', b.account_name,
                            'account_masked', app_private.mask_last4(b.account_last4),
                            'encrypted', b.account_cipher is not null, 'updated_at', b.updated_at, 'ready_at', case when b.ready_at > now() then b.ready_at end);
end $$;

-- function: my_rider_link()
CREATE FUNCTION public.my_rider_link() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return (select jsonb_build_object('vendor_id', v.id, 'vendor_name', v.name) from public.vendor_riders r join public.vendors v on v.id = r.vendor_id
           where r.rider_user_id = v_actor and r.claimed_at is not null and r.revoked_at is null);
end $$;

-- function: my_vendor()
CREATE FUNCTION public.my_vendor() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'status', v.status, 'staff_role', vs.staff_role,
                            'category_slug', (select c.slug from public.categories c where c.id = v.category_id),
                            'category_slugs', (select coalesce(jsonb_agg(c.slug order by c.sort_order, c.name), '[]'::jsonb)
                                                 from public.vendor_categories vc join public.categories c on c.id = vc.category_id where vc.vendor_id = v.id),
                            'category_ids', (select coalesce(jsonb_agg(vc.category_id), '[]'::jsonb) from public.vendor_categories vc where vc.vendor_id = v.id),
                            'other_category', v.other_category)
  from public.vendor_staff vs join public.vendors v on v.id = vs.vendor_id
  where vs.user_id = (select auth.uid())
  order by vs.created_at limit 1
$$;

-- function: my_vendor_bank(uuid)
CREATE FUNCTION public.my_vendor_bank(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); b public.vendor_bank_accounts%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.vendor_staff where vendor_id = p_vendor and user_id = v_actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into b from public.vendor_bank_accounts where vendor_id = p_vendor;
  if not found then return jsonb_build_object('set', false); end if;
  -- the people who help in a shop see that there is an account, not whose it is
  if not exists (select 1 from public.vendor_staff where vendor_id = p_vendor and user_id = v_actor and staff_role = 'owner') then
    return jsonb_build_object('set', true);
  end if;
  return jsonb_build_object('set', true, 'bank_name', b.bank_name, 'account_name', b.account_name,
    'account_masked', repeat('*', 6) || b.account_last4, 'verified_at', b.verified_at, 'ready_at', case when b.ready_at > now() then b.ready_at end);
end $$;

-- function: notification_mark_read(uuid)
CREATE FUNCTION public.notification_mark_read(p_id uuid DEFAULT NULL::uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_n int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  update public.notifications set read_at = now() where user_id = v_actor and read_at is null and (p_id is null or id = p_id);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- function: notification_outbox_claim(integer)
CREATE FUNCTION public.notification_outbox_claim(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_limit int := least(greatest(coalesce(p_limit, 20), 1), 50); v_out jsonb;
begin
  -- work that has been "processing" far too long and already used its attempts is dead, not retried forever
  update public.notification_outbox set status = 'dead', locked_at = null, last_error = 'stuck while processing'
   where status = 'processing' and locked_at < now() - interval '5 minutes' and attempts >= 5;
  with c as (
    select id from public.notification_outbox
     where (status = 'pending' and next_attempt_at <= now()) or (status = 'processing' and locked_at < now() - interval '5 minutes')
     order by next_attempt_at, created_at limit v_limit for update skip locked),
  u as (
    update public.notification_outbox o set status = 'processing', locked_at = now(), attempts = o.attempts + 1
      from c where o.id = c.id returning o.id, o.channel, o.attempts, o.notification_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'channel', u.channel, 'attempts', u.attempts, 'title', n.title, 'body', n.body, 'link', n.link)), '[]'::jsonb)
    into v_out from u join public.notifications n on n.id = u.notification_id;
  return v_out;
end $$;

-- function: notification_outbox_complete(uuid, boolean, text)
CREATE FUNCTION public.notification_outbox_complete(p_id uuid, p_ok boolean, p_error text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare o public.notification_outbox%rowtype;
begin
  select * into o from public.notification_outbox where id = p_id for update;
  if not found then raise exception 'unknown outbox item' using errcode = 'P0002'; end if;
  if o.status <> 'processing' then return o.status; end if; -- repeated report: harmless
  if p_ok then
    insert into public.notification_deliveries (outbox_id, channel) values (o.id, o.channel) on conflict (outbox_id) do nothing;
    update public.notification_outbox set status = 'sent', sent_at = now(), locked_at = null, last_error = null where id = p_id;
    return 'sent';
  end if;
  if o.attempts >= 5 then
    update public.notification_outbox set status = 'dead', locked_at = null, last_error = left(coalesce(p_error, 'failed'), 300) where id = p_id;
    return 'dead';
  end if;
  update public.notification_outbox set status = 'pending', locked_at = null, last_error = left(coalesce(p_error, 'failed'), 300),
         next_attempt_at = now() + make_interval(mins => power(2, o.attempts)::int) where id = p_id;
  return 'pending';
end $$;

-- function: open_support_case(uuid, text, text, text)
CREATE FUNCTION public.open_support_case(p_order uuid, p_type text, p_description text, p_key text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_ex public.support_cases%rowtype; v_id uuid; v_no text; v_prior text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if p_key is not null then
    select * into v_ex from public.support_cases where reporter_id = v_actor and idempotency_key = p_key;
    if found then return jsonb_build_object('id', v_ex.id, 'case_no', v_ex.case_no, 'replayed', true); end if;
  end if;
  if v_o.status in ('PENDING_PAYMENT') then raise exception 'order_not_refundable' using errcode = '22023'; end if;
  if p_type not in ('missing_item', 'wrong_item', 'damaged', 'not_received', 'quality', 'delivery_problem', 'other') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  if p_description is null or char_length(btrim(p_description)) < 10 or char_length(p_description) > 1000 then
    raise exception 'description_required' using errcode = '22023';
  end if;
  if (select count(*) from public.support_cases c where c.reporter_id = v_actor and c.created_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many_cases' using errcode = '22023';
  end if;
  v_prior := v_o.status;
  begin
    insert into public.support_cases (order_id, reporter_id, case_type, description, prior_order_status, idempotency_key)
      values (p_order, v_actor, p_type, btrim(p_description), v_prior, p_key) returning id, case_no into v_id, v_no;
  exception when unique_violation then
    raise exception 'case_already_open' using errcode = '23505';
  end;
  perform app_private.try_step_order(p_order, array['COMPLETED', 'DELIVERED'], 'DISPUTED', v_actor, 'case_opened:' || v_no);
  perform app_private.case_log(v_id, v_actor, 'opened', null, 'open', p_type);
  perform app_private.audit_write(v_actor, 'case.opened', 'order', p_order::text, jsonb_build_object('case', v_id, 'type', p_type));
  return jsonb_build_object('id', v_id, 'case_no', v_no, 'replayed', false);
end $$;

-- function: ops_handle_delivery_exception(uuid, text)
CREATE FUNCTION public.ops_handle_delivery_exception(p_order uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_ops(); o public.orders%rowtype; a public.delivery_assignments%rowtype; v_id uuid; v_no text;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 10 or char_length(p_reason) > 500 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform app_private.lock_order_row(p_order);
  select * into o from public.orders where id = p_order;
  if not found then raise exception 'unknown order' using errcode = 'P0002'; end if;
  if o.fulfilment <> 'delivery' or o.status not in ('PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into a from public.delivery_assignments where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;
  if found then
    update public.delivery_assignments set status = 'released', released_at = now(), release_reason = left('ops exception: ' || btrim(p_reason), 100) where id = a.id;
    update public.delivery_proof_sessions set invalidated_at = now() where assignment_id = a.id and used_at is null and invalidated_at is null;
    update public.assignment_tokens set invalidated_at = now() where assignment_id = a.id and used_at is null and invalidated_at is null;
    if not exists (select 1 from public.delivery_assignments d where d.rider_id = a.rider_id and d.status in ('accepted', 'picked_up', 'en_route')) then
      delete from public.rider_location_current where rider_id = a.rider_id;
    end if;
  end if;
  perform app_private.step_order(p_order, o.status, 'DISPUTED', v_actor, 'ops_delivery_exception');
  begin
    insert into public.support_cases (order_id, reporter_id, case_type, description, prior_order_status, opened_by_staff, status, assigned_to)
      values (p_order, o.customer_id, 'delivery_problem', 'Opened by support: ' || btrim(p_reason), o.status, v_actor, 'under_review', v_actor)
      returning id, case_no into v_id, v_no;
  exception when unique_violation then
    select id, case_no into v_id, v_no from public.support_cases where order_id = p_order and case_type = 'delivery_problem' and status in ('open', 'under_review');
  end;
  perform app_private.case_log(v_id, v_actor, 'opened_by_support', null, 'under_review', btrim(p_reason));
  perform app_private.audit_write(v_actor, 'delivery.exception_handled', 'order', p_order::text, jsonb_build_object('case', v_id, 'assignment', a.id));
  return jsonb_build_object('case_id', v_id, 'case_no', v_no);
end $$;

-- function: ops_release_assignment(uuid, text)
CREATE FUNCTION public.ops_release_assignment(p_assignment uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_ops();
begin
  if p_reason is null or char_length(btrim(p_reason)) < 5 then raise exception 'reason_required' using errcode = '22023'; end if;
  perform app_private.release_assignment(p_assignment, 'ops: ' || btrim(p_reason), v_actor);
  perform app_private.audit_write(v_actor, 'assignment.released_by_ops', 'assignment', p_assignment::text, jsonb_build_object('reason', btrim(p_reason)));
end $$;

-- function: order_payment_view(uuid)
CREATE FUNCTION public.order_payment_view(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then return null; end if;
  if v_o.customer_id <> v_actor
     and not exists (select 1 from public.vendor_staff vs where vs.vendor_id = v_o.vendor_id and vs.user_id = v_actor)
     and not exists (select 1 from public.delivery_assignments d where d.order_id = p_order and d.rider_id = v_actor
                      and d.status in ('accepted', 'picked_up', 'en_route')) then
    return null;
  end if;
  return jsonb_build_object('pay_at_door', v_o.payment_timing = 'on_delivery',
    'paid', exists (select 1 from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded'),
    'paid_at', (select min(coalesce(t.succeeded_at, t.created_at)) from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded'),
    'amount_kobo', v_o.total_kobo, 'charge_kobo', app_private.paystack_charge(v_o.total_kobo),
    'can_pay_now', app_private.pay_at_door_window(v_o.status), 'checkout_id', v_o.checkout_id,
    'is_food', app_private.vendor_sells_food(v_o.vendor_id),
    'unpaid_siblings', (select count(*) from public.orders x where x.checkout_id = v_o.checkout_id and v_o.checkout_id is not null and x.customer_id = v_o.customer_id
                         and x.payment_timing = 'now' and x.status = 'PENDING_PAYMENT' and x.expires_at > now()));
end $$;

-- function: payment_apply_event(text, text, text, bigint, text, jsonb)
CREATE FUNCTION public.payment_apply_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_t public.payment_transactions%rowtype; v_o public.orders%rowtype; v_outcome text; v_other int;
        v_g public.payment_groups%rowtype; v_ga record;
begin
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then
    raise exception 'invalid event id' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('payevt:' || p_event_id, 0));
  if exists (select 1 from public.payment_events where provider_event_id = p_event_id) then return 'duplicate_event'; end if;

  select * into v_g from public.payment_groups where reference = p_reference for update;
  if found then
    if p_event_type = 'charge.success' then
      if v_g.status = 'succeeded' then
        v_outcome := 'already_succeeded';
      elsif p_amount is null or p_amount < v_g.amount_kobo or p_amount > v_g.amount_kobo + least(v_g.amount_kobo * 2 / 100 + 10000, 300000)
            or p_currency is distinct from v_g.currency then
        update public.payment_groups set status = 'mismatch' where id = v_g.id;
        insert into public.reconciliation_flags (order_id, reason, details)
          select go.order_id, 'amount_mismatch', jsonb_build_object('expected_kobo', v_g.amount_kobo, 'received_kobo', p_amount, 'currency', p_currency, 'group', v_g.reference)
            from public.payment_group_orders go where go.group_id = v_g.id;
        v_outcome := 'amount_mismatch';
      else
        update public.payment_groups set status = 'succeeded', succeeded_at = now() where id = v_g.id;
        v_outcome := 'already_succeeded';
        for v_ga in select go.order_id, go.amount_kobo from public.payment_group_orders go where go.group_id = v_g.id order by go.order_id loop
          insert into public.payment_transactions (order_id, reference, amount_kobo, status, succeeded_at, group_id)
            values (v_ga.order_id, v_g.reference, v_ga.amount_kobo, 'succeeded', now(), v_g.id) returning * into v_t;
          insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo)
            values (v_ga.order_id, v_t.id, 'payment_received', v_ga.amount_kobo);
          select * into v_o from public.orders where id = v_ga.order_id for update;
          if v_o.status = 'PENDING_PAYMENT' then
            update public.orders set status = 'PAID' where id = v_o.id;
            insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
              values (v_o.id, 'PENDING_PAYMENT', 'PAID', null, 'paystack_payment');
            v_outcome := 'paid';
          elsif v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED'
                and not exists (select 1 from public.payment_transactions t where t.order_id = v_o.id and t.status = 'succeeded' and t.id <> v_t.id) then
            v_outcome := 'paid';
          elsif v_o.status = 'CANCELLED' then
            insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
              values (v_o.id, v_t.id, 'late_payment', jsonb_build_object('amount_kobo', v_ga.amount_kobo, 'note', 'order was cancelled or expired; refund required'));
            if v_outcome <> 'paid' then v_outcome := 'late_payment'; end if;
          else
            insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
              values (v_o.id, v_t.id, 'duplicate_payment', jsonb_build_object('amount_kobo', v_ga.amount_kobo, 'note', 'the order was already paid'));
            if v_outcome <> 'paid' then v_outcome := 'duplicate_payment'; end if;
          end if;
        end loop;
      end if;
    elsif p_event_type = 'charge.failed' then
      if v_g.status = 'initialized' then
        update public.payment_groups set status = 'failed' where id = v_g.id;
        v_outcome := 'failed';
      else
        v_outcome := 'ignored_out_of_order';
      end if;
    else
      v_outcome := 'ignored_event_type';
    end if;
    insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome)
      values (p_event_id, left(coalesce(p_event_type, ''), 100), left(p_reference, 100), coalesce(p_payload, '{}'::jsonb), v_outcome);
    if v_outcome in ('paid', 'late_payment', 'amount_mismatch', 'duplicate_payment') then
      perform app_private.audit_write(null, 'payment.' || v_outcome, 'payment_group', v_g.id::text, jsonb_build_object('reference', v_g.reference));
    end if;
    return v_outcome;
  end if;

  select * into v_t from public.payment_transactions where reference = p_reference for update;
  if not found then
    v_outcome := 'unknown_reference';
    insert into public.reconciliation_flags (reason, details)
      values ('unknown_reference', jsonb_build_object('reference', left(coalesce(p_reference, ''), 100), 'event', p_event_type));
  elsif p_event_type = 'charge.success' then
    if v_t.status = 'succeeded' then
      v_outcome := 'already_succeeded';
    elsif p_amount is null or p_amount < v_t.amount_kobo or p_amount > v_t.amount_kobo + least(v_t.amount_kobo * 2 / 100 + 10000, 300000) or p_currency is distinct from v_t.currency then
      update public.payment_transactions set status = 'mismatch' where id = v_t.id;
      insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
        values (v_t.order_id, v_t.id, 'amount_mismatch',
                jsonb_build_object('expected_kobo', v_t.amount_kobo, 'received_kobo', p_amount, 'currency', p_currency));
      v_outcome := 'amount_mismatch';
    else
      update public.payment_transactions set status = 'succeeded', succeeded_at = now() where id = v_t.id;
      insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo)
        values (v_t.order_id, v_t.id, 'payment_received', v_t.amount_kobo);
      select * into v_o from public.orders where id = v_t.order_id for update;
      if v_o.status = 'PENDING_PAYMENT' then
        update public.orders set status = 'PAID' where id = v_o.id;
        insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason)
          values (v_o.id, 'PENDING_PAYMENT', 'PAID', null, 'paystack_payment');
        v_outcome := 'paid';
      elsif v_o.payment_timing = 'on_delivery' and v_o.status <> 'CANCELLED'
            and not exists (select 1 from public.payment_transactions t where t.order_id = v_o.id and t.status = 'succeeded' and t.id <> v_t.id) then
        -- paid at the door: the order was already accepted, so only the money is recorded (the hand-over can now finish)
        v_outcome := 'paid';
      elsif v_o.status = 'CANCELLED' then
        insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
          values (v_o.id, v_t.id, 'late_payment', jsonb_build_object('amount_kobo', v_t.amount_kobo, 'note', 'order was cancelled or expired; refund required'));
        v_outcome := 'late_payment';
      else
        select count(*) into v_other from public.payment_transactions where order_id = v_o.id and status = 'succeeded' and id <> v_t.id;
        insert into public.reconciliation_flags (order_id, transaction_id, reason, details)
          values (v_o.id, v_t.id, 'duplicate_payment', jsonb_build_object('amount_kobo', v_t.amount_kobo, 'other_successes', v_other));
        v_outcome := 'duplicate_payment';
      end if;
    end if;
  elsif p_event_type = 'charge.failed' then
    if v_t.status = 'initialized' then
      update public.payment_transactions set status = 'failed' where id = v_t.id;
      v_outcome := 'failed';
    else
      v_outcome := 'ignored_out_of_order';
    end if;
  else
    v_outcome := 'ignored_event_type';
  end if;

  insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome)
    values (p_event_id, left(coalesce(p_event_type, ''), 100), left(p_reference, 100), coalesce(p_payload, '{}'::jsonb), v_outcome);
  if v_outcome in ('paid', 'late_payment', 'amount_mismatch', 'duplicate_payment') then
    perform app_private.audit_write(null, 'payment.' || v_outcome, 'order', v_t.order_id::text, jsonb_build_object('reference', v_t.reference));
  end if;
  return v_outcome;
end $$;

-- function: payment_group_clear_split(text)
CREATE FUNCTION public.payment_group_clear_split(p_reference text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  update public.payment_group_orders set vendor_share_kobo = null
   where group_id = (select id from public.payment_groups where reference = p_reference and status = 'initialized')
$$;

-- function: payment_prepare(uuid)
CREATE FUNCTION public.payment_prepare(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order for update;
  if not found or v_o.customer_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.payment_timing = 'on_delivery' then
    if not app_private.pay_at_door_window(v_o.status)
       or exists (select 1 from public.payment_transactions t where t.order_id = p_order and t.status = 'succeeded') then
      raise exception 'order_not_payable' using errcode = '22023';
    end if;
  elsif v_o.status <> 'PENDING_PAYMENT' or v_o.expires_at <= now() then
    raise exception 'order_not_payable' using errcode = '22023';
  end if;
  return app_private.payment_group_for(v_actor, array[p_order]);
end $$;

-- function: payment_prepare_checkout(uuid)
CREATE FUNCTION public.payment_prepare_checkout(p_checkout uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_ids uuid[];
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select array_agg(o.id order by o.id) into v_ids from public.orders o
   where o.checkout_id = p_checkout and o.customer_id = v_actor and o.payment_timing = 'now'
     and o.status = 'PENDING_PAYMENT' and o.expires_at > now();
  if v_ids is null then raise exception 'order_not_payable' using errcode = '22023'; end if;
  perform 1 from public.orders where id = any (v_ids) order by id for update;
  return app_private.payment_group_for(v_actor, v_ids);
end $$;

-- function: payment_set_access_code(text, text)
CREATE FUNCTION public.payment_set_access_code(p_reference text, p_access_code text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.payment_groups set access_code = left(p_access_code, 200) where reference = p_reference and status = 'initialized';
  update public.payment_transactions set access_code = left(p_access_code, 200) where reference = p_reference and status = 'initialized';
end $$;

-- function: payout_set_subaccount(uuid, text)
CREATE FUNCTION public.payout_set_subaccount(p_vendor uuid, p_code text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ update public.vendor_bank_accounts set paystack_subaccount_code = p_code where vendor_id = p_vendor $$;

-- function: pickup_code_register(uuid, text)
CREATE FUNCTION public.pickup_code_register(p_order uuid, p_hash text) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
  with u as (
    update public.pickup_codes set code_hash = p_hash
     where order_id = p_order and code_hash is null and used_at is null and p_hash ~ '^[0-9a-f]{64}$'
    returning 1)
  select exists (select 1 from u)
$_$;

-- function: product_archive(uuid)
CREATE FUNCTION public.product_archive(p_product uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_vendor uuid; v_status text;
begin
  select vendor_id, status into v_vendor, v_status from public.products where id = p_product;
  if v_vendor is null then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  if v_status = 'hidden' then raise exception 'product_hidden' using errcode = '42501'; end if;
  update public.products set status = 'archived', is_available = false where id = p_product;
  perform app_private.audit_write((select auth.uid()), 'product.archived', 'product', p_product::text,
    jsonb_build_object('vendor_id', v_vendor));
end $$;

-- function: product_set_availability(uuid, boolean)
CREATE FUNCTION public.product_set_availability(p_product uuid, p_available boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_vendor uuid; v_status text;
begin
  select vendor_id, status into v_vendor, v_status from public.products where id = p_product;
  if v_vendor is null then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  if v_status = 'hidden' then raise exception 'product_hidden' using errcode = '42501'; end if;
  update public.products set is_available = coalesce(p_available, false) where id = p_product;
end $$;

-- function: product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb)
CREATE FUNCTION public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare g jsonb; o jsonb; v_id uuid := p_product; v_group uuid; v_gi int := 0; v_oi int; v_min int; v_max int;
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  p_options := coalesce(p_options, '[]'::jsonb);
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) > 10 then
    raise exception 'invalid options' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.products (vendor_id, name, description, section, price_kobo, is_available, stock_quantity)
    values (p_vendor, btrim(p_name), nullif(btrim(p_description), ''), nullif(btrim(p_section), ''), p_price,
            coalesce(p_available, true), p_stock)
    returning id into v_id;
  else
    update public.products set name = btrim(p_name), description = nullif(btrim(p_description), ''),
      section = nullif(btrim(p_section), ''), price_kobo = p_price, is_available = coalesce(p_available, true),
      stock_quantity = p_stock
     where id = v_id and vendor_id = p_vendor and status = 'active';
    if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
    delete from public.product_option_groups where product_id = v_id;
  end if;
  for g in select * from jsonb_array_elements(p_options) loop
    v_min := coalesce((g->>'min')::int, 0); v_max := coalesce((g->>'max')::int, 1);
    if jsonb_typeof(g->'options') <> 'array' or jsonb_array_length(g->'options') not between 1 and 20 then
      raise exception 'each option group needs 1-20 options' using errcode = '22023';
    end if;
    if v_min > v_max or v_max > jsonb_array_length(g->'options') then
      raise exception 'invalid option group limits' using errcode = '22023';
    end if;
    insert into public.product_option_groups (product_id, name, min_select, max_select, sort_order)
    values (v_id, btrim(g->>'name'), v_min, v_max, v_gi) returning id into v_group;
    v_oi := 0;
    for o in select * from jsonb_array_elements(g->'options') loop
      insert into public.product_options (group_id, name, price_delta_kobo, is_available, sort_order)
      values (v_group, btrim(o->>'name'), coalesce((o->>'price_delta_kobo')::bigint, 0),
              coalesce((o->>'available')::boolean, true), v_oi);
      v_oi := v_oi + 1;
    end loop;
    v_gi := v_gi + 1;
  end loop;
  perform app_private.audit_write((select auth.uid()), case when p_product is null then 'product.created' else 'product.updated' end,
    'product', v_id::text, jsonb_build_object('vendor_id', p_vendor));
  return v_id;
end $$;

-- function: purge_location_data()
CREATE FUNCTION public.purge_location_data() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_hours int := app_private.setting_int('location_history_retention_hours', 24)::int; v_h int; v_c int;
begin
  delete from public.rider_location_history where received_at < now() - make_interval(hours => v_hours);
  get diagnostics v_h = row_count;
  delete from public.rider_location_current c
   where c.received_at < now() - make_interval(hours => v_hours)
      or not exists (select 1 from public.rider_shifts s where s.id = c.shift_id and s.ended_at is null);
  get diagnostics v_c = row_count;
  if v_h + v_c > 0 then
    perform app_private.audit_write(null, 'location.purged', 'location', null, jsonb_build_object('history', v_h, 'current', v_c));
  end if;
  return jsonb_build_object('history_deleted', v_h, 'current_deleted', v_c);
end $$;

-- function: rate_limit_hit(text, integer, integer)
CREATE FUNCTION public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_count int;
begin
  if p_key is null or char_length(p_key) > 200 or p_window_seconds <= 0 or p_max <= 0 then
    raise exception 'invalid arguments' using errcode = '22023';
  end if;
  delete from app_private.rate_limit_events
   where key = p_key and occurred_at < now() - make_interval(secs => p_window_seconds);
  insert into app_private.rate_limit_events (key) values (p_key);
  select count(*) into v_count from app_private.rate_limit_events where key = p_key;
  return v_count <= p_max;
end $$;

-- function: record_job_run(text, boolean, jsonb)
CREATE FUNCTION public.record_job_run(p_job text, p_ok boolean, p_detail jsonb DEFAULT '{}'::jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ insert into public.job_runs (job, ok, detail) values (p_job, p_ok, coalesce(p_detail, '{}'::jsonb)) $$;

-- function: record_security_event(uuid, text, jsonb)
CREATE FUNCTION public.record_security_event(p_actor uuid, p_action text, p_details jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
begin
  if p_action !~ '^(auth|mfa)\.[a-z_]+$' then
    raise exception 'unsupported security event' using errcode = '22023';
  end if;
  perform app_private.audit_write(p_actor, p_action, 'security', null, p_details);
end $_$;

-- function: refund_auto_missing(integer)
CREATE FUNCTION public.refund_auto_missing(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(x.id), '[]'::jsonb) from (
    select o.id from public.orders o
     where o.status = 'CANCELLED'
       and exists (select 1 from public.order_status_history h where h.order_id = o.id and h.to_status = 'CANCELLED' and h.reason like 'vendor_rejected%')
       and app_private.order_received(o.id) - app_private.refund_active_total(o.id) > 0
       and not exists (select 1 from public.refunds r where r.order_id = o.id and r.source = 'auto')
     order by o.updated_at limit least(greatest(coalesce(p_limit, 20), 1), 50)) x
$$;

-- function: refund_auto_start(uuid, text)
CREATE FUNCTION public.refund_auto_start(p_order uuid, p_mode text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_r public.refunds%rowtype; v_actor uuid; v_balance bigint; v_txn uuid; v_ref text; v_found boolean;
begin
  if p_mode not in ('paystack_test', 'paystack_live') then raise exception 'invalid mode' using errcode = '22023'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.status <> 'CANCELLED' then raise exception 'order_not_declined' using errcode = '22023'; end if;
  select true, coalesce(actor_id, '00000000-0000-0000-0000-000000000000'::uuid) into v_found, v_actor from public.order_status_history
   where order_id = p_order and to_status = 'CANCELLED' and reason like 'vendor_rejected%' order by id desc limit 1;
  if v_found is not true then raise exception 'order_not_declined' using errcode = '22023'; end if;

  select * into v_r from public.refunds where order_id = p_order and source = 'auto' and status in ('processing', 'succeeded', 'reconciliation_required') order by created_at limit 1;
  if not found then
    v_balance := app_private.order_received(p_order) - app_private.refund_active_total(p_order);
    if v_balance <= 0 then return null; end if;
    select id, reference into v_txn, v_ref from public.payment_transactions where order_id = p_order and status = 'succeeded' order by created_at limit 1;
    if v_txn is null then return null; end if;
    insert into public.refunds (order_id, transaction_id, amount_kobo, reason, requested_by, source, status, decided_at, decision_reason, provider_mode, executed_at)
      values (p_order, v_txn, v_balance, 'The shop declined the order', v_actor, 'auto', 'requested', null, null, 'none', null)
      returning * into v_r;
    update public.refunds set status = 'approved', decided_at = now(), decision_reason = 'Automatic: the shop declined the order' where id = v_r.id;
    update public.refunds set status = 'processing', provider_mode = p_mode, executed_at = now() where id = v_r.id returning * into v_r;
    perform app_private.refund_log(v_r.id, null, 'auto_started', 'requested', 'processing', 'shop declined the order');
    perform app_private.audit_write(null, 'refund.auto_started', 'order', p_order::text, jsonb_build_object('refund', v_r.id, 'amount_kobo', v_r.amount_kobo));
  end if;
  select reference into v_ref from public.payment_transactions where id = v_r.transaction_id;
  return jsonb_build_object('id', v_r.id, 'status', v_r.status, 'amount_kobo', v_r.amount_kobo, 'reference', v_ref,
                            'provider_ref', v_r.provider_refund_ref, 'mode', v_r.provider_mode);
end $$;

-- function: refund_auto_unfinished(integer)
CREATE FUNCTION public.refund_auto_unfinished(p_limit integer DEFAULT 20) RETURNS jsonb
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'order_id', x.order_id, 'amount_kobo', x.amount_kobo,
           'reference', x.reference, 'provider_ref', x.provider_refund_ref, 'mode', x.provider_mode) order by x.created_at), '[]'::jsonb)
  from (select r.id, r.order_id, r.amount_kobo, r.created_at, r.provider_refund_ref, r.provider_mode, t.reference
          from public.refunds r join public.payment_transactions t on t.id = r.transaction_id
         where r.source = 'auto' and r.status in ('processing', 'reconciliation_required') and r.executed_at < now() - interval '2 minutes'
         order by r.created_at limit least(greatest(coalesce(p_limit, 20), 1), 50)) x
$$;

-- function: refund_begin_execution(uuid, text)
CREATE FUNCTION public.refund_begin_execution(p_refund uuid, p_mode text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_finance(); v_r public.refunds%rowtype; v_ref text;
begin
  if p_mode is null or p_mode not in ('fake', 'paystack_test', 'paystack_live') then raise exception 'provider_not_enabled' using errcode = '42501'; end if;
  select * into v_r from public.refunds where id = p_refund for update;
  if not found then raise exception 'unknown refund' using errcode = 'P0002'; end if;
  if v_r.requested_by = v_actor then raise exception 'cannot execute your own request' using errcode = '42501'; end if;
  if v_r.status <> 'approved' then raise exception 'refund_invalid_transition' using errcode = '22023'; end if;
  select reference into v_ref from public.payment_transactions where id = v_r.transaction_id;
  update public.refunds set status = 'processing', provider_mode = p_mode, executed_by = v_actor, executed_at = now() where id = p_refund;
  perform app_private.refund_log(p_refund, v_actor, 'execution_started', 'approved', 'processing',
    'mode: ' || p_mode || case when p_mode = 'fake' then ' (no real money moves)' else '' end);
  return jsonb_build_object('id', p_refund, 'amount_kobo', v_r.amount_kobo, 'mode', p_mode, 'reference', v_ref);
end $$;

-- function: refund_decide(uuid, text, text)
CREATE FUNCTION public.refund_decide(p_refund uuid, p_decision text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'finance_admin', 'platform_admin']::public.app_role[]);
        v_r public.refunds%rowtype; v_limit bigint := app_private.setting_int('refund_support_approval_limit_kobo', 0);
begin
  if p_decision not in ('approve', 'reject') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  select * into v_r from public.refunds where id = p_refund for update;
  if not found then raise exception 'unknown refund' using errcode = 'P0002'; end if;
  if v_r.requested_by = v_actor then raise exception 'cannot decide your own request' using errcode = '42501'; end if;
  if v_r.status not in ('requested', 'under_review') then raise exception 'refund_invalid_transition' using errcode = '22023'; end if;
  if p_decision = 'approve'
     and not (app_private.has_any_role(array['finance_admin', 'platform_admin']::public.app_role[])
              or (app_private.has_role('support_agent') and v_r.amount_kobo <= v_limit)) then
    raise exception 'forbidden' using errcode = '42501'; -- approving money movement is finance's call (or support within the configured limit)
  end if;
  update public.refunds set status = case p_decision when 'approve' then 'approved' else 'rejected' end,
         decided_by = v_actor, decided_at = now(), decision_reason = btrim(p_reason) where id = p_refund;
  perform app_private.refund_log(p_refund, v_actor, p_decision, v_r.status, case p_decision when 'approve' then 'approved' else 'rejected' end, p_reason);
  perform app_private.audit_write(v_actor, case p_decision when 'approve' then 'refund.approved' else 'refund.rejected' end, 'order', v_r.order_id::text,
    jsonb_build_object('refund', p_refund, 'amount_kobo', v_r.amount_kobo));
end $$;

-- function: refund_find_processing(text, bigint, text)
CREATE FUNCTION public.refund_find_processing(p_reference text, p_amount bigint, p_own text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  -- p_own: our own number of the refund, which Paystack repeats. One payment can pay for several orders, so the payment alone is not enough.
  select r.id from public.refunds r join public.payment_transactions t on t.id = r.transaction_id
   where t.reference = p_reference and r.status in ('processing', 'reconciliation_required')
     and case when p_own is not null then r.id::text = lower(p_own) else p_amount is null or r.amount_kobo = p_amount end
   order by r.created_at limit 1
$$;

-- function: refund_provider_outcome(uuid, text, text, text)
CREATE FUNCTION public.refund_provider_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  return app_private.refund_outcome_core(p_refund, p_outcome, p_provider_ref, p_detail, null);
end $$;

-- function: refund_reconcile(uuid, text, text, text)
CREATE FUNCTION public.refund_reconcile(p_refund uuid, p_resolution text, p_provider_ref text, p_note text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_finance(); v_r public.refunds%rowtype; v_res jsonb;
begin
  if p_resolution not in ('succeeded', 'failed') then raise exception 'invalid outcome' using errcode = '22023'; end if;
  if p_note is null or char_length(btrim(p_note)) < 5 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform app_private.require_fresh_code();
  select * into v_r from public.refunds where id = p_refund for update;
  if not found then raise exception 'unknown refund' using errcode = 'P0002'; end if;
  if v_r.status <> 'reconciliation_required' then raise exception 'refund_invalid_transition' using errcode = '22023'; end if;
  v_res := app_private.refund_outcome_core(p_refund, p_resolution, p_provider_ref, 'reconciled: ' || btrim(p_note), v_actor);
  update public.reconciliation_flags set resolved_at = now(), resolved_by = v_actor, resolution_note = left(btrim(p_note), 300)
   where reason = 'refund_outcome_unknown' and resolved_at is null and details ->> 'refund' = p_refund::text;
  perform app_private.audit_write(v_actor, 'refund.reconciled', 'order', v_r.order_id::text, jsonb_build_object('refund', p_refund, 'resolution', p_resolution));
  return v_res;
end $$;

-- function: refund_record_outcome(uuid, text, text, text)
CREATE FUNCTION public.refund_record_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_finance();
begin
  return app_private.refund_outcome_core(p_refund, p_outcome, p_provider_ref, p_detail, v_actor);
end $$;

-- function: refund_request(uuid, bigint, text)
CREATE FUNCTION public.refund_request(p_order uuid, p_amount bigint, p_reason text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_finance(); v_id uuid; v_received bigint;
begin
  perform app_private.lock_order_row(p_order);
  v_received := app_private.order_received(p_order);
  if p_amount is null or p_amount <= 0 or p_amount > v_received - app_private.refund_active_total(p_order) then
    raise exception 'refund_exceeds_received' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'a reason is required' using errcode = '22023'; end if;
  perform app_private.test_seam('refund_after_balance_check');
  insert into public.refunds (order_id, transaction_id, amount_kobo, reason, requested_by, source)
    values (p_order, (select transaction_id from public.ledger_entries where order_id = p_order and entry_type = 'payment_received' order by id limit 1),
            p_amount, left(btrim(p_reason), 500), v_actor, 'finance') returning id into v_id;
  perform app_private.refund_log(v_id, v_actor, 'requested', null, 'requested', 'finance: ' || left(btrim(p_reason), 200));
  perform app_private.audit_write(v_actor, 'refund.requested', 'order', p_order::text,
    jsonb_build_object('refund', v_id, 'amount_kobo', p_amount, 'source', 'finance'));
  return v_id;
end $$;

-- function: refund_set_provider_ref(uuid, text)
CREATE FUNCTION public.refund_set_provider_ref(p_refund uuid, p_ref text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if p_ref is null or char_length(btrim(p_ref)) < 3 then raise exception 'provider_reference_required' using errcode = '22023'; end if;
  update public.refunds set provider_refund_ref = btrim(p_ref)
   where id = p_refund and status in ('processing', 'reconciliation_required') and provider_refund_ref is null;
end $$;

-- function: refund_start_review(uuid, text)
CREATE FUNCTION public.refund_start_review(p_refund uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'finance_admin', 'platform_admin']::public.app_role[]);
        v_r public.refunds%rowtype;
begin
  select * into v_r from public.refunds where id = p_refund for update;
  if not found then raise exception 'unknown refund' using errcode = 'P0002'; end if;
  if v_r.requested_by = v_actor then raise exception 'cannot review your own request' using errcode = '42501'; end if;
  if v_r.status <> 'requested' then raise exception 'refund_invalid_transition' using errcode = '22023'; end if;
  update public.refunds set status = 'under_review', reviewed_by = v_actor, reviewed_at = now() where id = p_refund;
  perform app_private.refund_log(p_refund, v_actor, 'review_started', 'requested', 'under_review', p_note);
end $$;

-- function: report_review(uuid, text, text)
CREATE FUNCTION public.report_review(p_review uuid, p_reason text, p_note text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); r public.reviews%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into r from public.reviews where id = p_review and status = 'published';
  if not found then raise exception 'review_not_found' using errcode = 'P0002'; end if;
  if r.customer_id = v_actor then raise exception 'review_own_report' using errcode = '42501'; end if;
  if p_reason not in ('abusive', 'spam', 'off_topic', 'personal_info', 'other') then raise exception 'invalid_reason' using errcode = '22023'; end if;
  if (select count(*) from public.review_reports x where x.reporter_id = v_actor and x.created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many_reports' using errcode = '22023';
  end if;
  begin
    insert into public.review_reports (review_id, reporter_id, reason, note) values (p_review, v_actor, p_reason, left(nullif(btrim(coalesce(p_note, '')), ''), 300));
  exception when unique_violation then
    raise exception 'report_exists' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'review.reported', 'review', p_review::text, jsonb_build_object('reason', p_reason));
end $$;

-- function: report_window_end(uuid)
CREATE FUNCTION public.report_window_end(p_order uuid) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_done timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not exists (select 1 from public.orders where id = p_order and customer_id = v_actor) then return null; end if;
  select min(created_at) into v_done from public.order_status_history where order_id = p_order and to_status = 'COMPLETED';
  if v_done is null then return null; end if;
  return app_private.report_window_end(v_done);
end $$;

-- function: resolve_reconciliation_flag(uuid, text)
CREATE FUNCTION public.resolve_reconciliation_flag(p_flag uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_finance();
begin
  if p_note is null or char_length(btrim(p_note)) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.reconciliation_flags set resolved_at = now(), resolved_by = v_actor, resolution_note = left(btrim(p_note), 500)
   where id = p_flag and resolved_at is null;
  if not found then raise exception 'flag_not_open' using errcode = '22023'; end if;
  perform app_private.audit_write(v_actor, 'reconciliation.resolved', 'reconciliation_flag', p_flag::text, '{}'::jsonb);
end $$;

-- function: resolve_rider_issue(uuid, text)
CREATE FUNCTION public.resolve_rider_issue(p_issue uuid, p_note text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_ops();
begin
  if p_note is null or char_length(btrim(p_note)) < 3 then raise exception 'note_required' using errcode = '22023'; end if;
  update public.rider_issues set status = 'resolved', resolved_by = v_actor, resolved_at = now(), resolution_note = left(btrim(p_note), 300)
   where id = p_issue and status = 'open';
  if not found then raise exception 'issue_not_open' using errcode = '22023'; end if;
  perform app_private.audit_write(v_actor, 'rider.issue_resolved', 'rider_issue', p_issue::text, '{}'::jsonb);
end $$;

-- function: revoke_role(uuid, public.app_role)
CREATE FUNCTION public.revoke_role(p_user uuid, p_role public.app_role) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_n int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('platform_admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_user = v_actor then raise exception 'cannot change your own roles' using errcode = '42501'; end if;
  perform app_private.require_fresh_code();
  update public.role_assignments
     set status = 'revoked', revoked_at = now(), revoked_by = v_actor
   where user_id = p_user and role = p_role and status = 'active';
  get diagnostics v_n = row_count;
  if v_n > 0 then
    perform app_private.audit_write(v_actor, 'role.revoked', 'user', p_user::text,
      jsonb_build_object('role', p_role));
    if p_role in ('platform_admin', 'finance_admin', 'support_agent') then
      perform app_private.notify(p_user, 'safety', 'You no longer work on Creed''s team',
        format('Your role as %s was taken away. If this surprises you, speak to the owner of Creed.', case p_role when 'platform_admin' then 'administrator' when 'finance_admin' then 'finance' else 'support' end),
        '/account', 'role-gone:' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), true);
    end if;
  end if;
end $$;

-- function: rider_accept_order(uuid)
CREATE FUNCTION public.rider_accept_order(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_rider uuid := app_private.require_rider(); v_shift uuid; v_o public.orders%rowtype;
  v_existing public.delivery_assignments%rowtype; v_count int; v_slot int; v_no int; v_dp public.approved_delivery_points%rowtype;
  v_a uuid;
begin
  perform app_private.lock_rider(v_rider);
  perform app_private.require_terms_ack(v_rider);
  select id into v_shift from public.rider_shifts where rider_id = v_rider and ended_at is null;
  if v_shift is null then raise exception 'not_active' using errcode = '22023'; end if;

  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'order_unavailable' using errcode = '22023'; end if;
  -- a rider linked to a shop only delivers that shop's orders
  if not exists (select 1 from public.vendor_riders vr where vr.rider_user_id = v_rider and vr.revoked_at is null and vr.claimed_at is not null and vr.vendor_id = v_o.vendor_id)
     or (v_o.assigned_rider_id is not null and v_o.assigned_rider_id <> v_rider) then
    raise exception 'order_unavailable' using errcode = '22023';
  end if;
  select * into v_existing from public.delivery_assignments where order_id = p_order and status in ('accepted', 'picked_up', 'en_route');
  if found then
    if v_existing.rider_id = v_rider then
      return jsonb_build_object('assignment_id', v_existing.id, 'already_assigned', true);
    end if;
    raise exception 'order_unavailable' using errcode = '22023';
  end if;
  if v_o.fulfilment <> 'delivery' or v_o.status <> 'AWAITING_RIDER' then
    raise exception 'order_unavailable' using errcode = '22023';
  end if;
  perform app_private.test_seam('after_order_check');

  select count(*) into v_count from public.delivery_assignments d where d.rider_id = v_rider and d.status in ('accepted', 'picked_up', 'en_route');
  if v_count >= 5 then raise exception 'capacity_reached' using errcode = '22023'; end if;
  perform app_private.test_seam('after_capacity_check');

  select min(s) into v_slot from generate_series(1, 5) s
   where not exists (select 1 from public.delivery_assignments d where d.rider_id = v_rider and d.slot = s
                      and d.status in ('accepted', 'picked_up', 'en_route'));
  if v_slot is null then raise exception 'capacity_reached' using errcode = '22023'; end if;
  select coalesce(max(assignment_no), 0) + 1 into v_no from public.delivery_assignments where order_id = p_order;
  select * into v_dp from public.approved_delivery_points where id = v_o.delivery_point_id;

  begin
    insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, assignment_no, dest_lat, dest_lng, dest_radius_m)
    values (p_order, v_rider, v_shift, v_slot, v_no, v_dp.lat, v_dp.lng,
            case when v_dp.lat is null then null else coalesce(v_dp.geofence_radius_m, app_private.setting_int('default_geofence_radius_m', 60)::int) end)
    returning id into v_a;
  exception when unique_violation then
    if exists (select 1 from public.delivery_assignments d where d.order_id = p_order and d.status in ('accepted', 'picked_up', 'en_route')) then
      raise exception 'order_unavailable' using errcode = '22023';
    end if;
    raise exception 'capacity_reached' using errcode = '22023';
  end;
  perform app_private.step_order(p_order, 'AWAITING_RIDER', 'RIDER_ASSIGNED', v_rider, 'rider_accepted');
  perform app_private.audit_write(v_rider, 'rider.accepted_order', 'order', p_order::text, jsonb_build_object('assignment', v_a, 'slot', v_slot));
  return jsonb_build_object('assignment_id', v_a, 'slot', v_slot, 'already_assigned', false);
end $$;

-- function: rider_ack_terms(text)
CREATE FUNCTION public.rider_ack_terms(p_version text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider(); v_current text;
begin
  v_current := app_private.current_terms_version();
  if v_current is null or p_version is distinct from v_current then
    raise exception 'terms_version_mismatch' using errcode = '22023';
  end if;
  perform app_private.require_approved_terms();
  insert into public.rider_terms_acknowledgements (user_id, version) values (v_actor, p_version)
    on conflict (user_id, version) do nothing;
  perform app_private.audit_write(v_actor, 'rider.terms_acknowledged', 'rider', v_actor::text, jsonb_build_object('version', p_version));
end $$;

-- function: rider_claim_code(uuid, text)
CREATE FUNCTION public.rider_claim_code(p_user uuid, p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_r public.vendor_riders%rowtype; v_owner uuid; v_name text;
begin
  select * into v_r from public.vendor_riders where code = p_code and rider_user_id = p_user and claimed_at is null and revoked_at is null for update;
  if not found then raise exception 'code_not_found' using errcode = 'P0002'; end if;
  select v.owner_id, v.name into v_owner, v_name from public.vendors v where v.id = v_r.vendor_id and v.status in ('approved', 'pending');
  if v_owner is null then raise exception 'code_not_found' using errcode = 'P0002'; end if;
  insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by, status)
    values (p_user, v_r.name, v_r.phone, v_owner, 'approved')
    on conflict (user_id) do update set status = 'approved';
  insert into public.role_assignments (user_id, role, granted_by) values (p_user, 'rider', v_owner)
    on conflict (user_id, role) where status = 'active' do nothing;
  update public.vendor_riders set claimed_at = now() where id = v_r.id;
  perform app_private.audit_write(p_user, 'rider.joined_shop', 'vendor', v_r.vendor_id::text, jsonb_build_object('vendor_rider', v_r.id));
  return jsonb_build_object('vendor_id', v_r.vendor_id, 'vendor_name', v_name);
end $$;

-- function: rider_code_check(text)
CREATE FUNCTION public.rider_code_check(p_code text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object('vendor_id', v.id, 'vendor_name', v.name)
    from public.rider_join_codes c join public.vendors v on v.id = c.vendor_id
   where c.code = p_code and c.used_at is null and c.expires_at > now() and v.status in ('approved', 'pending')
$$;

-- function: rider_code_matches(text, text)
CREATE FUNCTION public.rider_code_matches(p_email text, p_code text) RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (select 1 from public.vendor_riders r join auth.users u on u.id = r.rider_user_id
                  where r.code = p_code and r.claimed_at is null and r.revoked_at is null and lower(u.email) = lower(btrim(p_email)))
$$;

-- function: rider_confirm_pickup(text)
CREATE FUNCTION public.rider_confirm_pickup(p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_rider uuid := app_private.require_rider(); v_t public.assignment_tokens%rowtype; v_a public.delivery_assignments%rowtype; v_o public.orders%rowtype;
begin
  select t.* into v_t from public.assignment_tokens t join public.delivery_assignments d on d.id = t.assignment_id
   where d.rider_id = v_rider and d.status = 'accepted' and t.used_at is null and t.invalidated_at is null
     and t.token_hash = encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex')
   for update of t;
  if not found then
    perform app_private.audit_write(v_rider, 'rider_handover.wrong_code', 'rider', v_rider::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_code');
  end if;
  if v_t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'code_expired'); end if;
  select * into v_a from public.delivery_assignments where id = v_t.assignment_id for update;
  select * into v_o from public.orders where id = v_a.order_id for update;
  if v_o.status <> 'RIDER_ASSIGNED' then return jsonb_build_object('ok', false, 'reason', 'no_pending_pickup'); end if;
  update public.assignment_tokens set used_at = now() where id = v_t.id;
  update public.delivery_assignments set status = 'picked_up', picked_up_at = now() where id = v_a.id;
  perform app_private.step_order(v_a.order_id, 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', v_rider, 'rider_scanned_pickup');
  perform app_private.audit_write(v_rider, 'rider_handover.confirmed', 'order', v_a.order_id::text, jsonb_build_object('assignment', v_a.id));
  return jsonb_build_object('ok', true, 'order_number', v_o.order_number);
end $$;

-- function: rider_customer_contact(uuid)
CREATE FUNCTION public.rider_customer_contact(p_assignment uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_a public.delivery_assignments%rowtype; v_o public.orders%rowtype; v_cipher text; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_a from public.delivery_assignments where id = p_assignment;
  if not found or v_a.rider_id <> v_actor or v_a.status not in ('accepted', 'picked_up', 'en_route') then return null; end if;
  select * into v_o from public.orders where id = v_a.order_id;
  select d.phone_cipher, coalesce(d.full_name, p.display_name) into v_cipher, v_name from public.profiles p left join public.profile_details d on d.user_id = p.id where p.id = v_o.customer_id;
  return jsonb_build_object('phone_cipher', v_cipher, 'name', v_name, 'clothing_note', v_o.clothing_note);
end $$;

-- function: rider_delivery_complete(uuid, uuid, text, bytea, bytea)
CREATE FUNCTION public.rider_delivery_complete(p_actor uuid, p_order uuid, p_recipient text, p_customer_sig bytea, p_rider_sig bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype; v_s uuid;
begin
  if p_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.fulfilment <> 'delivery' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if v_o.status in ('DELIVERED', 'COMPLETED') and exists (select 1 from public.handover_evidence e
                                                          where e.order_id = p_order and e.evidence_kind = 'delivery') then
    return jsonb_build_object('ok', false, 'reason', 'already_completed');
  end if;
  if v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;
  if not found or v_a.status <> 'en_route' or v_a.arrival_detected_at is null then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if v_a.rider_id <> p_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.customer_id = p_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_recipient is null or char_length(btrim(p_recipient)) not between 2 and 80 then
    raise exception 'recipient_required' using errcode = '22023';
  end if;
  if p_customer_sig is null or p_rider_sig is null
     or octet_length(p_customer_sig) not between 300 and 400000 or octet_length(p_rider_sig) not between 300 and 400000
     or get_byte(p_customer_sig, 0) <> 137 or get_byte(p_customer_sig, 1) <> 80 or get_byte(p_customer_sig, 2) <> 78 or get_byte(p_customer_sig, 3) <> 71
     or get_byte(p_rider_sig, 0) <> 137 or get_byte(p_rider_sig, 1) <> 80 or get_byte(p_rider_sig, 2) <> 78 or get_byte(p_rider_sig, 3) <> 71 then
    raise exception 'signature_required' using errcode = '22023';
  end if;
  if v_o.status = 'ARRIVAL_DETECTED' then
    perform app_private.step_order(p_order, 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', p_actor, 'rider_opened_handover');
  end if;
  v_s := app_private.used_proof_session(p_order, v_a.id, p_actor);
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method,
                                        evidence_kind, assignment_id, proof_session_id, arrival_detected_at,
                                        rider_signature_png, confirmation_channel)
    values (p_order, btrim(p_recipient), p_customer_sig, encode(extensions.digest(p_customer_sig, 'sha256'), 'hex'), p_actor, 'drawn',
            'delivery', v_a.id, v_s, v_a.arrival_detected_at, p_rider_sig, 'rider_phone');
  perform app_private.close_delivery(p_order, v_a, p_actor, 'rider_phone', v_s);
  return jsonb_build_object('ok', true);
end $$;

-- function: rider_delivery_history(integer, integer)
CREATE FUNCTION public.rider_delivery_history(p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider();
begin
  return jsonb_build_object(
    'completed', (select count(*) from public.delivery_assignments a where a.rider_id = v_actor and a.status = 'completed'),
    'released', (select count(*) from public.delivery_assignments a where a.rider_id = v_actor and a.status = 'released'),
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.finished_at desc) from (
        select a.id as assignment_id, o.order_number, o.vendor_name, o.delivery_point_label as deliver_to, a.status,
               coalesce(a.completed_at, a.released_at) as finished_at, a.accepted_at, a.release_reason, o.delivery_fee_kobo
        from public.delivery_assignments a join public.orders o on o.id = a.order_id
        where a.rider_id = v_actor and a.status in ('completed', 'released')
        order by coalesce(a.completed_at, a.released_at) desc
        limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb));
end $$;

-- function: rider_go_active()
CREATE FUNCTION public.rider_go_active() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider(); v_shift uuid;
begin
  perform app_private.lock_rider(v_actor);
  perform app_private.require_terms_ack(v_actor);
  select id into v_shift from public.rider_shifts where rider_id = v_actor and ended_at is null;
  if v_shift is null then
    insert into public.rider_shifts (rider_id) values (v_actor) returning id into v_shift;
    perform app_private.audit_write(v_actor, 'rider.went_active', 'rider', v_actor::text, jsonb_build_object('shift', v_shift));
  end if;
  return v_shift;
end $$;

-- function: rider_go_inactive()
CREATE FUNCTION public.rider_go_inactive() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider(); r record; v_released int := 0;
begin
  perform app_private.lock_rider(v_actor);
  if exists (select 1 from public.delivery_assignments d where d.rider_id = v_actor and d.status in ('picked_up', 'en_route')) then
    raise exception 'active_deliveries_in_progress' using errcode = '22023';
  end if;
  for r in select id from public.delivery_assignments d where d.rider_id = v_actor and d.status = 'accepted' loop
    perform app_private.release_assignment(r.id, 'shift_ended', v_actor);
    v_released := v_released + 1;
  end loop;
  update public.rider_shifts set ended_at = now(), end_reason = 'rider' where rider_id = v_actor and ended_at is null;
  delete from public.rider_location_current where rider_id = v_actor;
  perform app_private.audit_write(v_actor, 'rider.went_inactive', 'rider', v_actor::text, jsonb_build_object('released', v_released));
  return jsonb_build_object('released', v_released);
end $$;

-- function: rider_issue_handover_token(uuid)
CREATE FUNCTION public.rider_issue_handover_token(p_assignment uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_rider uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype; v_token text; v_exp timestamptz;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment for update;
  if not found or v_a.rider_id <> v_rider then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_a.status <> 'accepted' then raise exception 'token_not_needed' using errcode = '22023'; end if;
  update public.assignment_tokens set invalidated_at = now()
   where assignment_id = p_assignment and used_at is null and invalidated_at is null;
  v_token := upper(encode(extensions.gen_random_bytes(5), 'hex'));
  v_exp := now() + make_interval(mins => app_private.setting_int('handover_token_ttl_minutes', 60)::int);
  insert into public.assignment_tokens (assignment_id, token_hash, expires_at)
    values (p_assignment, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp);
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: rider_job_map(uuid)
CREATE FUNCTION public.rider_job_map(p_assignment uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype; v_o public.orders%rowtype;
        v_r public.rider_location_current%rowtype; v_c public.customer_location_current%rowtype;
        v_v public.vendor_location_current%rowtype; v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int;
        v_before_pickup boolean;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment and rider_id = v_actor and status in ('accepted', 'picked_up', 'en_route');
  if not found then return jsonb_build_object('active', false); end if;
  v_before_pickup := v_a.status = 'accepted';
  select * into v_o from public.orders where id = v_a.order_id;
  select * into v_r from public.rider_location_current where rider_id = v_actor;
  select * into v_c from public.customer_location_current where order_id = v_a.order_id;
  select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;
  return jsonb_build_object('active', true, 'stage', case when v_before_pickup then 'to_shop' else 'to_customer' end,
    'destination', case when v_before_pickup then jsonb_build_object('label', null, 'lat', null, 'lng', null)
                        else jsonb_build_object('label', v_o.delivery_point_label, 'lat', v_a.dest_lat, 'lng', v_a.dest_lng) end,
    'shop', case when not v_before_pickup or v_v.vendor_id is null then null
                 else jsonb_build_object('label', v_o.vendor_name, 'lat', v_v.lat, 'lng', v_v.lng,
                      'age_seconds', round(extract(epoch from (now() - v_v.observed_at)))) end,
    'shop_name', v_o.vendor_name,
    'rider', case when v_r.rider_id is null then null else jsonb_build_object('lat', v_r.lat, 'lng', v_r.lng,
        'age_seconds', round(extract(epoch from (now() - v_r.observed_at)))) end,
    'customer', case when v_before_pickup or v_c.order_id is null then null else jsonb_build_object('lat', v_c.lat, 'lng', v_c.lng,
        'accuracy_m', v_c.accuracy_m,
        'age_seconds', round(extract(epoch from (now() - v_c.observed_at))),
        'stale', extract(epoch from (now() - v_c.observed_at)) > v_stale) end);
end $$;

-- function: rider_join_with_code(uuid, text, text, text)
CREATE FUNCTION public.rider_join_with_code(p_user uuid, p_code text, p_name text, p_phone text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_c public.rider_join_codes%rowtype; v_owner uuid; v_vname text;
begin
  if exists (select 1 from public.vendor_riders where rider_user_id = p_user and revoked_at is null and claimed_at is not null) then
    raise exception 'already_linked' using errcode = '22023';
  end if;
  if exists (select 1 from public.rider_profiles where user_id = p_user and status = 'suspended') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_c from public.rider_join_codes where code = p_code and used_at is null and expires_at > now() for update;
  if not found then raise exception 'code_not_found' using errcode = 'P0002'; end if;
  select v.owner_id, v.name into v_owner, v_vname from public.vendors v where v.id = v_c.vendor_id and v.status in ('approved', 'pending');
  if v_owner is null then raise exception 'code_not_found' using errcode = 'P0002'; end if;
  insert into public.rider_profiles (user_id, full_name, contact_phone, approved_by, status)
    values (p_user, btrim(p_name), btrim(p_phone), v_owner, 'approved')
    on conflict (user_id) do update set status = 'approved',
      full_name = case when rider_profiles.full_name = '' then excluded.full_name else rider_profiles.full_name end,
      contact_phone = case when rider_profiles.contact_phone = '' then excluded.contact_phone else rider_profiles.contact_phone end
    where rider_profiles.status <> 'suspended';
  insert into public.role_assignments (user_id, role, granted_by) values (p_user, 'rider', v_owner)
    on conflict (user_id, role) where status = 'active' do nothing;
  insert into public.vendor_riders (vendor_id, name, phone, rider_user_id, claimed_at) values (v_c.vendor_id, btrim(p_name), btrim(p_phone), p_user, now());
  update public.rider_join_codes set used_by = p_user, used_at = now() where id = v_c.id;
  perform app_private.audit_write(p_user, 'rider.joined_shop', 'vendor', v_c.vendor_id::text, jsonb_build_object('code_id', v_c.id));
  return jsonb_build_object('vendor_id', v_c.vendor_id, 'vendor_name', v_vname);
end $$;

-- function: rider_post_location(double precision, double precision, double precision, timestamp with time zone)
CREATE FUNCTION public.rider_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision, p_observed_at timestamp with time zone) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_rider uuid := app_private.require_rider(); v_shift uuid; v_last timestamptz; v_now timestamptz := now();
  v_max_acc double precision := app_private.setting_int('location_max_accuracy_m', 100);
  v_max_age int := app_private.setting_int('location_max_age_seconds', 120);
  v_min_gap int := app_private.setting_int('location_min_interval_seconds', 3);
  v_arr_acc double precision := app_private.setting_int('arrival_max_accuracy_m', 50);
  v_arr_age int := app_private.setting_int('arrival_max_age_seconds', 30);
  r record; v_arrived int := 0;
begin
  perform app_private.lock_rider(v_rider);
  select id into v_shift from public.rider_shifts where rider_id = v_rider and ended_at is null;
  if v_shift is null then raise exception 'tracking_not_active' using errcode = '22023'; end if;
  if not exists (select 1 from public.delivery_assignments d where d.rider_id = v_rider and d.status in ('accepted', 'picked_up', 'en_route')) then
    raise exception 'tracking_not_active' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null or p_accuracy is null or p_observed_at is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 or p_accuracy < 0 or p_accuracy = 'NaN'
     or p_lat = 'NaN' or p_lng = 'NaN' then
    return jsonb_build_object('accepted', false, 'reason', 'malformed');
  end if;
  if p_observed_at > v_now + interval '30 seconds' then return jsonb_build_object('accepted', false, 'reason', 'implausible_time'); end if;
  if p_observed_at < v_now - make_interval(secs => v_max_age) then return jsonb_build_object('accepted', false, 'reason', 'stale'); end if;
  if p_accuracy > v_max_acc then return jsonb_build_object('accepted', false, 'reason', 'inaccurate'); end if;
  select received_at into v_last from public.rider_location_current where rider_id = v_rider;
  if v_last is not null and v_now - v_last < make_interval(secs => v_min_gap) then
    return jsonb_build_object('accepted', false, 'reason', 'rate_limited');
  end if;

  insert into public.rider_location_current (rider_id, shift_id, lat, lng, accuracy_m, observed_at, received_at)
    values (v_rider, v_shift, p_lat, p_lng, p_accuracy, p_observed_at, v_now)
    on conflict (rider_id) do update set shift_id = excluded.shift_id, lat = excluded.lat, lng = excluded.lng,
      accuracy_m = excluded.accuracy_m, observed_at = excluded.observed_at, received_at = excluded.received_at;
  insert into public.rider_location_history (rider_id, shift_id, lat, lng, accuracy_m, observed_at, received_at)
    values (v_rider, v_shift, p_lat, p_lng, p_accuracy, p_observed_at, v_now);

  -- Server-side arrival inference: only for parcels already EN_ROUTE, with a fresh, accurate fix inside the geofence.
  if p_accuracy <= v_arr_acc and p_observed_at >= v_now - make_interval(secs => v_arr_age) then
    for r in select d.id, d.order_id, d.dest_lat, d.dest_lng, d.dest_radius_m from public.delivery_assignments d
              join public.orders o on o.id = d.order_id
             where d.rider_id = v_rider and d.status = 'en_route' and d.arrival_detected_at is null
               and d.dest_lat is not null and o.status = 'EN_ROUTE' loop
      if app_private.haversine_m(p_lat, p_lng, r.dest_lat, r.dest_lng) <= r.dest_radius_m then
        update public.delivery_assignments set arrival_detected_at = v_now where id = r.id;
        perform app_private.step_order(r.order_id, 'EN_ROUTE', 'ARRIVAL_DETECTED', v_rider, 'arrival_detected_by_geofence');
        perform app_private.audit_write(v_rider, 'delivery.arrival_detected', 'order', r.order_id::text, '{}'::jsonb);
        v_arrived := v_arrived + 1;
      end if;
    end loop;
  end if;
  return jsonb_build_object('accepted', true, 'arrivals_detected', v_arrived);
end $$;

-- function: rider_qr_open(uuid)
CREATE FUNCTION public.rider_qr_open(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_token text; v_exp timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or v_o.fulfilment <> 'delivery' or v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status = 'en_route' and arrival_detected_at is not null for update;
  if not found or v_a.rider_id <> v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.delivery_qr_codes set invalidated_at = now()
   where assignment_id = v_a.id and used_at is null and invalidated_at is null;
  v_token := upper(encode(extensions.gen_random_bytes(10), 'hex'));
  v_exp := now() + interval '10 minutes';
  insert into public.delivery_qr_codes (order_id, assignment_id, created_by, token_hash, expires_at)
    values (p_order, v_a.id, v_actor, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp);
  perform app_private.audit_write(v_actor, 'delivery_qr.opened', 'order', p_order::text, '{}'::jsonb);
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: rider_qr_scan(uuid, text)
CREATE FUNCTION public.rider_qr_scan(p_order uuid, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_q public.delivery_qr_codes%rowtype; v_s uuid; v_name text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_o.status in ('DELIVERED', 'COMPLETED') and exists (select 1 from public.handover_evidence e
                                                          where e.order_id = p_order and e.evidence_kind = 'delivery') then
    return jsonb_build_object('ok', false, 'reason', 'already_completed');
  end if;
  if v_o.fulfilment <> 'delivery' or v_o.status not in ('ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments
   where order_id = p_order and status = 'en_route' and arrival_detected_at is not null for update;
  if not found then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if v_a.rider_id <> v_actor or v_o.customer_id = v_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into v_q from public.delivery_qr_codes
   where order_id = p_order and assignment_id = v_a.id and created_by = v_o.customer_id
     and used_at is null and invalidated_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'qr_unavailable'); end if;
  if v_q.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'qr_expired'); end if;
  if v_q.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'qr_locked'); end if;
  if encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex') <> v_q.token_hash then
    update public.delivery_qr_codes set failed_attempts = failed_attempts + 1 where id = v_q.id;
    perform app_private.audit_write(v_actor, 'delivery_qr.wrong_scan', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_qr');
  end if;
  update public.delivery_qr_codes set used_at = now() where id = v_q.id;
  select coalesce(nullif(btrim(p.display_name), ''), 'Customer') into v_name from public.profiles p where p.id = v_o.customer_id;
  if v_o.status = 'ARRIVAL_DETECTED' then
    perform app_private.step_order(p_order, 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF', v_actor, 'rider_scanned_customer_qr');
  end if;
  v_s := app_private.used_proof_session(p_order, v_a.id, v_actor);
  insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method,
                                        evidence_kind, assignment_id, proof_session_id, arrival_detected_at, confirmation_channel)
    values (p_order, coalesce(v_name, 'Customer'), null, v_q.token_hash, v_actor, 'qr',
            'delivery', v_a.id, v_s, v_a.arrival_detected_at, 'qr');
  perform app_private.close_delivery(p_order, v_a, v_actor, 'qr', v_s);
  return jsonb_build_object('ok', true);
end $$;

-- function: rider_report_issue(uuid, text, text)
CREATE FUNCTION public.rider_report_issue(p_assignment uuid, p_reason text, p_note text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_rider uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype; v_id uuid;
begin
  if p_reason not in ('vendor_not_ready', 'recipient_unavailable', 'blocked_route', 'safety_security_restriction', 'gps_issue') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;
  select * into v_a from public.delivery_assignments where id = p_assignment;
  if not found or v_a.rider_id <> v_rider or v_a.status not in ('accepted', 'picked_up', 'en_route') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.rider_issues (assignment_id, order_id, rider_id, reason, note)
    values (p_assignment, v_a.order_id, v_rider, p_reason, left(nullif(btrim(coalesce(p_note, '')), ''), 300))
    returning id into v_id;
  -- Deliberately NO automatic consequence (no penalty, refund or state change): the flag is for a human to read.
  perform app_private.audit_write(v_rider, 'rider.issue_reported', 'order', v_a.order_id::text, jsonb_build_object('reason', p_reason));
  return v_id;
end $$;

-- function: rider_set_bank_details(text, text, text, text)
CREATE FUNCTION public.rider_set_bank_details(p_bank text, p_cipher text, p_last4 text, p_name text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare v_actor uuid := (select auth.uid()); v_bank text := btrim(coalesce(p_bank, '')); v_name text := btrim(coalesce(p_name, ''));
        old public.rider_bank_accounts%rowtype; v_had boolean; v_same boolean; v_ready timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('rider') or not exists (select 1 from public.rider_profiles where user_id = v_actor and status <> 'suspended') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if char_length(v_bank) < 2 or char_length(v_bank) > 60 or char_length(v_name) < 2 or char_length(v_name) > 80
     or v_bank ~ '[[:cntrl:]]' or v_name ~ '[[:cntrl:]]'
     or p_cipher is null or p_cipher !~ '^v1\.[A-Za-z0-9_-]{1,32}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{20,200}$'
     or p_last4 is null or p_last4 !~ '^[0-9]{4}$' then
    raise exception 'invalid_bank_details' using errcode = '22023';
  end if;
  select * into old from public.rider_bank_accounts b where b.rider_id = v_actor for update;
  v_had := found;
  v_same := v_had and old.bank_name = v_bank and old.account_last4 = p_last4 and old.account_name = v_name;
  v_ready := case when v_same then old.ready_at else app_private.bank_ready_from(v_actor, v_had) end;
  insert into public.rider_bank_accounts (rider_id, bank_name, account_cipher, account_last4, account_name, ready_at)
    values (v_actor, v_bank, p_cipher, p_last4, v_name, v_ready)
    on conflict (rider_id) do update set bank_name = excluded.bank_name, account_cipher = excluded.account_cipher,
      account_last4 = excluded.account_last4, account_name = excluded.account_name, ready_at = excluded.ready_at, updated_at = now();
  if not v_same and (v_had or v_ready is not null) then
    perform app_private.bank_was_changed(v_actor, (select r.full_name from public.rider_profiles r where r.user_id = v_actor), v_bank, p_last4, v_ready, '/rider/payments', '/admin/riders/' || v_actor::text);
  end if;
  perform app_private.audit_write(v_actor, 'rider.bank_details_set', 'rider', v_actor::text, jsonb_build_object('bank', v_bank, 'account_ending', p_last4));
  return jsonb_build_object('saved', true, 'replaced', v_had, 'ready_at', v_ready, 'bank_name', v_bank, 'account_name', v_name, 'account_masked', app_private.mask_last4(p_last4));
end $_$;

-- function: rider_start_route(uuid)
CREATE FUNCTION public.rider_start_route(p_assignment uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_rider uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment for update;
  if not found or v_a.rider_id <> v_rider then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_a.status <> 'picked_up' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  update public.delivery_assignments set status = 'en_route', en_route_at = now() where id = p_assignment;
  perform app_private.step_order(v_a.order_id, 'PICKED_UP_BY_RIDER', 'EN_ROUTE', v_rider, 'rider_en_route');
end $$;

-- function: rider_tap_arrived(uuid)
CREATE FUNCTION public.rider_tap_arrived(p_assignment uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_rider uuid := app_private.require_rider(); v_a public.delivery_assignments%rowtype;
begin
  select * into v_a from public.delivery_assignments where id = p_assignment for update;
  if not found or v_a.rider_id <> v_rider then raise exception 'forbidden' using errcode = '42501'; end if;
  -- already arrived (by GPS or an earlier tap): nothing to do, and nothing is overwritten
  if v_a.status = 'en_route' and v_a.arrival_detected_at is not null then
    return jsonb_build_object('ok', true, 'already', true);
  end if;
  if v_a.status <> 'en_route' then raise exception 'invalid_transition' using errcode = '22023'; end if;
  update public.delivery_assignments set arrival_detected_at = now(), arrival_source = 'rider_tap' where id = v_a.id;
  perform app_private.step_order(v_a.order_id, 'EN_ROUTE', 'ARRIVAL_DETECTED', v_rider, 'arrival_tapped_by_rider');
  perform app_private.audit_write(v_rider, 'delivery.arrival_tapped', 'order', v_a.order_id::text, '{}'::jsonb);
  return jsonb_build_object('ok', true, 'already', false);
end $$;

-- function: search_products(text, bigint, boolean, integer, integer)
CREATE FUNCTION public.search_products(p_q text, p_max_price bigint DEFAULT NULL::bigint, p_open_only boolean DEFAULT false, p_limit integer DEFAULT 24, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_out jsonb;
begin
  if p_q is null or btrim(p_q) = '' then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(to_jsonb(t) - array['rank', 'ord', 'vid'] order by t.ord), '[]'::jsonb) into v_out
  from (
    select x.*, row_number() over (order by app_private.vendor_is_open(x.vid) desc, x.rank desc, x.price_kobo, x.name) as ord
    from (
      select p.id, p.name, p.price_kobo, p.is_available and (p.stock_quantity is null or p.stock_quantity > 0) as available,
             v.slug as vendor_slug, v.name as vendor_name, app_private.vendor_is_open(v.id) as open_now, v.id as vid,
             app_private.search_rank(p_q, p.name, p.description, p.section, v.name, app_private.vendor_cat_text(v.id)) as rank
        from public.products p join public.vendors v on v.id = p.vendor_id
       where p.status = 'active' and v.status = 'approved'
         and (p_max_price is null or p.price_kobo <= p_max_price)
         and (not coalesce(p_open_only, false) or app_private.vendor_is_open(v.id))
    ) x where x.rank > 0
  ) t
  where t.ord > greatest(coalesce(p_offset, 0), 0)
    and t.ord <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 24), 1), 50);
  return v_out;
end $$;

-- function: set_notification_preference(boolean)
CREATE FUNCTION public.set_notification_preference(p_email boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if p_email is null then raise exception 'invalid value' using errcode = '22023'; end if;
  insert into public.notification_preferences (user_id, email_enabled) values (v_actor, p_email)
    on conflict (user_id) do update set email_enabled = excluded.email_enabled, updated_at = now();
  perform app_private.audit_write(v_actor, 'notification.preference_changed', 'user', v_actor::text, jsonb_build_object('email_enabled', p_email));
end $$;

-- function: set_platform_setting(text, jsonb, text)
CREATE FUNCTION public.set_platform_setting(p_key text, p_value jsonb, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare
  v_actor uuid := (select auth.uid()); v_rule record; v_n bigint; v_reason text; v_old jsonb;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('platform_admin') then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_fresh_code();

  select * into v_rule from app_private.setting_rule(p_key);
  if not found then raise exception 'unknown_setting' using errcode = '22023'; end if;

  v_reason := btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:]]', ' ', 'g'));
  if char_length(v_reason) < 10 or char_length(v_reason) > 500 then
    raise exception 'setting_reason_required' using errcode = '22023';
  end if;

  if v_rule.kind = 'locked' then
    raise exception '% can only be changed with direct database access' , p_key using errcode = '42501';
  elsif v_rule.kind = 'int' then
    if p_value is null or jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^[0-9]{1,9}$' then
      raise exception 'invalid value for %', p_key using errcode = '22023';
    end if;
    v_n := (p_value #>> '{}')::bigint;
    if v_n < v_rule.lo or v_n > v_rule.hi then raise exception 'value out of range for %', p_key using errcode = '22023'; end if;
  elsif v_rule.kind = 'bool' then
    if p_value is null or jsonb_typeof(p_value) <> 'boolean' then raise exception 'invalid value for %', p_key using errcode = '22023'; end if;
  elsif v_rule.kind = 'enum' then
    if p_value is null or jsonb_typeof(p_value) <> 'string' or not ((p_value #>> '{}') = any (v_rule.choices)) then
      raise exception 'invalid value for %', p_key using errcode = '22023';
    end if;
  elsif v_rule.kind = 'return_policy' then
    if p_value is null or jsonb_typeof(p_value) <> 'object' or jsonb_typeof(p_value -> 'default') is distinct from 'string'
       or (p_value ->> 'default') not in ('returnable', 'not_returnable', 'case_by_case')
       or exists (select 1 from jsonb_object_keys(p_value) k where k not in ('default', 'categories'))
       or (p_value ? 'categories' and jsonb_typeof(p_value -> 'categories') <> 'object') then
      raise exception 'invalid value for %', p_key using errcode = '22023';
    end if;
    if p_value ? 'categories' and exists (select 1 from jsonb_each(p_value -> 'categories') e
                                           where jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') not in ('returnable', 'not_returnable', 'case_by_case')) then
      raise exception 'invalid value for %', p_key using errcode = '22023';
    end if;
  end if;

  select s.value into v_old from public.platform_settings s where s.key = p_key;
  insert into public.platform_settings (key, value, updated_by) values (p_key, p_value, v_actor)
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  -- Values of allowlisted settings are never secret, so old and new values are recorded. The reason is the administrator's own text.
  perform app_private.audit_write(v_actor, 'setting.changed', 'platform_setting', p_key,
                                  jsonb_build_object('old', v_old, 'new', p_value, 'reason', v_reason, 'outcome', 'applied'));
end $_$;

-- function: set_rider_status(uuid, text, text)
CREATE FUNCTION public.set_rider_status(p_rider uuid, p_status text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); r record;
begin
  if p_status not in ('approved', 'suspended') then raise exception 'invalid status' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  perform app_private.lock_rider(p_rider);
  update public.rider_profiles set status = p_status where user_id = p_rider;
  if not found then raise exception 'unknown rider' using errcode = 'P0002'; end if;
  if p_status = 'suspended' then
    update public.role_assignments set status = 'revoked', revoked_by = v_actor, revoked_at = now()
     where user_id = p_rider and role = 'rider' and status = 'active';
    for r in select id from public.delivery_assignments where rider_id = p_rider and status = 'accepted' loop
      perform app_private.release_assignment(r.id, 'rider_suspended', v_actor);
    end loop;
    for r in select id, order_id from public.delivery_assignments where rider_id = p_rider and status in ('picked_up', 'en_route') loop
      insert into public.rider_issues (assignment_id, order_id, rider_id, reason, note)
        values (r.id, r.order_id, p_rider, 'ops_flag', 'rider suspended while delivery in progress');
    end loop;
    update public.rider_shifts set ended_at = now(), end_reason = 'suspended' where rider_id = p_rider and ended_at is null;
    delete from public.rider_location_current where rider_id = p_rider;
  else
    insert into public.role_assignments (user_id, role, granted_by) values (p_rider, 'rider', v_actor)
      on conflict (user_id, role) where status = 'active' do nothing;
  end if;
  perform app_private.audit_write(v_actor, 'rider.status_changed', 'rider', p_rider::text,
    jsonb_build_object('status', p_status, 'reason', btrim(p_reason)));
end $$;

-- function: set_vendor_status(uuid, text, text)
CREATE FUNCTION public.set_vendor_status(p_vendor uuid, p_status text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_platform_admin(); v_n int;
begin
  if p_status not in ('approved', 'suspended') then raise exception 'invalid status' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  update public.vendors set status = p_status where id = p_vendor;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'unknown vendor' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'vendor.status_changed', 'vendor', p_vendor::text,
    jsonb_build_object('status', p_status, 'reason', btrim(p_reason)));
end $$;

-- function: staff_case_bundle(uuid)
CREATE FUNCTION public.staff_case_bundle(p_case uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]); c public.support_cases%rowtype; o public.orders%rowtype;
begin
  select * into c from public.support_cases where id = p_case;
  if not found then raise exception 'unknown case' using errcode = 'P0002'; end if;
  select * into o from public.orders where id = c.order_id;
  perform app_private.audit_write(v_actor, 'case.bundle_viewed', 'order', o.id::text, jsonb_build_object('case', p_case));
  return jsonb_build_object(
    'case', jsonb_build_object('id', c.id, 'case_no', c.case_no, 'type', c.case_type, 'status', c.status, 'description', c.description,
                                'decision', c.decision, 'decision_reason', c.decision_reason, 'reporter', c.reporter_id),
    'order', jsonb_build_object('id', o.id, 'number', o.order_number, 'status', o.status, 'fulfilment', o.fulfilment, 'vendor', o.vendor_name,
                                 'items_total_kobo', o.items_total_kobo, 'delivery_fee_kobo', o.delivery_fee_kobo, 'platform_fee_kobo', o.platform_fee_kobo,
                                 'discount_kobo', o.discount_kobo, 'total_kobo', o.total_kobo, 'deliver_to', o.delivery_point_label, 'placed_at', o.created_at),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.product_name, 'quantity', i.quantity, 'unit_price_kobo', i.unit_price_kobo,
                'line_total_kobo', i.line_total_kobo) order by i.product_name), '[]'::jsonb) from public.order_items i where i.order_id = o.id),
    'payment', jsonb_build_object('received_kobo', app_private.order_received(o.id),
                'refunded_kobo', (select coalesce(sum(amount_kobo), 0) from public.ledger_entries where order_id = o.id and entry_type = 'refund_paid'),
                'refundable_kobo', greatest(0, app_private.order_received(o.id) - app_private.refund_active_total(o.id)),
                'transactions', (select coalesce(jsonb_agg(jsonb_build_object('status', t.status, 'amount_kobo', t.amount_kobo, 'at', t.created_at) order by t.created_at), '[]'::jsonb)
                                   from public.payment_transactions t where t.order_id = o.id)),
    'order_timeline', (select coalesce(jsonb_agg(jsonb_build_object('from', h.from_status, 'to', h.to_status, 'reason', h.reason, 'at', h.created_at) order by h.id), '[]'::jsonb)
                         from public.order_status_history h where h.order_id = o.id),
    'assignments', (select coalesce(jsonb_agg(jsonb_build_object('no', d.assignment_no, 'status', d.status, 'rider', rp.full_name, 'accepted_at', d.accepted_at,
                'picked_up_at', d.picked_up_at, 'en_route_at', d.en_route_at, 'arrival_detected_at', d.arrival_detected_at, 'completed_at', d.completed_at,
                'released_at', d.released_at, 'release_reason', d.release_reason, 'geofence_radius_m', d.dest_radius_m) order by d.assignment_no), '[]'::jsonb)
                      from public.delivery_assignments d left join public.rider_profiles rp on rp.user_id = d.rider_id where d.order_id = o.id),
    'delivery_proof', (select jsonb_build_object('kind', e.evidence_kind, 'method', e.capture_method, 'recipient', e.recipient_name, 'completed_at', e.completed_at,
                'arrival_detected_at', e.arrival_detected_at, 'signature_sha256', e.signature_sha256) from public.handover_evidence e where e.order_id = o.id),
    'code_outcomes', jsonb_build_object(
        'pickup_code_failed_attempts', (select failed_attempts from public.pickup_codes where order_id = o.id),
        'proof_sessions', (select coalesce(jsonb_agg(jsonb_build_object('failed_attempts', s.failed_attempts, 'used', s.used_at is not null,
                'invalidated', s.invalidated_at is not null, 'expired', s.expires_at <= now() and s.used_at is null) order by s.created_at), '[]'::jsonb)
                           from public.delivery_proof_sessions s where s.order_id = o.id)),
    'rider_issues', (select coalesce(jsonb_agg(jsonb_build_object('reason', ri.reason, 'note', ri.note, 'status', ri.status, 'at', ri.created_at) order by ri.created_at), '[]'::jsonb)
                       from public.rider_issues ri where ri.order_id = o.id),
    'statements', (select coalesce(jsonb_agg(jsonb_build_object('party', s.party, 'visibility', s.visibility, 'body', s.body, 'at', s.created_at) order by s.id), '[]'::jsonb)
                     from public.case_statements s where s.case_id = c.id),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount_kobo', r.amount_kobo, 'status', r.status, 'provider_mode', r.provider_mode) order by r.created_at), '[]'::jsonb)
                  from public.refunds r where r.order_id = o.id),
    'other_cases', (select coalesce(jsonb_agg(jsonb_build_object('case_no', x.case_no, 'type', x.case_type, 'status', x.status)), '[]'::jsonb)
                      from public.support_cases x where x.order_id = o.id and x.id <> c.id),
    'note', 'GPS and location data are not used to decide a case. No decision is automatic.');
end $$;

-- function: staff_decide_return(uuid, text, text)
CREATE FUNCTION public.staff_decide_return(p_return uuid, p_decision text, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]); r public.return_requests%rowtype;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'invalid decision' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 or char_length(p_reason) > 500 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if not found then raise exception 'unknown return' using errcode = 'P0002'; end if;
  if r.customer_id = v_actor then raise exception 'cannot decide your own request' using errcode = '42501'; end if;
  if r.status <> 'requested' then raise exception 'return_invalid_transition' using errcode = '22023'; end if;
  perform app_private.lock_order_row(r.order_id);
  if p_decision = 'approve' then
    if app_private.return_rule_for_order(r.order_id) = 'not_returnable' then raise exception 'return_not_permitted' using errcode = '22023'; end if;
    update public.return_requests set status = 'approved', decided_by = v_actor, decided_at = now(), decision_reason = btrim(p_reason) where id = p_return;
    perform app_private.try_step_order(r.order_id, array['RETURN_REQUESTED'], 'RETURN_IN_PROGRESS', v_actor, 'return_approved:' || p_return);
  else
    update public.return_requests set status = 'rejected', decided_by = v_actor, decided_at = now(), decision_reason = btrim(p_reason) where id = p_return;
    if r.prior_order_status in ('COMPLETED', 'DELIVERED', 'DISPUTED') then
      perform app_private.try_step_order(r.order_id, array['RETURN_REQUESTED'], r.prior_order_status, v_actor, 'return_rejected:' || p_return);
    end if;
  end if;
  perform app_private.audit_write(v_actor, case p_decision when 'approve' then 'return.approved' else 'return.rejected' end, 'order', r.order_id::text, jsonb_build_object('return', p_return));
end $$;

-- function: staff_get_delivery_proof(uuid, text, boolean)
CREATE FUNCTION public.staff_get_delivery_proof(p_order uuid, p_purpose text, p_include_signature boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_ops(); v_e public.handover_evidence%rowtype;
begin
  if p_purpose is null or char_length(btrim(p_purpose)) < 10 then raise exception 'purpose_required' using errcode = '22023'; end if;
  select * into v_e from public.handover_evidence where order_id = p_order;
  if not found then return jsonb_build_object('found', false); end if;
  perform app_private.audit_write(v_actor, 'delivery_proof.viewed_by_staff', 'order', p_order::text,
    jsonb_build_object('purpose', left(btrim(p_purpose), 200), 'signature', coalesce(p_include_signature, false)));
  return jsonb_build_object('found', true, 'kind', v_e.evidence_kind, 'method', v_e.capture_method,
    'recipient', v_e.recipient_name, 'completed_at', v_e.completed_at, 'arrival_detected_at', v_e.arrival_detected_at,
    'signature_sha256', v_e.signature_sha256,
    'signature_png_base64', case when p_include_signature then encode(v_e.signature_png, 'base64') end);
end $$;

-- function: staff_get_order_tracking(uuid, text)
CREATE FUNCTION public.staff_get_order_tracking(p_order uuid, p_purpose text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_ops();
begin
  if p_purpose is null or char_length(btrim(p_purpose)) < 10 then raise exception 'purpose_required' using errcode = '22023'; end if;
  if not exists (select 1 from public.orders where id = p_order) then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.audit_write(v_actor, 'tracking.staff_viewed', 'order', p_order::text, jsonb_build_object('purpose', left(btrim(p_purpose), 200)));
  return app_private.tracking_payload(p_order);
end $$;

-- function: staff_list_cases(text, integer, integer, text)
CREATE FUNCTION public.staff_list_cases(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]);
        v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 10000);
        v_q text := lower(btrim(coalesce(p_search, '')));
begin
  if p_status is not null and p_status not in ('open', 'under_review', 'decided', 'closed') then raise exception 'invalid value' using errcode = '22023'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'case_no', x.case_no, 'order_number', x.order_number, 'case_type', x.case_type,
            'status', x.status, 'created_at', x.created_at, 'decision', x.decision, 'assigned_to_me', x.assigned_to = v_actor) order by x.created_at), '[]'::jsonb)
          from (select c.*, o.order_number from public.support_cases c join public.orders o on o.id = c.order_id
                 where (p_status is null or c.status = p_status)
                   and (v_q = '' or position(v_q in lower(o.order_number)) > 0 or position(v_q in lower(c.case_no)) > 0)
                 order by c.created_at limit v_limit offset v_offset) x);
end $$;

-- function: staff_list_contact_messages(text, integer, integer)
CREATE FUNCTION public.staff_list_contact_messages(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]);
begin
  if p_status is not null and p_status not in ('new', 'read', 'closed') then raise exception 'invalid status' using errcode = '22023'; end if;
  return (select jsonb_build_object(
      'total', (select count(*) from public.contact_messages m where p_status is null or m.status = p_status),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
          select m.id, m.name, m.email, m.subject, m.message, m.status, m.created_at, m.handled_at
          from public.contact_messages m where p_status is null or m.status = p_status
          order by m.created_at desc
          limit least(greatest(coalesce(p_limit, 25), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) r), '[]'::jsonb)));
end $$;

-- function: staff_list_refunds(text, integer, integer, text)
CREATE FUNCTION public.staff_list_refunds(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_search text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'finance_admin', 'platform_admin']::public.app_role[]);
        v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 10000);
        v_q text := lower(btrim(coalesce(p_search, '')));
begin
  if p_status is not null and p_status not in ('requested', 'under_review', 'approved', 'rejected', 'processing', 'succeeded', 'failed', 'reconciliation_required') then
    raise exception 'invalid value' using errcode = '22023';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'order_id', x.order_id, 'order_number', x.order_number, 'amount_kobo', x.amount_kobo, 'status', x.status,
      'reason', x.reason, 'source', x.source, 'provider_mode', x.provider_mode, 'created_at', x.created_at,
      'decision_reason', x.decision_reason, 'own_request', x.requested_by = v_actor,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('name', oi.product_name, 'quantity', ri.quantity, 'amount_kobo', ri.amount_kobo)), '[]'::jsonb)
                  from public.refund_items ri join public.order_items oi on oi.id = ri.order_item_id where ri.refund_id = x.id),
      'events', (select coalesce(jsonb_agg(jsonb_build_object('action', e.action, 'to', e.to_status, 'note', e.note, 'at', e.created_at) order by e.id), '[]'::jsonb)
                   from public.refund_events e where e.refund_id = x.id)) order by x.created_at desc), '[]'::jsonb)
    from (select r.*, o.order_number from public.refunds r join public.orders o on o.id = r.order_id
           where (p_status is null or r.status = p_status) and (v_q = '' or position(v_q in lower(o.order_number)) > 0)
           order by r.created_at desc limit v_limit offset v_offset) x);
end $$;

-- function: staff_list_review_reports(text, integer, integer)
CREATE FUNCTION public.staff_list_review_reports(p_status text DEFAULT 'open'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_limit int := least(greatest(coalesce(p_limit, 25), 1), 100); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 10000);
begin
  perform app_private.require_staff(array['platform_admin', 'support_agent']::public.app_role[]);
  if p_status is not null and p_status not in ('open', 'upheld', 'dismissed') then raise exception 'invalid value' using errcode = '22023'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.review_reports where p_status is null or status = p_status),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'review_id', x.review_id, 'reason', x.reason, 'note', x.note, 'status', x.status,
                'created_at', x.created_at, 'resolution_reason', x.resolution_reason, 'rating', x.rating, 'comment', x.comment,
                'review_status', x.review_status, 'vendor', x.vendor_name) order by x.created_at), '[]'::jsonb)
             from (select rr.*, rv.rating, rv.comment, rv.status as review_status, v.name as vendor_name
                     from public.review_reports rr join public.reviews rv on rv.id = rr.review_id join public.vendors v on v.id = rv.vendor_id
                    where p_status is null or rr.status = p_status order by rr.created_at limit v_limit offset v_offset) x));
end $$;

-- function: staff_set_contact_message_status(uuid, text)
CREATE FUNCTION public.staff_set_contact_message_status(p_id uuid, p_status text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['support_agent', 'platform_admin']::public.app_role[]);
begin
  if p_status not in ('read', 'closed') then raise exception 'invalid status' using errcode = '22023'; end if;
  update public.contact_messages set status = p_status, handled_by = v_actor, handled_at = now() where id = p_id;
  if not found then raise exception 'unknown message' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'contact.status_changed', 'contact_message', p_id::text, jsonb_build_object('status', p_status));
end $$;

-- function: submit_data_request(text, text)
CREATE FUNCTION public.submit_data_request(p_kind text, p_detail text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_user uuid := (select auth.uid()); v_detail text := nullif(btrim(coalesce(p_detail, '')), ''); v_id uuid;
begin
  if v_user is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('access', 'correction', 'deletion', 'closure', 'other') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  if v_detail is not null and char_length(v_detail) > 500 then raise exception 'detail_too_long' using errcode = '22023'; end if;
  if exists (select 1 from public.data_requests where user_id = v_user and kind = p_kind and status in ('open', 'in_progress')) then
    return jsonb_build_object('created', false, 'reason', 'already_open');
  end if;
  insert into public.data_requests (user_id, kind, detail) values (v_user, p_kind, v_detail) returning id into v_id;
  perform app_private.audit_write(v_user, 'data_request.submitted', 'data_request', v_id::text, jsonb_build_object('kind', p_kind));
  return jsonb_build_object('created', true, 'id', v_id);
end $$;

-- function: submit_rider_application(text, text, text, boolean)
CREATE FUNCTION public.submit_rider_application(p_name text, p_phone text, p_vehicle text, p_accept boolean) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_accept is distinct from true then raise exception 'terms_not_accepted' using errcode = '22023'; end if;
  if exists (select 1 from public.rider_profiles rp where rp.user_id = v_actor) then
    raise exception 'already_a_rider' using errcode = '23505';
  end if;
  begin
    insert into public.rider_applications (applicant_id, full_name, contact_phone, vehicle_note)
    values (v_actor, btrim(p_name), btrim(p_phone), nullif(btrim(coalesce(p_vehicle, '')), '')) returning id into v_id;
  exception when unique_violation then
    raise exception 'application_pending' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'rider_application.submitted', 'rider_application', v_id::text, '{}'::jsonb);
  return v_id;
end $$;

-- function: submit_vendor_application(text, text, uuid, text, text, boolean, uuid[], text)
CREATE FUNCTION public.submit_vendor_application(p_business_name text, p_phone text, p_category uuid, p_description text, p_pickup text, p_accept boolean, p_extra_categories uuid[] DEFAULT '{}'::uuid[], p_other_category text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_id uuid; v_extra uuid[];
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.has_role('customer') then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_accept is distinct from true then raise exception 'terms_not_accepted' using errcode = '22023'; end if;
  if exists (select 1 from public.vendor_staff vs where vs.user_id = v_actor) then raise exception 'already_a_vendor' using errcode = '23505'; end if;
  if not exists (select 1 from public.categories c where c.id = p_category and c.is_active) then
    raise exception 'unknown_category' using errcode = '22023';
  end if;
  v_extra := coalesce((select array_agg(distinct c.id) from public.categories c
                        where c.id = any (coalesce(p_extra_categories, '{}')) and c.is_active and c.id <> p_category), '{}');
  if cardinality(coalesce(p_extra_categories, '{}')) > 8 then raise exception 'too_many_categories' using errcode = '22023'; end if;
  begin
    insert into public.vendor_applications (applicant_id, business_name, contact_phone, category_id, description, pickup_location_text,
                                            terms_accepted_at, extra_category_ids, other_category)
    values (v_actor, btrim(p_business_name), btrim(p_phone), p_category, btrim(p_description), btrim(p_pickup), now(),
            v_extra, nullif(btrim(coalesce(p_other_category, '')), ''))
    returning id into v_id;
  exception when unique_violation then
    raise exception 'application_pending' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'vendor_application.submitted', 'vendor_application', v_id::text, jsonb_build_object('categories', 1 + cardinality(v_extra)));
  return v_id;
end $$;

-- function: unhide_review(uuid, text)
CREATE FUNCTION public.unhide_review(p_review uuid, p_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); rv public.reviews%rowtype;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 10 then raise exception 'a reason is required' using errcode = '22023'; end if;
  select * into rv from public.reviews where id = p_review for update;
  if not found or rv.status <> 'hidden' then raise exception 'review_not_found' using errcode = 'P0002'; end if;
  if rv.customer_id = v_actor then raise exception 'cannot moderate your own review or report' using errcode = '42501'; end if;
  update public.reviews set status = 'published', hidden_reason = null, hidden_by = null, hidden_at = null where id = p_review;
  perform app_private.audit_write(v_actor, 'review.restored', 'review', p_review::text, jsonb_build_object('reason', left(btrim(p_reason), 200)));
end $$;

-- function: vendor_add_staff(uuid, text)
CREATE FUNCTION public.vendor_add_staff(p_vendor uuid, p_email text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_user uuid; v_id uuid;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  select u.id into v_user from auth.users u where u.email = lower(btrim(p_email)) and u.is_sso_user = false and u.email_confirmed_at is not null;
  -- Uniform behavior whether or not the address exists: no account-enumeration oracle.
  if v_user is null or v_user = v_actor then return; end if;
  if exists (select 1 from public.vendor_staff vs where vs.user_id = v_user) then return; end if;
  if exists (select 1 from public.role_assignments r where r.user_id = v_user and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent')) then return; end if;
  -- The person is asked. Nobody finds themselves in a shop they never heard of.
  insert into app_private.team_invites as i (vendor_id, user_id, invited_by) values (p_vendor, v_user, v_actor)
    on conflict (vendor_id, user_id) do update set created_at = now(), invited_by = excluded.invited_by returning i.id into v_id;
  perform app_private.audit_write(v_actor, 'vendor.staff_asked', 'vendor', p_vendor::text, jsonb_build_object('user_id', v_user));
  perform app_private.notify(v_user, 'admin', 'A shop asks you to work with them', left((select v.name from public.vendors v where v.id = p_vendor), 80) || ' wants you in their team on Creed. Say yes or no on your account page.',
                             '/account', 'team-ask:' || v_id::text || ':' || to_char(now(), 'YYYYMMDD'), true);
end $$;

-- function: vendor_assign_rider(uuid, uuid)
CREATE FUNCTION public.vendor_assign_rider(p_order uuid, p_rider uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  if v_o.fulfilment <> 'delivery' or v_o.status not in ('READY', 'AWAITING_RIDER') then raise exception 'invalid_transition' using errcode = '22023'; end if;
  if exists (select 1 from public.delivery_assignments d where d.order_id = p_order and d.status in ('accepted', 'picked_up', 'en_route')) then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  if p_rider is not null and not exists (select 1 from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
                                          where vr.vendor_id = v_o.vendor_id and vr.rider_user_id = p_rider and vr.claimed_at is not null
                                            and vr.revoked_at is null and rp.status = 'approved') then
    raise exception 'not_your_rider' using errcode = '22023';
  end if;
  update public.orders set assigned_rider_id = p_rider where id = p_order;
  perform app_private.audit_write(v_actor, 'order.rider_assigned', 'order', p_order::text, jsonb_build_object('rider', p_rider));
  if p_rider is not null then
    begin
      perform app_private.notify(p_rider, 'order', 'Delivery for you', 'Your shop chose you to deliver order ' || v_o.order_number || '. Open Jobs to take it.',
                                 '/rider', 'assign:' || p_order::text || ':' || p_rider::text);
    exception when others then null;
    end;
  end if;
end $$;

-- function: vendor_commission_terms()
CREATE FUNCTION public.vendor_commission_terms() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return jsonb_build_object('commission_bps', app_private.setting_int('vendor_commission_bps', 450));
end $$;

-- function: vendor_confirm_return_received(uuid, text)
CREATE FUNCTION public.vendor_confirm_return_received(p_return uuid, p_condition text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); r public.return_requests%rowtype; o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into r from public.return_requests where id = p_return;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into o from public.orders where id = r.order_id;
  perform app_private.require_vendor_actor(o.vendor_id);
  if p_condition is null or char_length(btrim(p_condition)) < 3 or char_length(p_condition) > 300 then raise exception 'note_required' using errcode = '22023'; end if;
  select * into r from public.return_requests where id = p_return for update;
  if r.status <> 'approved' then raise exception 'return_invalid_transition' using errcode = '22023'; end if;
  update public.return_requests set status = 'received_by_vendor', vendor_confirmed_by = v_actor, vendor_confirmed_at = now(), vendor_condition = btrim(p_condition)
   where id = p_return;
  perform app_private.try_step_order(r.order_id, array['RETURN_IN_PROGRESS'], 'RETURNED_TO_VENDOR', v_actor, 'return_received:' || p_return);
  perform app_private.audit_write(v_actor, 'return.received_by_vendor', 'order', r.order_id::text, jsonb_build_object('return', p_return));
end $$;

-- function: vendor_confirm_rider_pickup(uuid, text)
CREATE FUNCTION public.vendor_confirm_rider_pickup(p_order uuid, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_t public.assignment_tokens%rowtype; v_hash text;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_a from public.delivery_assignments where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;
  if not found or v_a.status <> 'accepted' then return jsonb_build_object('ok', false, 'reason', 'no_pending_pickup'); end if;
  select * into v_t from public.assignment_tokens
   where assignment_id = v_a.id and used_at is null and invalidated_at is null for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'token_unavailable'); end if;
  if v_t.expires_at <= now() then return jsonb_build_object('ok', false, 'reason', 'token_expired'); end if;
  if v_t.failed_attempts >= 5 then return jsonb_build_object('ok', false, 'reason', 'token_locked'); end if;
  v_hash := encode(extensions.digest(upper(btrim(coalesce(p_token, ''))), 'sha256'), 'hex');
  if v_hash <> v_t.token_hash then
    update public.assignment_tokens set failed_attempts = failed_attempts + 1 where id = v_t.id;
    perform app_private.audit_write(v_actor, 'rider_handover.wrong_token', 'order', p_order::text, '{}'::jsonb);
    return jsonb_build_object('ok', false, 'reason', 'wrong_token', 'attempts_left', greatest(0, 4 - v_t.failed_attempts));
  end if;
  update public.assignment_tokens set used_at = now() where id = v_t.id;
  update public.delivery_assignments set status = 'picked_up', picked_up_at = now() where id = v_a.id;
  perform app_private.step_order(p_order, 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', v_actor, 'vendor_handed_to_rider');
  perform app_private.audit_write(v_actor, 'rider_handover.confirmed', 'order', p_order::text, jsonb_build_object('assignment', v_a.id));
  return jsonb_build_object('ok', true);
end $$;

-- function: vendor_find_pickup_by_code(text)
CREATE FUNCTION public.vendor_find_pickup_by_code(p_code text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_hash text; v_n int; v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.vendor_staff vs join public.vendors v on v.id = vs.vendor_id
                  where vs.user_id = v_actor and v.status = 'approved') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if (select count(*) from public.code_lookup_attempts a
       where a.actor_id = v_actor and not a.succeeded and a.created_at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('found', false, 'reason', 'too_many_attempts');
  end if;
  v_hash := encode(extensions.digest(upper(btrim(coalesce(p_code, ''))), 'sha256'), 'hex');
  select count(*) into v_n from public.pickup_codes c join public.orders o on o.id = c.order_id
   where c.code_hash = v_hash and c.used_at is null and c.expires_at > now() and c.failed_attempts < 5
     and o.status = 'PICKUP_AWAITING_HANDOVER' and o.fulfilment = 'pickup'
     and exists (select 1 from public.vendor_staff vs where vs.vendor_id = o.vendor_id and vs.user_id = v_actor);
  if v_n <> 1 then
    insert into public.code_lookup_attempts (actor_id, succeeded) values (v_actor, false);
    return jsonb_build_object('found', false, 'reason', case when v_n = 0 then 'no_match' else 'ambiguous' end);
  end if;
  select o.* into v_o from public.pickup_codes c join public.orders o on o.id = c.order_id where c.code_hash = v_hash
     and c.used_at is null and c.expires_at > now() and o.status = 'PICKUP_AWAITING_HANDOVER';
  insert into public.code_lookup_attempts (actor_id, succeeded) values (v_actor, true);
  return jsonb_build_object('found', true, 'order_id', v_o.id, 'order_number', v_o.order_number,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.product_name, 'quantity', i.quantity) order by i.product_name), '[]'::jsonb)
                from public.order_items i where i.order_id = v_o.id));
end $$;

-- function: vendor_invite_check(text)
CREATE FUNCTION public.vendor_invite_check(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object('label', i.label) from public.vendor_invites i
   where i.token = p_token and i.used_at is null and i.revoked_at is null
$$;

-- function: vendor_invite_consume(text, uuid)
CREATE FUNCTION public.vendor_invite_consume(p_token text, p_user uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_id uuid;
begin
  if exists (select 1 from public.vendor_invites where used_by = p_user) then return true; end if;
  update public.vendor_invites set used_by = p_user, used_at = now()
   where token = p_token and used_at is null and revoked_at is null returning id into v_id;
  if v_id is null then return false; end if;
  perform app_private.audit_write(p_user, 'vendor_invite.used', 'vendor_invite', v_id::text, '{}'::jsonb);
  return true;
end $$;

-- function: vendor_invite_progress(text)
CREATE FUNCTION public.vendor_invite_progress(p_token text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select jsonb_build_object(
    'label', i.label,
    'email', u.email,
    'confirmed', u.email_confirmed_at is not null,
    'applied', exists (select 1 from public.vendor_applications a where a.applicant_id = i.used_by),
    'has_shop', exists (select 1 from public.vendor_staff s where s.user_id = i.used_by),
    'draft_waiting', coalesce(jsonb_typeof(u.raw_user_meta_data -> 'shop') = 'object', false))
  from public.vendor_invites i join auth.users u on u.id = i.used_by
  where i.token = p_token and i.used_by is not null and i.revoked_at is null
$$;

-- function: vendor_issue_pickup_token(uuid)
CREATE FUNCTION public.vendor_issue_pickup_token(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype; v_token text; v_exp timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_a from public.delivery_assignments where order_id = p_order and status = 'accepted' for update;
  if not found or v_o.status <> 'RIDER_ASSIGNED' then raise exception 'no_pending_pickup' using errcode = '22023'; end if;
  update public.assignment_tokens set invalidated_at = now() where assignment_id = v_a.id and used_at is null and invalidated_at is null;
  v_token := upper(encode(extensions.gen_random_bytes(5), 'hex'));
  v_exp := now() + interval '15 minutes';
  insert into public.assignment_tokens (assignment_id, token_hash, expires_at)
    values (v_a.id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp);
  perform app_private.audit_write(v_actor, 'rider_handover.qr_shown', 'order', p_order::text, jsonb_build_object('assignment', v_a.id));
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: vendor_pending_rider_pickups()
CREATE FUNCTION public.vendor_pending_rider_pickups() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('order_id', o.id, 'order_number', o.order_number,
            'rider_name', rp.full_name, 'assignment_no', d.assignment_no) order by d.accepted_at), '[]'::jsonb)
          from public.delivery_assignments d
          join public.orders o on o.id = d.order_id
          join public.rider_profiles rp on rp.user_id = d.rider_id
          where d.status = 'accepted' and o.status = 'RIDER_ASSIGNED'
            and exists (select 1 from public.vendor_staff vs where vs.vendor_id = o.vendor_id and vs.user_id = v_actor)
            and exists (select 1 from public.vendors v where v.id = o.vendor_id and v.status = 'approved'));
end $$;

-- function: vendor_picks_add(uuid, text[])
CREATE FUNCTION public.vendor_picks_add(p_vendor uuid, p_slugs text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare s text;
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  if p_slugs is null or cardinality(p_slugs) > 60 then raise exception 'invalid picks' using errcode = '22023'; end if;
  foreach s in array p_slugs loop
    insert into public.vendor_catalogue_picks (vendor_id, slug) values (p_vendor, s) on conflict do nothing;
  end loop;
end $$;

-- function: vendor_picks_list(uuid)
CREATE FUNCTION public.vendor_picks_list(p_vendor uuid) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  return coalesce((select array_agg(slug order by created_at, slug) from public.vendor_catalogue_picks where vendor_id = p_vendor), '{}');
end $$;

-- function: vendor_picks_remove(uuid, text)
CREATE FUNCTION public.vendor_picks_remove(p_vendor uuid, p_slug text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  delete from public.vendor_catalogue_picks where vendor_id = p_vendor and slug = p_slug;
end $$;

-- function: vendor_pickup_qr_open(uuid)
CREATE FUNCTION public.vendor_pickup_qr_open(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_token text; v_exp timestamptz;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_o from public.orders where id = p_order for update;
  if v_o.fulfilment <> 'pickup' or v_o.status <> 'PICKUP_AWAITING_HANDOVER' then
    raise exception 'invalid_transition' using errcode = '22023';
  end if;
  update public.pickup_qr_codes set invalidated_at = now() where order_id = p_order and used_at is null and invalidated_at is null;
  v_token := upper(encode(extensions.gen_random_bytes(10), 'hex'));
  v_exp := now() + interval '10 minutes';
  insert into public.pickup_qr_codes (order_id, created_by, token_hash, expires_at)
    values (p_order, v_actor, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_exp);
  perform app_private.audit_write(v_actor, 'pickup_qr.shop_opened', 'order', p_order::text, '{}'::jsonb);
  return jsonb_build_object('token', v_token, 'expires_at', v_exp);
end $$;

-- function: vendor_post_location(double precision, double precision, double precision)
CREATE FUNCTION public.vendor_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_vendor uuid;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select vs.vendor_id into v_vendor from public.vendor_staff vs where vs.user_id = v_actor limit 1;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor);
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    return jsonb_build_object('accepted', false, 'reason', 'invalid');
  end if;
  if p_accuracy is null or p_accuracy < 0 or p_accuracy > 1000 then
    return jsonb_build_object('accepted', false, 'reason', 'inaccurate');
  end if;
  insert into public.vendor_location_current (vendor_id, lat, lng, accuracy_m, observed_at)
    values (v_vendor, p_lat, p_lng, p_accuracy, now())
    on conflict (vendor_id) do update set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, observed_at = now();
  return jsonb_build_object('accepted', true);
end $$;

-- function: vendor_remove_banner(uuid)
CREATE FUNCTION public.vendor_remove_banner(p_vendor uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  delete from public.vendor_banners where vendor_id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.banner_removed', 'vendor', p_vendor::text, '{}'::jsonb);
end $$;

-- function: vendor_remove_product_image(uuid)
CREATE FUNCTION public.vendor_remove_product_image(p_product uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_vendor uuid; v_actor uuid := (select auth.uid());
begin
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor);
  delete from public.product_images where product_id = p_product;
  perform app_private.audit_write(v_actor, 'product.image_removed', 'product', p_product::text, '{}'::jsonb);
end $$;

-- function: vendor_remove_staff(uuid, uuid)
CREATE FUNCTION public.vendor_remove_staff(p_vendor uuid, p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_n int;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  delete from public.vendor_staff where vendor_id = p_vendor and user_id = p_user and staff_role = 'staff';
  get diagnostics v_n = row_count;
  if v_n = 0 then return; end if;
  if not exists (select 1 from public.vendor_staff where user_id = p_user) then
    update public.role_assignments set status = 'revoked', revoked_at = now(), revoked_by = v_actor
     where user_id = p_user and role = 'vendor_staff' and status = 'active';
  end if;
  perform app_private.audit_write(v_actor, 'vendor.staff_removed', 'vendor', p_vendor::text, jsonb_build_object('user_id', p_user));
end $$;

-- function: vendor_rider_bind(uuid, uuid)
CREATE FUNCTION public.vendor_rider_bind(p_id uuid, p_user uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  update public.vendor_riders set rider_user_id = p_user where id = p_id and rider_user_id is null and revoked_at is null;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
end $$;

-- function: vendor_rider_code_generate(uuid)
CREATE FUNCTION public.vendor_rider_code_generate(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_code text; v_exp timestamptz := now() + interval '10 minutes'; v_try int := 0;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if (select count(*) from public.vendor_riders where vendor_id = p_vendor and revoked_at is null and claimed_at is not null) >= 20 then
    raise exception 'too_many_riders' using errcode = '22023';
  end if;
  if (select count(*) from public.rider_join_codes where vendor_id = p_vendor and used_at is null and expires_at > now()) >= 5 then
    raise exception 'too_many_codes' using errcode = '22023';
  end if;
  delete from public.rider_join_codes where expires_at < now() - interval '1 day';
  loop
    v_code := lpad((((get_byte(extensions.gen_random_bytes(3), 0) * 65536 + get_byte(extensions.gen_random_bytes(3), 1) * 256
                      + get_byte(extensions.gen_random_bytes(3), 2)) % 900000) + 100000)::text, 6, '0');
    begin
      insert into public.rider_join_codes (vendor_id, code, expires_at, created_by) values (p_vendor, v_code, v_exp, v_actor);
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 20 then raise exception 'could not allocate a code'; end if;
    end;
  end loop;
  perform app_private.audit_write(v_actor, 'vendor.rider_code_made', 'vendor', p_vendor::text, '{}'::jsonb);
  return jsonb_build_object('code', v_code, 'expires_at', v_exp);
end $$;

-- function: vendor_rider_codes_active(uuid)
CREATE FUNCTION public.vendor_rider_codes_active(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  return coalesce((select jsonb_agg(jsonb_build_object('code', c.code, 'expires_at', c.expires_at) order by c.created_at desc)
                     from public.rider_join_codes c where c.vendor_id = p_vendor and c.used_at is null and c.expires_at > now()), '[]'::jsonb);
end $$;

-- function: vendor_rider_discard(uuid)
CREATE FUNCTION public.vendor_rider_discard(p_id uuid) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$ delete from public.vendor_riders where id = p_id and rider_user_id is null $$;

-- function: vendor_rider_list(uuid)
CREATE FUNCTION public.vendor_rider_list(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'email', x.email, 'phone', x.phone,
            'code', case when x.claimed_at is null then x.code end, 'linked', x.claimed_at is not null,
            'claimed_at', x.claimed_at, 'created_at', x.created_at) order by x.created_at), '[]'::jsonb)
            from (select r.* from public.vendor_riders r where r.vendor_id = p_vendor and r.revoked_at is null order by r.created_at limit 50) x);
end $$;

-- function: vendor_rider_locations(uuid)
CREATE FUNCTION public.vendor_rider_locations(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor);
  return coalesce((select jsonb_agg(jsonb_build_object('id', vr.id, 'rider_id', vr.rider_user_id, 'name', rp.full_name, 'phone', rp.contact_phone,
            'on_shift', exists (select 1 from public.rider_shifts s where s.rider_id = vr.rider_user_id and s.ended_at is null),
            'lat', l.lat, 'lng', l.lng, 'age_seconds', case when l.observed_at is null then null else round(extract(epoch from (now() - l.observed_at))) end)
            order by rp.full_name)
          from public.vendor_riders vr join public.rider_profiles rp on rp.user_id = vr.rider_user_id
          left join public.rider_location_current l on l.rider_id = vr.rider_user_id
         where vr.vendor_id = p_vendor and vr.claimed_at is not null and vr.revoked_at is null), '[]'::jsonb);
end $$;

-- function: vendor_rider_map(uuid)
CREATE FUNCTION public.vendor_rider_map(p_order uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
        v_r public.rider_location_current%rowtype; v_v public.vendor_location_current%rowtype;
        v_stale int := app_private.setting_int('location_stale_after_seconds', 90)::int;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found or not exists (select 1 from public.vendor_staff vs where vs.vendor_id = v_o.vendor_id and vs.user_id = v_actor) then
    return jsonb_build_object('active', false);
  end if;
  select * into v_a from public.delivery_assignments where order_id = p_order and status = 'accepted';
  if not found or v_o.status <> 'RIDER_ASSIGNED' then return jsonb_build_object('active', false); end if;
  select * into v_r from public.rider_location_current where rider_id = v_a.rider_id;
  select * into v_v from public.vendor_location_current where vendor_id = v_o.vendor_id;
  return jsonb_build_object('active', true,
    'rider_name', (select rp.full_name from public.rider_profiles rp where rp.user_id = v_a.rider_id),
    'rider', case when v_r.rider_id is null then null else jsonb_build_object('lat', v_r.lat, 'lng', v_r.lng,
        'age_seconds', round(extract(epoch from (now() - v_r.observed_at))),
        'stale', extract(epoch from (now() - v_r.observed_at)) > v_stale) end,
    'shop', case when v_v.vendor_id is null then null else jsonb_build_object('lat', v_v.lat, 'lng', v_v.lng) end);
end $$;

-- function: vendor_rider_pickup_signed(uuid, uuid, bytea)
CREATE FUNCTION public.vendor_rider_pickup_signed(p_actor uuid, p_order uuid, p_rider_sig bytea) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_o public.orders%rowtype; v_a public.delivery_assignments%rowtype;
begin
  if p_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  perform app_private.lock_order_row(p_order);
  select * into v_o from public.orders where id = p_order;
  if not found or not exists (select 1 from public.vendor_staff vs where vs.vendor_id = v_o.vendor_id and vs.user_id = p_actor) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_a from public.delivery_assignments where order_id = p_order and status = 'accepted' for update;
  if not found or v_o.status <> 'RIDER_ASSIGNED' then return jsonb_build_object('ok', false, 'reason', 'no_pending_pickup'); end if;
  if v_a.rider_id = p_actor then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_rider_sig is null or octet_length(p_rider_sig) not between 100 and 300000 then
    raise exception 'signature_required' using errcode = '22023';
  end if;
  insert into public.rider_pickup_signatures (assignment_id, order_id, signature_png, recorded_by)
    values (v_a.id, p_order, p_rider_sig, p_actor);
  update public.assignment_tokens set invalidated_at = now() where assignment_id = v_a.id and used_at is null and invalidated_at is null;
  update public.delivery_assignments set status = 'picked_up', picked_up_at = now() where id = v_a.id;
  perform app_private.step_order(p_order, 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', p_actor, 'rider_signed_pickup');
  perform app_private.audit_write(p_actor, 'rider_handover.confirmed', 'order', p_order::text,
    jsonb_build_object('assignment', v_a.id, 'channel', 'signature'));
  return jsonb_build_object('ok', true, 'order_number', v_o.order_number);
end $$;

-- function: vendor_rider_reserve(uuid, text, text, text)
CREATE FUNCTION public.vendor_rider_reserve(p_vendor uuid, p_name text, p_phone text, p_email text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
declare v_actor uuid := (select auth.uid()); v_code text; v_id uuid; v_try int := 0;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_name is null or char_length(btrim(p_name)) < 2 or char_length(btrim(p_name)) > 60 then raise exception 'invalid_name' using errcode = '22023'; end if;
  if p_phone is null or p_phone !~ '^[0-9+() -]{7,20}$' then raise exception 'invalid_phone' using errcode = '22023'; end if;
  if p_email is null or p_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(p_email) > 254 then raise exception 'invalid_email' using errcode = '22023'; end if;
  if (select count(*) from public.vendor_riders where vendor_id = p_vendor and revoked_at is null) >= 20 then raise exception 'too_many_riders' using errcode = '22023'; end if;
  loop
    v_code := lpad(((get_byte(extensions.gen_random_bytes(3), 0) * 65536 + get_byte(extensions.gen_random_bytes(3), 1) * 256 + get_byte(extensions.gen_random_bytes(3), 2)) % 90000 + 10000)::text, 5, '0');
    begin
      insert into public.vendor_riders (vendor_id, name, code, email, phone) values (p_vendor, btrim(p_name), v_code, lower(btrim(p_email)), btrim(p_phone)) returning id into v_id;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 20 then raise exception 'could not allocate a code'; end if;
    end;
  end loop;
  perform app_private.audit_write(v_actor, 'vendor.rider_added', 'vendor', p_vendor::text, jsonb_build_object('vendor_rider', v_id));
  return jsonb_build_object('id', v_id, 'code', v_code);
end $_$;

-- function: vendor_rider_revoke(uuid, uuid)
CREATE FUNCTION public.vendor_rider_revoke(p_vendor uuid, p_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_r public.vendor_riders%rowtype; r record;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  select * into v_r from public.vendor_riders where id = p_id and vendor_id = p_vendor and revoked_at is null for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  update public.vendor_riders set revoked_at = now() where id = p_id;
  -- a rider the shop made stops being a rider when the shop removes them
  if v_r.claimed_at is not null and v_r.rider_user_id is not null then
    perform app_private.lock_rider(v_r.rider_user_id);
    update public.rider_profiles set status = 'suspended' where user_id = v_r.rider_user_id;
    update public.role_assignments set status = 'revoked', revoked_by = v_actor, revoked_at = now()
     where user_id = v_r.rider_user_id and role = 'rider' and status = 'active';
    for r in select id from public.delivery_assignments where rider_id = v_r.rider_user_id and status = 'accepted' loop
      perform app_private.release_assignment(r.id, 'rider_suspended', v_actor);
    end loop;
    for r in select id, order_id from public.delivery_assignments where rider_id = v_r.rider_user_id and status in ('picked_up', 'en_route') loop
      insert into public.rider_issues (assignment_id, order_id, rider_id, reason, note)
        values (r.id, r.order_id, v_r.rider_user_id, 'ops_flag', 'rider removed by the shop while delivery in progress');
    end loop;
    update public.rider_shifts set ended_at = now(), end_reason = 'suspended' where rider_id = v_r.rider_user_id and ended_at is null;
    delete from public.rider_location_current where rider_id = v_r.rider_user_id;
  end if;
  perform app_private.audit_write(v_actor, 'vendor.rider_removed', 'vendor', p_vendor::text, jsonb_build_object('vendor_rider', p_id));
end $$;

-- function: vendor_save_bank(uuid, text, text, text, text, text)
CREATE FUNCTION public.vendor_save_bank(p_vendor uuid, p_bank_code text, p_bank_name text, p_cipher text, p_last4 text, p_name text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_actor uuid := (select auth.uid());
  old public.vendor_bank_accounts%rowtype; v_had boolean; v_same boolean; v_ready timestamptz; v_shop text;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  select * into old from public.vendor_bank_accounts where vendor_id = p_vendor for update;
  v_had := found;
  v_same := v_had and old.bank_code = btrim(p_bank_code) and old.account_last4 = p_last4 and old.account_name = btrim(p_name);
  -- the same account typed again changes nothing; another one is paid into after the waiting time, also when Creed took the old one off the record
  v_ready := case when v_same then old.ready_at else app_private.bank_ready_from(v_actor, v_had or exists (select 1 from public.audit_events a
               where a.entity_type = 'vendor' and a.entity_id = p_vendor::text and a.action = 'vendor.bank_unlocked' and a.occurred_at > now() - interval '30 days')) end;
  if v_had then
    update public.vendor_bank_accounts set bank_code = btrim(p_bank_code), bank_name = btrim(p_bank_name),
      account_name = btrim(p_name), account_cipher = p_cipher, account_last4 = p_last4, verified_by = v_actor,
      verified_at = now(), paystack_subaccount_code = null, ready_at = v_ready
      where vendor_id = p_vendor;
    perform app_private.audit_write(v_actor, 'vendor.bank_changed', 'vendor', p_vendor::text,
      jsonb_build_object('from_ending', old.account_last4, 'to_ending', p_last4, 'bank', btrim(p_bank_name)));
  else
    insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4, verified_by, ready_at)
      values (p_vendor, btrim(p_bank_code), btrim(p_bank_name), btrim(p_name), p_cipher, p_last4, v_actor, v_ready);
    perform app_private.audit_write(v_actor, 'vendor.bank_verified', 'vendor', p_vendor::text,
      jsonb_build_object('bank', btrim(p_bank_name), 'account_ending', p_last4));
  end if;
  if not v_same and (v_had or v_ready is not null) then
    select v.name into v_shop from public.vendors v where v.id = p_vendor;
    perform app_private.bank_was_changed(v_actor, v_shop, btrim(p_bank_name), p_last4, v_ready, '/vendor/earnings', '/admin/vendors/' || p_vendor::text);
  end if;
  return jsonb_build_object('saved', true, 'replaced', v_had, 'old_subaccount', old.paystack_subaccount_code, 'ready_at', v_ready);
end $$;

-- function: vendor_set_auto_ready(uuid, boolean, integer)
CREATE FUNCTION public.vendor_set_auto_ready(p_vendor uuid, p_enabled boolean, p_minutes integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_enabled and (p_minutes is null or p_minutes not in (30, 60, 90, 120, 180)) then raise exception 'invalid_minutes' using errcode = '22023'; end if;
  update public.vendors set auto_ready_enabled = coalesce(p_enabled, false), auto_ready_minutes = case when p_enabled then p_minutes end where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.auto_ready', 'vendor', p_vendor::text, jsonb_build_object('enabled', coalesce(p_enabled, false), 'minutes', p_minutes));
end $$;

-- function: vendor_set_banner(uuid, bytea)
CREATE FUNCTION public.vendor_set_banner(p_vendor uuid, p_jpeg bytea) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_jpeg is null or octet_length(p_jpeg) not between 500 and 600000
     or get_byte(p_jpeg, 0) <> 255 or get_byte(p_jpeg, 1) <> 216 or get_byte(p_jpeg, 2) <> 255 then
    raise exception 'invalid_image' using errcode = '22023';
  end if;
  insert into public.vendor_banners (vendor_id, jpeg) values (p_vendor, p_jpeg)
    on conflict (vendor_id) do update set jpeg = excluded.jpeg, updated_at = now();
  perform app_private.audit_write(v_actor, 'vendor.banner_set', 'vendor', p_vendor::text, '{}'::jsonb);
end $$;

-- function: vendor_set_categories(uuid, uuid, uuid[], text)
CREATE FUNCTION public.vendor_set_categories(p_vendor uuid, p_main uuid, p_extra uuid[], p_other text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_ids uuid[];
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if not exists (select 1 from public.categories c where c.id = p_main and c.is_active) then
    raise exception 'unknown_category' using errcode = '22023';
  end if;
  v_ids := array[p_main] || coalesce((select array_agg(distinct c.id) from public.categories c
                                        where c.id = any (coalesce(p_extra, '{}')) and c.is_active and c.id <> p_main), '{}');
  if cardinality(v_ids) > 9 then raise exception 'too_many_categories' using errcode = '22023'; end if;
  update public.vendors set category_id = p_main, other_category = nullif(btrim(coalesce(p_other, '')), ''), updated_at = now() where id = p_vendor;
  delete from public.vendor_categories where vendor_id = p_vendor and category_id <> all (v_ids);
  insert into public.vendor_categories (vendor_id, category_id) select p_vendor, x from unnest(v_ids) as x on conflict do nothing;
  perform app_private.audit_write((select auth.uid()), 'vendor.categories_changed', 'vendor', p_vendor::text, jsonb_build_object('categories', cardinality(v_ids)));
end $$;

-- function: vendor_set_delivery_fee(uuid, integer)
CREATE FUNCTION public.vendor_set_delivery_fee(p_vendor uuid, p_kobo integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid());
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_kobo is null or p_kobo < 0 or p_kobo > 50000 then raise exception 'invalid_delivery_fee' using errcode = '22023'; end if;
  update public.vendors set delivery_fee_kobo = p_kobo, updated_at = now() where id = p_vendor;
  perform app_private.audit_write(v_actor, 'vendor.delivery_fee_set', 'vendor', p_vendor::text, jsonb_build_object('kobo', p_kobo));
end $$;

-- function: vendor_set_hours(uuid, jsonb)
CREATE FUNCTION public.vendor_set_hours(p_vendor uuid, p_hours jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  e jsonb; v_count int; v_wd smallint; v_o time; v_c time;
  starts int[] := '{}'; durs int[] := '{}'; s int; d int; mo int; mc int; j int; k int;
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  if p_hours is null or jsonb_typeof(p_hours) <> 'array' then raise exception 'hours must be an array' using errcode = '22023'; end if;
  v_count := jsonb_array_length(p_hours);
  if v_count > 28 then raise exception 'too many intervals' using errcode = '22023'; end if;
  for e in select * from jsonb_array_elements(p_hours) loop
    begin
      v_wd := (e->>'weekday')::smallint; v_o := (e->>'opens')::time; v_c := (e->>'closes')::time;
    exception when others then
      raise exception 'invalid interval' using errcode = '22023';
    end;
    if v_wd is null or v_o is null or v_c is null or v_wd not between 0 and 6 then
      raise exception 'invalid interval' using errcode = '22023';
    end if;
    mo := extract(hour from v_o)::int * 60 + extract(minute from v_o)::int;
    mc := extract(hour from v_c)::int * 60 + extract(minute from v_c)::int;
    s := v_wd * 1440 + mo;
    d := case when mc > mo then mc - mo else 1440 - mo + mc end;
    -- no two intervals may overlap, counting those that run past midnight (and the week wrapping round)
    for j in 1 .. coalesce(array_length(starts, 1), 0) loop
      foreach k in array array[-10080, 0, 10080] loop
        if s < starts[j] + k + durs[j] and starts[j] + k < s + d then
          raise exception 'overlapping intervals' using errcode = '22023';
        end if;
      end loop;
    end loop;
    starts := starts || s; durs := durs || d;
  end loop;
  delete from public.store_hours where vendor_id = p_vendor;
  insert into public.store_hours (vendor_id, weekday, opens, closes)
    select p_vendor, (x->>'weekday')::smallint, (x->>'opens')::time, (x->>'closes')::time from jsonb_array_elements(p_hours) x;
  perform app_private.audit_write((select auth.uid()), 'vendor.hours_updated', 'vendor', p_vendor::text,
    jsonb_build_object('intervals', v_count));
end $$;

-- function: vendor_set_product_image(uuid, bytea)
CREATE FUNCTION public.vendor_set_product_image(p_product uuid, p_jpeg bytea) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_vendor uuid; v_actor uuid := (select auth.uid());
begin
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor);
  if p_jpeg is null or octet_length(p_jpeg) not between 500 and 400000
     or get_byte(p_jpeg, 0) <> 255 or get_byte(p_jpeg, 1) <> 216 or get_byte(p_jpeg, 2) <> 255 then
    raise exception 'invalid_image' using errcode = '22023';
  end if;
  insert into public.product_images (product_id, jpeg) values (p_product, p_jpeg)
    on conflict (product_id) do update set jpeg = excluded.jpeg, updated_at = now();
  perform app_private.audit_write(v_actor, 'product.image_set', 'product', p_product::text, '{}'::jsonb);
end $$;

-- function: vendor_set_temporarily_closed(uuid, boolean)
CREATE FUNCTION public.vendor_set_temporarily_closed(p_vendor uuid, p_closed boolean) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  update public.vendors set temporarily_closed = coalesce(p_closed, false) where id = p_vendor;
  perform app_private.audit_write((select auth.uid()), 'vendor.closed_flag', 'vendor', p_vendor::text,
    jsonb_build_object('closed', coalesce(p_closed, false)));
end $$;

-- function: vendor_settlement_summary(uuid)
CREATE FUNCTION public.vendor_settlement_summary(p_vendor uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_bps bigint := app_private.setting_int('vendor_commission_bps', 500); v_pend_base bigint; v_pend_n bigint;
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not app_private.is_vendor_member(p_vendor) then raise exception 'forbidden' using errcode = '42501'; end if;
  select p.base, p.n into v_pend_base, v_pend_n from app_private.vendor_pending_sales(p_vendor) p;
  return jsonb_build_object(
    'rates', jsonb_build_object('commission_bps', v_bps),
    'finalised', (select jsonb_build_object(
        'orders', count(*),
        'gross_sales_kobo', coalesce(sum(l.base_kobo), 0),
        'commission_kobo', coalesce(sum(l.commission_kobo), 0),
        'refunded_sales_kobo', coalesce(sum(a.base), 0),
        'commission_reversed_kobo', coalesce(sum(a.comm), 0),
        'payable_kobo', coalesce(sum(l.base_kobo - l.commission_kobo - coalesce(a.base, 0) + coalesce(a.comm, 0)), 0),
        'delivery_fees_kobo', coalesce(sum(l.delivery_fee_kobo), 0))
      from public.order_settlement_lines l
      left join lateral (select sum(base_reversed_kobo) as base, sum(commission_reversed_kobo) as comm
                           from public.order_settlement_adjustments j where j.line_id = l.id) a on true
     where l.vendor_id = p_vendor),
    'pending', jsonb_build_object('orders', v_pend_n, 'gross_sales_kobo', v_pend_base,
                                  'estimated_commission_kobo', app_private.round_bps(v_pend_base, v_bps)),
    'recent', (select coalesce(jsonb_agg(jsonb_build_object(
        'order_id', z.order_id, 'order_number', z.order_number, 'completed_at', z.created_at, 'gross_kobo', z.base_kobo,
        'commission_kobo', z.commission_kobo, 'commission_bps', z.commission_bps, 'refunded_kobo', z.rb, 'commission_reversed_kobo', z.rc,
        'payable_kobo', z.base_kobo - z.commission_kobo - z.rb + z.rc, 'delivery_fee_kobo', z.delivery_fee_kobo) order by z.created_at desc), '[]'::jsonb)
      from (select l.*, o.order_number,
                   coalesce((select sum(base_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0) as rb,
                   coalesce((select sum(commission_reversed_kobo) from public.order_settlement_adjustments j where j.line_id = l.id), 0) as rc
              from public.order_settlement_lines l join public.orders o on o.id = l.order_id
             where l.vendor_id = p_vendor order by l.created_at desc limit 50) z));
end $$;

-- function: vendor_transition_order(uuid, text, text)
CREATE FUNCTION public.vendor_transition_order(p_order uuid, p_action text, p_reason text DEFAULT NULL::text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := (select auth.uid()); v_o public.orders%rowtype;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  select * into v_o from public.orders where id = p_order;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_o.vendor_id);
  select * into v_o from public.orders where id = p_order for update;

  if p_action = 'accept' then
    perform app_private.step_order(p_order, 'PAID', 'ACCEPTED', v_actor, 'vendor_accepted');
    perform app_private.step_order(p_order, 'ACCEPTED', 'PREPARING', v_actor, 'vendor_preparing');
  elsif p_action = 'reject' then
    if p_reason is null or char_length(btrim(p_reason)) < 3 then raise exception 'reason_required' using errcode = '22023'; end if;
    perform app_private.step_order(p_order, 'PAID', 'CANCELLED', v_actor, 'vendor_rejected: ' || left(btrim(p_reason), 200));
    perform app_private.release_order_stock(p_order);
  elsif p_action = 'start_preparing' then
    if v_o.status <> 'PREPARING' then
      perform app_private.step_order(p_order, 'ACCEPTED', 'PREPARING', v_actor, 'vendor_preparing');
    end if;
  elsif p_action = 'mark_ready' then
    perform app_private.ready_order(p_order, v_actor, 'vendor_ready');
  else
    raise exception 'invalid_action' using errcode = '22023';
  end if;
  perform app_private.audit_write(v_actor, 'order.' || p_action, 'order', p_order::text, '{}'::jsonb);
  return (select status from public.orders where id = p_order);
end $$;

-- function: vendor_update_profile(uuid, text, text, text, integer)
CREATE FUNCTION public.vendor_update_profile(p_vendor uuid, p_description text, p_phone text, p_pickup text, p_prep integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  perform app_private.require_vendor_actor(p_vendor, true);
  update public.vendors set description = btrim(p_description), contact_phone = btrim(p_phone),
    pickup_location_text = btrim(p_pickup), prep_minutes = p_prep where id = p_vendor;
  perform app_private.audit_write((select auth.uid()), 'vendor.profile_updated', 'vendor', p_vendor::text, '{}'::jsonb);
end $$;

-- function: wishlist_contains(uuid)
CREATE FUNCTION public.wishlist_contains(p_product uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_customer();
begin
  return exists (select 1 from public.wishlist_items where user_id = v_actor and product_id = p_product);
end $$;

-- function: wishlist_list()
CREATE FUNCTION public.wishlist_list() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_customer();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price_kobo', p.price_kobo,
            'available', p.is_available and (p.stock_quantity is null or p.stock_quantity > 0),
            'vendor_slug', v.slug, 'vendor_name', v.name, 'open_now', app_private.vendor_is_open(v.id)) order by w.created_at desc), '[]'::jsonb)
          from public.wishlist_items w join public.products p on p.id = w.product_id join public.vendors v on v.id = p.vendor_id
          where w.user_id = v_actor and p.status = 'active' and v.status = 'approved');
end $$;

-- function: wishlist_toggle(uuid)
CREATE FUNCTION public.wishlist_toggle(p_product uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare v_actor uuid := app_private.require_customer();
begin
  if exists (select 1 from public.wishlist_items where user_id = v_actor and product_id = p_product) then
    delete from public.wishlist_items where user_id = v_actor and product_id = p_product;
    return false;
  end if;
  if not exists (select 1 from public.products p join public.vendors v on v.id = p.vendor_id
                 where p.id = p_product and p.status = 'active' and v.status = 'approved') then
    raise exception 'unknown product' using errcode = 'P0002';
  end if;
  if (select count(*) from public.wishlist_items where user_id = v_actor) >= 100 then
    raise exception 'wishlist_full' using errcode = '22023';
  end if;
  insert into public.wishlist_items (user_id, product_id) values (v_actor, p_product);
  return true;
end $$;

-- table: rate_limit_events
CREATE TABLE app_private.rate_limit_events (
    id bigint NOT NULL,
    key text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: rate_limit_events_id_seq
ALTER TABLE app_private.rate_limit_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME app_private.rate_limit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: account_erasures
CREATE TABLE public.account_erasures (
    user_id uuid NOT NULL,
    erased_at timestamp with time zone DEFAULT now() NOT NULL,
    erased_by uuid,
    reason text NOT NULL,
    data_request_id uuid,
    retained jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT account_erasures_reason_check CHECK (((char_length(reason) >= 10) AND (char_length(reason) <= 500)))
);

-- table: approved_delivery_points
CREATE TABLE public.approved_delivery_points (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    instructions text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    lat double precision,
    lng double precision,
    geofence_radius_m integer,
    is_synthetic boolean DEFAULT true NOT NULL,
    CONSTRAINT approved_delivery_points_geofence_radius_m_check CHECK (((geofence_radius_m IS NULL) OR ((geofence_radius_m >= 10) AND (geofence_radius_m <= 500)))),
    CONSTRAINT approved_delivery_points_instructions_check CHECK (((instructions IS NULL) OR (char_length(instructions) <= 200))),
    CONSTRAINT approved_delivery_points_label_check CHECK (((char_length(label) >= 3) AND (char_length(label) <= 80))),
    CONSTRAINT approved_delivery_points_lat_check CHECK (((lat IS NULL) OR ((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision)))),
    CONSTRAINT approved_delivery_points_lng_check CHECK (((lng IS NULL) OR ((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision)))),
    CONSTRAINT delivery_point_geo_pair CHECK (((lat IS NULL) = (lng IS NULL)))
);

-- table: assignment_tokens
CREATE TABLE public.assignment_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assignment_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    invalidated_at timestamp with time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: audit_events
CREATE TABLE public.audit_events (
    id bigint NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    entity_type text,
    entity_id text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    request_id text,
    CONSTRAINT audit_events_action_check CHECK (((char_length(action) >= 3) AND (char_length(action) <= 80)))
);

-- sequence: audit_events_id_seq
ALTER TABLE public.audit_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: cart_items
CREATE TABLE public.cart_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity integer NOT NULL,
    selected_option_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT cart_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 100)))
);

-- table: carts
CREATE TABLE public.carts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    vendor_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: case_events
CREATE TABLE public.case_events (
    id bigint NOT NULL,
    case_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    from_status text,
    to_status text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: case_events_id_seq
ALTER TABLE public.case_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.case_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: case_statements
CREATE TABLE public.case_statements (
    id bigint NOT NULL,
    case_id uuid NOT NULL,
    author_id uuid NOT NULL,
    party text NOT NULL,
    visibility text DEFAULT 'parties'::text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT case_statements_body_check CHECK (((char_length(body) >= 3) AND (char_length(body) <= 1000))),
    CONSTRAINT case_statements_internal_support CHECK (((visibility = 'parties'::text) OR (party = 'support'::text))),
    CONSTRAINT case_statements_party_check CHECK ((party = ANY (ARRAY['customer'::text, 'vendor'::text, 'rider'::text, 'support'::text]))),
    CONSTRAINT case_statements_visibility_check CHECK ((visibility = ANY (ARRAY['parties'::text, 'internal'::text])))
);

-- sequence: case_statements_id_seq
ALTER TABLE public.case_statements ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.case_statements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: categories
CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_food boolean DEFAULT false NOT NULL,
    CONSTRAINT categories_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 60))),
    CONSTRAINT categories_slug_check CHECK ((slug ~ '^[a-z0-9-]{2,40}$'::text))
);

-- table: code_lookup_attempts
CREATE TABLE public.code_lookup_attempts (
    id bigint NOT NULL,
    actor_id uuid NOT NULL,
    succeeded boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: code_lookup_attempts_id_seq
ALTER TABLE public.code_lookup_attempts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.code_lookup_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: contact_messages
CREATE TABLE public.contact_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    subject text NOT NULL,
    message text NOT NULL,
    status text DEFAULT 'new'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    handled_by uuid,
    handled_at timestamp with time zone,
    CONSTRAINT contact_messages_email_check CHECK (((char_length(email) >= 5) AND (char_length(email) <= 254))),
    CONSTRAINT contact_messages_message_check CHECK (((char_length(message) >= 10) AND (char_length(message) <= 2000))),
    CONSTRAINT contact_messages_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 80))),
    CONSTRAINT contact_messages_status_check CHECK ((status = ANY (ARRAY['new'::text, 'read'::text, 'closed'::text]))),
    CONSTRAINT contact_messages_subject_check CHECK (((char_length(subject) >= 3) AND (char_length(subject) <= 100)))
);

-- table: customer_location_current
CREATE TABLE public.customer_location_current (
    order_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    accuracy_m double precision NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_location_current_accuracy_m_check CHECK ((accuracy_m >= (0)::double precision)),
    CONSTRAINT customer_location_current_lat_check CHECK (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision))),
    CONSTRAINT customer_location_current_lng_check CHECK (((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision)))
);

-- table: data_requests
CREATE TABLE public.data_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    detail text,
    status text DEFAULT 'open'::text NOT NULL,
    response_note text,
    handled_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    handled_at timestamp with time zone,
    CONSTRAINT data_requests_detail_check CHECK (((detail IS NULL) OR (char_length(detail) <= 500))),
    CONSTRAINT data_requests_handled_shape CHECK (((status = ANY (ARRAY['completed'::text, 'declined'::text])) = (handled_at IS NOT NULL))),
    CONSTRAINT data_requests_kind_check CHECK ((kind = ANY (ARRAY['access'::text, 'correction'::text, 'deletion'::text, 'closure'::text, 'other'::text]))),
    CONSTRAINT data_requests_response_note_check CHECK (((response_note IS NULL) OR (char_length(response_note) <= 500))),
    CONSTRAINT data_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'completed'::text, 'declined'::text])))
);

-- table: delivery_locations
CREATE TABLE public.delivery_locations (
    order_id uuid NOT NULL,
    assignment_id uuid,
    rider_id uuid,
    vendor_id uuid,
    lat double precision,
    lng double precision,
    accuracy_m double precision,
    observed_at timestamp with time zone,
    point_label text,
    source text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_locations_source_check CHECK ((source = ANY (ARRAY['rider_phone'::text, 'delivery_point'::text, 'none'::text])))
);

-- table: delivery_proof_sessions
CREATE TABLE public.delivery_proof_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    created_by uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    invalidated_at timestamp with time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: delivery_qr_codes
CREATE TABLE public.delivery_qr_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    assignment_id uuid NOT NULL,
    created_by uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    invalidated_at timestamp with time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: handover_evidence
CREATE TABLE public.handover_evidence (
    order_id uuid NOT NULL,
    recipient_name text NOT NULL,
    signature_png bytea,
    signature_sha256 text NOT NULL,
    completed_by uuid NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    capture_method text DEFAULT 'drawn'::text NOT NULL,
    typed_text text,
    evidence_kind text DEFAULT 'pickup'::text NOT NULL,
    assignment_id uuid,
    proof_session_id uuid,
    arrival_detected_at timestamp with time zone,
    rider_signature_png bytea,
    confirmation_channel text DEFAULT 'customer_signature'::text NOT NULL,
    CONSTRAINT handover_evidence_capture_method_check CHECK ((capture_method = ANY (ARRAY['drawn'::text, 'typed_acknowledgement'::text, 'qr'::text]))),
    CONSTRAINT handover_evidence_confirmation_channel_check CHECK ((confirmation_channel = ANY (ARRAY['customer_signature'::text, 'rider_phone'::text, 'qr'::text]))),
    CONSTRAINT handover_evidence_evidence_kind_check CHECK ((evidence_kind = ANY (ARRAY['pickup'::text, 'delivery'::text]))),
    CONSTRAINT handover_evidence_kind_shape CHECK ((((evidence_kind = 'delivery'::text) = ((assignment_id IS NOT NULL) AND (proof_session_id IS NOT NULL))) AND ((evidence_kind = 'pickup'::text) OR (capture_method = ANY (ARRAY['drawn'::text, 'qr'::text]))))),
    CONSTRAINT handover_evidence_method_shape CHECK ((((capture_method = 'drawn'::text) AND (signature_png IS NOT NULL) AND ((octet_length(signature_png) >= 300) AND (octet_length(signature_png) <= 400000)) AND (typed_text IS NULL)) OR ((capture_method = 'typed_acknowledgement'::text) AND (signature_png IS NULL) AND (typed_text IS NOT NULL) AND ((char_length(typed_text) >= 2) AND (char_length(typed_text) <= 120))) OR ((capture_method = 'qr'::text) AND (signature_png IS NULL) AND (typed_text IS NULL)))),
    CONSTRAINT handover_evidence_recipient_name_check CHECK (((char_length(recipient_name) >= 2) AND (char_length(recipient_name) <= 80))),
    CONSTRAINT handover_evidence_rider_signature_png_check CHECK (((rider_signature_png IS NULL) OR ((octet_length(rider_signature_png) >= 300) AND (octet_length(rider_signature_png) <= 400000))))
);

-- table: job_runs
CREATE TABLE public.job_runs (
    id bigint NOT NULL,
    job text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone DEFAULT now() NOT NULL,
    ok boolean NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT job_runs_job_check CHECK ((job = ANY (ARRAY['expire-orders'::text, 'purge-location'::text, 'process-notifications'::text, 'release-payouts'::text, 'dispatch-notifications'::text, 'settle-refunds'::text, 'birthdays'::text, 'cart-reminders'::text])))
);

-- sequence: job_runs_id_seq
ALTER TABLE public.job_runs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.job_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: ledger_entries
CREATE TABLE public.ledger_entries (
    id bigint NOT NULL,
    order_id uuid,
    transaction_id uuid,
    entry_type text NOT NULL,
    amount_kobo bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    refund_id uuid,
    CONSTRAINT ledger_entries_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT ledger_entries_entry_type_check CHECK ((entry_type = ANY (ARRAY['payment_received'::text, 'refund_paid'::text])))
);

-- sequence: ledger_entries_id_seq
ALTER TABLE public.ledger_entries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.ledger_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: notification_deliveries
CREATE TABLE public.notification_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    outbox_id uuid NOT NULL,
    channel text NOT NULL,
    delivered_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: notification_dispatch
CREATE TABLE public.notification_dispatch (
    notification_id uuid NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    email_status text DEFAULT 'pending'::text NOT NULL,
    push_status text DEFAULT 'pending'::text NOT NULL,
    last_error text,
    done_at timestamp with time zone,
    CONSTRAINT dispatch_done_shape CHECK (((done_at IS NOT NULL) = ((email_status <> 'pending'::text) AND (push_status <> 'pending'::text)))),
    CONSTRAINT notification_dispatch_attempts_check CHECK (((attempts >= 1) AND (attempts <= 3))),
    CONSTRAINT notification_dispatch_email_status_check CHECK ((email_status = ANY (ARRAY['pending'::text, 'sent'::text, 'skipped'::text, 'failed'::text]))),
    CONSTRAINT notification_dispatch_last_error_check CHECK (((last_error IS NULL) OR (char_length(last_error) <= 300))),
    CONSTRAINT notification_dispatch_push_status_check CHECK ((push_status = ANY (ARRAY['pending'::text, 'sent'::text, 'skipped'::text, 'failed'::text])))
);

-- table: notification_errors
CREATE TABLE public.notification_errors (
    id bigint NOT NULL,
    event_key text,
    user_id uuid,
    error text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: notification_errors_id_seq
ALTER TABLE public.notification_errors ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.notification_errors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: notification_outbox
CREATE TABLE public.notification_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_id uuid NOT NULL,
    channel text DEFAULT 'local_sink'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    last_error text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT notification_outbox_channel_check CHECK ((channel = 'local_sink'::text)),
    CONSTRAINT notification_outbox_last_error_check CHECK (((last_error IS NULL) OR (char_length(last_error) <= 300))),
    CONSTRAINT notification_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'sent'::text, 'dead'::text, 'suppressed'::text]))),
    CONSTRAINT outbox_lock_shape CHECK (((status = 'processing'::text) = (locked_at IS NOT NULL)))
);

-- table: notification_preferences
CREATE TABLE public.notification_preferences (
    user_id uuid NOT NULL,
    email_enabled boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: notification_requeues
CREATE TABLE public.notification_requeues (
    id bigint NOT NULL,
    outbox_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    previous_status text NOT NULL,
    previous_attempts integer NOT NULL,
    previous_error text,
    requeued_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_requeues_reason_check CHECK (((char_length(reason) >= 10) AND (char_length(reason) <= 500)))
);

-- sequence: notification_requeues_id_seq
ALTER TABLE public.notification_requeues ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.notification_requeues_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: notifications
CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    link text,
    event_key text NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT notifications_body_check CHECK (((char_length(body) >= 3) AND (char_length(body) <= 200))),
    CONSTRAINT notifications_event_key_check CHECK (((char_length(event_key) >= 3) AND (char_length(event_key) <= 120))),
    CONSTRAINT notifications_kind_check CHECK ((kind = ANY (ARRAY['order'::text, 'refund'::text, 'return'::text, 'case'::text, 'review'::text, 'admin'::text]))),
    CONSTRAINT notifications_link_check CHECK (((link IS NULL) OR (link ~ '^/(orders|cases|vendor|admin|rider|notifications)(/[A-Za-z0-9_/-]{0,80})?$'::text))),
    CONSTRAINT notifications_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 80)))
);

-- table: order_items
CREATE TABLE public.order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid,
    product_name text NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    base_price_kobo bigint NOT NULL,
    unit_price_kobo bigint NOT NULL,
    quantity integer NOT NULL,
    line_total_kobo bigint NOT NULL,
    CONSTRAINT order_items_base_price_kobo_check CHECK ((base_price_kobo > 0)),
    CONSTRAINT order_items_line_matches CHECK ((line_total_kobo = (unit_price_kobo * quantity))),
    CONSTRAINT order_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 100))),
    CONSTRAINT order_items_unit_price_kobo_check CHECK ((unit_price_kobo > 0))
);

-- sequence: order_number_seq
CREATE SEQUENCE public.order_number_seq
    START WITH 1000
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

-- table: order_settlement_adjustments
CREATE TABLE public.order_settlement_adjustments (
    id bigint NOT NULL,
    line_id uuid NOT NULL,
    order_id uuid NOT NULL,
    refund_id uuid NOT NULL,
    base_reversed_kobo bigint NOT NULL,
    commission_reversed_kobo bigint NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_settlement_adjustments_base_reversed_kobo_check CHECK ((base_reversed_kobo >= 0)),
    CONSTRAINT order_settlement_adjustments_commission_reversed_kobo_check CHECK ((commission_reversed_kobo >= 0)),
    CONSTRAINT order_settlement_adjustments_reason_check CHECK (((char_length(reason) >= 3) AND (char_length(reason) <= 200)))
);

-- sequence: order_settlement_adjustments_id_seq
ALTER TABLE public.order_settlement_adjustments ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.order_settlement_adjustments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: order_settlement_lines
CREATE TABLE public.order_settlement_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    base_kobo bigint NOT NULL,
    commission_bps integer NOT NULL,
    commission_kobo bigint NOT NULL,
    delivery_fee_kobo bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_settlement_lines_base_kobo_check CHECK ((base_kobo >= 0)),
    CONSTRAINT order_settlement_lines_commission_bps_check CHECK (((commission_bps >= 0) AND (commission_bps <= 2000))),
    CONSTRAINT order_settlement_lines_commission_kobo_check CHECK ((commission_kobo >= 0)),
    CONSTRAINT order_settlement_lines_delivery_fee_kobo_check CHECK ((delivery_fee_kobo >= 0)),
    CONSTRAINT settlement_amounts_consistent CHECK ((commission_kobo <= base_kobo))
);

-- table: order_status_history
CREATE TABLE public.order_status_history (
    id bigint NOT NULL,
    order_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    actor_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: order_status_history_id_seq
ALTER TABLE public.order_status_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.order_status_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: orders
CREATE TABLE public.orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_number text NOT NULL,
    customer_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    vendor_name text NOT NULL,
    fulfilment text NOT NULL,
    delivery_point_id uuid,
    delivery_point_label text,
    pickup_location_snapshot text,
    prep_minutes_snapshot integer,
    status text DEFAULT 'PENDING_PAYMENT'::text NOT NULL,
    items_total_kobo bigint NOT NULL,
    delivery_fee_kobo bigint NOT NULL,
    platform_fee_kobo bigint NOT NULL,
    discount_kobo bigint DEFAULT 0 NOT NULL,
    total_kobo bigint NOT NULL,
    idempotency_key text NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_timing text DEFAULT 'now'::text NOT NULL,
    checkout_id uuid,
    clothing_note text,
    assigned_rider_id uuid,
    CONSTRAINT orders_clothing_note_check CHECK (((clothing_note IS NULL) OR (char_length(clothing_note) <= 120))),
    CONSTRAINT orders_delivery_fee_kobo_check CHECK ((delivery_fee_kobo >= 0)),
    CONSTRAINT orders_delivery_shape CHECK ((((fulfilment = 'delivery'::text) AND (delivery_point_label IS NOT NULL)) OR ((fulfilment = 'pickup'::text) AND (delivery_point_label IS NULL) AND (delivery_fee_kobo = 0)))),
    CONSTRAINT orders_discount_kobo_check CHECK ((discount_kobo >= 0)),
    CONSTRAINT orders_fulfilment_check CHECK ((fulfilment = ANY (ARRAY['pickup'::text, 'delivery'::text]))),
    CONSTRAINT orders_idempotency_key_check CHECK (((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 80))),
    CONSTRAINT orders_items_total_kobo_check CHECK ((items_total_kobo >= 0)),
    CONSTRAINT orders_payment_timing_check CHECK ((payment_timing = ANY (ARRAY['now'::text, 'on_delivery'::text]))),
    CONSTRAINT orders_platform_fee_kobo_check CHECK ((platform_fee_kobo >= 0)),
    CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['PENDING_PAYMENT'::text, 'PAID'::text, 'VENDOR_REVIEW'::text, 'ACCEPTED'::text, 'PREPARING'::text, 'READY'::text, 'AWAITING_RIDER'::text, 'RIDER_ASSIGNED'::text, 'PICKED_UP_BY_RIDER'::text, 'EN_ROUTE'::text, 'ARRIVAL_DETECTED'::text, 'AWAITING_RECIPIENT_PROOF'::text, 'DELIVERED'::text, 'PICKUP_AWAITING_HANDOVER'::text, 'COMPLETED'::text, 'CANCELLED'::text, 'REFUND_PENDING'::text, 'PARTIALLY_REFUNDED'::text, 'REFUNDED'::text, 'DISPUTED'::text, 'RETURN_REQUESTED'::text, 'RETURN_IN_PROGRESS'::text, 'RETURNED_TO_VENDOR'::text]))),
    CONSTRAINT orders_total_kobo_check CHECK ((total_kobo > 0)),
    CONSTRAINT orders_total_matches CHECK ((total_kobo = (((items_total_kobo + platform_fee_kobo) - discount_kobo) + delivery_fee_kobo)))
);

-- table: password_reset_codes
CREATE TABLE public.password_reset_codes (
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT password_reset_codes_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT password_reset_codes_code_hash_check CHECK ((char_length(code_hash) = 64))
);

-- table: payment_attempts
CREATE TABLE public.payment_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    provider text NOT NULL,
    amount_kobo bigint NOT NULL,
    status text NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_attempts_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT payment_attempts_provider_check CHECK ((provider = 'mock'::text)),
    CONSTRAINT payment_attempts_status_check CHECK ((status = ANY (ARRAY['succeeded'::text, 'failed'::text])))
);

-- table: payment_events
CREATE TABLE public.payment_events (
    id bigint NOT NULL,
    provider_event_id text NOT NULL,
    event_type text NOT NULL,
    reference text,
    payload jsonb NOT NULL,
    outcome text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_events_provider_event_id_check CHECK (((char_length(provider_event_id) >= 1) AND (char_length(provider_event_id) <= 200)))
);

-- sequence: payment_events_id_seq
ALTER TABLE public.payment_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.payment_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: payment_group_orders
CREATE TABLE public.payment_group_orders (
    group_id uuid NOT NULL,
    order_id uuid NOT NULL,
    amount_kobo bigint NOT NULL,
    vendor_share_kobo bigint,
    CONSTRAINT payment_group_orders_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT payment_group_orders_vendor_share_kobo_check CHECK (((vendor_share_kobo IS NULL) OR (vendor_share_kobo >= 0)))
);

-- table: payment_groups
CREATE TABLE public.payment_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    reference text NOT NULL,
    items_kobo bigint NOT NULL,
    fee_kobo bigint NOT NULL,
    amount_kobo bigint NOT NULL,
    currency text DEFAULT 'NGN'::text NOT NULL,
    status text DEFAULT 'initialized'::text NOT NULL,
    access_code text,
    succeeded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    split_error text,
    CONSTRAINT payment_groups_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT payment_groups_currency_check CHECK ((currency = 'NGN'::text)),
    CONSTRAINT payment_groups_fee_kobo_check CHECK ((fee_kobo >= 0)),
    CONSTRAINT payment_groups_items_kobo_check CHECK ((items_kobo > 0)),
    CONSTRAINT payment_groups_reference_check CHECK (((char_length(reference) >= 8) AND (char_length(reference) <= 100))),
    CONSTRAINT payment_groups_status_check CHECK ((status = ANY (ARRAY['initialized'::text, 'succeeded'::text, 'failed'::text, 'mismatch'::text])))
);

-- table: payment_transactions
CREATE TABLE public.payment_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    provider text DEFAULT 'paystack'::text NOT NULL,
    reference text NOT NULL,
    amount_kobo bigint NOT NULL,
    currency text DEFAULT 'NGN'::text NOT NULL,
    status text DEFAULT 'initialized'::text NOT NULL,
    access_code text,
    succeeded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    group_id uuid,
    CONSTRAINT payment_transactions_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT payment_transactions_currency_check CHECK ((currency = 'NGN'::text)),
    CONSTRAINT payment_transactions_provider_check CHECK ((provider = 'paystack'::text)),
    CONSTRAINT payment_transactions_reference_check CHECK (((char_length(reference) >= 8) AND (char_length(reference) <= 100))),
    CONSTRAINT payment_transactions_status_check CHECK ((status = ANY (ARRAY['initialized'::text, 'succeeded'::text, 'failed'::text, 'mismatch'::text])))
);

-- table: pickup_codes
CREATE TABLE public.pickup_codes (
    order_id uuid NOT NULL,
    nonce text NOT NULL,
    code_hash text,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: pickup_qr_codes
CREATE TABLE public.pickup_qr_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    created_by uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    invalidated_at timestamp with time zone,
    failed_attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: platform_settings
CREATE TABLE public.platform_settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    CONSTRAINT platform_settings_key_check CHECK ((key ~ '^[a-z][a-z0-9_]{2,63}$'::text))
);

-- table: product_images
CREATE TABLE public.product_images (
    product_id uuid NOT NULL,
    jpeg bytea NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT product_images_jpeg_check CHECK (((octet_length(jpeg) >= 500) AND (octet_length(jpeg) <= 400000)))
);

-- table: product_option_groups
CREATE TABLE public.product_option_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    name text NOT NULL,
    min_select smallint DEFAULT 0 NOT NULL,
    max_select smallint DEFAULT 1 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT option_group_range CHECK ((min_select <= max_select)),
    CONSTRAINT product_option_groups_max_select_check CHECK (((max_select >= 1) AND (max_select <= 10))),
    CONSTRAINT product_option_groups_min_select_check CHECK (((min_select >= 0) AND (min_select <= 10))),
    CONSTRAINT product_option_groups_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 40)))
);

-- table: product_options
CREATE TABLE public.product_options (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_id uuid NOT NULL,
    name text NOT NULL,
    price_delta_kobo bigint DEFAULT 0 NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    CONSTRAINT product_options_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 40))),
    CONSTRAINT product_options_price_delta_kobo_check CHECK (((price_delta_kobo >= 0) AND (price_delta_kobo <= 100000000)))
);

-- table: products
CREATE TABLE public.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    section text,
    price_kobo bigint NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    stock_quantity integer,
    status text DEFAULT 'active'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT products_description_check CHECK (((description IS NULL) OR (char_length(description) <= 300))),
    CONSTRAINT products_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 80))),
    CONSTRAINT products_price_kobo_check CHECK (((price_kobo >= 1) AND (price_kobo <= 100000000))),
    CONSTRAINT products_section_check CHECK (((section IS NULL) OR (char_length(section) <= 40))),
    CONSTRAINT products_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text, 'hidden'::text]))),
    CONSTRAINT products_stock_quantity_check CHECK (((stock_quantity IS NULL) OR ((stock_quantity >= 0) AND (stock_quantity <= 100000))))
);

-- table: profile_details
CREATE TABLE public.profile_details (
    user_id uuid NOT NULL,
    full_name text NOT NULL,
    phone_cipher text NOT NULL,
    birthday date,
    birthday_wished_on date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_details_birthday_check CHECK ((birthday >= '1900-01-01'::date)),
    CONSTRAINT profile_details_full_name_check CHECK (((char_length(full_name) >= 2) AND (char_length(full_name) <= 80)))
);

-- table: profiles
CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    adult_declared_at timestamp with time zone,
    CONSTRAINT profiles_display_name_check CHECK (((display_name IS NULL) OR ((char_length(display_name) >= 1) AND (char_length(display_name) <= 80))))
);

-- table: push_subscriptions
CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_ok_at timestamp with time zone,
    CONSTRAINT push_subscriptions_auth_check CHECK (((char_length(auth) >= 8) AND (char_length(auth) <= 100))),
    CONSTRAINT push_subscriptions_endpoint_check CHECK ((((char_length(endpoint) >= 20) AND (char_length(endpoint) <= 1000)) AND (endpoint ~ '^https://'::text))),
    CONSTRAINT push_subscriptions_p256dh_check CHECK (((char_length(p256dh) >= 20) AND (char_length(p256dh) <= 200))),
    CONSTRAINT push_subscriptions_user_agent_check CHECK (((user_agent IS NULL) OR (char_length(user_agent) <= 200)))
);

-- table: reconciliation_flags
CREATE TABLE public.reconciliation_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid,
    transaction_id uuid,
    reason text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    resolution_note text,
    CONSTRAINT reconciliation_flags_reason_check CHECK ((reason = ANY (ARRAY['amount_mismatch'::text, 'late_payment'::text, 'duplicate_payment'::text, 'unknown_reference'::text, 'vendor_rejected_paid_order'::text, 'refund_outcome_unknown'::text, 'refund_outcome_conflict'::text, 'refund_failed'::text, 'refund_needs_account'::text])))
);

-- table: refund_events
CREATE TABLE public.refund_events (
    id bigint NOT NULL,
    refund_id uuid NOT NULL,
    actor_id uuid,
    action text NOT NULL,
    from_status text,
    to_status text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: refund_events_id_seq
ALTER TABLE public.refund_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.refund_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: refund_items
CREATE TABLE public.refund_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    refund_id uuid NOT NULL,
    order_item_id uuid NOT NULL,
    quantity integer NOT NULL,
    amount_kobo bigint NOT NULL,
    CONSTRAINT refund_items_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT refund_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 100)))
);

-- table: refunds
CREATE TABLE public.refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    transaction_id uuid,
    amount_kobo bigint NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    reason text NOT NULL,
    requested_by uuid NOT NULL,
    provider_refund_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source text DEFAULT 'finance'::text NOT NULL,
    case_id uuid,
    idempotency_key text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    provider_mode text DEFAULT 'none'::text NOT NULL,
    executed_by uuid,
    executed_at timestamp with time zone,
    outcome_at timestamp with time zone,
    outcome_detail text,
    CONSTRAINT refunds_amount_kobo_check CHECK ((amount_kobo > 0)),
    CONSTRAINT refunds_decision_shape CHECK (((status = ANY (ARRAY['requested'::text, 'under_review'::text])) = (decided_at IS NULL))),
    CONSTRAINT refunds_idempotency_key_check CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT refunds_provider_mode_check CHECK ((provider_mode = ANY (ARRAY['none'::text, 'fake'::text, 'paystack_test'::text, 'paystack_live'::text]))),
    CONSTRAINT refunds_reason_check CHECK (((char_length(reason) >= 3) AND (char_length(reason) <= 500))),
    CONSTRAINT refunds_source_check CHECK ((source = ANY (ARRAY['customer'::text, 'finance'::text, 'case'::text, 'auto'::text]))),
    CONSTRAINT refunds_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'processing'::text, 'succeeded'::text, 'failed'::text, 'reconciliation_required'::text]))),
    CONSTRAINT refunds_success_has_ref CHECK (((status <> 'succeeded'::text) OR (provider_refund_ref IS NOT NULL)))
);

-- table: return_request_items
CREATE TABLE public.return_request_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_id uuid NOT NULL,
    order_item_id uuid NOT NULL,
    quantity integer NOT NULL,
    CONSTRAINT return_request_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 100)))
);

-- table: return_requests
CREATE TABLE public.return_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    case_id uuid,
    status text DEFAULT 'requested'::text NOT NULL,
    method text DEFAULT 'customer_brings'::text NOT NULL,
    reason text NOT NULL,
    prior_order_status text,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    vendor_confirmed_by uuid,
    vendor_confirmed_at timestamp with time zone,
    vendor_condition text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT return_requests_decision_reason_check CHECK (((decision_reason IS NULL) OR ((char_length(decision_reason) >= 5) AND (char_length(decision_reason) <= 500)))),
    CONSTRAINT return_requests_idempotency_key_check CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT return_requests_method_check CHECK ((method = 'customer_brings'::text)),
    CONSTRAINT return_requests_reason_check CHECK (((char_length(reason) >= 5) AND (char_length(reason) <= 500))),
    CONSTRAINT return_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'received_by_vendor'::text, 'closed'::text]))),
    CONSTRAINT return_requests_vendor_condition_check CHECK (((vendor_condition IS NULL) OR ((char_length(vendor_condition) >= 3) AND (char_length(vendor_condition) <= 300))))
);

-- table: review_reports
CREATE TABLE public.review_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    reason text NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT review_reports_note_check CHECK (((note IS NULL) OR (char_length(note) <= 300))),
    CONSTRAINT review_reports_reason_check CHECK ((reason = ANY (ARRAY['abusive'::text, 'spam'::text, 'off_topic'::text, 'personal_info'::text, 'other'::text]))),
    CONSTRAINT review_reports_resolution_reason_check CHECK (((resolution_reason IS NULL) OR ((char_length(resolution_reason) >= 10) AND (char_length(resolution_reason) <= 500)))),
    CONSTRAINT review_reports_shape CHECK (((status = 'open'::text) = (resolved_at IS NULL))),
    CONSTRAINT review_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'upheld'::text, 'dismissed'::text])))
);

-- table: reviews
CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    rating smallint NOT NULL,
    comment text,
    status text DEFAULT 'published'::text NOT NULL,
    hidden_reason text,
    hidden_by uuid,
    hidden_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reviews_comment_check CHECK (((comment IS NULL) OR ((char_length(comment) >= 3) AND (char_length(comment) <= 500)))),
    CONSTRAINT reviews_hidden_reason_check CHECK (((hidden_reason IS NULL) OR ((char_length(hidden_reason) >= 10) AND (char_length(hidden_reason) <= 500)))),
    CONSTRAINT reviews_hidden_shape CHECK (((status = 'hidden'::text) = (hidden_at IS NOT NULL))),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT reviews_status_check CHECK ((status = ANY (ARRAY['published'::text, 'hidden'::text])))
);

-- table: rider_applications
CREATE TABLE public.rider_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    applicant_id uuid NOT NULL,
    full_name text NOT NULL,
    contact_phone text NOT NULL,
    vehicle_note text,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rider_applications_contact_phone_check CHECK ((contact_phone ~ '^[0-9+() -]{7,20}$'::text)),
    CONSTRAINT rider_applications_decided CHECK (((status = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT rider_applications_decision_reason_check CHECK (((decision_reason IS NULL) OR (char_length(decision_reason) <= 500))),
    CONSTRAINT rider_applications_full_name_check CHECK (((char_length(full_name) >= 2) AND (char_length(full_name) <= 80))),
    CONSTRAINT rider_applications_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT rider_applications_vehicle_note_check CHECK (((vehicle_note IS NULL) OR (char_length(vehicle_note) <= 200)))
);

-- table: rider_bank_accounts
CREATE TABLE public.rider_bank_accounts (
    rider_id uuid NOT NULL,
    bank_name text NOT NULL,
    account_name text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    account_cipher text,
    account_last4 text,
    CONSTRAINT rba_cipher_format CHECK (((account_cipher IS NULL) OR (account_cipher ~ '^v1\.[A-Za-z0-9_-]{1,32}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{20,200}$'::text))),
    CONSTRAINT rba_cipher_has_last4 CHECK (((account_cipher IS NULL) = (account_last4 IS NULL))),
    CONSTRAINT rba_last4_format CHECK (((account_last4 IS NULL) OR (account_last4 ~ '^[0-9]{4}$'::text))),
    CONSTRAINT rider_bank_accounts_account_name_check CHECK (((char_length(account_name) >= 2) AND (char_length(account_name) <= 80))),
    CONSTRAINT rider_bank_accounts_bank_name_check CHECK (((char_length(bank_name) >= 2) AND (char_length(bank_name) <= 60)))
);

-- table: rider_issues
CREATE TABLE public.rider_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assignment_id uuid,
    order_id uuid NOT NULL,
    rider_id uuid,
    reason text NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_note text,
    CONSTRAINT rider_issues_note_check CHECK (((note IS NULL) OR (char_length(note) <= 300))),
    CONSTRAINT rider_issues_reason_check CHECK ((reason = ANY (ARRAY['vendor_not_ready'::text, 'recipient_unavailable'::text, 'blocked_route'::text, 'safety_security_restriction'::text, 'gps_issue'::text, 'ops_flag'::text]))),
    CONSTRAINT rider_issues_resolved CHECK (((status = 'open'::text) = (resolved_at IS NULL))),
    CONSTRAINT rider_issues_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])))
);

-- table: rider_join_codes
CREATE TABLE public.rider_join_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    code text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by uuid,
    used_by uuid,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rider_join_codes_code_check CHECK ((code ~ '^[0-9]{6}$'::text))
);

-- table: rider_location_current
CREATE TABLE public.rider_location_current (
    rider_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    accuracy_m double precision NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rider_location_current_accuracy_m_check CHECK ((accuracy_m >= (0)::double precision)),
    CONSTRAINT rider_location_current_lat_check CHECK (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision))),
    CONSTRAINT rider_location_current_lng_check CHECK (((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision)))
);

-- table: rider_location_history
CREATE TABLE public.rider_location_history (
    id bigint NOT NULL,
    rider_id uuid NOT NULL,
    shift_id uuid NOT NULL,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    accuracy_m double precision NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);

-- sequence: rider_location_history_id_seq
ALTER TABLE public.rider_location_history ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.rider_location_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

-- table: rider_pickup_signatures
CREATE TABLE public.rider_pickup_signatures (
    assignment_id uuid NOT NULL,
    order_id uuid NOT NULL,
    signature_png bytea NOT NULL,
    recorded_by uuid NOT NULL,
    signed_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: rider_profiles
CREATE TABLE public.rider_profiles (
    user_id uuid NOT NULL,
    status text DEFAULT 'approved'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    full_name text NOT NULL,
    contact_phone text NOT NULL,
    approved_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rider_profiles_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'suspended'::text])))
);

-- table: rider_shifts
CREATE TABLE public.rider_shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rider_id uuid NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    end_reason text,
    CONSTRAINT rider_shifts_end_reason_check CHECK (((end_reason IS NULL) OR (end_reason = ANY (ARRAY['rider'::text, 'ops'::text, 'suspended'::text])))),
    CONSTRAINT rider_shifts_end_shape CHECK (((ended_at IS NULL) = (end_reason IS NULL)))
);

-- table: rider_terms_acknowledgements
CREATE TABLE public.rider_terms_acknowledgements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    version text NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: rider_terms_versions
CREATE TABLE public.rider_terms_versions (
    version text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    is_placeholder boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: role_assignments
CREATE TABLE public.role_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role public.app_role NOT NULL,
    status public.role_status DEFAULT 'active'::public.role_status NOT NULL,
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    CONSTRAINT role_status_matches_revoked_at CHECK (((status = 'revoked'::public.role_status) = (revoked_at IS NOT NULL)))
);

-- table: search_synonyms
CREATE TABLE public.search_synonyms (
    term text NOT NULL,
    expands text[] NOT NULL,
    CONSTRAINT search_synonyms_term_check CHECK ((term = lower(term)))
);

-- table: store_hours
CREATE TABLE public.store_hours (
    vendor_id uuid NOT NULL,
    weekday smallint NOT NULL,
    opens time without time zone NOT NULL,
    closes time without time zone NOT NULL,
    CONSTRAINT store_hours_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)))
);

-- sequence: support_case_seq
CREATE SEQUENCE public.support_case_seq
    START WITH 1000
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

-- table: support_cases
CREATE TABLE public.support_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_no text DEFAULT ('CASE-'::text || (nextval('public.support_case_seq'::regclass))::text) NOT NULL,
    order_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    case_type text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    assigned_to uuid,
    decision text,
    decision_reason text,
    decided_by uuid,
    decided_at timestamp with time zone,
    closed_at timestamp with time zone,
    prior_order_status text,
    opened_by_staff uuid,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_cases_case_type_check CHECK ((case_type = ANY (ARRAY['missing_item'::text, 'wrong_item'::text, 'damaged'::text, 'not_received'::text, 'quality'::text, 'delivery_problem'::text, 'other'::text]))),
    CONSTRAINT support_cases_decision_check CHECK ((decision = ANY (ARRAY['full_refund'::text, 'partial_refund'::text, 'replacement'::text, 'return'::text, 'reject'::text, 'no_action'::text]))),
    CONSTRAINT support_cases_decision_reason_check CHECK (((decision_reason IS NULL) OR ((char_length(decision_reason) >= 10) AND (char_length(decision_reason) <= 1000)))),
    CONSTRAINT support_cases_decision_shape CHECK ((((decision IS NULL) = (decided_at IS NULL)) AND ((decision IS NULL) = (decision_reason IS NULL)))),
    CONSTRAINT support_cases_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 1000))),
    CONSTRAINT support_cases_idempotency_key_check CHECK (((idempotency_key IS NULL) OR ((char_length(idempotency_key) >= 8) AND (char_length(idempotency_key) <= 80)))),
    CONSTRAINT support_cases_status_check CHECK ((status = ANY (ARRAY['open'::text, 'under_review'::text, 'decided'::text, 'closed'::text])))
);

-- table: user_signatures
CREATE TABLE public.user_signatures (
    user_id uuid NOT NULL,
    png bytea NOT NULL,
    enrolled_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_signatures_png_check CHECK (((octet_length(png) >= 300) AND (octet_length(png) <= 400000)))
);

-- table: vendor_applications
CREATE TABLE public.vendor_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    applicant_id uuid NOT NULL,
    business_name text NOT NULL,
    contact_phone text NOT NULL,
    category_id uuid NOT NULL,
    description text NOT NULL,
    pickup_location_text text NOT NULL,
    terms_accepted_at timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    vendor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    extra_category_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    other_category text,
    auto_ready_enabled boolean DEFAULT false NOT NULL,
    auto_ready_minutes integer,
    delivery_fee_kobo integer,
    CONSTRAINT vendor_applications_auto_ready CHECK (((auto_ready_minutes IS NULL) OR (auto_ready_minutes = ANY (ARRAY[30, 60, 90, 120, 180])))),
    CONSTRAINT vendor_applications_auto_ready_set CHECK (((NOT auto_ready_enabled) OR (auto_ready_minutes IS NOT NULL))),
    CONSTRAINT vendor_applications_business_name_check CHECK (((char_length(business_name) >= 2) AND (char_length(business_name) <= 80))),
    CONSTRAINT vendor_applications_contact_phone_check CHECK ((contact_phone ~ '^[0-9+() -]{7,20}$'::text)),
    CONSTRAINT vendor_applications_decided CHECK (((status = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT vendor_applications_decision_reason_check CHECK (((decision_reason IS NULL) OR (char_length(decision_reason) <= 500))),
    CONSTRAINT vendor_applications_delivery_fee_kobo_check CHECK (((delivery_fee_kobo IS NULL) OR ((delivery_fee_kobo >= 0) AND (delivery_fee_kobo <= 50000)))),
    CONSTRAINT vendor_applications_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 500))),
    CONSTRAINT vendor_applications_extra_category_ids_check CHECK ((cardinality(extra_category_ids) <= 8)),
    CONSTRAINT vendor_applications_other_category_check CHECK (((other_category IS NULL) OR ((char_length(other_category) >= 3) AND (char_length(other_category) <= 60)))),
    CONSTRAINT vendor_applications_pickup_location_text_check CHECK (((char_length(pickup_location_text) >= 3) AND (char_length(pickup_location_text) <= 200))),
    CONSTRAINT vendor_applications_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);

-- table: vendor_bank_accounts
CREATE TABLE public.vendor_bank_accounts (
    vendor_id uuid NOT NULL,
    bank_code text NOT NULL,
    bank_name text NOT NULL,
    account_name text NOT NULL,
    account_cipher text NOT NULL,
    account_last4 text NOT NULL,
    verified_by uuid,
    verified_at timestamp with time zone DEFAULT now() NOT NULL,
    paystack_subaccount_code text,
    CONSTRAINT vendor_bank_accounts_account_cipher_check CHECK ((account_cipher ~ '^v1\.[A-Za-z0-9_-]{1,32}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{20,200}$'::text)),
    CONSTRAINT vendor_bank_accounts_account_last4_check CHECK ((account_last4 ~ '^[0-9]{4}$'::text)),
    CONSTRAINT vendor_bank_accounts_account_name_check CHECK (((char_length(account_name) >= 2) AND (char_length(account_name) <= 120))),
    CONSTRAINT vendor_bank_accounts_bank_code_check CHECK ((bank_code ~ '^[0-9A-Za-z-]{2,12}$'::text)),
    CONSTRAINT vendor_bank_accounts_bank_name_check CHECK (((char_length(bank_name) >= 2) AND (char_length(bank_name) <= 80))),
    CONSTRAINT vendor_bank_accounts_paystack_subaccount_code_check CHECK (((paystack_subaccount_code IS NULL) OR (paystack_subaccount_code ~ '^ACCT_[A-Za-z0-9]{6,40}$'::text)))
);

-- table: vendor_banners
CREATE TABLE public.vendor_banners (
    vendor_id uuid NOT NULL,
    jpeg bytea NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_banners_jpeg_check CHECK (((octet_length(jpeg) >= 500) AND (octet_length(jpeg) <= 600000)))
);

-- table: vendor_catalogue_picks
CREATE TABLE public.vendor_catalogue_picks (
    vendor_id uuid NOT NULL,
    slug text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_catalogue_picks_slug_check CHECK ((slug ~ '^[a-z0-9-]{2,60}$'::text))
);

-- table: vendor_categories
CREATE TABLE public.vendor_categories (
    vendor_id uuid NOT NULL,
    category_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- table: vendor_invites
CREATE TABLE public.vendor_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token text NOT NULL,
    label text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    used_by uuid,
    used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT vendor_invites_label_check CHECK (((label IS NULL) OR (char_length(label) <= 80))),
    CONSTRAINT vendor_invites_token_check CHECK ((token ~ '^[0-9a-f]{24}$'::text))
);

-- table: vendor_location_current
CREATE TABLE public.vendor_location_current (
    vendor_id uuid NOT NULL,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    accuracy_m double precision,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_location_current_accuracy_m_check CHECK (((accuracy_m IS NULL) OR (accuracy_m >= (0)::double precision))),
    CONSTRAINT vendor_location_current_lat_check CHECK (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision))),
    CONSTRAINT vendor_location_current_lng_check CHECK (((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision)))
);

-- table: vendor_riders
CREATE TABLE public.vendor_riders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    vendor_id uuid NOT NULL,
    name text NOT NULL,
    code text,
    rider_user_id uuid,
    claimed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email text,
    phone text,
    CONSTRAINT vendor_riders_code_check CHECK ((code ~ '^[0-9]{5}$'::text)),
    CONSTRAINT vendor_riders_name_check CHECK (((char_length(btrim(name)) >= 2) AND (char_length(btrim(name)) <= 60)))
);

-- table: vendor_staff
CREATE TABLE public.vendor_staff (
    vendor_id uuid NOT NULL,
    user_id uuid NOT NULL,
    staff_role text DEFAULT 'staff'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vendor_staff_staff_role_check CHECK ((staff_role = ANY (ARRAY['owner'::text, 'staff'::text])))
);

-- table: vendors
CREATE TABLE public.vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    slug text NOT NULL,
    description text,
    category_id uuid,
    contact_phone text,
    pickup_location_text text,
    prep_minutes integer DEFAULT 20 NOT NULL,
    temporarily_closed boolean DEFAULT false NOT NULL,
    owner_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    other_category text,
    auto_ready_enabled boolean DEFAULT false NOT NULL,
    auto_ready_minutes integer,
    delivery_fee_kobo integer DEFAULT 50000 NOT NULL,
    approved_by uuid,
    approved_by_name text,
    approved_at timestamp with time zone,
    CONSTRAINT vendors_approved_by_name_check CHECK (((approved_by_name IS NULL) OR (char_length(approved_by_name) <= 80))),
    CONSTRAINT vendors_auto_ready CHECK (((auto_ready_minutes IS NULL) OR (auto_ready_minutes = ANY (ARRAY[30, 60, 90, 120, 180])))),
    CONSTRAINT vendors_auto_ready_set CHECK (((NOT auto_ready_enabled) OR (auto_ready_minutes IS NOT NULL))),
    CONSTRAINT vendors_contact_phone_check CHECK (((contact_phone IS NULL) OR (contact_phone ~ '^[0-9+() -]{7,20}$'::text))),
    CONSTRAINT vendors_delivery_fee_kobo_check CHECK (((delivery_fee_kobo >= 0) AND (delivery_fee_kobo <= 50000))),
    CONSTRAINT vendors_description_check CHECK (((description IS NULL) OR (char_length(description) <= 500))),
    CONSTRAINT vendors_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120))),
    CONSTRAINT vendors_other_category_check CHECK (((other_category IS NULL) OR ((char_length(other_category) >= 3) AND (char_length(other_category) <= 60)))),
    CONSTRAINT vendors_pickup_location_text_check CHECK (((pickup_location_text IS NULL) OR (char_length(pickup_location_text) <= 200))),
    CONSTRAINT vendors_prep_minutes_check CHECK (((prep_minutes >= 1) AND (prep_minutes <= 240))),
    CONSTRAINT vendors_slug_format CHECK ((slug ~ '^[a-z0-9-]{2,60}$'::text)),
    CONSTRAINT vendors_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'suspended'::text])))
);

-- table: wishlist_items
CREATE TABLE public.wishlist_items (
    user_id uuid NOT NULL,
    product_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE ONLY app_private.rate_limit_events
    ADD CONSTRAINT rate_limit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.account_erasures
    ADD CONSTRAINT account_erasures_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.approved_delivery_points
    ADD CONSTRAINT approved_delivery_points_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.assignment_tokens
    ADD CONSTRAINT assignment_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY public.case_events
    ADD CONSTRAINT case_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.case_statements
    ADD CONSTRAINT case_statements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.code_lookup_attempts
    ADD CONSTRAINT code_lookup_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.contact_messages
    ADD CONSTRAINT contact_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.customer_location_current
    ADD CONSTRAINT customer_location_current_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.delivery_locations
    ADD CONSTRAINT delivery_locations_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY public.delivery_proof_sessions
    ADD CONSTRAINT delivery_proof_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.delivery_qr_codes
    ADD CONSTRAINT delivery_qr_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.handover_evidence
    ADD CONSTRAINT handover_evidence_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY public.job_runs
    ADD CONSTRAINT job_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ledger_entries
    ADD CONSTRAINT ledger_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_outbox_id_key UNIQUE (outbox_id);

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_dispatch
    ADD CONSTRAINT notification_dispatch_pkey PRIMARY KEY (notification_id);

ALTER TABLE ONLY public.notification_errors
    ADD CONSTRAINT notification_errors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_outbox
    ADD CONSTRAINT notification_outbox_notification_id_channel_key UNIQUE (notification_id, channel);

ALTER TABLE ONLY public.notification_outbox
    ADD CONSTRAINT notification_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.notification_requeues
    ADD CONSTRAINT notification_requeues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_event_key_key UNIQUE (user_id, event_key);

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_settlement_adjustments
    ADD CONSTRAINT order_settlement_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_settlement_adjustments
    ADD CONSTRAINT order_settlement_adjustments_refund_id_key UNIQUE (refund_id);

ALTER TABLE ONLY public.order_settlement_lines
    ADD CONSTRAINT order_settlement_lines_order_id_key UNIQUE (order_id);

ALTER TABLE ONLY public.order_settlement_lines
    ADD CONSTRAINT order_settlement_lines_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.order_status_history
    ADD CONSTRAINT order_status_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_order_number_key UNIQUE (order_number);

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_unique_idempotency UNIQUE (customer_id, idempotency_key);

ALTER TABLE ONLY public.password_reset_codes
    ADD CONSTRAINT password_reset_codes_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payment_events
    ADD CONSTRAINT payment_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payment_events
    ADD CONSTRAINT payment_events_provider_event_id_key UNIQUE (provider_event_id);

ALTER TABLE ONLY public.payment_group_orders
    ADD CONSTRAINT payment_group_orders_pkey PRIMARY KEY (group_id, order_id);

ALTER TABLE ONLY public.payment_groups
    ADD CONSTRAINT payment_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.payment_groups
    ADD CONSTRAINT payment_groups_reference_key UNIQUE (reference);

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pickup_codes
    ADD CONSTRAINT pickup_codes_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY public.pickup_qr_codes
    ADD CONSTRAINT pickup_qr_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_pkey PRIMARY KEY (product_id);

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.product_options
    ADD CONSTRAINT product_options_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.profile_details
    ADD CONSTRAINT profile_details_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.reconciliation_flags
    ADD CONSTRAINT reconciliation_flags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.refund_events
    ADD CONSTRAINT refund_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.refund_items
    ADD CONSTRAINT refund_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.refund_items
    ADD CONSTRAINT refund_items_refund_id_order_item_id_key UNIQUE (refund_id, order_item_id);

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.return_request_items
    ADD CONSTRAINT return_request_items_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.return_request_items
    ADD CONSTRAINT return_request_items_return_id_order_item_id_key UNIQUE (return_id, order_item_id);

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_review_id_reporter_id_key UNIQUE (review_id, reporter_id);

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_order_id_key UNIQUE (order_id);

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_applications
    ADD CONSTRAINT rider_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_bank_accounts
    ADD CONSTRAINT rider_bank_accounts_pkey PRIMARY KEY (rider_id);

ALTER TABLE ONLY public.rider_issues
    ADD CONSTRAINT rider_issues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_join_codes
    ADD CONSTRAINT rider_join_codes_code_key UNIQUE (code);

ALTER TABLE ONLY public.rider_join_codes
    ADD CONSTRAINT rider_join_codes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_location_current
    ADD CONSTRAINT rider_location_current_pkey PRIMARY KEY (rider_id);

ALTER TABLE ONLY public.rider_location_history
    ADD CONSTRAINT rider_location_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_pickup_signatures
    ADD CONSTRAINT rider_pickup_signatures_pkey PRIMARY KEY (assignment_id);

ALTER TABLE ONLY public.rider_profiles
    ADD CONSTRAINT rider_profiles_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.rider_shifts
    ADD CONSTRAINT rider_shifts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_terms_acknowledgements
    ADD CONSTRAINT rider_terms_acknowledgements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rider_terms_acknowledgements
    ADD CONSTRAINT rider_terms_acknowledgements_user_id_version_key UNIQUE (user_id, version);

ALTER TABLE ONLY public.rider_terms_versions
    ADD CONSTRAINT rider_terms_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.search_synonyms
    ADD CONSTRAINT search_synonyms_pkey PRIMARY KEY (term);

ALTER TABLE ONLY public.store_hours
    ADD CONSTRAINT store_hours_pkey PRIMARY KEY (vendor_id, weekday, opens);

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_case_no_key UNIQUE (case_no);

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_signatures
    ADD CONSTRAINT user_signatures_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.vendor_applications
    ADD CONSTRAINT vendor_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_bank_accounts
    ADD CONSTRAINT vendor_bank_accounts_pkey PRIMARY KEY (vendor_id);

ALTER TABLE ONLY public.vendor_banners
    ADD CONSTRAINT vendor_banners_pkey PRIMARY KEY (vendor_id);

ALTER TABLE ONLY public.vendor_catalogue_picks
    ADD CONSTRAINT vendor_catalogue_picks_pkey PRIMARY KEY (vendor_id, slug);

ALTER TABLE ONLY public.vendor_categories
    ADD CONSTRAINT vendor_categories_pkey PRIMARY KEY (vendor_id, category_id);

ALTER TABLE ONLY public.vendor_invites
    ADD CONSTRAINT vendor_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_invites
    ADD CONSTRAINT vendor_invites_token_key UNIQUE (token);

ALTER TABLE ONLY public.vendor_location_current
    ADD CONSTRAINT vendor_location_current_pkey PRIMARY KEY (vendor_id);

ALTER TABLE ONLY public.vendor_riders
    ADD CONSTRAINT vendor_riders_code_key UNIQUE (code);

ALTER TABLE ONLY public.vendor_riders
    ADD CONSTRAINT vendor_riders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.vendor_staff
    ADD CONSTRAINT vendor_staff_pkey PRIMARY KEY (vendor_id, user_id);

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.wishlist_items
    ADD CONSTRAINT wishlist_items_pkey PRIMARY KEY (user_id, product_id);

CREATE INDEX rate_limit_events_key_idx ON app_private.rate_limit_events USING btree (key, occurred_at DESC);

CREATE UNIQUE INDEX assignment_tokens_one_live ON public.assignment_tokens USING btree (assignment_id) WHERE ((used_at IS NULL) AND (invalidated_at IS NULL));

CREATE INDEX audit_events_actor_idx ON public.audit_events USING btree (actor_id);

CREATE INDEX audit_events_occurred_idx ON public.audit_events USING btree (occurred_at DESC);

CREATE INDEX cart_items_cart_idx ON public.cart_items USING btree (cart_id);

CREATE INDEX case_events_case_idx ON public.case_events USING btree (case_id, id);

CREATE INDEX case_statements_case_idx ON public.case_statements USING btree (case_id, id);

CREATE INDEX code_lookup_attempts_actor_idx ON public.code_lookup_attempts USING btree (actor_id, created_at DESC);

CREATE INDEX contact_messages_status_idx ON public.contact_messages USING btree (status, created_at DESC);

CREATE UNIQUE INDEX data_requests_one_open ON public.data_requests USING btree (user_id, kind) WHERE (status = ANY (ARRAY['open'::text, 'in_progress'::text]));

CREATE INDEX data_requests_status_idx ON public.data_requests USING btree (status, created_at);

CREATE UNIQUE INDEX delivery_assignments_one_active_per_order ON public.delivery_assignments USING btree (order_id) WHERE (status = ANY (ARRAY['accepted'::text, 'picked_up'::text, 'en_route'::text]));

CREATE INDEX delivery_assignments_rider_idx ON public.delivery_assignments USING btree (rider_id, status);

CREATE UNIQUE INDEX delivery_assignments_rider_slot_uq ON public.delivery_assignments USING btree (rider_id, slot) WHERE (status = ANY (ARRAY['accepted'::text, 'picked_up'::text, 'en_route'::text]));

CREATE INDEX delivery_locations_recorded_idx ON public.delivery_locations USING btree (recorded_at DESC);

CREATE UNIQUE INDEX delivery_proof_one_live ON public.delivery_proof_sessions USING btree (assignment_id) WHERE ((used_at IS NULL) AND (invalidated_at IS NULL));

CREATE INDEX delivery_proof_order_idx ON public.delivery_proof_sessions USING btree (order_id);

CREATE UNIQUE INDEX delivery_qr_one_live ON public.delivery_qr_codes USING btree (assignment_id) WHERE ((used_at IS NULL) AND (invalidated_at IS NULL));

CREATE INDEX job_runs_job_idx ON public.job_runs USING btree (job, finished_at DESC);

CREATE UNIQUE INDEX ledger_one_receipt_per_txn ON public.ledger_entries USING btree (transaction_id) WHERE (entry_type = 'payment_received'::text);

CREATE UNIQUE INDEX ledger_one_refund_paid ON public.ledger_entries USING btree (refund_id) WHERE (entry_type = 'refund_paid'::text);

CREATE INDEX notification_dispatch_open_idx ON public.notification_dispatch USING btree (claimed_at) WHERE (done_at IS NULL);

CREATE INDEX notification_outbox_stuck_idx ON public.notification_outbox USING btree (locked_at) WHERE (status = 'processing'::text);

CREATE INDEX notification_outbox_work_idx ON public.notification_outbox USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX notification_requeues_outbox_idx ON public.notification_requeues USING btree (outbox_id);

CREATE INDEX notifications_unread_idx ON public.notifications USING btree (user_id) WHERE (read_at IS NULL);

CREATE INDEX notifications_user_idx ON public.notifications USING btree (user_id, created_at DESC);

CREATE INDEX order_items_order_idx ON public.order_items USING btree (order_id);

CREATE INDEX order_settlement_adjustments_order_idx ON public.order_settlement_adjustments USING btree (order_id);

CREATE INDEX order_settlement_lines_vendor_idx ON public.order_settlement_lines USING btree (vendor_id, created_at DESC);

CREATE INDEX order_status_history_order_idx ON public.order_status_history USING btree (order_id, id);

CREATE INDEX orders_checkout_idx ON public.orders USING btree (checkout_id) WHERE (checkout_id IS NOT NULL);

CREATE INDEX orders_customer_idx ON public.orders USING btree (customer_id, created_at DESC);

CREATE INDEX orders_expiry_idx ON public.orders USING btree (expires_at) WHERE (status = 'PENDING_PAYMENT'::text);

CREATE INDEX orders_vendor_idx ON public.orders USING btree (vendor_id, created_at DESC);

CREATE INDEX payment_attempts_order_idx ON public.payment_attempts USING btree (order_id);

CREATE INDEX payment_group_orders_order_idx ON public.payment_group_orders USING btree (order_id);

CREATE INDEX payment_transactions_order_idx ON public.payment_transactions USING btree (order_id);

CREATE UNIQUE INDEX payment_transactions_ref_order ON public.payment_transactions USING btree (reference, order_id);

CREATE UNIQUE INDEX pickup_qr_one_live ON public.pickup_qr_codes USING btree (order_id) WHERE ((used_at IS NULL) AND (invalidated_at IS NULL));

CREATE INDEX product_option_groups_product_idx ON public.product_option_groups USING btree (product_id);

CREATE INDEX product_options_group_idx ON public.product_options USING btree (group_id);

CREATE INDEX products_name_trgm ON public.products USING gin (lower(name) extensions.gin_trgm_ops);

CREATE INDEX products_vendor_idx ON public.products USING btree (vendor_id, status);

CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions USING btree (user_id);

CREATE INDEX reconciliation_open_idx ON public.reconciliation_flags USING btree (created_at) WHERE (resolved_at IS NULL);

CREATE INDEX refund_events_refund_idx ON public.refund_events USING btree (refund_id);

CREATE UNIQUE INDEX refunds_idempotency_uq ON public.refunds USING btree (requested_by, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX refunds_order_idx ON public.refunds USING btree (order_id);

CREATE UNIQUE INDEX refunds_provider_ref_uq ON public.refunds USING btree (provider_refund_ref) WHERE (provider_refund_ref IS NOT NULL);

CREATE UNIQUE INDEX return_requests_idem ON public.return_requests USING btree (customer_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE INDEX return_requests_order_idx ON public.return_requests USING btree (order_id);

CREATE INDEX review_reports_open_idx ON public.review_reports USING btree (created_at) WHERE (status = 'open'::text);

CREATE INDEX reviews_customer_idx ON public.reviews USING btree (customer_id, created_at DESC);

CREATE INDEX reviews_vendor_idx ON public.reviews USING btree (vendor_id, created_at DESC) WHERE (status = 'published'::text);

CREATE UNIQUE INDEX rider_applications_one_pending ON public.rider_applications USING btree (applicant_id) WHERE (status = 'pending'::text);

CREATE INDEX rider_issues_open_idx ON public.rider_issues USING btree (created_at) WHERE (status = 'open'::text);

CREATE INDEX rider_join_codes_vendor_idx ON public.rider_join_codes USING btree (vendor_id, created_at DESC);

CREATE INDEX rider_location_history_received_idx ON public.rider_location_history USING btree (received_at);

CREATE UNIQUE INDEX rider_one_active_shift ON public.rider_shifts USING btree (rider_id) WHERE (ended_at IS NULL);

CREATE UNIQUE INDEX role_assignments_one_active ON public.role_assignments USING btree (user_id, role) WHERE (status = 'active'::public.role_status);

CREATE INDEX role_assignments_user_idx ON public.role_assignments USING btree (user_id);

CREATE UNIQUE INDEX support_cases_idem ON public.support_cases USING btree (reporter_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);

CREATE UNIQUE INDEX support_cases_one_open ON public.support_cases USING btree (order_id, case_type) WHERE (status = ANY (ARRAY['open'::text, 'under_review'::text]));

CREATE INDEX support_cases_status_idx ON public.support_cases USING btree (status, created_at);

CREATE UNIQUE INDEX vendor_applications_one_pending ON public.vendor_applications USING btree (applicant_id) WHERE (status = 'pending'::text);

CREATE INDEX vendor_applications_status_idx ON public.vendor_applications USING btree (status, created_at);

CREATE INDEX vendor_categories_category_idx ON public.vendor_categories USING btree (category_id);

CREATE INDEX vendor_invites_created_idx ON public.vendor_invites USING btree (created_at DESC);

CREATE UNIQUE INDEX vendor_riders_one_link ON public.vendor_riders USING btree (rider_user_id) WHERE ((rider_user_id IS NOT NULL) AND (revoked_at IS NULL));

CREATE INDEX vendor_riders_vendor_idx ON public.vendor_riders USING btree (vendor_id);

CREATE UNIQUE INDEX vendor_staff_one_owner ON public.vendor_staff USING btree (vendor_id) WHERE (staff_role = 'owner'::text);

CREATE INDEX vendor_staff_user_idx ON public.vendor_staff USING btree (user_id);

CREATE INDEX vendors_category_idx ON public.vendors USING btree (category_id);

CREATE INDEX vendors_name_trgm ON public.vendors USING gin (lower(name) extensions.gin_trgm_ops);

CREATE UNIQUE INDEX vendors_slug_key ON public.vendors USING btree (slug);

CREATE INDEX vendors_status_idx ON public.vendors USING btree (status);

CREATE TRIGGER account_erasures_append_only BEFORE DELETE OR UPDATE ON public.account_erasures FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER account_erasures_identity AFTER INSERT ON public.account_erasures FOR EACH ROW EXECUTE FUNCTION app_private.erase_identity_data();

CREATE TRIGGER account_erasures_no_truncate BEFORE TRUNCATE ON public.account_erasures FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON public.audit_events FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER audit_events_no_update_delete BEFORE DELETE OR UPDATE ON public.audit_events FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER case_event_notify AFTER INSERT ON public.case_events FOR EACH ROW EXECUTE FUNCTION app_private.notify_case_event();

CREATE TRIGGER case_events_append_only BEFORE DELETE OR UPDATE ON public.case_events FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER case_statement_notify AFTER INSERT ON public.case_statements FOR EACH ROW EXECUTE FUNCTION app_private.notify_case_statement();

CREATE TRIGGER case_statements_append_only BEFORE DELETE OR UPDATE ON public.case_statements FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER delivery_assignments_clear_customer_location AFTER UPDATE OF status ON public.delivery_assignments FOR EACH ROW EXECUTE FUNCTION app_private.clear_customer_location();

CREATE TRIGGER handover_evidence_append_only BEFORE DELETE OR UPDATE ON public.handover_evidence FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER job_runs_append_only BEFORE DELETE OR UPDATE ON public.job_runs FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER ledger_append_only BEFORE DELETE OR UPDATE ON public.ledger_entries FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON public.ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER notification_errors_append_only BEFORE DELETE OR UPDATE ON public.notification_errors FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER notification_requeues_append_only BEFORE DELETE OR UPDATE ON public.notification_requeues FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_items_immutable BEFORE DELETE OR UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION app_private.order_items_guard();

CREATE TRIGGER order_items_no_truncate BEFORE TRUNCATE ON public.order_items FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_settlement_adjustments_immutable BEFORE DELETE OR UPDATE ON public.order_settlement_adjustments FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_settlement_adjustments_no_truncate BEFORE TRUNCATE ON public.order_settlement_adjustments FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_settlement_lines_immutable BEFORE DELETE OR UPDATE ON public.order_settlement_lines FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_settlement_lines_no_truncate BEFORE TRUNCATE ON public.order_settlement_lines FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_status_history_append_only BEFORE DELETE OR UPDATE ON public.order_status_history FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_status_history_delivery_location AFTER INSERT ON public.order_status_history FOR EACH ROW EXECUTE FUNCTION app_private.record_delivery_location();

CREATE TRIGGER order_status_history_no_truncate BEFORE TRUNCATE ON public.order_status_history FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER order_status_history_settle AFTER INSERT ON public.order_status_history FOR EACH ROW EXECUTE FUNCTION app_private.settle_completed_order();

CREATE TRIGGER order_status_notify AFTER INSERT ON public.order_status_history FOR EACH ROW EXECUTE FUNCTION app_private.notify_order_status();

CREATE TRIGGER orders_touch BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER payment_attempts_append_only BEFORE DELETE OR UPDATE ON public.payment_attempts FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_events_append_only BEFORE DELETE OR UPDATE ON public.payment_events FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_events_no_truncate BEFORE TRUNCATE ON public.payment_events FOR EACH STATEMENT EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_group_orders_no_delete BEFORE DELETE ON public.payment_group_orders FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_groups_no_delete BEFORE DELETE ON public.payment_groups FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_transactions_no_delete BEFORE DELETE ON public.payment_transactions FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER payment_transactions_touch BEFORE UPDATE ON public.payment_transactions FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER platform_settings_known_key BEFORE INSERT ON public.platform_settings FOR EACH ROW EXECUTE FUNCTION app_private.settings_known_key();

CREATE TRIGGER products_touch BEFORE UPDATE ON public.products FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER profiles_touch BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER refund_event_notify AFTER INSERT ON public.refund_events FOR EACH ROW EXECUTE FUNCTION app_private.notify_refund_event();

CREATE TRIGGER refund_events_append_only BEFORE DELETE OR UPDATE ON public.refund_events FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER refund_items_cap BEFORE INSERT ON public.refund_items FOR EACH ROW EXECUTE FUNCTION app_private.refund_items_cap_guard();

CREATE TRIGGER refund_items_immutable BEFORE DELETE OR UPDATE ON public.refund_items FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER refunds_cap BEFORE INSERT OR UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION app_private.refunds_cap_guard();

CREATE TRIGGER refunds_only_automatic BEFORE INSERT ON public.refunds FOR EACH ROW EXECUTE FUNCTION app_private.refunds_only_automatic();

CREATE TRIGGER refunds_settle AFTER UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION app_private.refunds_settle();

CREATE TRIGGER refunds_state BEFORE UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION app_private.refunds_state_guard();

CREATE TRIGGER refunds_touch BEFORE UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER return_items_cap BEFORE INSERT ON public.return_request_items FOR EACH ROW EXECUTE FUNCTION app_private.return_items_cap_guard();

CREATE TRIGGER return_items_immutable BEFORE DELETE OR UPDATE ON public.return_request_items FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER return_requests_state BEFORE UPDATE ON public.return_requests FOR EACH ROW EXECUTE FUNCTION app_private.return_state_guard();

CREATE TRIGGER return_requests_touch BEFORE UPDATE ON public.return_requests FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER return_status_notify AFTER UPDATE ON public.return_requests FOR EACH ROW EXECUTE FUNCTION app_private.notify_return_status();

CREATE TRIGGER reviews_guard BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION app_private.reviews_guard();

CREATE TRIGGER reviews_no_delete BEFORE DELETE ON public.reviews FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER rider_pickup_signatures_append_only BEFORE DELETE OR UPDATE ON public.rider_pickup_signatures FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER rider_profiles_touch BEFORE UPDATE ON public.rider_profiles FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER rider_terms_ack_append_only BEFORE DELETE OR UPDATE ON public.rider_terms_acknowledgements FOR EACH ROW EXECUTE FUNCTION app_private.deny_mutation();

CREATE TRIGGER role_assignments_one_business_role BEFORE INSERT ON public.role_assignments FOR EACH ROW EXECUTE FUNCTION app_private.one_business_role();

CREATE TRIGGER support_cases_touch BEFORE UPDATE ON public.support_cases FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

CREATE TRIGGER vendor_applications_invite_guard BEFORE INSERT ON public.vendor_applications FOR EACH ROW EXECUTE FUNCTION app_private.vendor_apply_guard();

CREATE TRIGGER vendor_applications_open_shop AFTER INSERT ON public.vendor_applications FOR EACH ROW EXECUTE FUNCTION app_private.open_pending_shop();

CREATE TRIGGER vendors_delivery_fee_from_application BEFORE INSERT ON public.vendors FOR EACH ROW EXECUTE FUNCTION app_private.vendor_delivery_fee_from_application();

CREATE TRIGGER vendors_sync_main_category AFTER INSERT OR UPDATE OF category_id ON public.vendors FOR EACH ROW EXECUTE FUNCTION app_private.sync_main_category();

CREATE TRIGGER vendors_take_auto_ready BEFORE INSERT ON public.vendors FOR EACH ROW EXECUTE FUNCTION app_private.vendor_take_auto_ready();

CREATE TRIGGER vendors_touch BEFORE UPDATE ON public.vendors FOR EACH ROW EXECUTE FUNCTION app_private.touch_updated_at();

ALTER TABLE ONLY public.account_erasures
    ADD CONSTRAINT account_erasures_data_request_id_fkey FOREIGN KEY (data_request_id) REFERENCES public.data_requests(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.account_erasures
    ADD CONSTRAINT account_erasures_erased_by_fkey FOREIGN KEY (erased_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.account_erasures
    ADD CONSTRAINT account_erasures_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.assignment_tokens
    ADD CONSTRAINT assignment_tokens_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES public.carts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cart_items
    ADD CONSTRAINT cart_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.carts
    ADD CONSTRAINT carts_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.case_events
    ADD CONSTRAINT case_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.support_cases(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.case_statements
    ADD CONSTRAINT case_statements_author_id_fkey FOREIGN KEY (author_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.case_statements
    ADD CONSTRAINT case_statements_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.support_cases(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.contact_messages
    ADD CONSTRAINT contact_messages_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.contact_messages
    ADD CONSTRAINT contact_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.customer_location_current
    ADD CONSTRAINT customer_location_current_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.customer_location_current
    ADD CONSTRAINT customer_location_current_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.data_requests
    ADD CONSTRAINT data_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_assignments
    ADD CONSTRAINT delivery_assignments_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.rider_shifts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_locations
    ADD CONSTRAINT delivery_locations_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.delivery_locations
    ADD CONSTRAINT delivery_locations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.delivery_locations
    ADD CONSTRAINT delivery_locations_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.delivery_locations
    ADD CONSTRAINT delivery_locations_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.delivery_proof_sessions
    ADD CONSTRAINT delivery_proof_sessions_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_proof_sessions
    ADD CONSTRAINT delivery_proof_sessions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_proof_sessions
    ADD CONSTRAINT delivery_proof_sessions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_qr_codes
    ADD CONSTRAINT delivery_qr_codes_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_qr_codes
    ADD CONSTRAINT delivery_qr_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.delivery_qr_codes
    ADD CONSTRAINT delivery_qr_codes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.handover_evidence
    ADD CONSTRAINT handover_evidence_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.handover_evidence
    ADD CONSTRAINT handover_evidence_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.ledger_entries
    ADD CONSTRAINT ledger_entries_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.ledger_entries
    ADD CONSTRAINT ledger_entries_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.ledger_entries
    ADD CONSTRAINT ledger_entries_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.payment_transactions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.notification_deliveries
    ADD CONSTRAINT notification_deliveries_outbox_id_fkey FOREIGN KEY (outbox_id) REFERENCES public.notification_outbox(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notification_dispatch
    ADD CONSTRAINT notification_dispatch_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notification_outbox
    ADD CONSTRAINT notification_outbox_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notification_requeues
    ADD CONSTRAINT notification_requeues_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES auth.users(id);

ALTER TABLE ONLY public.notification_requeues
    ADD CONSTRAINT notification_requeues_outbox_id_fkey FOREIGN KEY (outbox_id) REFERENCES public.notification_outbox(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_items
    ADD CONSTRAINT order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.order_settlement_adjustments
    ADD CONSTRAINT order_settlement_adjustments_line_id_fkey FOREIGN KEY (line_id) REFERENCES public.order_settlement_lines(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_settlement_adjustments
    ADD CONSTRAINT order_settlement_adjustments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_settlement_adjustments
    ADD CONSTRAINT order_settlement_adjustments_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_settlement_lines
    ADD CONSTRAINT order_settlement_lines_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_settlement_lines
    ADD CONSTRAINT order_settlement_lines_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.order_status_history
    ADD CONSTRAINT order_status_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_assigned_rider_id_fkey FOREIGN KEY (assigned_rider_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_delivery_point_id_fkey FOREIGN KEY (delivery_point_id) REFERENCES public.approved_delivery_points(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.orders
    ADD CONSTRAINT orders_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.password_reset_codes
    ADD CONSTRAINT password_reset_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.payment_attempts
    ADD CONSTRAINT payment_attempts_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.payment_group_orders
    ADD CONSTRAINT payment_group_orders_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.payment_groups(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.payment_group_orders
    ADD CONSTRAINT payment_group_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.payment_groups
    ADD CONSTRAINT payment_groups_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.payment_groups(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.payment_transactions
    ADD CONSTRAINT payment_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.pickup_codes
    ADD CONSTRAINT pickup_codes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.pickup_qr_codes
    ADD CONSTRAINT pickup_qr_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.pickup_qr_codes
    ADD CONSTRAINT pickup_qr_codes_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.product_images
    ADD CONSTRAINT product_images_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.product_option_groups
    ADD CONSTRAINT product_option_groups_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.product_options
    ADD CONSTRAINT product_options_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.product_option_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profile_details
    ADD CONSTRAINT profile_details_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.reconciliation_flags
    ADD CONSTRAINT reconciliation_flags_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.reconciliation_flags
    ADD CONSTRAINT reconciliation_flags_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.payment_transactions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refund_events
    ADD CONSTRAINT refund_events_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refund_items
    ADD CONSTRAINT refund_items_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refund_items
    ADD CONSTRAINT refund_items_refund_id_fkey FOREIGN KEY (refund_id) REFERENCES public.refunds(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_case_fk FOREIGN KEY (case_id) REFERENCES public.support_cases(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.refunds
    ADD CONSTRAINT refunds_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.payment_transactions(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_request_items
    ADD CONSTRAINT return_request_items_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.order_items(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_request_items
    ADD CONSTRAINT return_request_items_return_id_fkey FOREIGN KEY (return_id) REFERENCES public.return_requests(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_case_id_fkey FOREIGN KEY (case_id) REFERENCES public.support_cases(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.return_requests
    ADD CONSTRAINT return_requests_vendor_confirmed_by_fkey FOREIGN KEY (vendor_confirmed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.reviews(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_hidden_by_fkey FOREIGN KEY (hidden_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.rider_applications
    ADD CONSTRAINT rider_applications_applicant_id_fkey FOREIGN KEY (applicant_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_applications
    ADD CONSTRAINT rider_applications_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_bank_accounts
    ADD CONSTRAINT rider_bank_accounts_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_issues
    ADD CONSTRAINT rider_issues_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.rider_issues
    ADD CONSTRAINT rider_issues_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.rider_issues
    ADD CONSTRAINT rider_issues_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_issues
    ADD CONSTRAINT rider_issues_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_join_codes
    ADD CONSTRAINT rider_join_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_join_codes
    ADD CONSTRAINT rider_join_codes_used_by_fkey FOREIGN KEY (used_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_join_codes
    ADD CONSTRAINT rider_join_codes_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_location_current
    ADD CONSTRAINT rider_location_current_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_location_current
    ADD CONSTRAINT rider_location_current_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.rider_shifts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_location_history
    ADD CONSTRAINT rider_location_history_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_location_history
    ADD CONSTRAINT rider_location_history_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.rider_shifts(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_pickup_signatures
    ADD CONSTRAINT rider_pickup_signatures_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_assignments(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.rider_pickup_signatures
    ADD CONSTRAINT rider_pickup_signatures_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.rider_profiles
    ADD CONSTRAINT rider_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.rider_profiles
    ADD CONSTRAINT rider_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_shifts
    ADD CONSTRAINT rider_shifts_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_terms_acknowledgements
    ADD CONSTRAINT rider_terms_acknowledgements_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rider_terms_acknowledgements
    ADD CONSTRAINT rider_terms_acknowledgements_version_fkey FOREIGN KEY (version) REFERENCES public.rider_terms_versions(version);

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.role_assignments
    ADD CONSTRAINT role_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.store_hours
    ADD CONSTRAINT store_hours_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_opened_by_staff_fkey FOREIGN KEY (opened_by_staff) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.support_cases
    ADD CONSTRAINT support_cases_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.user_signatures
    ADD CONSTRAINT user_signatures_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_applications
    ADD CONSTRAINT vendor_applications_applicant_id_fkey FOREIGN KEY (applicant_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_applications
    ADD CONSTRAINT vendor_applications_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);

ALTER TABLE ONLY public.vendor_applications
    ADD CONSTRAINT vendor_applications_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_applications
    ADD CONSTRAINT vendor_applications_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_bank_accounts
    ADD CONSTRAINT vendor_bank_accounts_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_bank_accounts
    ADD CONSTRAINT vendor_bank_accounts_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_banners
    ADD CONSTRAINT vendor_banners_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_catalogue_picks
    ADD CONSTRAINT vendor_catalogue_picks_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_categories
    ADD CONSTRAINT vendor_categories_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE RESTRICT;

ALTER TABLE ONLY public.vendor_categories
    ADD CONSTRAINT vendor_categories_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_invites
    ADD CONSTRAINT vendor_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_invites
    ADD CONSTRAINT vendor_invites_used_by_fkey FOREIGN KEY (used_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_location_current
    ADD CONSTRAINT vendor_location_current_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_riders
    ADD CONSTRAINT vendor_riders_rider_user_id_fkey FOREIGN KEY (rider_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendor_riders
    ADD CONSTRAINT vendor_riders_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_staff
    ADD CONSTRAINT vendor_staff_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendor_staff
    ADD CONSTRAINT vendor_staff_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.vendors(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);

ALTER TABLE ONLY public.vendors
    ADD CONSTRAINT vendors_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.wishlist_items
    ADD CONSTRAINT wishlist_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.wishlist_items
    ADD CONSTRAINT wishlist_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE app_private.rate_limit_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.account_erasures ENABLE ROW LEVEL SECURITY;

CREATE POLICY account_erasures_aal2 ON public.account_erasures AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.approved_delivery_points ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.assignment_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY assignment_tokens_aal2 ON public.assignment_tokens AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY audit_events_mfa ON public.audit_events AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY audit_events_select_staff ON public.audit_events FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])));

ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY cart_items_mfa ON public.cart_items AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY cart_items_select ON public.cart_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.carts c
  WHERE ((c.id = cart_items.cart_id) AND (c.user_id = ( SELECT auth.uid() AS uid))))));

ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;

CREATE POLICY carts_mfa ON public.carts AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY carts_select ON public.carts FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.case_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY case_events_aal2 ON public.case_events AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY case_events_select ON public.case_events FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])));

ALTER TABLE public.case_statements ENABLE ROW LEVEL SECURITY;

CREATE POLICY case_statements_aal2 ON public.case_statements AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY case_statements_select ON public.case_statements FOR SELECT TO authenticated USING (((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])) OR ((visibility = 'parties'::text) AND (party = ANY (ARRAY['customer'::text, 'support'::text])) AND (EXISTS ( SELECT 1
   FROM public.support_cases c
  WHERE ((c.id = case_statements.case_id) AND (c.reporter_id = ( SELECT auth.uid() AS uid))))))));

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.code_lookup_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY code_lookup_attempts_aal2 ON public.code_lookup_attempts AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.contact_messages ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.customer_location_current ENABLE ROW LEVEL SECURITY;

CREATE POLICY customer_location_current_aal2 ON public.customer_location_current AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.data_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY data_requests_aal2 ON public.data_requests AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.delivery_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY delivery_assignments_aal2 ON public.delivery_assignments AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY delivery_assignments_select ON public.delivery_assignments FOR SELECT TO authenticated USING (((rider_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.delivery_locations ENABLE ROW LEVEL SECURITY;

CREATE POLICY delivery_points_mfa ON public.approved_delivery_points AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY delivery_points_select ON public.approved_delivery_points FOR SELECT TO authenticated USING ((select app_private.is_platform_admin()));

ALTER TABLE public.delivery_proof_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY delivery_proof_sessions_aal2 ON public.delivery_proof_sessions AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.delivery_qr_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.handover_evidence ENABLE ROW LEVEL SECURITY;

CREATE POLICY handover_evidence_aal2 ON public.handover_evidence AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY handover_evidence_select ON public.handover_evidence FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = handover_evidence.order_id) AND ((o.customer_id = ( SELECT auth.uid() AS uid)) OR ((handover_evidence.evidence_kind = 'pickup'::text) AND (o.vendor_id in (select app_private.my_shop_ids()))))))));

ALTER TABLE public.job_runs ENABLE ROW LEVEL SECURITY;

CREATE POLICY job_runs_aal2 ON public.job_runs AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY ledger_entries_aal2 ON public.ledger_entries AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY ledger_select ON public.ledger_entries FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role])));

ALTER TABLE public.notification_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_deliveries_aal2 ON public.notification_deliveries AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.notification_dispatch ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.notification_errors ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_errors_aal2 ON public.notification_errors AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_outbox_aal2 ON public.notification_outbox AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_preferences_aal2 ON public.notification_preferences AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY notification_preferences_select ON public.notification_preferences FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.notification_requeues ENABLE ROW LEVEL SECURITY;

CREATE POLICY notification_requeues_aal2 ON public.notification_requeues AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY notifications_aal2 ON public.notifications AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY notifications_select ON public.notifications FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY option_groups_mfa ON public.product_option_groups AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY option_groups_select ON public.product_option_groups FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.products p
  WHERE ((p.id = product_option_groups.product_id) AND ((p.vendor_id in (select app_private.my_shop_ids())) OR (select app_private.is_platform_admin()))))));

CREATE POLICY options_mfa ON public.product_options AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY options_select ON public.product_options FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM (public.product_option_groups g
     JOIN public.products p ON ((p.id = g.product_id)))
  WHERE ((g.id = product_options.group_id) AND ((p.vendor_id in (select app_private.my_shop_ids())) OR (select app_private.is_platform_admin()))))));

CREATE POLICY order_history_aal2 ON public.order_status_history AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY order_history_select ON public.order_status_history FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE (o.id = order_status_history.order_id))));

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_items_aal2 ON public.order_items AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY order_items_select ON public.order_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE (o.id = order_items.order_id))));

ALTER TABLE public.order_settlement_adjustments ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_settlement_adjustments_aal2 ON public.order_settlement_adjustments AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.order_settlement_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY order_settlement_lines_aal2 ON public.order_settlement_lines AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY orders_aal2 ON public.orders AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY orders_select ON public.orders FOR SELECT TO authenticated USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (vendor_id in (select app_private.my_shop_ids())) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role, 'finance_admin'::public.app_role]))));

ALTER TABLE public.password_reset_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY payment_attempts_aal2 ON public.payment_attempts AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY payment_attempts_select ON public.payment_attempts FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = payment_attempts.order_id) AND ((o.customer_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role])))))));

ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY payment_events_aal2 ON public.payment_events AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY payment_events_select ON public.payment_events FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role])));

ALTER TABLE public.payment_group_orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.payment_groups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY payment_transactions_aal2 ON public.payment_transactions AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY payment_transactions_select ON public.payment_transactions FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = payment_transactions.order_id) AND (o.customer_id = ( SELECT auth.uid() AS uid))))) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role]))));

ALTER TABLE public.pickup_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY pickup_codes_aal2 ON public.pickup_codes AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.pickup_qr_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_settings_mfa ON public.platform_settings AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY platform_settings_select_staff ON public.platform_settings FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role])));

ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.product_option_groups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.product_options ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;

CREATE POLICY products_mfa ON public.products AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY products_select ON public.products FOR SELECT TO authenticated USING (((vendor_id in (select app_private.my_shop_ids())) OR (select app_private.is_platform_admin())));

ALTER TABLE public.profile_details ENABLE ROW LEVEL SECURITY;

CREATE POLICY profile_details_own ON public.profile_details FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY profiles_mfa_privileged ON public.profiles AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY profiles_select_self ON public.profiles FOR SELECT TO authenticated USING ((id = ( SELECT auth.uid() AS uid)));

CREATE POLICY profiles_select_staff ON public.profiles FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])));

CREATE POLICY profiles_update_needs_aal2 ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated USING ((select app_private.is_aal2())) WITH CHECK ((select app_private.is_aal2()));

CREATE POLICY profiles_update_self ON public.profiles FOR UPDATE TO authenticated USING ((id = ( SELECT auth.uid() AS uid))) WITH CHECK ((id = ( SELECT auth.uid() AS uid)));

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.reconciliation_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY reconciliation_flags_aal2 ON public.reconciliation_flags AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY reconciliation_select ON public.reconciliation_flags FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role])));

ALTER TABLE public.refund_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY refund_events_aal2 ON public.refund_events AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY refund_events_select ON public.refund_events FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role, 'support_agent'::public.app_role])));

ALTER TABLE public.refund_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY refund_items_aal2 ON public.refund_items AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY refund_items_select ON public.refund_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.refunds r
  WHERE (r.id = refund_items.refund_id))));

ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

CREATE POLICY refunds_aal2 ON public.refunds AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY refunds_select ON public.refunds FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = refunds.order_id) AND (o.customer_id = ( SELECT auth.uid() AS uid))))) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'finance_admin'::public.app_role, 'support_agent'::public.app_role]))));

CREATE POLICY return_items_select ON public.return_request_items FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.return_requests r
  WHERE (r.id = return_request_items.return_id))));

ALTER TABLE public.return_request_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY return_request_items_aal2 ON public.return_request_items AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.return_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY return_requests_aal2 ON public.return_requests AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY return_requests_select ON public.return_requests FOR SELECT TO authenticated USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])) OR (EXISTS ( SELECT 1
   FROM public.orders o
  WHERE ((o.id = return_requests.order_id) AND (o.vendor_id in (select app_private.my_shop_ids())))))));

ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;

CREATE POLICY review_reports_aal2 ON public.review_reports AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY review_reports_select ON public.review_reports FOR SELECT TO authenticated USING (((reporter_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY reviews_aal2 ON public.reviews AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY reviews_select ON public.reviews FOR SELECT TO authenticated USING (((customer_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.rider_applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_applications_aal2 ON public.rider_applications AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY rider_applications_select ON public.rider_applications FOR SELECT TO authenticated USING (((applicant_id = ( SELECT auth.uid() AS uid)) OR (select app_private.is_platform_admin())));

ALTER TABLE public.rider_bank_accounts ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_bank_accounts_aal2 ON public.rider_bank_accounts AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.rider_issues ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_issues_aal2 ON public.rider_issues AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY rider_issues_select ON public.rider_issues FOR SELECT TO authenticated USING (((rider_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.rider_join_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rider_location_current ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_location_current_aal2 ON public.rider_location_current AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.rider_location_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_location_history_aal2 ON public.rider_location_history AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.rider_pickup_signatures ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rider_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_profiles_aal2 ON public.rider_profiles AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY rider_profiles_mfa ON public.rider_profiles AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY rider_profiles_select ON public.rider_profiles FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.rider_shifts ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_shifts_aal2 ON public.rider_shifts AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY rider_shifts_select ON public.rider_shifts FOR SELECT TO authenticated USING (((rider_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

CREATE POLICY rider_terms_ack_select ON public.rider_terms_acknowledgements FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR (select app_private.is_platform_admin())));

ALTER TABLE public.rider_terms_acknowledgements ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_terms_acknowledgements_aal2 ON public.rider_terms_acknowledgements AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

ALTER TABLE public.rider_terms_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY rider_terms_versions_aal2 ON public.rider_terms_versions AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY rider_terms_versions_select ON public.rider_terms_versions FOR SELECT TO authenticated USING (true);

ALTER TABLE public.role_assignments ENABLE ROW LEVEL SECURITY;

CREATE POLICY role_assignments_mfa ON public.role_assignments AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY role_assignments_select_self ON public.role_assignments FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY role_assignments_select_staff ON public.role_assignments FOR SELECT TO authenticated USING ((select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role])));

ALTER TABLE public.search_synonyms ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.store_hours ENABLE ROW LEVEL SECURITY;

CREATE POLICY store_hours_mfa ON public.store_hours AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY store_hours_select ON public.store_hours FOR SELECT TO authenticated USING (((vendor_id in (select app_private.my_shop_ids())) OR (select app_private.is_platform_admin())));

ALTER TABLE public.support_cases ENABLE ROW LEVEL SECURITY;

CREATE POLICY support_cases_aal2 ON public.support_cases AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY support_cases_select ON public.support_cases FOR SELECT TO authenticated USING (((reporter_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_any_role(ARRAY['platform_admin'::public.app_role, 'support_agent'::public.app_role]))));

ALTER TABLE public.user_signatures ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY vendor_applications_mfa ON public.vendor_applications AS RESTRICTIVE TO authenticated USING ((select app_private.is_aal2()));

CREATE POLICY vendor_applications_select ON public.vendor_applications FOR SELECT TO authenticated USING (((applicant_id = ( SELECT auth.uid() AS uid)) OR (select app_private.is_platform_admin())));

ALTER TABLE public.vendor_bank_accounts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_banners ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_catalogue_picks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_categories ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_invites ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_location_current ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_riders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_staff ENABLE ROW LEVEL SECURITY;

CREATE POLICY vendor_staff_mfa ON public.vendor_staff AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY vendor_staff_select ON public.vendor_staff FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR (select app_private.has_role('platform_admin'::public.app_role))));

ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;

CREATE POLICY vendors_mfa ON public.vendors AS RESTRICTIVE TO authenticated USING ((select app_private.mfa_satisfied()));

CREATE POLICY vendors_select_member ON public.vendors FOR SELECT TO authenticated USING (((id in (select app_private.my_shop_ids())) OR (select app_private.has_role('platform_admin'::public.app_role))));

ALTER TABLE public.wishlist_items ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA app_private TO authenticated;
GRANT USAGE ON SCHEMA app_private TO service_role;

REVOKE ALL ON FUNCTION app_private.audit_write(p_actor uuid, p_action text, p_entity_type text, p_entity_id text, p_details jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.cancel_order_and_release(p_order uuid, p_actor uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.cancel_order_and_release(p_order uuid, p_actor uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION app_private.case_log(p_case uuid, p_actor uuid, p_action text, p_from text, p_to text, p_note text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.case_party(p_case uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.clear_customer_location() FROM PUBLIC;
GRANT ALL ON TABLE public.delivery_assignments TO service_role;
GRANT SELECT ON TABLE public.delivery_assignments TO authenticated;

REVOKE ALL ON FUNCTION app_private.close_delivery(p_order uuid, p_assignment public.delivery_assignments, p_actor uuid, p_channel text, p_session uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.create_refund(p_order uuid, p_actor uuid, p_source text, p_items jsonb, p_reason text, p_key text, p_case uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.create_return(p_order uuid, p_customer uuid, p_actor uuid, p_items jsonb, p_reason text, p_key text, p_case uuid, p_approve boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.current_terms_version() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.deny_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.door_ok(p_vendor uuid, p_total bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.erase_identity_data() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.erasure_blockers(p_user uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.has_any_role(p_roles public.app_role[]) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.has_any_role(p_roles public.app_role[]) TO authenticated;
GRANT ALL ON FUNCTION app_private.has_any_role(p_roles public.app_role[]) TO service_role;

REVOKE ALL ON FUNCTION app_private.has_privileged_role() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.has_privileged_role() TO authenticated;
GRANT ALL ON FUNCTION app_private.has_privileged_role() TO service_role;

REVOKE ALL ON FUNCTION app_private.has_role(p_role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.has_role(p_role public.app_role) TO authenticated;
GRANT ALL ON FUNCTION app_private.has_role(p_role public.app_role) TO service_role;

REVOKE ALL ON FUNCTION app_private.haversine_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.haversine_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision) TO service_role;

REVOKE ALL ON FUNCTION app_private.is_aal2() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.is_aal2() TO authenticated;
GRANT ALL ON FUNCTION app_private.is_aal2() TO service_role;

REVOKE ALL ON FUNCTION app_private.is_platform_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.is_platform_admin() TO authenticated;
GRANT ALL ON FUNCTION app_private.is_platform_admin() TO service_role;

REVOKE ALL ON FUNCTION app_private.is_vendor_member(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.is_vendor_member(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION app_private.is_vendor_member(p_vendor uuid) TO service_role;
REVOKE ALL ON FUNCTION app_private.my_shop_ids() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.my_shop_ids() TO authenticated;
GRANT ALL ON FUNCTION app_private.my_shop_ids() TO service_role;

REVOKE ALL ON FUNCTION app_private.job_expectations() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.job_problems() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.like_escape(p text) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.like_escape(p text) TO authenticated;
GRANT ALL ON FUNCTION app_private.like_escape(p text) TO service_role;

REVOKE ALL ON FUNCTION app_private.lock_order_row(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.lock_order_row(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.lock_rider(p_rider uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.lock_rider(p_rider uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.mask_account(p_number text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.mask_last4(p_last4 text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.mfa_satisfied() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.mfa_satisfied() TO authenticated;
GRANT ALL ON FUNCTION app_private.mfa_satisfied() TO service_role;

REVOKE ALL ON FUNCTION app_private.notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text, p_key text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_case_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_case_statement() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_order_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_refund_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_return_status() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_roles(p_roles public.app_role[], p_title text, p_body text, p_link text, p_key text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.notify_vendor_members(p_vendor uuid, p_title text, p_body text, p_link text, p_key text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.one_business_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.open_pending_shop() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.order_items_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.order_received(p_order uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.pay_at_door_window(p_status text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.payment_group_for(p_customer uuid, p_orders uuid[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.paystack_charge(p_items bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.paystack_fee(p_total bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.platform_fee(p_items bigint, p_bps bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.platform_fee(p_items bigint, p_bps bigint) TO service_role;
GRANT ALL ON FUNCTION app_private.platform_fee(p_items bigint, p_bps bigint) TO authenticated;

REVOKE ALL ON FUNCTION app_private.price_cart_v(p_user uuid, p_vendor uuid, p_fulfilment text, p_delivery_point uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.quote_v(p_user uuid, p_vendor uuid, p_fulfilment text, p_point uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.ready_order(p_order uuid, p_actor uuid, p_reason text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.record_delivery_location() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_active_total(p_order uuid, p_except uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_item_amount(p_item uuid, p_qty integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_item_base(p_item uuid, p_qty integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_items_cap_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_log(p_refund uuid, p_actor uuid, p_action text, p_from text, p_to text, p_note text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refund_outcome_core(p_refund uuid, p_outcome text, p_ref text, p_detail text, p_actor uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refunds_cap_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refunds_only_automatic() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refunds_settle() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.refunds_state_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.release_assignment(p_assignment uuid, p_reason text, p_actor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.release_assignment(p_assignment uuid, p_reason text, p_actor uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.release_order_stock(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.release_order_stock(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.report_window_end(p_from timestamp with time zone) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.requeue_problem(p_outbox uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.require_approved_terms() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.require_customer() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_customer() TO authenticated;
GRANT ALL ON FUNCTION app_private.require_customer() TO service_role;

REVOKE ALL ON FUNCTION app_private.require_finance() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_finance() TO service_role;

REVOKE ALL ON FUNCTION app_private.require_ops() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_ops() TO service_role;

REVOKE ALL ON FUNCTION app_private.require_platform_admin() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_platform_admin() TO authenticated;
GRANT ALL ON FUNCTION app_private.require_platform_admin() TO service_role;

REVOKE ALL ON FUNCTION app_private.require_rider() FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_rider() TO service_role;

REVOKE ALL ON FUNCTION app_private.require_staff(p_roles public.app_role[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.require_terms_ack(p_rider uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.require_vendor_actor(p_vendor uuid, p_owner_only boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.require_vendor_actor(p_vendor uuid, p_owner_only boolean) TO authenticated;
GRANT ALL ON FUNCTION app_private.require_vendor_actor(p_vendor uuid, p_owner_only boolean) TO service_role;

REVOKE ALL ON FUNCTION app_private.return_items_cap_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.return_rule_for_order(p_order uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.return_state_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.reviews_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.round_bps(p_amount bigint, p_bps bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.search_rank(p_q text, p_name text, p_desc text, p_section text, p_vendor text, p_cats text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.selection_problem(p_product uuid, p_option_ids uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.selection_problem(p_product uuid, p_option_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION app_private.setting_int(p_key text, p_default bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.setting_int(p_key text, p_default bigint) TO authenticated;
GRANT ALL ON FUNCTION app_private.setting_int(p_key text, p_default bigint) TO service_role;

REVOKE ALL ON FUNCTION app_private.setting_rule(p_key text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.settings_known_key() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.settle_completed_order() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.settle_refund(p_refund uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.signup_age_gate() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.signup_declaration_ok(p_user uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.step_order(p_order uuid, p_from text, p_to text, p_actor uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.step_order(p_order uuid, p_from text, p_to text, p_actor uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION app_private.sync_main_category() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.test_seam(p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.test_seam(p_name text) TO service_role;

REVOKE ALL ON FUNCTION app_private.touch_updated_at() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.tracking_payload(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.tracking_payload(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION app_private.try_step_order(p_order uuid, p_from text[], p_to text, p_actor uuid, p_reason text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.used_proof_session(p_order uuid, p_assignment uuid, p_actor uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.vendor_apply_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.vendor_cat_text(p_vendor uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.vendor_is_open(p_vendor uuid, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION app_private.vendor_is_open(p_vendor uuid, p_at timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION app_private.vendor_is_open(p_vendor uuid, p_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION app_private.vendor_pending_sales(p_vendor uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.vendor_sells_food(p_vendor uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_private.vendor_take_auto_ready() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_analytics(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_analytics(p_days integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_analytics(p_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_vendor_invites(p_count integer, p_label text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_create_vendor_invites(p_count integer, p_label text) TO service_role;
GRANT ALL ON FUNCTION public.admin_create_vendor_invites(p_count integer, p_label text) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_dashboard() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_dashboard() TO authenticated;
GRANT ALL ON FUNCTION public.admin_dashboard() TO service_role;

REVOKE ALL ON FUNCTION public.admin_erase_account(p_user uuid, p_reason text, p_data_request uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_erase_account(p_user uuid, p_reason text, p_data_request uuid) TO authenticated;
GRANT ALL ON FUNCTION public.admin_erase_account(p_user uuid, p_reason text, p_data_request uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_erasure_preview(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_erasure_preview(p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.admin_erasure_preview(p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_job_health() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_job_health() TO authenticated;
GRANT ALL ON FUNCTION public.admin_job_health() TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_categories() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_categories() TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_categories() TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_data_requests(p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_data_requests(p_status text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_data_requests(p_status text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_dead_notifications(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_dead_notifications(p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_dead_notifications(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_delivery_locations(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_delivery_locations(p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_delivery_locations(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_products(p_q text, p_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_products(p_q text, p_status text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_products(p_q text, p_status text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_users(p_q text, p_role text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_users(p_q text, p_role text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_list_users(p_q text, p_role text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_vendor_invites() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_list_vendor_invites() TO service_role;
GRANT ALL ON FUNCTION public.admin_list_vendor_invites() TO authenticated;

REVOKE ALL ON FUNCTION public.admin_overview() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_overview() TO authenticated;
GRANT ALL ON FUNCTION public.admin_overview() TO service_role;

REVOKE ALL ON FUNCTION public.admin_report(p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_report(p_days integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_report(p_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_requeue_notification(p_outbox uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_requeue_notification(p_outbox uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_requeue_notification(p_outbox uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_resolve_data_request(p_id uuid, p_status text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_resolve_data_request(p_id uuid, p_status text, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_resolve_data_request(p_id uuid, p_status text, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_revoke_vendor_invite(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_revoke_vendor_invite(p_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.admin_revoke_vendor_invite(p_id uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.admin_set_product_visibility(p_product uuid, p_hidden boolean, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_product_visibility(p_product uuid, p_hidden boolean, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_set_product_visibility(p_product uuid, p_hidden boolean, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_user_suspended(p_user uuid, p_suspended boolean, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_set_user_suspended(p_user uuid, p_suspended boolean, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_set_user_suspended(p_user uuid, p_suspended boolean, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_settlement_overview() FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_settlement_overview() TO authenticated;
GRANT ALL ON FUNCTION public.admin_settlement_overview() TO service_role;

REVOKE ALL ON FUNCTION public.admin_unlock_vendor_bank(p_vendor uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_unlock_vendor_bank(p_vendor uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_unlock_vendor_bank(p_vendor uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_user_detail(p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_user_detail(p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.admin_user_detail(p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.application_set_auto_ready(p_enabled boolean, p_minutes integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.application_set_auto_ready(p_enabled boolean, p_minutes integer) TO service_role;
GRANT ALL ON FUNCTION public.application_set_auto_ready(p_enabled boolean, p_minutes integer) TO authenticated;

REVOKE ALL ON FUNCTION public.auth_user_id_by_email(p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.auth_user_id_by_email(p_email text) TO service_role;

REVOKE ALL ON FUNCTION public.auto_decline_unanswered() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auto_decline_unanswered() TO service_role;

REVOKE ALL ON FUNCTION public.auto_ready_run() FROM PUBLIC;
GRANT ALL ON FUNCTION public.auto_ready_run() TO service_role;

REVOKE ALL ON FUNCTION public.browse_products(p_q text, p_category text, p_open_only boolean, p_max_price bigint, p_sort text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.browse_products(p_q text, p_category text, p_open_only boolean, p_max_price bigint, p_sort text, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.browse_products(p_q text, p_category text, p_open_only boolean, p_max_price bigint, p_sort text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.browse_products(p_q text, p_category text, p_open_only boolean, p_max_price bigint, p_sort text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.browse_vendors(p_q text, p_category text, p_open_only boolean, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.browse_vendors(p_q text, p_category text, p_open_only boolean, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.browse_vendors(p_q text, p_category text, p_open_only boolean, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.browse_vendors(p_q text, p_category text, p_open_only boolean, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.cancel_unpaid_order(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cancel_unpaid_order(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.cancel_unpaid_order(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.cart_add_item(p_product uuid, p_qty integer, p_options uuid[], p_replace boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cart_add_item(p_product uuid, p_qty integer, p_options uuid[], p_replace boolean) TO authenticated;
GRANT ALL ON FUNCTION public.cart_add_item(p_product uuid, p_qty integer, p_options uuid[], p_replace boolean) TO service_role;

REVOKE ALL ON FUNCTION public.cart_clear() FROM PUBLIC;
GRANT ALL ON FUNCTION public.cart_clear() TO authenticated;
GRANT ALL ON FUNCTION public.cart_clear() TO service_role;

REVOKE ALL ON FUNCTION public.cart_quote_multi(p_choices jsonb, p_point uuid, p_pod boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cart_quote_multi(p_choices jsonb, p_point uuid, p_pod boolean) TO authenticated;
GRANT ALL ON FUNCTION public.cart_quote_multi(p_choices jsonb, p_point uuid, p_pod boolean) TO service_role;

REVOKE ALL ON FUNCTION public.cart_set_quantity(p_item uuid, p_qty integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.cart_set_quantity(p_item uuid, p_qty integer) TO authenticated;
GRANT ALL ON FUNCTION public.cart_set_quantity(p_item uuid, p_qty integer) TO service_role;

REVOKE ALL ON FUNCTION public.case_add_statement(p_case uuid, p_body text, p_internal boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.case_add_statement(p_case uuid, p_body text, p_internal boolean) TO authenticated;
GRANT ALL ON FUNCTION public.case_add_statement(p_case uuid, p_body text, p_internal boolean) TO service_role;

REVOKE ALL ON FUNCTION public.case_close(p_case uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.case_close(p_case uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.case_close(p_case uuid, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.case_decide(p_case uuid, p_decision text, p_reason text, p_items jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.case_decide(p_case uuid, p_decision text, p_reason text, p_items jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.case_decide(p_case uuid, p_decision text, p_reason text, p_items jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.case_start_review(p_case uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.case_start_review(p_case uuid) TO authenticated;
GRANT ALL ON FUNCTION public.case_start_review(p_case uuid) TO service_role;

REVOKE ALL ON FUNCTION public.category_upsert(p_category uuid, p_slug text, p_name text, p_sort integer, p_active boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.category_upsert(p_category uuid, p_slug text, p_name text, p_sort integer, p_active boolean) TO authenticated;
GRANT ALL ON FUNCTION public.category_upsert(p_category uuid, p_slug text, p_name text, p_sort integer, p_active boolean) TO service_role;

REVOKE ALL ON FUNCTION public.checkout_summary(p_checkout uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.checkout_summary(p_checkout uuid) TO authenticated;
GRANT ALL ON FUNCTION public.checkout_summary(p_checkout uuid) TO service_role;

REVOKE ALL ON FUNCTION public.complete_delivery(p_order uuid, p_token text, p_recipient text, p_signature bytea, p_method text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_delivery(p_order uuid, p_token text, p_recipient text, p_signature bytea, p_method text) TO authenticated;
GRANT ALL ON FUNCTION public.complete_delivery(p_order uuid, p_token text, p_recipient text, p_signature bytea, p_method text) TO service_role;

REVOKE ALL ON FUNCTION public.complete_pickup(p_order uuid, p_code text, p_recipient text, p_signature bytea, p_method text, p_typed text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_pickup(p_order uuid, p_code text, p_recipient text, p_signature bytea, p_method text, p_typed text) TO authenticated;
GRANT ALL ON FUNCTION public.complete_pickup(p_order uuid, p_code text, p_recipient text, p_signature bytea, p_method text, p_typed text) TO service_role;

REVOKE ALL ON FUNCTION public.complete_pickup_qr(p_order uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.complete_pickup_qr(p_order uuid, p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.complete_pickup_qr(p_order uuid, p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.create_order(p_fulfilment text, p_delivery_point uuid, p_idempotency_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_order(p_fulfilment text, p_delivery_point uuid, p_idempotency_key text) TO authenticated;
GRANT ALL ON FUNCTION public.create_order(p_fulfilment text, p_delivery_point uuid, p_idempotency_key text) TO service_role;

REVOKE ALL ON FUNCTION public.create_orders(p_choices jsonb, p_point uuid, p_key text, p_pod boolean, p_clothing text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_orders(p_choices jsonb, p_point uuid, p_key text, p_pod boolean, p_clothing text) TO authenticated;
GRANT ALL ON FUNCTION public.create_orders(p_choices jsonb, p_point uuid, p_key text, p_pod boolean, p_clothing text) TO service_role;

REVOKE ALL ON FUNCTION public.create_review(p_order uuid, p_rating integer, p_comment text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.create_review(p_order uuid, p_rating integer, p_comment text) TO authenticated;
GRANT ALL ON FUNCTION public.create_review(p_order uuid, p_rating integer, p_comment text) TO service_role;

REVOKE ALL ON FUNCTION public.customer_choose_pay_on_delivery(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_choose_pay_on_delivery(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.customer_choose_pay_on_delivery(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.customer_pickup_map(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_pickup_map(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.customer_pickup_map(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.customer_pickup_qr_confirm(p_order uuid, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_pickup_qr_confirm(p_order uuid, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.customer_pickup_qr_confirm(p_order uuid, p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.customer_post_location(p_order uuid, p_lat double precision, p_lng double precision, p_accuracy double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_post_location(p_order uuid, p_lat double precision, p_lng double precision, p_accuracy double precision) TO authenticated;
GRANT ALL ON FUNCTION public.customer_post_location(p_order uuid, p_lat double precision, p_lng double precision, p_accuracy double precision) TO service_role;

REVOKE ALL ON FUNCTION public.customer_qr_confirm(p_order uuid, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_qr_confirm(p_order uuid, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.customer_qr_confirm(p_order uuid, p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.customer_qr_open(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_qr_open(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.customer_qr_open(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.customer_request_refund(p_order uuid, p_items jsonb, p_reason text, p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_request_refund(p_order uuid, p_items jsonb, p_reason text, p_key text) TO service_role;

REVOKE ALL ON FUNCTION public.customer_request_return(p_order uuid, p_items jsonb, p_reason text, p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_request_return(p_order uuid, p_items jsonb, p_reason text, p_key text) TO authenticated;
GRANT ALL ON FUNCTION public.customer_request_return(p_order uuid, p_items jsonb, p_reason text, p_key text) TO service_role;

REVOKE ALL ON FUNCTION public.customer_stop_location(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.customer_stop_location(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.customer_stop_location(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.decide_rider_application(p_application uuid, p_decision text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decide_rider_application(p_application uuid, p_decision text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.decide_rider_application(p_application uuid, p_decision text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.decide_vendor_application(p_application uuid, p_decision text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.decide_vendor_application(p_application uuid, p_decision text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.decide_vendor_application(p_application uuid, p_decision text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.delivery_point_set_geo(p_id uuid, p_lat double precision, p_lng double precision, p_radius integer, p_real boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delivery_point_set_geo(p_id uuid, p_lat double precision, p_lng double precision, p_radius integer, p_real boolean) TO authenticated;
GRANT ALL ON FUNCTION public.delivery_point_set_geo(p_id uuid, p_lat double precision, p_lng double precision, p_radius integer, p_real boolean) TO service_role;

REVOKE ALL ON FUNCTION public.delivery_point_upsert(p_id uuid, p_label text, p_instructions text, p_active boolean, p_sort integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delivery_point_upsert(p_id uuid, p_label text, p_instructions text, p_active boolean, p_sort integer) TO authenticated;
GRANT ALL ON FUNCTION public.delivery_point_upsert(p_id uuid, p_label text, p_instructions text, p_active boolean, p_sort integer) TO service_role;

REVOKE ALL ON FUNCTION public.delivery_proof_begin(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.delivery_proof_begin(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.delivery_proof_begin(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.dispatch_claim(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.dispatch_claim(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.expire_unpaid_orders() FROM PUBLIC;
GRANT ALL ON FUNCTION public.expire_unpaid_orders() TO service_role;

REVOKE ALL ON FUNCTION public.get_case(p_case uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_case(p_case uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_case(p_case uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_notification_preferences() FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_notification_preferences() TO authenticated;
GRANT ALL ON FUNCTION public.get_notification_preferences() TO service_role;

REVOKE ALL ON FUNCTION public.get_order_tracking(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_order_tracking(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_order_tracking(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_pickup_code(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_pickup_code(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_pickup_code(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_product(p_product uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_product(p_product uuid) TO anon;
GRANT ALL ON FUNCTION public.get_product(p_product uuid) TO authenticated;
GRANT ALL ON FUNCTION public.get_product(p_product uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_vendor_menu(p_slug text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_vendor_menu(p_slug text) TO anon;
GRANT ALL ON FUNCTION public.get_vendor_menu(p_slug text) TO authenticated;
GRANT ALL ON FUNCTION public.get_vendor_menu(p_slug text) TO service_role;

REVOKE ALL ON FUNCTION public.get_vendor_reviews(p_slug text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.get_vendor_reviews(p_slug text, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.get_vendor_reviews(p_slug text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.get_vendor_reviews(p_slug text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.grant_role(p_user uuid, p_role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.grant_role(p_user uuid, p_role public.app_role) TO authenticated;
GRANT ALL ON FUNCTION public.grant_role(p_user uuid, p_role public.app_role) TO service_role;

REVOKE ALL ON FUNCTION public.job_health_check() FROM PUBLIC;
GRANT ALL ON FUNCTION public.job_health_check() TO service_role;

REVOKE ALL ON FUNCTION public.list_categories() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_categories() TO anon;
GRANT ALL ON FUNCTION public.list_categories() TO authenticated;
GRANT ALL ON FUNCTION public.list_categories() TO service_role;

REVOKE ALL ON FUNCTION public.list_delivery_offers() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_delivery_offers() TO authenticated;
GRANT ALL ON FUNCTION public.list_delivery_offers() TO service_role;

REVOKE ALL ON FUNCTION public.list_delivery_points() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_delivery_points() TO authenticated;
GRANT ALL ON FUNCTION public.list_delivery_points() TO service_role;

REVOKE ALL ON FUNCTION public.list_my_cases() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_my_cases() TO authenticated;
GRANT ALL ON FUNCTION public.list_my_cases() TO service_role;

REVOKE ALL ON FUNCTION public.list_my_notifications(p_limit integer, p_offset integer, p_unread_only boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_my_notifications(p_limit integer, p_offset integer, p_unread_only boolean) TO authenticated;
GRANT ALL ON FUNCTION public.list_my_notifications(p_limit integer, p_offset integer, p_unread_only boolean) TO service_role;

REVOKE ALL ON FUNCTION public.list_reconciliation_flags(p_include_resolved boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_reconciliation_flags(p_include_resolved boolean) TO authenticated;
GRANT ALL ON FUNCTION public.list_reconciliation_flags(p_include_resolved boolean) TO service_role;

REVOKE ALL ON FUNCTION public.list_returns(p_order uuid, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_returns(p_order uuid, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.list_returns(p_order uuid, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.list_rider_issues() FROM PUBLIC;
GRANT ALL ON FUNCTION public.list_rider_issues() TO authenticated;
GRANT ALL ON FUNCTION public.list_rider_issues() TO service_role;

REVOKE ALL ON FUNCTION public.mock_pay_order(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.mock_pay_order(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.mock_pay_order(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.moderate_review_report(p_report uuid, p_action text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.moderate_review_report(p_report uuid, p_action text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.moderate_review_report(p_report uuid, p_action text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.my_assignments() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_assignments() TO authenticated;
GRANT ALL ON FUNCTION public.my_assignments() TO service_role;

REVOKE ALL ON FUNCTION public.my_data_requests() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_data_requests() TO authenticated;
GRANT ALL ON FUNCTION public.my_data_requests() TO service_role;

REVOKE ALL ON FUNCTION public.my_notification_delivery_summary() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_notification_delivery_summary() TO authenticated;
GRANT ALL ON FUNCTION public.my_notification_delivery_summary() TO service_role;

REVOKE ALL ON FUNCTION public.my_order_item_balances(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_order_item_balances(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.my_order_item_balances(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.my_order_refunds(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_order_refunds(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.my_order_refunds(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.my_order_review(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_order_review(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.my_order_review(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.my_rider() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_rider() TO authenticated;
GRANT ALL ON FUNCTION public.my_rider() TO service_role;

REVOKE ALL ON FUNCTION public.my_rider_bank_details() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_rider_bank_details() TO authenticated;
GRANT ALL ON FUNCTION public.my_rider_bank_details() TO service_role;

REVOKE ALL ON FUNCTION public.my_rider_link() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_rider_link() TO service_role;
GRANT ALL ON FUNCTION public.my_rider_link() TO authenticated;

REVOKE ALL ON FUNCTION public.my_vendor() FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_vendor() TO authenticated;
GRANT ALL ON FUNCTION public.my_vendor() TO service_role;

REVOKE ALL ON FUNCTION public.my_vendor_bank(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.my_vendor_bank(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.my_vendor_bank(p_vendor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.notification_mark_read(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.notification_mark_read(p_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.notification_mark_read(p_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.notification_outbox_claim(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.notification_outbox_claim(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.notification_outbox_complete(p_id uuid, p_ok boolean, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.notification_outbox_complete(p_id uuid, p_ok boolean, p_error text) TO service_role;

REVOKE ALL ON FUNCTION public.open_support_case(p_order uuid, p_type text, p_description text, p_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.open_support_case(p_order uuid, p_type text, p_description text, p_key text) TO authenticated;
GRANT ALL ON FUNCTION public.open_support_case(p_order uuid, p_type text, p_description text, p_key text) TO service_role;

REVOKE ALL ON FUNCTION public.ops_handle_delivery_exception(p_order uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ops_handle_delivery_exception(p_order uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.ops_handle_delivery_exception(p_order uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.ops_release_assignment(p_assignment uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.ops_release_assignment(p_assignment uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.ops_release_assignment(p_assignment uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.order_payment_view(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.order_payment_view(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.order_payment_view(p_order uuid) TO service_role;



REVOKE ALL ON FUNCTION public.payment_apply_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payment_apply_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.payment_group_clear_split(p_reference text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payment_group_clear_split(p_reference text) TO service_role;

REVOKE ALL ON FUNCTION public.payment_prepare(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payment_prepare(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.payment_prepare(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.payment_prepare_checkout(p_checkout uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payment_prepare_checkout(p_checkout uuid) TO authenticated;
GRANT ALL ON FUNCTION public.payment_prepare_checkout(p_checkout uuid) TO service_role;

REVOKE ALL ON FUNCTION public.payment_set_access_code(p_reference text, p_access_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payment_set_access_code(p_reference text, p_access_code text) TO service_role;

REVOKE ALL ON FUNCTION public.payout_set_subaccount(p_vendor uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.payout_set_subaccount(p_vendor uuid, p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.pickup_code_register(p_order uuid, p_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.pickup_code_register(p_order uuid, p_hash text) TO service_role;

REVOKE ALL ON FUNCTION public.product_archive(p_product uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.product_archive(p_product uuid) TO authenticated;
GRANT ALL ON FUNCTION public.product_archive(p_product uuid) TO service_role;

REVOKE ALL ON FUNCTION public.product_set_availability(p_product uuid, p_available boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.product_set_availability(p_product uuid, p_available boolean) TO authenticated;
GRANT ALL ON FUNCTION public.product_set_availability(p_product uuid, p_available boolean) TO service_role;

REVOKE ALL ON FUNCTION public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.purge_location_data() FROM PUBLIC;
GRANT ALL ON FUNCTION public.purge_location_data() TO service_role;

REVOKE ALL ON FUNCTION public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer) TO service_role;

REVOKE ALL ON FUNCTION public.record_job_run(p_job text, p_ok boolean, p_detail jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_job_run(p_job text, p_ok boolean, p_detail jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.record_security_event(p_actor uuid, p_action text, p_details jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.record_security_event(p_actor uuid, p_action text, p_details jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.refund_auto_missing(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_auto_missing(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.refund_auto_start(p_order uuid, p_mode text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_auto_start(p_order uuid, p_mode text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_auto_unfinished(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_auto_unfinished(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.refund_begin_execution(p_refund uuid, p_mode text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_begin_execution(p_refund uuid, p_mode text) TO authenticated;
GRANT ALL ON FUNCTION public.refund_begin_execution(p_refund uuid, p_mode text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_decide(p_refund uuid, p_decision text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_decide(p_refund uuid, p_decision text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.refund_decide(p_refund uuid, p_decision text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_find_processing(p_reference text, p_amount bigint, p_own text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_find_processing(p_reference text, p_amount bigint, p_own text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_provider_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_provider_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_reconcile(p_refund uuid, p_resolution text, p_provider_ref text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_reconcile(p_refund uuid, p_resolution text, p_provider_ref text, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.refund_reconcile(p_refund uuid, p_resolution text, p_provider_ref text, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_record_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_record_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) TO authenticated;
GRANT ALL ON FUNCTION public.refund_record_outcome(p_refund uuid, p_outcome text, p_provider_ref text, p_detail text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_request(p_order uuid, p_amount bigint, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_request(p_order uuid, p_amount bigint, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_set_provider_ref(p_refund uuid, p_ref text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_set_provider_ref(p_refund uuid, p_ref text) TO service_role;

REVOKE ALL ON FUNCTION public.refund_start_review(p_refund uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.refund_start_review(p_refund uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.refund_start_review(p_refund uuid, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.report_review(p_review uuid, p_reason text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_review(p_review uuid, p_reason text, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.report_review(p_review uuid, p_reason text, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.report_window_end(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.report_window_end(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.report_window_end(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_reconciliation_flag(p_flag uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resolve_reconciliation_flag(p_flag uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.resolve_reconciliation_flag(p_flag uuid, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.resolve_rider_issue(p_issue uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.resolve_rider_issue(p_issue uuid, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.resolve_rider_issue(p_issue uuid, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.revoke_role(p_user uuid, p_role public.app_role) FROM PUBLIC;
GRANT ALL ON FUNCTION public.revoke_role(p_user uuid, p_role public.app_role) TO authenticated;
GRANT ALL ON FUNCTION public.revoke_role(p_user uuid, p_role public.app_role) TO service_role;

REVOKE ALL ON FUNCTION public.rider_accept_order(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_accept_order(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_accept_order(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_ack_terms(p_version text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_ack_terms(p_version text) TO authenticated;
GRANT ALL ON FUNCTION public.rider_ack_terms(p_version text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_claim_code(p_user uuid, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_claim_code(p_user uuid, p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_code_check(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_code_check(p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_code_matches(p_email text, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_code_matches(p_email text, p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_confirm_pickup(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_confirm_pickup(p_token text) TO service_role;
GRANT ALL ON FUNCTION public.rider_confirm_pickup(p_token text) TO authenticated;

REVOKE ALL ON FUNCTION public.rider_customer_contact(p_assignment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_customer_contact(p_assignment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_customer_contact(p_assignment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_delivery_complete(p_actor uuid, p_order uuid, p_recipient text, p_customer_sig bytea, p_rider_sig bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_delivery_complete(p_actor uuid, p_order uuid, p_recipient text, p_customer_sig bytea, p_rider_sig bytea) TO service_role;

REVOKE ALL ON FUNCTION public.rider_delivery_history(p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_delivery_history(p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.rider_delivery_history(p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.rider_go_active() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_go_active() TO authenticated;
GRANT ALL ON FUNCTION public.rider_go_active() TO service_role;

REVOKE ALL ON FUNCTION public.rider_go_inactive() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_go_inactive() TO authenticated;
GRANT ALL ON FUNCTION public.rider_go_inactive() TO service_role;

REVOKE ALL ON FUNCTION public.rider_issue_handover_token(p_assignment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_issue_handover_token(p_assignment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_issue_handover_token(p_assignment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_job_map(p_assignment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_job_map(p_assignment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_job_map(p_assignment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_join_with_code(p_user uuid, p_code text, p_name text, p_phone text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_join_with_code(p_user uuid, p_code text, p_name text, p_phone text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision, p_observed_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision, p_observed_at timestamp with time zone) TO authenticated;
GRANT ALL ON FUNCTION public.rider_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision, p_observed_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.rider_qr_open(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_qr_open(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_qr_open(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_qr_scan(p_order uuid, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_qr_scan(p_order uuid, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.rider_qr_scan(p_order uuid, p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_report_issue(p_assignment uuid, p_reason text, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_report_issue(p_assignment uuid, p_reason text, p_note text) TO authenticated;
GRANT ALL ON FUNCTION public.rider_report_issue(p_assignment uuid, p_reason text, p_note text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_set_bank_details(p_bank text, p_cipher text, p_last4 text, p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_set_bank_details(p_bank text, p_cipher text, p_last4 text, p_name text) TO authenticated;
GRANT ALL ON FUNCTION public.rider_set_bank_details(p_bank text, p_cipher text, p_last4 text, p_name text) TO service_role;

REVOKE ALL ON FUNCTION public.rider_start_route(p_assignment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_start_route(p_assignment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_start_route(p_assignment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rider_tap_arrived(p_assignment uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rider_tap_arrived(p_assignment uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rider_tap_arrived(p_assignment uuid) TO service_role;

REVOKE ALL ON FUNCTION public.search_products(p_q text, p_max_price bigint, p_open_only boolean, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.search_products(p_q text, p_max_price bigint, p_open_only boolean, p_limit integer, p_offset integer) TO anon;
GRANT ALL ON FUNCTION public.search_products(p_q text, p_max_price bigint, p_open_only boolean, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.search_products(p_q text, p_max_price bigint, p_open_only boolean, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.set_notification_preference(p_email boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_notification_preference(p_email boolean) TO authenticated;
GRANT ALL ON FUNCTION public.set_notification_preference(p_email boolean) TO service_role;

REVOKE ALL ON FUNCTION public.set_platform_setting(p_key text, p_value jsonb, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_platform_setting(p_key text, p_value jsonb, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_platform_setting(p_key text, p_value jsonb, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.set_rider_status(p_rider uuid, p_status text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_rider_status(p_rider uuid, p_status text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_rider_status(p_rider uuid, p_status text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.set_vendor_status(p_vendor uuid, p_status text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.set_vendor_status(p_vendor uuid, p_status text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.set_vendor_status(p_vendor uuid, p_status text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.staff_case_bundle(p_case uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_case_bundle(p_case uuid) TO authenticated;
GRANT ALL ON FUNCTION public.staff_case_bundle(p_case uuid) TO service_role;

REVOKE ALL ON FUNCTION public.staff_decide_return(p_return uuid, p_decision text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_decide_return(p_return uuid, p_decision text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.staff_decide_return(p_return uuid, p_decision text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.staff_get_delivery_proof(p_order uuid, p_purpose text, p_include_signature boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_get_delivery_proof(p_order uuid, p_purpose text, p_include_signature boolean) TO authenticated;
GRANT ALL ON FUNCTION public.staff_get_delivery_proof(p_order uuid, p_purpose text, p_include_signature boolean) TO service_role;

REVOKE ALL ON FUNCTION public.staff_get_order_tracking(p_order uuid, p_purpose text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_get_order_tracking(p_order uuid, p_purpose text) TO authenticated;
GRANT ALL ON FUNCTION public.staff_get_order_tracking(p_order uuid, p_purpose text) TO service_role;

REVOKE ALL ON FUNCTION public.staff_list_cases(p_status text, p_limit integer, p_offset integer, p_search text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_list_cases(p_status text, p_limit integer, p_offset integer, p_search text) TO authenticated;
GRANT ALL ON FUNCTION public.staff_list_cases(p_status text, p_limit integer, p_offset integer, p_search text) TO service_role;

REVOKE ALL ON FUNCTION public.staff_list_contact_messages(p_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_list_contact_messages(p_status text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.staff_list_contact_messages(p_status text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.staff_list_refunds(p_status text, p_limit integer, p_offset integer, p_search text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_list_refunds(p_status text, p_limit integer, p_offset integer, p_search text) TO authenticated;
GRANT ALL ON FUNCTION public.staff_list_refunds(p_status text, p_limit integer, p_offset integer, p_search text) TO service_role;

REVOKE ALL ON FUNCTION public.staff_list_review_reports(p_status text, p_limit integer, p_offset integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_list_review_reports(p_status text, p_limit integer, p_offset integer) TO authenticated;
GRANT ALL ON FUNCTION public.staff_list_review_reports(p_status text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.staff_set_contact_message_status(p_id uuid, p_status text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.staff_set_contact_message_status(p_id uuid, p_status text) TO authenticated;
GRANT ALL ON FUNCTION public.staff_set_contact_message_status(p_id uuid, p_status text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_data_request(p_kind text, p_detail text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_data_request(p_kind text, p_detail text) TO authenticated;
GRANT ALL ON FUNCTION public.submit_data_request(p_kind text, p_detail text) TO service_role;

REVOKE ALL ON FUNCTION public.submit_rider_application(p_name text, p_phone text, p_vehicle text, p_accept boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_rider_application(p_name text, p_phone text, p_vehicle text, p_accept boolean) TO authenticated;
GRANT ALL ON FUNCTION public.submit_rider_application(p_name text, p_phone text, p_vehicle text, p_accept boolean) TO service_role;

REVOKE ALL ON FUNCTION public.submit_vendor_application(p_business_name text, p_phone text, p_category uuid, p_description text, p_pickup text, p_accept boolean, p_extra_categories uuid[], p_other_category text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.submit_vendor_application(p_business_name text, p_phone text, p_category uuid, p_description text, p_pickup text, p_accept boolean, p_extra_categories uuid[], p_other_category text) TO authenticated;
GRANT ALL ON FUNCTION public.submit_vendor_application(p_business_name text, p_phone text, p_category uuid, p_description text, p_pickup text, p_accept boolean, p_extra_categories uuid[], p_other_category text) TO service_role;

REVOKE ALL ON FUNCTION public.unhide_review(p_review uuid, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.unhide_review(p_review uuid, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.unhide_review(p_review uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_add_staff(p_vendor uuid, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_add_staff(p_vendor uuid, p_email text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_add_staff(p_vendor uuid, p_email text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_assign_rider(p_order uuid, p_rider uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_assign_rider(p_order uuid, p_rider uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_assign_rider(p_order uuid, p_rider uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_commission_terms() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_commission_terms() TO authenticated;
GRANT ALL ON FUNCTION public.vendor_commission_terms() TO service_role;

REVOKE ALL ON FUNCTION public.vendor_confirm_return_received(p_return uuid, p_condition text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_confirm_return_received(p_return uuid, p_condition text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_confirm_return_received(p_return uuid, p_condition text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_confirm_rider_pickup(p_order uuid, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_confirm_rider_pickup(p_order uuid, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_confirm_rider_pickup(p_order uuid, p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_find_pickup_by_code(p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_find_pickup_by_code(p_code text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_find_pickup_by_code(p_code text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_invite_check(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_invite_check(p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_invite_consume(p_token text, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_invite_consume(p_token text, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_invite_progress(p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_invite_progress(p_token text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_issue_pickup_token(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_issue_pickup_token(p_order uuid) TO service_role;
GRANT ALL ON FUNCTION public.vendor_issue_pickup_token(p_order uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_pending_rider_pickups() FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_pending_rider_pickups() TO authenticated;
GRANT ALL ON FUNCTION public.vendor_pending_rider_pickups() TO service_role;

REVOKE ALL ON FUNCTION public.vendor_picks_add(p_vendor uuid, p_slugs text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_picks_add(p_vendor uuid, p_slugs text[]) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_picks_add(p_vendor uuid, p_slugs text[]) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_picks_list(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_picks_list(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_picks_list(p_vendor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_picks_remove(p_vendor uuid, p_slug text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_picks_remove(p_vendor uuid, p_slug text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_picks_remove(p_vendor uuid, p_slug text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_pickup_qr_open(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_pickup_qr_open(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_pickup_qr_open(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_post_location(p_lat double precision, p_lng double precision, p_accuracy double precision) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_remove_banner(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_remove_banner(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_remove_banner(p_vendor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_remove_product_image(p_product uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_remove_product_image(p_product uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_remove_product_image(p_product uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_remove_staff(p_vendor uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_remove_staff(p_vendor uuid, p_user uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_remove_staff(p_vendor uuid, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_bind(p_id uuid, p_user uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_bind(p_id uuid, p_user uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_code_generate(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_code_generate(p_vendor uuid) TO service_role;
GRANT ALL ON FUNCTION public.vendor_rider_code_generate(p_vendor uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_rider_codes_active(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_codes_active(p_vendor uuid) TO service_role;
GRANT ALL ON FUNCTION public.vendor_rider_codes_active(p_vendor uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_rider_discard(p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_discard(p_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_list(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_list(p_vendor uuid) TO service_role;
GRANT ALL ON FUNCTION public.vendor_rider_list(p_vendor uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_rider_locations(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_locations(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_rider_locations(p_vendor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_map(p_order uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_map(p_order uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_rider_map(p_order uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_pickup_signed(p_actor uuid, p_order uuid, p_rider_sig bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_pickup_signed(p_actor uuid, p_order uuid, p_rider_sig bytea) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_rider_reserve(p_vendor uuid, p_name text, p_phone text, p_email text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_reserve(p_vendor uuid, p_name text, p_phone text, p_email text) TO service_role;
GRANT ALL ON FUNCTION public.vendor_rider_reserve(p_vendor uuid, p_name text, p_phone text, p_email text) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_rider_revoke(p_vendor uuid, p_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_rider_revoke(p_vendor uuid, p_id uuid) TO service_role;
GRANT ALL ON FUNCTION public.vendor_rider_revoke(p_vendor uuid, p_id uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_save_bank(p_vendor uuid, p_bank_code text, p_bank_name text, p_cipher text, p_last4 text, p_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_save_bank(p_vendor uuid, p_bank_code text, p_bank_name text, p_cipher text, p_last4 text, p_name text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_save_bank(p_vendor uuid, p_bank_code text, p_bank_name text, p_cipher text, p_last4 text, p_name text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_auto_ready(p_vendor uuid, p_enabled boolean, p_minutes integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_auto_ready(p_vendor uuid, p_enabled boolean, p_minutes integer) TO service_role;
GRANT ALL ON FUNCTION public.vendor_set_auto_ready(p_vendor uuid, p_enabled boolean, p_minutes integer) TO authenticated;

REVOKE ALL ON FUNCTION public.vendor_set_banner(p_vendor uuid, p_jpeg bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_banner(p_vendor uuid, p_jpeg bytea) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_banner(p_vendor uuid, p_jpeg bytea) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_categories(p_vendor uuid, p_main uuid, p_extra uuid[], p_other text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_categories(p_vendor uuid, p_main uuid, p_extra uuid[], p_other text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_categories(p_vendor uuid, p_main uuid, p_extra uuid[], p_other text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_delivery_fee(p_vendor uuid, p_kobo integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_delivery_fee(p_vendor uuid, p_kobo integer) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_delivery_fee(p_vendor uuid, p_kobo integer) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_hours(p_vendor uuid, p_hours jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_hours(p_vendor uuid, p_hours jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_hours(p_vendor uuid, p_hours jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_product_image(p_product uuid, p_jpeg bytea) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_product_image(p_product uuid, p_jpeg bytea) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_product_image(p_product uuid, p_jpeg bytea) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_set_temporarily_closed(p_vendor uuid, p_closed boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_set_temporarily_closed(p_vendor uuid, p_closed boolean) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_set_temporarily_closed(p_vendor uuid, p_closed boolean) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_settlement_summary(p_vendor uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_settlement_summary(p_vendor uuid) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_settlement_summary(p_vendor uuid) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_transition_order(p_order uuid, p_action text, p_reason text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_transition_order(p_order uuid, p_action text, p_reason text) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_transition_order(p_order uuid, p_action text, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.vendor_update_profile(p_vendor uuid, p_description text, p_phone text, p_pickup text, p_prep integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.vendor_update_profile(p_vendor uuid, p_description text, p_phone text, p_pickup text, p_prep integer) TO authenticated;
GRANT ALL ON FUNCTION public.vendor_update_profile(p_vendor uuid, p_description text, p_phone text, p_pickup text, p_prep integer) TO service_role;

REVOKE ALL ON FUNCTION public.wishlist_contains(p_product uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.wishlist_contains(p_product uuid) TO authenticated;
GRANT ALL ON FUNCTION public.wishlist_contains(p_product uuid) TO service_role;

REVOKE ALL ON FUNCTION public.wishlist_list() FROM PUBLIC;
GRANT ALL ON FUNCTION public.wishlist_list() TO authenticated;
GRANT ALL ON FUNCTION public.wishlist_list() TO service_role;

REVOKE ALL ON FUNCTION public.wishlist_toggle(p_product uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.wishlist_toggle(p_product uuid) TO authenticated;
GRANT ALL ON FUNCTION public.wishlist_toggle(p_product uuid) TO service_role;

GRANT ALL ON TABLE public.account_erasures TO service_role;

GRANT ALL ON TABLE public.approved_delivery_points TO service_role;
GRANT SELECT ON TABLE public.approved_delivery_points TO authenticated;

GRANT ALL ON TABLE public.assignment_tokens TO service_role;

GRANT ALL ON TABLE public.audit_events TO service_role;
GRANT SELECT ON TABLE public.audit_events TO authenticated;

GRANT ALL ON SEQUENCE public.audit_events_id_seq TO service_role;

GRANT ALL ON TABLE public.cart_items TO service_role;
GRANT SELECT ON TABLE public.cart_items TO authenticated;

GRANT ALL ON TABLE public.carts TO service_role;
GRANT SELECT ON TABLE public.carts TO authenticated;

GRANT ALL ON TABLE public.case_events TO service_role;
GRANT SELECT ON TABLE public.case_events TO authenticated;

GRANT ALL ON SEQUENCE public.case_events_id_seq TO service_role;

GRANT ALL ON TABLE public.case_statements TO service_role;
GRANT SELECT ON TABLE public.case_statements TO authenticated;

GRANT ALL ON SEQUENCE public.case_statements_id_seq TO service_role;

GRANT ALL ON TABLE public.categories TO service_role;

GRANT ALL ON TABLE public.code_lookup_attempts TO service_role;

GRANT ALL ON SEQUENCE public.code_lookup_attempts_id_seq TO service_role;

GRANT ALL ON TABLE public.contact_messages TO service_role;

GRANT ALL ON TABLE public.customer_location_current TO service_role;

GRANT ALL ON TABLE public.data_requests TO service_role;

GRANT ALL ON TABLE public.delivery_locations TO service_role;

GRANT ALL ON TABLE public.delivery_proof_sessions TO service_role;

GRANT ALL ON TABLE public.delivery_qr_codes TO service_role;

GRANT ALL ON TABLE public.handover_evidence TO service_role;
GRANT SELECT ON TABLE public.handover_evidence TO authenticated;

GRANT ALL ON TABLE public.job_runs TO service_role;

GRANT ALL ON SEQUENCE public.job_runs_id_seq TO service_role;

GRANT ALL ON TABLE public.ledger_entries TO service_role;
GRANT SELECT ON TABLE public.ledger_entries TO authenticated;

GRANT ALL ON SEQUENCE public.ledger_entries_id_seq TO service_role;

GRANT ALL ON TABLE public.notification_deliveries TO service_role;

GRANT ALL ON TABLE public.notification_dispatch TO service_role;

GRANT ALL ON TABLE public.notification_errors TO service_role;

GRANT ALL ON SEQUENCE public.notification_errors_id_seq TO service_role;

GRANT ALL ON TABLE public.notification_outbox TO service_role;

GRANT ALL ON TABLE public.notification_preferences TO service_role;
GRANT SELECT ON TABLE public.notification_preferences TO authenticated;

GRANT ALL ON TABLE public.notification_requeues TO service_role;

GRANT ALL ON SEQUENCE public.notification_requeues_id_seq TO service_role;

GRANT ALL ON TABLE public.notifications TO service_role;
GRANT SELECT ON TABLE public.notifications TO authenticated;

GRANT ALL ON TABLE public.order_items TO service_role;
GRANT SELECT ON TABLE public.order_items TO authenticated;

GRANT ALL ON SEQUENCE public.order_number_seq TO service_role;

GRANT ALL ON TABLE public.order_settlement_adjustments TO service_role;

GRANT ALL ON SEQUENCE public.order_settlement_adjustments_id_seq TO service_role;

GRANT ALL ON TABLE public.order_settlement_lines TO service_role;

GRANT ALL ON TABLE public.order_status_history TO service_role;
GRANT SELECT ON TABLE public.order_status_history TO authenticated;

GRANT ALL ON SEQUENCE public.order_status_history_id_seq TO service_role;

GRANT ALL ON TABLE public.orders TO service_role;
GRANT SELECT ON TABLE public.orders TO authenticated;

GRANT ALL ON TABLE public.password_reset_codes TO service_role;

GRANT ALL ON TABLE public.payment_attempts TO service_role;
GRANT SELECT ON TABLE public.payment_attempts TO authenticated;

GRANT ALL ON TABLE public.payment_events TO service_role;
GRANT SELECT ON TABLE public.payment_events TO authenticated;

GRANT ALL ON SEQUENCE public.payment_events_id_seq TO service_role;

GRANT ALL ON TABLE public.payment_group_orders TO service_role;

GRANT ALL ON TABLE public.payment_groups TO service_role;

GRANT ALL ON TABLE public.payment_transactions TO service_role;
GRANT SELECT ON TABLE public.payment_transactions TO authenticated;

GRANT ALL ON TABLE public.pickup_codes TO service_role;

GRANT ALL ON TABLE public.pickup_qr_codes TO service_role;

GRANT ALL ON TABLE public.platform_settings TO service_role;
GRANT SELECT ON TABLE public.platform_settings TO authenticated;

GRANT ALL ON TABLE public.product_images TO service_role;

GRANT ALL ON TABLE public.product_option_groups TO service_role;
GRANT SELECT ON TABLE public.product_option_groups TO authenticated;

GRANT ALL ON TABLE public.product_options TO service_role;
GRANT SELECT ON TABLE public.product_options TO authenticated;

GRANT ALL ON TABLE public.products TO service_role;
GRANT SELECT ON TABLE public.products TO authenticated;

GRANT ALL ON TABLE public.profile_details TO service_role;
GRANT SELECT ON TABLE public.profile_details TO authenticated;

GRANT ALL ON TABLE public.profiles TO service_role;
GRANT SELECT ON TABLE public.profiles TO authenticated;

GRANT UPDATE(display_name) ON TABLE public.profiles TO authenticated;

GRANT ALL ON TABLE public.push_subscriptions TO service_role;

GRANT ALL ON TABLE public.reconciliation_flags TO service_role;
GRANT SELECT ON TABLE public.reconciliation_flags TO authenticated;

GRANT ALL ON TABLE public.refund_events TO service_role;
GRANT SELECT ON TABLE public.refund_events TO authenticated;

GRANT ALL ON SEQUENCE public.refund_events_id_seq TO service_role;

GRANT ALL ON TABLE public.refund_items TO service_role;
GRANT SELECT ON TABLE public.refund_items TO authenticated;

GRANT ALL ON TABLE public.refunds TO service_role;
GRANT SELECT ON TABLE public.refunds TO authenticated;

GRANT ALL ON TABLE public.return_request_items TO service_role;
GRANT SELECT ON TABLE public.return_request_items TO authenticated;

GRANT ALL ON TABLE public.return_requests TO service_role;
GRANT SELECT ON TABLE public.return_requests TO authenticated;

GRANT ALL ON TABLE public.review_reports TO service_role;
GRANT SELECT ON TABLE public.review_reports TO authenticated;

GRANT ALL ON TABLE public.reviews TO service_role;
GRANT SELECT ON TABLE public.reviews TO authenticated;

GRANT ALL ON TABLE public.rider_applications TO service_role;
GRANT SELECT ON TABLE public.rider_applications TO authenticated;

GRANT ALL ON TABLE public.rider_bank_accounts TO service_role;

GRANT ALL ON TABLE public.rider_issues TO service_role;
GRANT SELECT ON TABLE public.rider_issues TO authenticated;

GRANT ALL ON TABLE public.rider_join_codes TO service_role;

GRANT ALL ON TABLE public.rider_location_current TO service_role;

GRANT ALL ON TABLE public.rider_location_history TO service_role;

GRANT ALL ON SEQUENCE public.rider_location_history_id_seq TO service_role;

GRANT ALL ON TABLE public.rider_pickup_signatures TO service_role;

GRANT ALL ON TABLE public.rider_profiles TO service_role;
GRANT SELECT ON TABLE public.rider_profiles TO authenticated;

GRANT ALL ON TABLE public.rider_shifts TO service_role;
GRANT SELECT ON TABLE public.rider_shifts TO authenticated;

GRANT ALL ON TABLE public.rider_terms_acknowledgements TO service_role;
GRANT SELECT ON TABLE public.rider_terms_acknowledgements TO authenticated;

GRANT ALL ON TABLE public.rider_terms_versions TO service_role;
GRANT SELECT ON TABLE public.rider_terms_versions TO authenticated;

GRANT ALL ON TABLE public.role_assignments TO service_role;
GRANT SELECT ON TABLE public.role_assignments TO authenticated;

GRANT ALL ON TABLE public.search_synonyms TO service_role;

GRANT ALL ON TABLE public.store_hours TO service_role;
GRANT SELECT ON TABLE public.store_hours TO authenticated;

GRANT ALL ON SEQUENCE public.support_case_seq TO service_role;

GRANT ALL ON TABLE public.support_cases TO service_role;
GRANT SELECT ON TABLE public.support_cases TO authenticated;

GRANT ALL ON TABLE public.user_signatures TO service_role;

GRANT ALL ON TABLE public.vendor_applications TO service_role;
GRANT SELECT ON TABLE public.vendor_applications TO authenticated;

GRANT ALL ON TABLE public.vendor_bank_accounts TO service_role;

GRANT ALL ON TABLE public.vendor_banners TO service_role;

GRANT ALL ON TABLE public.vendor_catalogue_picks TO service_role;

GRANT ALL ON TABLE public.vendor_categories TO service_role;

GRANT ALL ON TABLE public.vendor_invites TO service_role;

GRANT ALL ON TABLE public.vendor_location_current TO service_role;

GRANT ALL ON TABLE public.vendor_riders TO service_role;

GRANT ALL ON TABLE public.vendor_staff TO service_role;
GRANT SELECT ON TABLE public.vendor_staff TO authenticated;

GRANT ALL ON TABLE public.vendors TO service_role;
GRANT SELECT ON TABLE public.vendors TO authenticated;

GRANT ALL ON TABLE public.wishlist_items TO service_role;

-- ------------------------------------------------------------------ new accounts
create trigger on_auth_user_created after insert on auth.users for each row execute function app_private.handle_new_user();
create constraint trigger a_signup_age_gate after insert on auth.users deferrable initially deferred for each row execute function app_private.signup_age_gate();

-- From here on a new function is private until a migration grants it, and a new table is closed to the public.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public grant all on tables to service_role;
alter default privileges for role postgres in schema public grant all on sequences to service_role;
alter default privileges for role postgres in schema public grant execute on functions to service_role;

reset search_path;
reset check_function_bodies;

-- ------------------------------------------------------------------ categories
insert into public.categories (slug, name, sort_order, is_food) values
  ('food', 'Food and restaurants', 10, true),
  ('groceries', 'Groceries and provisions', 20, false),
  ('foodstuff', 'Foodstuff and grains', 25, false),
  ('fruits-vegetables', 'Fruits and vegetables', 30, true),
  ('meat-fish', 'Meat, fish and suya', 35, true),
  ('bakery', 'Cakes and bakery', 40, true),
  ('drinks', 'Drinks', 45, true),
  ('clothing', 'Fashion and clothing', 50, false),
  ('fabrics', 'Atamfa, shadda and lace', 55, false),
  ('footwear', 'Shoes and sandals', 60, false),
  ('bags', 'Bags and luggage', 65, false),
  ('jewellery', 'Jewellery and watches', 70, false),
  ('beauty', 'Beauty, hair and skincare', 75, false),
  ('perfume', 'Perfume and turare', 80, false),
  ('baby-kids', 'Baby and children', 85, false),
  ('phones', 'Phones and gadgets', 90, false),
  ('computers', 'Laptops and computers', 95, false),
  ('electronics', 'TVs and electronics', 100, false),
  ('appliances', 'Home appliances', 105, false),
  ('home-kitchen', 'Home and kitchen', 110, false),
  ('furniture', 'Furniture', 115, false),
  ('power-solar', 'Solar, inverters and generators', 120, false),
  ('building', 'Building materials', 125, false),
  ('auto-parts', 'Car and bike parts', 130, false),
  ('farm', 'Farm, feeds and livestock', 135, false),
  ('books', 'Books and stationery', 140, false),
  ('sports', 'Sports and fitness', 145, false),
  ('games', 'Games and toys', 150, false),
  ('gifts', 'Gifts and souvenirs', 155, false),
  ('printing', 'Printing', 160, false),
  ('tailoring', 'Tailoring', 165, false),
  ('laundry', 'Laundry and cleaning', 170, false),
  ('repairs', 'Phone and laptop repair', 175, false),
  ('events', 'Events, decoration and catering', 180, false),
  ('photography', 'Photography and video', 185, false),
  ('other', 'Something else', 900, false);

-- ------------------------------------------------------------------ settings (changed in Admin > Settings)
insert into public.platform_settings (key, value, note) values
  ('ordering_open', 'true', 'The launch switch. While it is off, shoppers can look around but only an administrator can place an order.'),
  ('vendor_commission_bps', '500', 'What Creed keeps from every sale. 500 means 5% of the items (delivery is not counted).'),
  ('vendor_invite_only', 'false', 'On: a shop can only join with a personal invitation link. Off: anyone can apply, and you approve each shop.'),
  ('vendor_response_hours', '15', 'Hours a shop has to accept a paid order. After that the order is cancelled and the customer is refunded.'),
  ('payment_split_enabled', 'false', 'On: Paystack pays each shop its share by itself. Switch it on once your Paystack account is live and shops have added their bank accounts.'),
  ('platform_fee_bps', '0', 'Extra service fee added to the customer''s bill. Kept at zero.'),
  ('pay_on_delivery_enabled', 'true', 'Customers may pay when the order reaches them (never for food).'),
  ('pay_on_delivery_max_kobo', '5000000', 'The largest order that can be paid on delivery. 5000000 is 50,000 naira.'),
  ('unpaid_order_expiry_minutes', '30', 'Minutes before an unpaid order is dropped and its stock goes back on the shelf.'),
  ('max_cart_item_quantity', '100', 'The most of one item a customer can put in the cart.'),
  ('refund_fee_policy', '"none"', '"none" refunds the items. "proportional_service_fee" also refunds a share of the service fee.'),
  ('refund_support_approval_limit_kobo', '0', 'Refunds a support agent may approve alone, in kobo. 0 means only finance or an administrator.'),
  ('return_policy', '{"default": "case_by_case", "categories": {}}', 'Return rule for each category: returnable, not_returnable or case_by_case.'),
  ('typed_signature_enabled', 'false', 'Let a receiver type their name when they cannot draw a signature.'),
  ('rider_terms_current_version', '"creed-1"', 'The rider agreement each rider must accept before going online.'),
  ('mock_payments_enabled', 'false', 'For testing on a developer''s computer only. It cannot be switched on from the app.'),
  ('default_geofence_radius_m', '60', 'How close (metres) a rider must be before the app marks them as arrived.'),
  ('arrival_max_accuracy_m', '50', 'GPS must be at least this accurate (metres) to mark an arrival.'),
  ('arrival_max_age_seconds', '30', 'GPS must be at most this old (seconds) to mark an arrival.'),
  ('delivery_proof_ttl_minutes', '20', 'Minutes the hand-over screen stays open.'),
  ('handover_token_ttl_minutes', '60', 'Minutes a pick-up QR code stays valid.'),
  ('location_history_retention_hours', '24', 'Hours a rider''s route is kept before it is deleted.'),
  ('location_max_accuracy_m', '100', 'GPS readings less accurate than this (metres) are ignored.'),
  ('location_max_age_seconds', '120', 'GPS readings older than this (seconds) are ignored.'),
  ('location_min_interval_seconds', '3', 'Shortest time between two GPS readings from one rider.'),
  ('location_send_interval_seconds', '30', 'How often a rider''s phone sends its position while delivering. Lower is smoother but uses more battery and data.'),
  ('location_stale_after_seconds', '90', 'After this many seconds without news the map says the position is old.');

-- ------------------------------------------------------------------ rider agreement
insert into public.rider_terms_versions (version, title, body, is_placeholder) values
  ('creed-1', 'Creed rider agreement', $terms$1. Take only the deliveries you can finish. Once you accept one, collect it and take it to the customer without a long stop.
2. Check the parcel with the shop before you leave. Do not open it, swap it or leave it with someone else.
3. Hand it to the customer, or to the person the customer named, and let them confirm on the phone or sign.
4. Do not ask the customer for extra money. The fee you see on the job is the fee.
5. While you carry a delivery your phone shares your position with that customer and with Creed staff. It stops when the delivery ends, and the route is deleted soon after.
6. Keep customers' names, phone numbers and addresses private. Use them only for that delivery.
7. Ride safely, wear a helmet, keep your papers and insurance valid, and obey traffic rules.
8. You are an independent rider, not an employee. Creed may stop your account if you break these rules, and you may leave at any time.
9. If a parcel is lost or damaged in your hands, tell Creed at once. We will hear both sides before we decide anything.$terms$, false);

-- ------------------------------------------------------------------ related words for search
insert into public.search_synonyms (term, expands) values
  ('food', '{food,meal,rice,chicken,jollof,yam,soup,stew,beans,noodles,spaghetti,pasta,egg,fish,meat,pizza,burger,shawarma,snack,bread,bakery,cake,pastry,swallow,suya}'),
  ('meal', '{meal,food,rice,chicken,jollof,yam,soup,stew,beans,noodles,spaghetti}'),
  ('eat', '{food,meal,rice,chicken,snack,bread}'),
  ('snack', '{snack,snacks,chips,puff,"meat pie",pie,biscuit,cake,bread,bakery,pastry,popcorn}'),
  ('drink', '{drink,drinks,juice,water,soda,zobo,kunu,smoothie,tea,coffee,malt,beverage}'),
  ('drinks', '{drink,drinks,juice,water,soda,zobo,kunu,smoothie,tea,coffee,malt,beverage}'),
  ('clothes', '{clothing,clothes,shirt,trouser,dress,wear,jeans,tee,fashion,tailoring,hoodie,kaftan,abaya,gown}'),
  ('clothing', '{clothing,clothes,shirt,trouser,dress,wear,jeans,tee,fashion,tailoring,hoodie,kaftan,abaya,gown}'),
  ('wear', '{clothing,clothes,shirt,trouser,dress,wear,jeans,tee,fashion,shoe,footwear,kaftan,abaya,gown}'),
  ('shoes', '{shoe,shoes,footwear,sneakers,slippers,sandals}'),
  ('phone', '{phone,gadget,gadgets,electronics,charger,earphone,earbuds,powerbank}'),
  ('gadget', '{gadget,gadgets,electronics,phone,charger,earphone,earbuds,powerbank}'),
  ('book', '{book,books,textbook,textbooks,stationery,notebook,pen}'),
  ('print', '{print,printing,photocopy,stationery,scan,lamination}'),
  ('light', '{light,bulb,lamp,solar,inverter,generator,rechargeable}'),
  ('nepa', '{solar,inverter,generator,rechargeable,battery,stabilizer,stabiliser}'),
  -- Hausa
  ('abinci', '{food,meal,rice,tuwo,soup,masa,jollof}'),
  ('shinkafa', '{rice,jollof,"fried rice"}'),
  ('wake', '{beans,"rice and beans",moi}'),
  ('tuwo', '{tuwo,swallow,semo,miyan}'),
  ('miya', '{soup,stew,miyan,kuka,taushe}'),
  ('nama', '{meat,beef,suya,kilishi,goat,ram,balangu}'),
  ('kaza', '{chicken,turkey,fowl}'),
  ('kaji', '{chicken,turkey,fowl,chicks}'),
  ('kifi', '{fish,catfish,titus,stockfish}'),
  ('kwai', '{egg,eggs}'),
  ('madara', '{milk,yoghurt,yogurt,nono,fura}'),
  ('nono', '{nono,fura,milk,yoghurt,yogurt}'),
  ('burodi', '{bread,loaf}'),
  ('gurasa', '{gurasa,bread,masa}'),
  ('doya', '{yam}'),
  ('dankali', '{potato,potatoes,chips}'),
  ('masara', '{maize,corn}'),
  ('gyada', '{groundnut,peanut}'),
  ('mai', '{oil,"palm oil","groundnut oil",cream}'),
  ('gishiri', '{salt,seasoning}'),
  ('sikari', '{sugar}'),
  ('sukari', '{sugar}'),
  ('tumatir', '{tomato,tomatoes}'),
  ('tumatur', '{tomato,tomatoes}'),
  ('albasa', '{onion,onions}'),
  ('barkono', '{pepper,chilli}'),
  ('ayaba', '{banana,plantain}'),
  ('lemu', '{orange,lemon,juice}'),
  ('mangwaro', '{mango}'),
  ('ruwa', '{water}'),
  ('shayi', '{tea,"tea bag",milk}'),
  ('kaya', '{clothing,clothes,wear,kaftan,gown,abaya,fashion}'),
  ('tufafi', '{clothing,clothes,wear,kaftan,gown,abaya}'),
  ('riga', '{shirt,kaftan,gown,agbada,top}'),
  ('wando', '{trouser,trousers,jeans,shorts}'),
  ('hula', '{cap,hula,hat}'),
  ('zane', '{wrapper,atamfa,ankara,fabric}'),
  ('atamfa', '{atamfa,ankara,wax,wrapper,fabric}'),
  ('atampa', '{atamfa,ankara,wax,wrapper,fabric}'),
  ('ankara', '{ankara,atamfa,wax,fabric}'),
  ('shadda', '{shadda,guinea,brocade,fabric}'),
  ('leshi', '{lace,fabric}'),
  ('mayafi', '{veil,scarf,shawl,hijab}'),
  ('hijabi', '{hijab,veil,scarf}'),
  ('takalma', '{shoe,shoes,sandals,slippers,sneakers,footwear}'),
  ('takalmi', '{shoe,shoes,sandals,slippers,sneakers,footwear}'),
  ('jaka', '{bag,bags,handbag,backpack,luggage}'),
  ('agogo', '{watch,watches,clock}'),
  ('zobe', '{ring,jewellery}'),
  ('sarka', '{chain,necklace,jewellery}'),
  ('turare', '{perfume,turare,incense,fragrance,oud,humra}'),
  ('humra', '{humra,perfume,fragrance}'),
  ('lalle', '{henna,lalle,beauty}'),
  ('sabulu', '{soap,detergent}'),
  ('omo', '{omo,detergent,"washing powder"}'),
  ('waya', '{phone,phones,iphone,samsung,tecno,infinix,itel}'),
  ('caja', '{charger,"power bank",powerbank,cable}'),
  ('talabijin', '{television,tv}'),
  ('rediyo', '{radio,speaker}'),
  ('firiji', '{fridge,refrigerator,freezer}'),
  ('fanka', '{fan,"standing fan","rechargeable fan"}'),
  ('gado', '{bed,mattress}'),
  ('katifa', '{mattress,foam}'),
  ('kujera', '{chair,sofa,stool}'),
  ('tebur', '{table,desk}'),
  ('tukunya', '{pot,pots,cooker}'),
  ('kwano', '{bowl,plate,cooler}'),
  ('siminti', '{cement}'),
  ('fenti', '{paint}'),
  ('kwano rufi', '{roofing,zinc}'),
  ('taya', '{tyre,tire}'),
  ('mota', '{car,vehicle,"car parts"}'),
  ('babur', '{motorcycle,bike,"bike parts",helmet}'),
  ('rago', '{ram,sheep}'),
  ('akuya', '{goat}'),
  ('saniya', '{cow,beef}'),
  ('taki', '{fertilizer,fertiliser,manure}'),
  ('iri', '{seed,seeds,seedling}'),
  ('littafi', '{book,books,notebook}'),
  ('biro', '{pen,biro}'),
  ('yara', '{children,kids,baby,toy}'),
  ('jariri', '{baby,diaper,"baby wear"}'),
  -- everyday market English
  ('okirika', '{thrift,fairly,used,clothing}'),
  ('thrift', '{thrift,okrika,used,clothing}'),
  ('gen', '{generator}'),
  ('mifi', '{router,mifi,"wi-fi",wifi}'),
  ('provision', '{provisions,groceries,milk,sugar,cornflakes,beverage}'),
  ('provisions', '{provisions,groceries,milk,sugar,cornflakes,beverage}'),
  ('foodstuff', '{rice,beans,yam,garri,semo,oil,maize,foodstuff}'),
  ('garri', '{garri,gari,eba}'),
  ('swallow', '{swallow,semo,tuwo,amala,eba,"pounded yam"}'),
  ('bag', '{bag,handbag,backpack,tote,purse,luggage}'),
  ('ring', '{ring,earring}'),
  ('ball', '{ball,football,basketball,volleyball}'),
  ('cake', '{cake,cupcake,pancake}'),
  ('case', '{case,suitcase,briefcase,pouch}'),
  ('tv', '{tv,television}'),
  ('television', '{television,tv}'),
  ('fridge', '{fridge,refrigerator,freezer}'),
  ('powerbank', '{powerbank,"power bank"}'),
  ('power bank', '{powerbank}'),
  ('laptop', '{laptop,computer,macbook}'),
  ('ac', '{ac,"air conditioner"}'),
  ('gas', '{gas,cylinder,burner}'),
  ('cooker', '{cooker,stove,burner,"hot plate"}'),
  ('bike', '{bike,motorcycle,bicycle}'),
  ('okada', '{motorcycle,bike,helmet}'),
  ('keke', '{bicycle,tricycle,keke}'),
  ('sneakers', '{sneakers,canvas,trainers}'),
  ('canvas', '{canvas,sneakers}'),
  ('slippers', '{slippers,slides,sandals}'),
  ('native', '{kaftan,agbada,senator,native,atamfa}'),
  ('senator', '{senator,kaftan,native}'),
  ('aso ebi', '{lace,ankara,atamfa,fabric}'),
  ('wig', '{wig,hair,weave}'),
  ('hair', '{hair,wig,weave,attachment}'),
  ('pampers', '{pampers,diaper}'),
  ('diaper', '{diaper,pampers}'),
  ('indomie', '{indomie,noodles}'),
  ('noodles', '{noodles,indomie}'),
  ('maggi', '{maggi,seasoning,knorr}'),
  ('minerals', '{coke,fanta,sprite,soda,"soft drink",malt}'),
  -- more Hausa: the kitchen and the market
  ('manja', '{"palm oil","red oil"}'),
  ('man gyada', '{"groundnut oil","vegetable oil"}'),
  ('man shanu', '{butter,ghee}'),
  ('kayan miya', '{tomato,pepper,onion}'),
  ('tattasai', '{"bell pepper",tatashe,pepper}'),
  ('attarugu', '{"scotch bonnet","fresh pepper",pepper}'),
  ('kubewa', '{okra,okro}'),
  ('zogale', '{moringa}'),
  ('alayyahu', '{spinach}'),
  ('kabeji', '{cabbage}'),
  ('karas', '{carrot}'),
  ('kabewa', '{pumpkin}'),
  ('yalo', '{"garden egg"}'),
  ('tafarnuwa', '{garlic}'),
  ('citta', '{ginger}'),
  ('daddawa', '{"locust bean",daddawa}'),
  ('yaji', '{"suya pepper",yaji,spice}'),
  ('fulawa', '{flour}'),
  ('gero', '{millet}'),
  ('dawa', '{"guinea corn",sorghum}'),
  ('ridi', '{sesame}'),
  ('zuma', '{honey}'),
  ('dabino', '{dates,"date palm"}'),
  ('goro', '{"kola nut",kolanut}'),
  ('kankana', '{watermelon}'),
  ('abarba', '{pineapple}'),
  ('gwanda', '{pawpaw,papaya}'),
  ('kosai', '{akara}'),
  ('awara', '{awara,tofu}'),
  ('alewa', '{sweet,candy,toffee}'),
  ('zakara', '{cockerel,rooster,chicken}'),
  ('zabo', '{"guinea fowl"}'),
  ('agwagwa', '{duck}'),
  -- the house
  ('wuka', '{knife,knives}'),
  ('cokali', '{spoon,cutlery}'),
  ('bokiti', '{bucket}'),
  ('buta', '{kettle}'),
  ('tsintsiya', '{broom}'),
  ('tabarma', '{mat}'),
  ('darduma', '{"prayer mat","prayer rug",rug}'),
  ('kafet', '{carpet,rug}'),
  ('labule', '{curtain}'),
  ('bargo', '{blanket,duvet}'),
  ('tawul', '{towel}'),
  ('fitila', '{lamp,lantern,bulb}'),
  ('batir', '{battery,batteries}'),
  ('janareto', '{generator}'),
  ('kwamfuta', '{computer,laptop}'),
  ('guga', '{"pressing iron","electric iron",iron}'),
  ('kwado', '{padlock}'),
  ('kofa', '{door}'),
  -- what people wear and carry
  ('laima', '{umbrella}'),
  ('lema', '{umbrella}'),
  ('akwati', '{suitcase,box,luggage}'),
  ('tabarau', '{sunglasses,glasses}'),
  ('awarwaro', '{bangle,bracelet}'),
  ('yan kunne', '{earring}'),
  ('safa', '{socks}'),
  ('kwalli', '{kohl,eyeliner}'),
  ('gashi', '{hair,wig,attachment}'),
  ('carbi', '{"prayer beads",tasbih}'),
  -- school
  ('littattafai', '{book,books,textbook,notebook}'),
  ('fensir', '{pencil}'),
  ('takarda', '{paper,"a4 paper"}');

-- ------------------------------------------------------------------ every minute: orders marked ready automatically
do $$ begin
  create extension if not exists pg_cron;
  perform cron.schedule('creed-auto-ready', '* * * * *', 'select public.auto_ready_run()');
exception when others then
  raise notice 'pg_cron is not available here: the daily job does this work instead (%).', sqlerrm;
end $$;
