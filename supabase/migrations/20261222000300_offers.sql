-- OFFERS: deals with an end time, cheaper-by-the-dozen prices, promo codes, store credit and "invite a friend".
--
-- Who pays for a discount is always written down:
--   * a deal, a bulk price or a shop's promo code comes out of the shop's own money
--   * a Creed promo code, a welcome gift and store credit come out of Creed's money; the shop still gets its full share
-- Nothing that gives Creed's money away is on until the owner switches it on.

-- ------------------------------------------------------------------ deals and bulk prices
alter table public.products
  add column deal_price_kobo bigint check (deal_price_kobo is null or deal_price_kobo >= 1),
  add column deal_starts_at timestamptz,
  add column deal_ends_at timestamptz,
  add column price_raised_at timestamptz,
  add column sold_count integer not null default 0 check (sold_count >= 0),
  add constraint products_deal check (
    (deal_price_kobo is null and deal_starts_at is null and deal_ends_at is null)
    or (deal_price_kobo is not null and deal_starts_at is not null and deal_ends_at is not null and deal_ends_at > deal_starts_at and deal_price_kobo < price_kobo));
create index products_deal_idx on public.products (deal_ends_at) where deal_price_kobo is not null and status = 'active';
create index products_newest_idx on public.products (created_at desc) where status = 'active';
create index products_sold_idx on public.products (sold_count desc) where status = 'active';
comment on column public.products.sold_count is 'Pieces in completed orders. Counted by the system; nobody can type it in.';

create table public.product_bulk_prices (
  product_id uuid not null references public.products(id) on delete cascade,
  min_qty integer not null check (min_qty between 2 and 1000),
  unit_price_kobo bigint not null check (unit_price_kobo >= 1),
  primary key (product_id, min_qty)
);
alter table public.product_bulk_prices enable row level security;

create function app_private.deal_on(p public.products) returns boolean language sql stable security definer set search_path to '' as $$
  select p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at
$$;

-- The one place a price is decided. The cheapest of: the normal price, a running deal, a bulk price for this quantity.
create function app_private.unit_price(p public.products, p_qty integer) returns bigint language sql stable security definer set search_path to '' as $$
  select least(p.price_kobo, case when app_private.deal_on(p) then p.deal_price_kobo end,
               (select min(b.unit_price_kobo) from public.product_bulk_prices b where b.product_id = p.id and b.min_qty <= greatest(coalesce(p_qty, 1), 1)))
$$;

-- A crossed-out price must be real: raising a price ends the deal, and a new deal has to wait seven days.
create function app_private.product_price_rules() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.price_kobo > old.price_kobo then
    new.price_raised_at := now();
    new.deal_price_kobo := null; new.deal_starts_at := null; new.deal_ends_at := null;
  end if;
  if new.deal_price_kobo is not null and new.deal_price_kobo >= new.price_kobo then
    new.deal_price_kobo := null; new.deal_starts_at := null; new.deal_ends_at := null;
  end if;
  if new.price_kobo <> old.price_kobo then
    delete from public.product_bulk_prices b where b.product_id = new.id and b.unit_price_kobo >= new.price_kobo;
  end if;
  return new;
end $$;
create trigger products_price_rules before update of price_kobo, deal_price_kobo on public.products for each row execute function app_private.product_price_rules();

