-- Creed for 12,000 people at the same time.
-- A page asks one short question about the person instead of eight, an open page is only read again when something on it changed, and visits
-- and searches are counted instead of written down one by one.

-- ---------------------------------------------------------------- who is asking
-- Everything the frame of a page shows about the person who opened it: roles, second step, the numbers on the bell and the bag, the hearts.
create function public.who_am_i() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid()); v jsonb;
begin
  if v_me is null then return null; end if;
  v := jsonb_build_object(
    'roles', (select coalesce(jsonb_agg(r.role order by r.role), '[]'::jsonb) from public.role_assignments r where r.user_id = v_me and r.status = 'active'),
    'factor', exists (select 1 from auth.mfa_factors f where f.user_id = v_me and f.status = 'verified'));
  -- somebody who still owes the second step learns nothing more
  if not app_private.is_aal2() then return v; end if;
  return v || jsonb_build_object(
    'unread', (select count(*) from (select 1 from public.notifications n where n.user_id = v_me and n.read_at is null limit 100) x),
    'bell', (select n.id from public.notifications n where n.user_id = v_me and n.read_at is null order by n.created_at desc, n.id desc limit 1),
    'cart', (select coalesce(sum(i.quantity), 0) from public.carts k join public.cart_items i on i.cart_id = k.id where k.user_id = v_me),
    'saved', (select coalesce(jsonb_agg(x.product_id), '[]'::jsonb) from (select w.product_id from public.wishlist_items w where w.user_id = v_me order by w.created_at desc limit 500) x),
    'follows', (select coalesce(jsonb_agg(x.vendor_id), '[]'::jsonb) from (select f.vendor_id from public.shop_follows f where f.user_id = v_me limit 500) x));
end $$;

-- ---------------------------------------------------------------- is there something new
-- An open page asks this every few seconds. The answer is two short words: the newest unread message, and a stamp of what the page shows.
-- Only when the stamp is not the one the page was drawn with does the browser read the page again.
create function app_private.page_stamp(p_me uuid, p_page text, p_id uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
begin
  if p_page = 'order' then
    return (select md5(concat_ws(',', o.status, o.updated_at, o.assigned_rider_id,
        (select max(h.id) from public.order_status_history h where h.order_id = o.id),
        (select string_agg(concat_ws(':', d.status, d.arrival_detected_at), '|' order by d.assignment_no) from public.delivery_assignments d where d.order_id = o.id),
        (select string_agg(concat_ws(':', r.status, r.updated_at), '|' order by r.id) from public.refunds r where r.order_id = o.id),
        (select string_agg(concat_ws(':', t.status, t.updated_at), '|' order by t.id) from public.payment_transactions t where t.order_id = o.id),
        (select c.created_at from public.pickup_codes c where c.order_id = o.id)))
      from public.orders o where o.id = p_id and o.customer_id = p_me);
  elsif p_page = 'shop' then
    if not exists (select 1 from public.vendor_staff s where s.vendor_id = p_id and s.user_id = p_me) then return null; end if;
    return md5(concat_ws(',',
      -- the last twenty and not only the newest: two changes in the same moment may arrive in the wrong order
      (select string_agg(concat_ws(':', x.id, x.status, x.updated_at), '|') from (select o.id, o.status, o.updated_at from public.orders o where o.vendor_id = p_id order by o.updated_at desc, o.id limit 20) x),
      (select string_agg(concat_ws(':', d.order_id, d.status, d.arrival_detected_at), '|' order by d.id) from public.orders o join public.delivery_assignments d on d.order_id = o.id
        where o.vendor_id = p_id and o.status in ('READY', 'AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP_BY_RIDER', 'EN_ROUTE', 'ARRIVAL_DETECTED', 'AWAITING_RECIPIENT_PROOF') and d.status in ('accepted', 'picked_up', 'en_route')),
      -- money that comes in at the door changes nothing on the order itself
      (select count(*) from public.orders o join public.payment_transactions t on t.order_id = o.id and t.status = 'succeeded'
        where o.vendor_id = p_id and o.payment_timing = 'on_delivery' and app_private.pay_at_door_window(o.status))));
  elsif p_page = 'rider' then
    return md5(concat_ws(',',
      (select s.started_at from public.rider_shifts s where s.rider_id = p_me and s.ended_at is null limit 1),
      (select string_agg(concat_ws(':', d.id, d.status, d.arrival_detected_at, o.status, o.updated_at,
           exists (select 1 from public.payment_transactions t where t.order_id = o.id and t.status = 'succeeded')), '|' order by d.id) from public.delivery_assignments d join public.orders o on o.id = d.order_id
        where d.rider_id = p_me and d.status in ('accepted', 'picked_up', 'en_route')),
      -- what waits for a rider, anywhere in town
      (select concat_ws(':', count(*), max(o.updated_at)) from public.orders o where o.status = 'AWAITING_RIDER')));
  end if;
  return null;
end $$;

create function public.pulse(p_page text default null, p_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null or not app_private.is_aal2() then return null; end if;
  return jsonb_build_object(
    'bell', (select n.id from public.notifications n where n.user_id = v_me and n.read_at is null order by n.created_at desc, n.id desc limit 1),
    'page', app_private.page_stamp(v_me, p_page, p_id));
end $$;

drop index public.notifications_unread_idx;
create index notifications_unread_idx on public.notifications (user_id, created_at desc) where read_at is null;
create index orders_vendor_changed_idx on public.orders (vendor_id, updated_at desc);
-- how many orders a shop has brought to people, on its page
create index orders_done_idx on public.orders (vendor_id) where status in ('COMPLETED', 'PARTIALLY_REFUNDED');

-- ---------------------------------------------------------------- the door to the database
-- Every question that reaches the database from outside passes here first.
--  1. It must carry Creed's own key (a header that only our server knows). A stolen project key alone opens nothing.
--  2. The sign-in it comes from must still be open. Signing out, "sign out everywhere" and locking an account work at once, not after an hour.
create table app_private.door_keys (
  hash text primary key check (hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);
comment on table app_private.door_keys is 'SHA-256 of the keys the server may send as x-creed-door. Empty: not asked for yet. Two rows while a key is being changed.';
alter table app_private.door_keys enable row level security;

create table app_private.account_locks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 300),
  locked_by uuid references auth.users(id) on delete set null,
  locked_at timestamptz not null default now(),
  until timestamptz
);
comment on table app_private.account_locks is 'Accounts that may not be used. until null: until somebody opens it again. locked_by null: Creed''s guard did it.';
alter table app_private.account_locks enable row level security;

create function app_private.account_locked(p_user uuid) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app_private.account_locks l where l.user_id = p_user and (l.until is null or l.until > now()))
$$;

