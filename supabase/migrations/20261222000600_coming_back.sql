-- Creed: reasons to come back, and paid places for shops.
--
-- 1. Follow a shop: followers hear about new deals and new items, at most once a day per shop.
-- 2. Saved items: a message when the price drops or it is back in stock.
-- 3. A reminder about a full cart, once a week at most, in the daytime, only when the owner switches it on.
-- 4. "Sponsored" places: a shop pays per day, online or from the money Creed owes it. Off until the owner switches it on.
-- Everyone can switch these messages off in one tap; order messages always arrive.

insert into public.platform_settings (key, value) values
  ('boost_enabled', 'false'), ('boost_day_price_kobo', '50000'), ('cart_reminders_enabled', 'false'), ('birthday_gift_kobo', '0'), ('monthly_goal_kobo', '100000000000')
on conflict (key) do nothing;

alter table public.notification_preferences add column offers_enabled boolean not null default true;
alter table public.wishlist_items add column price_kobo bigint;
alter table public.carts add column reminded_at timestamptz;
alter table public.shop_payments add column kind text not null default 'transfer' check (kind in ('transfer', 'boost'));

create table public.shop_follows (
  user_id uuid not null references auth.users(id) on delete cascade,
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, vendor_id)
);
create index shop_follows_vendor_idx on public.shop_follows (vendor_id);
alter table public.shop_follows enable row level security;