create function public.product_set_deal(p_product uuid, p_price_kobo bigint, p_starts timestamptz, p_ends timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare p public.products%rowtype; v_starts timestamptz := greatest(coalesce(p_starts, now()), now() - interval '5 minutes');
begin
  select * into p from public.products where id = p_product and status = 'active' for update;
  if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(p.vendor_id, false);
  if p.price_raised_at is not null and p.price_raised_at > now() - interval '7 days' then raise exception 'price_raised_recently' using errcode = '22023'; end if;
  -- at least 5% off, or it is not a deal
  if p_price_kobo is null or p_price_kobo < 1 or p_price_kobo * 100 > p.price_kobo * 95 then raise exception 'deal_too_small' using errcode = '22023'; end if;
  if p_ends is null or p_ends <= v_starts + interval '30 minutes' or p_ends > v_starts + interval '31 days' or v_starts > now() + interval '31 days' then
    raise exception 'invalid_deal_time' using errcode = '22023';
  end if;
  update public.products set deal_price_kobo = p_price_kobo, deal_starts_at = v_starts, deal_ends_at = p_ends where id = p_product;
  perform app_private.audit_write((select auth.uid()), 'product.deal_set', 'product', p_product::text, jsonb_build_object('price_kobo', p_price_kobo, 'was_kobo', p.price_kobo, 'ends_at', p_ends));
end $$;
grant execute on function public.product_set_deal(uuid, bigint, timestamptz, timestamptz) to authenticated;

create function public.product_clear_deal(p_product uuid) returns void language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  select vendor_id into v_vendor from public.products where id = p_product for update;
  if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  update public.products set deal_price_kobo = null, deal_starts_at = null, deal_ends_at = null where id = p_product;
  perform app_private.audit_write((select auth.uid()), 'product.deal_ended', 'product', p_product::text, '{}'::jsonb);
end $$;
grant execute on function public.product_clear_deal(uuid) to authenticated;

create function public.product_set_bulk(p_product uuid, p_rows jsonb) returns void language plpgsql security definer set search_path to '' as $$
declare p public.products%rowtype; r record; v_prev bigint; v_prev_qty int := 1;
begin
  select * into p from public.products where id = p_product and status = 'active' for update;
  if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
  perform app_private.require_vendor_actor(p.vendor_id, false);
  p_rows := coalesce(p_rows, '[]'::jsonb);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 4 then raise exception 'invalid_bulk' using errcode = '22023'; end if;
  delete from public.product_bulk_prices where product_id = p_product;
  v_prev := p.price_kobo;
  for r in select (e ->> 'min_qty')::int as q, (e ->> 'unit_price_kobo')::bigint as k from jsonb_array_elements(p_rows) e order by 1 loop
    if r.q is null or r.k is null or r.q <= v_prev_qty or r.q > 1000 or r.k < 1 or r.k >= v_prev then raise exception 'invalid_bulk' using errcode = '22023'; end if;
    insert into public.product_bulk_prices (product_id, min_qty, unit_price_kobo) values (p_product, r.q, r.k);
    v_prev := r.k; v_prev_qty := r.q;
  end loop;
  perform app_private.audit_write((select auth.uid()), 'product.bulk_set', 'product', p_product::text, jsonb_build_object('rows', p_rows));
end $$;
grant execute on function public.product_set_bulk(uuid, jsonb) to authenticated;

-- ------------------------------------------------------------------ promo codes
create table public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
  vendor_id uuid references public.vendors(id) on delete cascade,
  kind text not null check (kind in ('percent', 'amount', 'free_delivery')),
  percent_bps integer check (percent_bps is null or percent_bps between 100 and 9000),
  amount_kobo bigint check (amount_kobo is null or amount_kobo between 5000 and 100000000),
  max_discount_kobo bigint check (max_discount_kobo is null or max_discount_kobo >= 5000),
  min_spend_kobo bigint not null default 0 check (min_spend_kobo >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  max_uses integer check (max_uses is null or max_uses between 1 and 1000000),
  per_customer integer not null default 1 check (per_customer between 1 and 100),
  first_order_only boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint promo_kind_fits check ((kind = 'percent') = (percent_bps is not null) and (kind = 'amount') = (amount_kobo is not null)),
  constraint promo_shop_kinds check (vendor_id is null or kind <> 'free_delivery'),
  constraint promo_creed_capped check (vendor_id is not null or max_discount_kobo is not null or kind = 'amount'),
  constraint promo_times check (ends_at is null or ends_at > starts_at)
);
create index promo_codes_vendor_idx on public.promo_codes (vendor_id, created_at desc);
comment on column public.promo_codes.vendor_id is 'The shop that pays for the discount. Empty means Creed pays.';
create table public.promo_redemptions (
  id bigint generated always as identity primary key,
  promo_id uuid not null references public.promo_codes(id) on delete restrict,
  order_id uuid not null references public.orders(id) on delete restrict,
  checkout_id uuid not null,
  user_id uuid not null references auth.users(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo >= 0),
  status text not null default 'held' check (status in ('held', 'used', 'released')),
  created_at timestamptz not null default now(),
  unique (promo_id, order_id)
);
create index promo_redemptions_promo_idx on public.promo_redemptions (promo_id, status);
create index promo_redemptions_order_idx on public.promo_redemptions (order_id);
alter table public.promo_codes enable row level security;
alter table public.promo_redemptions enable row level security;

create function app_private.promo_problem(c public.promo_codes, p_user uuid) returns text language plpgsql stable security definer set search_path to '' as $$
begin
  if c.id is null or not c.is_active then return 'promo_unknown'; end if;
  if now() < c.starts_at then return 'promo_not_started'; end if;
  if c.ends_at is not null and now() >= c.ends_at then return 'promo_expired'; end if;
  if c.max_uses is not null and (select count(distinct r.checkout_id) from public.promo_redemptions r where r.promo_id = c.id and r.status <> 'released') >= c.max_uses then return 'promo_used_up'; end if;
  if p_user is not null then
    if (select count(distinct r.checkout_id) from public.promo_redemptions r where r.promo_id = c.id and r.user_id = p_user and r.status <> 'released') >= c.per_customer then return 'promo_already_used'; end if;
    if c.first_order_only and exists (select 1 from public.orders o where o.status <> 'CANCELLED' and (o.customer_id = p_user or o.customer_id in (select app_private.other_selves(p_user)))) then return 'promo_first_order'; end if;
  end if;
  return null;
end $$;

create function app_private.promo_row(c public.promo_codes) returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', c.id, 'code', c.code, 'vendor_id', c.vendor_id, 'kind', c.kind, 'percent_bps', c.percent_bps, 'amount_kobo', c.amount_kobo,
    'max_discount_kobo', c.max_discount_kobo, 'min_spend_kobo', c.min_spend_kobo, 'starts_at', c.starts_at, 'ends_at', c.ends_at, 'max_uses', c.max_uses,
    'per_customer', c.per_customer, 'first_order_only', c.first_order_only, 'is_active', c.is_active, 'created_at', c.created_at,
    'uses', (select count(distinct r.checkout_id) from public.promo_redemptions r where r.promo_id = c.id and r.status <> 'released'),
    'given_kobo', (select coalesce(sum(r.amount_kobo), 0) from public.promo_redemptions r where r.promo_id = c.id and r.status = 'used'),
    'sales_kobo', (select coalesce(sum(o.items_total_kobo), 0) from public.promo_redemptions r join public.orders o on o.id = r.order_id where r.promo_id = c.id and r.status = 'used'))