-- In a schema of its own, because everybody has to be able to run this one and nothing else.
create schema creed_door;
grant usage on schema creed_door to anon, authenticated, service_role;
create function creed_door.check_request() returns void
language plpgsql stable security definer set search_path to '' as $$
declare v_who jsonb := coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb; v_key text; v_user uuid;
begin
  if exists (select 1 from app_private.door_keys) then
    v_key := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> 'x-creed-door';
    if v_key is null or not exists (select 1 from app_private.door_keys k where k.hash = encode(sha256(convert_to(v_key, 'UTF8')), 'hex')) then
      raise sqlstate 'PGRST' using message = '{"code":"door_shut","message":"Not allowed"}', detail = '{"status":403,"headers":{}}';
    end if;
  end if;
  if v_who ->> 'role' = 'authenticated' then
    v_user := (v_who ->> 'sub')::uuid;
    if not exists (select 1 from auth.sessions s where s.id = (v_who ->> 'session_id')::uuid and s.user_id = v_user and (s.not_after is null or s.not_after > now())) then
      raise sqlstate 'PGRST' using message = '{"code":"session_gone","message":"Signed out"}', detail = '{"status":401,"headers":{}}';
    end if;
    if app_private.account_locked(v_user) then
      raise sqlstate 'PGRST' using message = '{"code":"account_locked","message":"This account is locked"}', detail = '{"status":403,"headers":{}}';
    end if;
  end if;
end $$;
revoke all on function creed_door.check_request() from public;
grant execute on function creed_door.check_request() to anon, authenticated, service_role;
alter role authenticator set pgrst.db_pre_request = 'creed_door.check_request';
-- The API checks the signature of a login once and then remembers it. There is room for 1,000. With more people than that at the same time it
-- would check everybody again and again, which costs ten times as much as the question itself.
alter role authenticator set pgrst.jwt_cache_max_entries = '20000';
notify pgrst, 'reload config';

-- ---------------------------------------------------------------- visits, counted
-- One line for each day, source and kind of phone, in eight lanes so that thousands of visits in one second do not wait for each other.
create table app_private.visit_counts (
  day date not null,
  kind text not null check (kind in ('visit', 'app_installed', 'app_opened')),
  source text not null check (source ~ '^[a-z0-9_-]{1,40}$'),
  device text not null check (device in ('android', 'ios', 'desktop', 'other')),
  lane smallint not null,
  n bigint not null default 1,
  primary key (day, kind, source, device, lane)
);
alter table app_private.visit_counts enable row level security;

create function public.count_visit(p_kind text, p_source text, p_device text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_day date := (now() at time zone 'Africa/Lagos')::date; v_source text := p_source;
begin
  -- made-up sources cannot fill the table: after forty different ones in a day the rest is "other"
  if not exists (select 1 from app_private.visit_counts c where c.day = v_day and c.source = v_source)
     and (select count(distinct c.source) from app_private.visit_counts c where c.day = v_day) >= 40 then v_source := 'other'; end if;
  insert into app_private.visit_counts as c (day, kind, source, device, lane) values (v_day, p_kind, v_source, p_device, floor(random() * 8)::int)
  on conflict (day, kind, source, device, lane) do update set n = c.n + 1;
end $$;

-- ---------------------------------------------------------------- what people look for, counted (no names kept)
create table app_private.search_counts (
  day date not null,
  words text not null check (char_length(words) between 2 and 60),
  times integer not null default 1,
  found integer not null check (found >= 0),
  primary key (day, words)
);
create index search_counts_not_found_idx on app_private.search_counts (day) where found = 0;
alter table app_private.search_counts enable row level security;

create function public.search_note(p_q text, p_found integer) returns void
language plpgsql security definer set search_path to '' as $$
declare v text := left(app_private.plain(p_q), 60); v_day date := (now() at time zone 'Africa/Lagos')::date;
begin
  -- a phone number or an e-mail address typed by mistake is never kept
  if char_length(v) < 2 or v ~ '[0-9]{7,}' or v like '%@%' then return; end if;
  update app_private.search_counts s set times = s.times + 1, found = greatest(coalesce(p_found, 0), 0) where s.day = v_day and s.words = v;
  if found then return; end if;
  -- a machine that types nonsense cannot fill the table
  if (select count(*) from app_private.search_counts s where s.day = v_day) >= 2000 then return; end if;
  insert into app_private.search_counts as s (day, words, found) values (v_day, v, greatest(coalesce(p_found, 0), 0))
  on conflict (day, words) do update set times = s.times + 1, found = excluded.found;
end $$;

-- ---------------------------------------------------------------- who may call what
grant execute on function public.who_am_i(), public.pulse(text, uuid) to authenticated;
grant execute on function public.count_visit(text, text, text), public.search_note(text, integer) to service_role;