-- ---------------------------------------------------------------- offers a person can switch off
create function app_private.notify_offer(p_user uuid, p_title text, p_body text, p_link text, p_key text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if coalesce((select np.offers_enabled from public.notification_preferences np where np.user_id = p_user), true) then
    perform app_private.notify(p_user, 'offer', p_title, p_body, p_link, p_key);
  end if;
end $$;

create or replace function public.get_notification_preferences() returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_row public.notification_preferences;
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  select * into v_row from public.notification_preferences where user_id = v_actor;
  return jsonb_build_object('email_enabled', coalesce(v_row.email_enabled, false), 'offers_enabled', coalesce(v_row.offers_enabled, true), 'saved', v_row.user_id is not null);
end $$;

create function public.set_offers_preference(p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  insert into public.notification_preferences (user_id, offers_enabled) values (v_actor, coalesce(p_on, true))
    on conflict (user_id) do update set offers_enabled = excluded.offers_enabled, updated_at = now();
end $$;

-- ---------------------------------------------------------------- follow a shop
create function public.shop_follow_toggle(p_vendor uuid) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_on boolean;
begin
  if not exists (select 1 from public.vendors v where v.id = p_vendor and v.status = 'approved') then raise exception 'unknown vendor' using errcode = 'P0002'; end if;
  delete from public.shop_follows where user_id = v_actor and vendor_id = p_vendor;
  v_on := not found;
  if v_on then
    if (select count(*) from public.shop_follows where user_id = v_actor) >= 200 then raise exception 'too_many_follows' using errcode = '22023'; end if;
    insert into public.shop_follows (user_id, vendor_id) values (v_actor, p_vendor);
  end if;
  return jsonb_build_object('following', v_on, 'followers', (select count(*) from public.shop_follows where vendor_id = p_vendor));
end $$;

create function public.my_followed_shops(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_ids uuid[];
begin
  v_ids := array(select f.vendor_id from public.shop_follows f where f.user_id = v_actor order by f.created_at desc limit 500);
  return app_private.shop_cards(v_ids, app_private.shops_here(p_area, v_ids));
end $$;

-- ---------------------------------------------------------------- news about products
/* The same news for many people in one go: with a loop over thousands of followers the shop would wait for its own page. Whoever switched
   offers off hears nothing. One text for all, or one for each. */
create function app_private.notify_crowd(p_users uuid[], p_title text, p_bodies text[], p_link text, p_key text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  insert into public.notifications (user_id, kind, title, body, link, event_key)
    select w.id, 'offer', app_private.short(p_title, 80), app_private.short(coalesce(p_bodies[w.n], p_bodies[1]), 200), p_link, p_key
      from unnest(p_users) with ordinality w (id, n)
     where coalesce((select np.offers_enabled from public.notification_preferences np where np.user_id = w.id), true)
    on conflict (user_id, event_key) do nothing;
exception when others then
  -- the shop's change must succeed even if the news cannot be written
  insert into public.notification_errors (event_key, error) values (left(p_key, 120), left(sqlerrm, 300));
end $$;

create function app_private.product_news() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_shop public.vendors%rowtype; v_now bigint; v_day text := to_char(now() at time zone 'Africa/Lagos', 'YYYYMMDD'); v_was_there boolean; v_is_there boolean;
        v_before bigint; v_who uuid[]; v_text text[];
begin
  if new.status <> 'active' then return null; end if;
  select * into v_shop from public.vendors where id = new.vendor_id;
  if v_shop.status <> 'approved' then return null; end if;
  v_now := app_private.unit_price(new, 1);
  v_is_there := new.is_available and (new.stock_quantity is null or new.stock_quantity > 0);
  if tg_op = 'INSERT' then
    perform app_private.notify_crowd(array(select f.user_id from public.shop_follows f where f.vendor_id = new.vendor_id), 'New at ' || v_shop.name,
      array[new.name || ', ' || app_private.naira(v_now) || '. See what else is new.'], '/vendors/' || v_shop.slug, 'shopnew:' || v_shop.id::text || ':' || v_day);
    return null;
  end if;
  v_was_there := old.is_available and (old.stock_quantity is null or old.stock_quantity > 0) and old.status = 'active';
  v_before := app_private.unit_price(old, 1);
  if v_is_there and not v_was_there then
    perform app_private.notify_crowd(array(select w.user_id from public.wishlist_items w where w.product_id = new.id), app_private.short(new.name, 72) || ' is back',
      array['You saved this. ' || v_shop.name || ' has it again for ' || app_private.naira(v_now) || '.'], '/products/' || new.id::text, 'back:' || new.id::text || ':' || v_day);
  elsif v_is_there and v_now < v_before then
    -- "it was" is the price each of them saw when they saved it
    select array_agg(w.user_id), array_agg('Now ' || app_private.naira(v_now) || ', it was ' || app_private.naira(greatest(coalesce(w.price_kobo, 0), v_before)) || '.') into v_who, v_text
      from public.wishlist_items w where w.product_id = new.id and v_now * 100 <= coalesce(w.price_kobo, v_before) * 95;
    if v_who is not null then
      perform app_private.notify_crowd(v_who, 'Price drop: ' || new.name, v_text, '/products/' || new.id::text, 'drop:' || new.id::text || ':' || v_day);
    end if;
  end if;
  if app_private.deal_on(new) and new.deal_price_kobo is distinct from old.deal_price_kobo then
    perform app_private.notify_crowd(array(select f.user_id from public.shop_follows f where f.vendor_id = new.vendor_id), 'Deal at ' || v_shop.name,
      array[new.name || ' is ' || app_private.naira(v_now) || ' instead of ' || app_private.naira(new.price_kobo) || '.'], '/products/' || new.id::text, 'shopdeal:' || v_shop.id::text || ':' || v_day);
  end if;
  return null;
end $$;
create trigger products_news after insert or update of price_kobo, deal_price_kobo, is_available, stock_quantity, status on public.products for each row execute function app_private.product_news();

create or replace function public.wishlist_toggle(p_product uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); p public.products%rowtype;
begin
  delete from public.wishlist_items where user_id = v_actor and product_id = p_product;
  if found then return false; end if;
  select x.* into p from public.products x join public.vendors v on v.id = x.vendor_id where x.id = p_product and x.status = 'active' and v.status = 'approved';
  if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  if (select count(*) from public.wishlist_items where user_id = v_actor) >= 200 then raise exception 'wishlist_full' using errcode = '22023'; end if;
  insert into public.wishlist_items (user_id, product_id, price_kobo) values (v_actor, p_product, app_private.unit_price(p, 1));
  return true;
end $$;

-- ---------------------------------------------------------------- "you left something in your cart"
create function public.cart_reminders_run() returns integer
language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0; v_hour int := extract(hour from now() at time zone 'Africa/Lagos')::int;
begin
  if not app_private.setting_on('cart_reminders_enabled') or v_hour < 9 or v_hour >= 20 then return 0; end if;
  for r in select c.id, c.user_id, (select p.name from public.cart_items i join public.products p on p.id = i.product_id and p.status = 'active' and p.is_available where i.cart_id = c.id order by i.created_at desc limit 1) as name
             from public.carts c
            where c.updated_at between now() - interval '4 days' and now() - interval '3 hours' and (c.reminded_at is null or c.reminded_at < now() - interval '7 days')
              and not exists (select 1 from public.orders o where o.customer_id = c.user_id and o.created_at > c.updated_at)
            order by c.updated_at limit 500 for update of c skip locked loop
    continue when r.name is null;
    update public.carts set reminded_at = now() where id = r.id;
    perform app_private.notify_offer(r.user_id, 'Still in your cart', r.name || ' is waiting. Finish your order when you are ready.', '/cart', 'cart:' || r.id::text || ':' || to_char(now(), 'YYYYMMDD'));
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- birthdays
-- a wish from Creed once a year, with store credit in it when the owner has set an amount
create function public.birthdays_run() returns integer
language plpgsql security definer set search_path to '' as $$
declare r record; n int := 0; v_day date := (now() at time zone 'Africa/Lagos')::date; v_gift bigint := app_private.setting_int('birthday_gift_kobo', 0);
begin
  for r in select d.user_id, split_part(d.full_name, ' ', 1) as name from public.profile_details d
            where (to_char(d.birthday, 'MMDD') = to_char(v_day, 'MMDD') or (to_char(d.birthday, 'MMDD') = '0229' and to_char(v_day, 'MMDD') = '0228' and to_char(v_day + 1, 'MMDD') = '0301'))
              and (d.birthday_wished_on is null or d.birthday_wished_on < v_day - 300)
              and exists (select 1 from public.role_assignments a where a.user_id = d.user_id and a.role = 'customer' and a.status = 'active')
            for update of d skip locked loop
    update public.profile_details set birthday_wished_on = v_day where user_id = r.user_id;
    if v_gift > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, note) values (r.user_id, v_gift, 'gift', 'Happy birthday from Creed');
      perform app_private.notify(r.user_id, 'offer', 'Happy birthday, ' || r.name, 'We put ' || app_private.naira(v_gift) || ' in your account. Spend it on anything you like.', '/account/rewards', 'birthday:' || r.user_id::text || ':' || to_char(v_day, 'YYYY'));
    else
      perform app_private.notify_offer(r.user_id, 'Happy birthday, ' || r.name, 'All of us at Creed wish you a good one.', '/deals', 'birthday:' || r.user_id::text || ':' || to_char(v_day, 'YYYY'));
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------- paid places
create function public.boost_list(p_vendor uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  return jsonb_build_object('enabled', app_private.setting_on('boost_enabled'), 'day_price_kobo', app_private.setting_int('boost_day_price_kobo', 50000), 'balance_kobo', app_private.shop_balance(p_vendor),
    'boosts', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'product_id', b.product_id, 'product', p.name, 'days', b.days, 'price_kobo', b.price_kobo, 'taps', b.taps, 'starts_at', b.starts_at, 'ends_at', b.ends_at,
          'state', case when b.status = 'stopped' then 'stopped' when b.ends_at <= now() then 'ended' when b.starts_at > now() then 'waiting' else 'running' end) order by b.created_at desc)
        from (select * from public.boosts x where x.vendor_id = p_vendor and x.status <> 'unpaid' order by x.created_at desc limit 50) b join public.products p on p.id = b.product_id), '[]'::jsonb));