$$;

create function public.promo_list(p_vendor uuid default null) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if p_vendor is null then perform app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
  else perform app_private.require_vendor_actor(p_vendor, false); end if;
  return (select coalesce(jsonb_agg(app_private.promo_row(c) order by c.created_at desc), '[]'::jsonb)
            from (select * from public.promo_codes x where x.vendor_id is not distinct from p_vendor order by x.created_at desc limit 200) c);
end $$;
grant execute on function public.promo_list(uuid) to authenticated;

create function public.promo_save(p_vendor uuid, p_id uuid, p_code text, p_kind text, p_percent_bps integer, p_amount_kobo bigint, p_max_discount_kobo bigint,
  p_min_spend_kobo bigint, p_starts timestamptz, p_ends timestamptz, p_max_uses integer, p_per_customer integer, p_first_order_only boolean, p_active boolean)
returns uuid language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid()); v_id uuid; v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if p_vendor is null then v_actor := app_private.require_platform_admin(); else perform app_private.require_vendor_actor(p_vendor, true); end if;
  if v_code !~ '^[A-Z0-9]{3,20}$' then raise exception 'invalid_code' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('percent', 'amount', 'free_delivery') then raise exception 'invalid_promo' using errcode = '22023'; end if;
  begin
    if p_id is null then
      if (select count(*) from public.promo_codes where vendor_id is not distinct from p_vendor and is_active) >= 50 then raise exception 'too_many_codes' using errcode = '22023'; end if;
      insert into public.promo_codes (code, vendor_id, kind, percent_bps, amount_kobo, max_discount_kobo, min_spend_kobo, starts_at, ends_at, max_uses, per_customer, first_order_only, is_active, created_by)
        values (v_code, p_vendor, p_kind, case when p_kind = 'percent' then p_percent_bps end, case when p_kind = 'amount' then p_amount_kobo end, p_max_discount_kobo,
                coalesce(p_min_spend_kobo, 0), coalesce(p_starts, now()), p_ends, p_max_uses, coalesce(p_per_customer, 1), coalesce(p_first_order_only, false), coalesce(p_active, true), v_actor)
        returning id into v_id;
    else
      update public.promo_codes set code = v_code, kind = p_kind, percent_bps = case when p_kind = 'percent' then p_percent_bps end, amount_kobo = case when p_kind = 'amount' then p_amount_kobo end,
             max_discount_kobo = p_max_discount_kobo, min_spend_kobo = coalesce(p_min_spend_kobo, 0), starts_at = coalesce(p_starts, starts_at), ends_at = p_ends, max_uses = p_max_uses,
             per_customer = coalesce(p_per_customer, 1), first_order_only = coalesce(p_first_order_only, false), is_active = coalesce(p_active, true)
       where id = p_id and vendor_id is not distinct from p_vendor returning id into v_id;
      if v_id is null then raise exception 'unknown promo' using errcode = 'P0002'; end if;
    end if;
  exception
    when unique_violation then raise exception 'code_taken' using errcode = '23505';
    when check_violation then raise exception 'invalid_promo' using errcode = '22023';
  end;
  perform app_private.audit_write(v_actor, 'promo.saved', 'promo', v_id::text, jsonb_build_object('code', v_code, 'vendor', p_vendor, 'kind', p_kind, 'active', coalesce(p_active, true)));
  return v_id;
end $$;
grant execute on function public.promo_save(uuid, uuid, text, text, integer, bigint, bigint, bigint, timestamptz, timestamptz, integer, integer, boolean, boolean) to authenticated;

-- ------------------------------------------------------------------ store credit
create table public.credit_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete restrict,
  amount_kobo bigint not null check (amount_kobo <> 0 and abs(amount_kobo) <= 100000000),
  reason text not null check (reason in ('friend_reward', 'order_spent', 'order_returned', 'gift', 'correction')),
  order_id uuid references public.orders(id) on delete restrict,
  note text check (note is null or char_length(note) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index credit_entries_user_idx on public.credit_entries (user_id, created_at desc);
create unique index credit_entries_once_per_order on public.credit_entries (order_id, reason) where order_id is not null and reason in ('order_spent', 'order_returned');
alter table public.credit_entries enable row level security;
create trigger credit_entries_append_only before delete or update on public.credit_entries for each row execute function app_private.deny_mutation();

create function app_private.credit_balance(p_user uuid) returns bigint language sql stable security definer set search_path to '' as $$
  select greatest(coalesce(sum(amount_kobo), 0), 0)::bigint from public.credit_entries where user_id = p_user
$$;

create function public.admin_give_credit(p_user uuid, p_amount_kobo bigint, p_note text) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  if p_amount_kobo is null or p_amount_kobo = 0 or abs(p_amount_kobo) > 5000000 then raise exception 'invalid_amount' using errcode = '22023'; end if;
  if p_note is null or char_length(btrim(p_note)) not between 5 and 200 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_user = v_actor then raise exception 'cannot credit yourself' using errcode = '42501'; end if;
  perform app_private.require_fresh_code();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'unknown account' using errcode = 'P0002'; end if;
  insert into public.credit_entries (user_id, amount_kobo, reason, note, created_by) values (p_user, p_amount_kobo, case when p_amount_kobo > 0 then 'gift' else 'correction' end, btrim(p_note), v_actor);
  perform app_private.audit_write(v_actor, 'credit.given', 'user', p_user::text, jsonb_build_object('amount_kobo', p_amount_kobo, 'note', btrim(p_note)));
  if p_amount_kobo > 0 then
    perform app_private.notify(p_user, 'offer', 'You have store credit', 'Creed added ' || app_private.naira(p_amount_kobo) || ' to your account. Use it at checkout.', '/account/rewards', 'credit:' || gen_random_uuid()::text);
  end if;
end $$;
grant execute on function public.admin_give_credit(uuid, bigint, text) to authenticated;

-- ------------------------------------------------------------------ invite a friend
alter table public.profile_details add column phone_hash text check (phone_hash is null or phone_hash ~ '^[a-f0-9]{64}$');
create index profile_details_phone_hash_idx on public.profile_details (phone_hash) where phone_hash is not null;
comment on column public.profile_details.phone_hash is 'A one-way fingerprint of the phone number, so the same phone cannot collect two welcome gifts.';

create table public.referral_codes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{6,10}$'),
  created_at timestamptz not null default now()
);
create table public.referrals (
  referred_id uuid primary key references auth.users(id) on delete cascade,
  referrer_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'joined' check (status in ('joined', 'earned', 'void')),
  order_id uuid references public.orders(id) on delete set null,
  reward_kobo bigint check (reward_kobo is null or reward_kobo >= 0),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint referrals_not_self check (referred_id <> referrer_id)
);
create index referrals_referrer_idx on public.referrals (referrer_id, created_at desc);
alter table public.referral_codes enable row level security;
alter table public.referrals enable row level security;