end $$;

create function app_private.boost_start(p_boost uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare b public.boosts%rowtype; v_from timestamptz;
begin
  select * into b from public.boosts where id = p_boost for update;
  if b.status <> 'unpaid' then return; end if;
  -- a second purchase for the same product starts when the first one ends
  select greatest(now(), max(x.ends_at)) into v_from from public.boosts x where x.product_id = b.product_id and x.status = 'active' and x.ends_at > now();
  v_from := coalesce(v_from, now());
  update public.boosts set status = 'active', starts_at = v_from, ends_at = v_from + make_interval(days => b.days) where id = b.id;
  perform app_private.notify_vendor_members(b.vendor_id, 'Your item is now sponsored', (select p.name from public.products p where p.id = b.product_id) || ' shows at the top for ' || b.days || case when b.days = 1 then ' day.' else ' days.' end, '/vendor/promote', 'boost:' || b.id::text);
end $$;

create function app_private.boost_new(p_product uuid, p_days integer) returns public.boosts
language plpgsql security definer set search_path to '' as $$
declare p public.products%rowtype; b public.boosts%rowtype; v_price bigint;
begin
  select x.* into p from public.products x where x.id = p_product and x.status = 'active';
  if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(p.vendor_id, false);
  if not app_private.setting_on('boost_enabled') then raise exception 'boosts_closed' using errcode = '22023'; end if;
  if (select v.status from public.vendors v where v.id = p.vendor_id) <> 'approved' then raise exception 'vendor_unavailable' using errcode = '22023'; end if;
  if p_days is null or p_days not in (1, 3, 7, 14, 30) then raise exception 'invalid_days' using errcode = '22023'; end if;
  v_price := app_private.setting_int('boost_day_price_kobo', 50000) * p_days;
  delete from public.boosts x where x.vendor_id = p.vendor_id and x.status = 'unpaid' and x.created_at < now() - interval '2 days';
  insert into public.boosts (vendor_id, product_id, days, price_kobo, created_by) values (p.vendor_id, p.id, p_days, v_price, (select auth.uid())) returning * into b;
  return b;
end $$;

-- Pay online: gives the reference and the amount to charge (the card fee is added, as it is for customers).
create function public.boost_prepare(p_product uuid, p_days integer) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare b public.boosts%rowtype := app_private.boost_new(p_product, p_days); v_fee bigint := app_private.paystack_charge(b.price_kobo); v_ref text := 'CRB-' || encode(extensions.gen_random_bytes(6), 'hex');
begin
  update public.boosts set fee_kobo = v_fee, reference = v_ref where id = b.id;
  return jsonb_build_object('id', b.id, 'reference', v_ref, 'amount_kobo', b.price_kobo + v_fee, 'price_kobo', b.price_kobo, 'fee_kobo', v_fee, 'currency', 'NGN');
end $$;

-- Pay from the money Creed owes the shop.
create function public.boost_from_balance(p_product uuid, p_days integer) returns uuid
language plpgsql security definer set search_path to '' as $$
declare b public.boosts%rowtype := app_private.boost_new(p_product, p_days);
begin
  perform app_private.require_vendor_actor(b.vendor_id, true);
  perform 1 from public.vendors where id = b.vendor_id for update;
  if app_private.shop_balance(b.vendor_id) < b.price_kobo then raise exception 'balance_too_low' using errcode = '22023'; end if;
  insert into public.shop_payments (vendor_id, amount_kobo, note, paid_by, kind) values (b.vendor_id, b.price_kobo, 'Sponsored place, ' || b.days || case when b.days = 1 then ' day' else ' days' end, (select auth.uid()), 'boost');
  perform app_private.boost_start(b.id);
  perform app_private.audit_write((select auth.uid()), 'boost.bought', 'boost', b.id::text, jsonb_build_object('price_kobo', b.price_kobo, 'from', 'balance'));
  return b.id;
end $$;

create function public.boost_stop(p_boost uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare b public.boosts%rowtype;
begin
  select * into b from public.boosts where id = p_boost for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if not app_private.is_platform_admin() then perform app_private.require_vendor_actor(b.vendor_id, false); end if;
  update public.boosts set status = 'stopped' where id = p_boost and status = 'active' and ends_at > now();
  perform app_private.audit_write((select auth.uid()), 'boost.stopped', 'boost', p_boost::text, '{}'::jsonb);
end $$;

create function public.boost_tap(p_boost uuid) returns void
language sql security definer set search_path to '' as $$
  update public.boosts set taps = taps + 1 where id = p_boost and status = 'active' and now() between starts_at and ends_at
$$;

-- The payment company calls back with the reference: CRB- ones start a sponsored place, all others belong to orders.
alter function public.payment_apply_event(text, text, text, bigint, text, jsonb) rename to payment_apply_order_event;
alter function public.payment_apply_order_event(text, text, text, bigint, text, jsonb) set schema app_private;
create function public.payment_apply_event(p_event_id text, p_event_type text, p_reference text, p_amount bigint, p_currency text, p_payload jsonb) returns text
language plpgsql security definer set search_path to '' as $$
declare b public.boosts%rowtype; v_out text;
begin
  if p_reference is null or p_reference not like 'CRB-%' then return app_private.payment_apply_order_event(p_event_id, p_event_type, p_reference, p_amount, p_currency, p_payload); end if;
  if p_event_id is null or char_length(p_event_id) not between 1 and 200 then raise exception 'invalid event id' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('payevt:' || p_event_id, 0));
  if exists (select 1 from public.payment_events where provider_event_id = p_event_id) then return 'duplicate_event'; end if;
  select * into b from public.boosts where reference = p_reference for update;
  if not found then v_out := 'unknown_reference';
    insert into public.reconciliation_flags (reason, details) values ('unknown_reference', jsonb_build_object('reference', left(p_reference, 100), 'event', p_event_type));
  elsif p_event_type = 'charge.failed' then v_out := 'failed';
  elsif p_event_type <> 'charge.success' then v_out := 'ignored_event_type';
  elsif b.status <> 'unpaid' then v_out := 'already_succeeded';
  elsif p_currency is distinct from 'NGN' or p_amount is null or p_amount < b.price_kobo + b.fee_kobo then v_out := 'amount_mismatch';
    insert into public.reconciliation_flags (reason, details) values ('amount_mismatch', jsonb_build_object('reference', p_reference, 'expected_kobo', b.price_kobo + b.fee_kobo, 'received_kobo', p_amount, 'currency', p_currency));
  else
    perform app_private.boost_start(b.id);
    perform app_private.audit_write(b.created_by, 'boost.bought', 'boost', b.id::text, jsonb_build_object('price_kobo', b.price_kobo, 'from', 'paystack', 'reference', p_reference));
    v_out := 'paid';
  end if;
  insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome) values (p_event_id, left(coalesce(p_event_type, ''), 100), left(p_reference, 100), coalesce(p_payload, '{}'::jsonb), v_out);
  return v_out;
end $$;

create or replace function app_private.job_expectations() returns table (job text, max_age_minutes integer)
language sql immutable set search_path to '' as $$
  select * from (values ('expire-orders', 1560), ('process-notifications', 1560), ('purge-location', 1560), ('settle-refunds', 1560), ('cart-reminders', 1560)) as v(job, max_age_minutes)
$$;

grant execute on function public.set_offers_preference(boolean), public.shop_follow_toggle(uuid), public.my_followed_shops(uuid), public.boost_list(uuid), public.boost_prepare(uuid, integer),
  public.boost_from_balance(uuid, integer), public.boost_stop(uuid) to authenticated;
grant execute on function public.cart_reminders_run(), public.birthdays_run(), public.boost_tap(uuid), public.payment_apply_event(text, text, text, bigint, text, jsonb) to service_role;