insert into public.platform_settings (key, value, note) values
  ('referral_enabled', 'false', 'Invite a friend: a new customer gets money off their first order, and the person who invited them gets store credit when it is delivered. Creed pays for both.'),
  ('referral_give_kobo', '50000', 'Money off the new customer''s first order, in kobo. 50000 is 500 naira.'),
  ('referral_get_kobo', '50000', 'Store credit for the person who invited them, in kobo.'),
  ('referral_min_order_kobo', '500000', 'The first order must be at least this much, in kobo. 500000 is 5,000 naira.');

create function app_private.setting_on(p_key text) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select (s.value #>> '{}') = 'true' from public.platform_settings s where s.key = p_key), false)
$$;

create function public.referral_check(p_code text) returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_name text;
begin
  if not app_private.setting_on('referral_enabled') then return null; end if;
  select split_part(coalesce(d.full_name, p.display_name, ''), ' ', 1) into v_name from public.referral_codes r left join public.profile_details d on d.user_id = r.user_id left join public.profiles p on p.id = r.user_id
   where r.code = upper(btrim(coalesce(p_code, '')));
  if not found then return null; end if;
  return jsonb_build_object('from', nullif(v_name, ''), 'give_kobo', app_private.setting_int('referral_give_kobo', 0), 'min_order_kobo', app_private.setting_int('referral_min_order_kobo', 0));
end $$;
grant execute on function public.referral_check(text) to anon, authenticated;

create or replace function app_private.handle_new_user() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_from uuid;
begin
  insert into public.profiles (id, adult_declared_at)
  values (new.id, case when jsonb_typeof(new.raw_user_meta_data -> 'adult_declared') = 'boolean' and (new.raw_user_meta_data ->> 'adult_declared') = 'true' then now() end);
  insert into public.role_assignments (user_id, role) values (new.id, 'customer');
  insert into public.audit_events (actor_id, action, entity_type, entity_id) values (new.id, 'account.created', 'user', new.id::text);
  -- came through a friend's link: remembered now, rewarded only after a real delivered order
  begin
    select r.user_id into v_from from public.referral_codes r where r.code = upper(btrim(coalesce(new.raw_user_meta_data ->> 'ref', '')));
    if v_from is not null and v_from <> new.id then
      insert into public.referrals (referred_id, referrer_id) values (new.id, v_from) on conflict do nothing;
    end if;
  exception when others then null;
  end;
  return new;
end $$;

-- The same number in another account, or the same phone in an account that ordered already or that sent the invitation: one person, not two.
create function app_private.phone_seen_elsewhere(p_user uuid) returns boolean language plpgsql stable security definer set search_path to '' as $$
begin
  return exists (select 1 from public.profile_details mine join public.profile_details other on other.phone_hash = mine.phone_hash and other.user_id <> mine.user_id
                  where mine.user_id = p_user and mine.phone_hash is not null)
      or exists (select 1 from app_private.known_devices m join app_private.known_devices o on o.device = m.device and o.user_id <> m.user_id
                  where m.user_id = p_user and (exists (select 1 from public.orders x where x.customer_id = o.user_id and x.status <> 'CANCELLED')
                                                or exists (select 1 from public.referrals r where r.referred_id = p_user and r.referrer_id = o.user_id)));
end $$;

create function app_private.welcome_gift(p_user uuid, p_goods_kobo bigint) returns bigint language plpgsql stable security definer set search_path to '' as $$
begin
  if not app_private.setting_on('referral_enabled') then return 0; end if;
  if not exists (select 1 from public.referrals r where r.referred_id = p_user and r.status = 'joined') then return 0; end if;
  if p_goods_kobo < app_private.setting_int('referral_min_order_kobo', 500000) then return 0; end if;
  if exists (select 1 from public.orders o where o.customer_id = p_user and o.status <> 'CANCELLED') then return 0; end if;
  if app_private.phone_seen_elsewhere(p_user) then return 0; end if;
  return app_private.setting_int('referral_give_kobo', 0);
end $$;

create function public.my_rewards() returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_code text; v_try int := 0; v_alpha constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
begin
  select code into v_code from public.referral_codes where user_id = v_actor;
  while v_code is null and v_try < 8 loop
    v_try := v_try + 1;
    v_code := (select string_agg(substr(v_alpha, 1 + (get_byte(b.x, i) % length(v_alpha)), 1), '') from (select extensions.gen_random_bytes(7) as x) b, generate_series(0, 6) i);
    begin
      insert into public.referral_codes (user_id, code) values (v_actor, v_code) on conflict (user_id) do nothing;
      select code into v_code from public.referral_codes where user_id = v_actor;
    exception when unique_violation then v_code := null;
    end;
  end loop;
  return jsonb_build_object('code', v_code, 'enabled', app_private.setting_on('referral_enabled'),
    'give_kobo', app_private.setting_int('referral_give_kobo', 0), 'get_kobo', app_private.setting_int('referral_get_kobo', 0), 'min_order_kobo', app_private.setting_int('referral_min_order_kobo', 0),
    'balance_kobo', app_private.credit_balance(v_actor),
    'invited', (select count(*) from public.referrals where referrer_id = v_actor),
    'rewarded', (select count(*) from public.referrals where referrer_id = v_actor and status = 'earned'),
    'entries', coalesce((select jsonb_agg(to_jsonb(x)) from (select e.id, e.amount_kobo, e.reason, e.note, e.created_at, o.order_number
        from public.credit_entries e left join public.orders o on o.id = e.order_id where e.user_id = v_actor order by e.created_at desc limit 50) x), '[]'::jsonb));
end $$;
grant execute on function public.my_rewards() to authenticated;

-- ------------------------------------------------------------------ what happens to an offer when its order ends
create function app_private.order_offers_finish() returns trigger language plpgsql security definer set search_path to '' as $$
declare o public.orders%rowtype; r public.referrals%rowtype; v_get bigint;
begin
  if new.to_status not in ('COMPLETED', 'CANCELLED', 'REFUNDED') then return new; end if;
  select * into o from public.orders where id = new.order_id;
  if new.to_status in ('CANCELLED', 'REFUNDED') then
    if new.to_status = 'CANCELLED' then update public.promo_redemptions set status = 'released' where order_id = o.id and status = 'held'; end if;
    if o.credit_kobo > 0 then
      insert into public.credit_entries (user_id, amount_kobo, reason, order_id) values (o.customer_id, o.credit_kobo, 'order_returned', o.id) on conflict do nothing;
    end if;
    return new;
  end if;
  update public.promo_redemptions set status = 'used' where order_id = o.id and status = 'held';
  update public.products p set sold_count = p.sold_count + s.q
    from (select product_id, sum(quantity)::int as q from public.order_items where order_id = o.id and product_id is not null group by product_id) s where p.id = s.product_id;
  -- the friend who invited this customer is thanked once, after the first real order
  select * into r from public.referrals where referred_id = o.customer_id and status = 'joined' for update;
  if found and app_private.setting_on('referral_enabled') and o.items_total_kobo >= app_private.setting_int('referral_min_order_kobo', 500000) then
    v_get := app_private.setting_int('referral_get_kobo', 0);
    if app_private.phone_seen_elsewhere(o.customer_id) then
      update public.referrals set status = 'void', order_id = o.id, finished_at = now() where referred_id = r.referred_id;
    else
      update public.referrals set status = 'earned', order_id = o.id, reward_kobo = v_get, finished_at = now() where referred_id = r.referred_id;
      if v_get > 0 then
        insert into public.credit_entries (user_id, amount_kobo, reason, note) values (r.referrer_id, v_get, 'friend_reward', 'A friend you invited got their first order');
        perform app_private.notify(r.referrer_id, 'offer', 'Your friend ordered', 'You earned ' || app_private.naira(v_get) || ' in store credit. Use it at checkout.', '/account/rewards', 'friend:' || r.referred_id::text);
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger order_status_offers after insert on public.order_status_history for each row execute function app_private.order_offers_finish();

do $$ declare d text; begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'admin_erase_account';
  d := replace(d, '  delete from public.customer_addresses where user_id = p_user;', '  delete from public.customer_addresses where user_id = p_user;
  delete from public.referral_codes where user_id = p_user;');
  execute d;
end $$;
