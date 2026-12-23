-- Creed: finding things.
--
-- 1. Products get their own category, a condition (new, used, refurbished), a unit ("a mudu", "per kg"), up to four extra photos and a
--    rating counted from the orders they were in.
-- 2. Search understands English, Hausa and small spelling slips. Every product keeps one plain line of text with a fast index on it, so
--    search stays quick with a hundred thousand products.
-- 3. One "product card" and one "shop card" used by every list in the app, always with the real price today and the real delivery price
--    to the area the customer picked.
-- 4. Paid places ("Sponsored"): at most two on a list, always labelled.

-- ---------------------------------------------------------------- products
alter table public.products
  add column category_id uuid references public.categories(id) on delete set null,
  add column condition text not null default 'new' check (condition in ('new', 'used', 'refurbished')),
  add column unit text check (unit is null or char_length(unit) between 1 and 20),
  add column rating_count integer not null default 0 check (rating_count >= 0),
  add column rating_sum integer not null default 0 check (rating_sum >= 0),
  add column search_text text not null default '';
alter table public.products drop constraint products_description_check;
alter table public.products add constraint products_description_check check (description is null or char_length(description) <= 1500);
create index products_category_idx on public.products (category_id) where status = 'active';

alter table public.vendors
  add column rating_count integer not null default 0 check (rating_count >= 0),
  add column rating_sum integer not null default 0 check (rating_sum >= 0);

create table public.product_photos (
  product_id uuid not null references public.products(id) on delete cascade,
  slot smallint not null check (slot between 1 and 4),
  jpeg bytea not null check (octet_length(jpeg) between 500 and 400000),
  updated_at timestamptz not null default now(),
  primary key (product_id, slot)
);
alter table public.product_photos enable row level security;

-- ---------------------------------------------------------------- paid places
create table public.boosts (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  days smallint not null check (days between 1 and 30),
  price_kobo bigint not null check (price_kobo >= 0),
  fee_kobo bigint not null default 0 check (fee_kobo >= 0),
  reference text unique,
  status text not null default 'unpaid' check (status in ('unpaid', 'active', 'stopped')),
  starts_at timestamptz,
  ends_at timestamptz,
  taps integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint boosts_dates check ((status = 'unpaid') = (starts_at is null) and (starts_at is null) = (ends_at is null))
);
create index boosts_running_idx on public.boosts (product_id, ends_at) where status = 'active';
create index boosts_vendor_idx on public.boosts (vendor_id, created_at desc);
alter table public.boosts enable row level security;

-- ---------------------------------------------------------------- what people look for (no names kept)
create table public.search_log (
  id bigint generated always as identity primary key,
  words text not null check (char_length(words) between 2 and 60),
  found integer not null check (found >= 0),
  area_id uuid references public.areas(id) on delete set null,
  created_at timestamptz not null default now()
);
create index search_log_time_idx on public.search_log (created_at desc);
alter table public.search_log enable row level security;

-- ---------------------------------------------------------------- plain text for search
create function app_private.plain(p text) returns text
language sql immutable security definer set search_path to '' as $$
  -- small letters, Hausa hooked letters written plainly, no apostrophes, single spaces
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), 'ɓɗƙƴ’‘ʼ''', 'bdky'), '\s+', ' ', 'g'))
$$;

create function app_private.product_text(p_vendor uuid, p_category uuid, p_name text, p_section text, p_description text) returns text
language sql stable security definer set search_path to '' as $$
  select app_private.plain(coalesce(p_name, '')) || ' | ' || app_private.plain(concat_ws(' ', p_section,
           coalesce((select c.name || ' ' || c.slug from public.categories c where c.id = p_category), app_private.vendor_cat_text(p_vendor)),
           (select v.name from public.vendors v where v.id = p_vendor)))
         || ' | ' || app_private.plain(coalesce(p_description, ''))
$$;

create function app_private.product_text_keep() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  new.search_text := app_private.product_text(new.vendor_id, new.category_id, new.name, new.section, new.description);
  return new;
end $$;
create trigger products_search_text before insert or update of name, section, description, category_id, vendor_id on public.products
  for each row execute function app_private.product_text_keep();

create function app_private.shop_text_changed() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  -- one table has `id`, the other `vendor_id`: each branch may only name the fields its own row has
  if tg_table_name = 'vendors' then v_vendor := new.id;
  elsif tg_op = 'DELETE' then v_vendor := old.vendor_id;
  else v_vendor := new.vendor_id;
  end if;
  update public.products p set search_text = app_private.product_text(p.vendor_id, p.category_id, p.name, p.section, p.description) where p.vendor_id = v_vendor;
  return null;
end $$;
create trigger vendors_search_text after update of name on public.vendors for each row when (old.name is distinct from new.name)
  execute function app_private.shop_text_changed();
create trigger vendor_categories_search_text after insert or delete on public.vendor_categories for each row execute function app_private.shop_text_changed();

update public.products p set search_text = app_private.product_text(p.vendor_id, p.category_id, p.name, p.section, p.description);
create index products_search_trgm on public.products using gin (search_text extensions.gin_trgm_ops) where status = 'active';

-- One row per word typed: the word itself and one pattern that also covers plurals, Hausa and related words.
create function app_private.search_words(p_q text) returns table (n int, word text, pattern text)
language plpgsql stable security definer set search_path to '' as $$
declare v_q text := left(app_private.plain(p_q), 60); s record; v_tok text; v_alt text[]; v_more text[];
begin
  n := 0;
  -- names made of two words first ("kwano rufi", "power bank")
  for s in select y.term, y.expands from public.search_synonyms y where position(' ' in y.term) > 0 and position(y.term in v_q) > 0 order by length(y.term) desc loop
    n := n + 1; word := s.term;
    pattern := '(' || (select string_agg('\m' || regexp_replace(app_private.plain(x), '([^a-z0-9 ])', '\\\1', 'g'), '|') from unnest(array[s.term] || s.expands) x) || ')';
    v_q := replace(v_q, s.term, ' ');
    return next;
  end loop;
  for v_tok in select t.x from regexp_split_to_table(v_q, '[^a-z0-9]+') with ordinality t(x, i)
                where t.x <> '' and t.x not in ('and', 'the', 'of', 'with', 'a', 'in', 'for', 'to', 'an', 'da', 'na', 'ta', 'i', 'my', 'me', 'buy', 'want', 'need') order by t.i loop
    exit when n >= 6;
    v_alt := array[v_tok];
    if length(v_tok) > 4 and right(v_tok, 2) = 'es' then v_alt := v_alt || left(v_tok, length(v_tok) - 2); end if;
    if length(v_tok) > 3 and right(v_tok, 1) = 's' then v_alt := v_alt || left(v_tok, length(v_tok) - 1); end if;
    select coalesce(array_agg(distinct app_private.plain(x)), '{}') into v_more from public.search_synonyms y, unnest(y.expands) x where y.term = any (v_alt);
    n := n + 1; word := v_tok;
    -- A word is looked for at the start of words. In a name, a word of five letters or more may also sit inside another ("phone" in "earphone"),
    -- but not a shorter one, and never in a description: "rice" would find everything sold "at a good price".
    pattern := '(' || (select string_agg('\m' || x || case when length(x) > 4 then '|^[^|]*' || x else '' end, '|') from unnest(v_alt) x)
               || coalesce((select '|' || string_agg('\m' || regexp_replace(x, '([^a-z0-9 ])', '\\\1', 'g'), '|') from unnest(v_more) x where x <> ''), '') || ')';
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------- where the customer is
create function app_private.area_point(p_area uuid, out lat double precision, out lng double precision)
language sql stable security definer set search_path to '' as $$
  select a.lat, a.lng from public.areas a where a.id = p_area and a.is_active
$$;

-- ---------------------------------------------------------------- the product card
create function app_private.product_card(p public.products, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_deal boolean := app_private.deal_on(p); v_now bigint; v_q jsonb;
begin
  select * into v from public.vendors where id = p.vendor_id;
  v_now := app_private.unit_price(p, 1);
  if p_lat is not null then v_q := app_private.delivery_quote(v.id, p_lat, p_lng, 0, 0); end if;
  return jsonb_build_object(
    'id', p.id, 'name', p.name, 'unit', p.unit, 'condition', p.condition,
    'price_kobo', v_now, 'regular_kobo', case when v_now < p.price_kobo then p.price_kobo end,
    'deal_ends_at', case when v_deal then p.deal_ends_at end,
    'bulk', (select jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) from public.product_bulk_prices b
              where b.product_id = p.id and b.unit_price_kobo < v_now and b.min_qty > 1 order by b.min_qty limit 1),
    'available', p.is_available and (p.stock_quantity is null or p.stock_quantity > 0),
    'stock_left', case when p.stock_quantity between 1 and 5 then p.stock_quantity end,
    'photo', (select extract(epoch from i.updated_at)::bigint from public.product_images i where i.product_id = p.id),
    'rating_tenths', case when p.rating_count > 0 then round(p.rating_sum * 10.0 / p.rating_count)::int end, 'rating_count', p.rating_count,
    'sold', case when p.sold_count >= 5 then p.sold_count end,
    'needs_choice', exists (select 1 from public.product_option_groups g where g.product_id = p.id and g.min_select > 0),
    'section', p.section,
    'category', coalesce((select c.slug from public.categories c where c.id = p.category_id), (select c.slug from public.categories c where c.id = v.category_id)),
    'shop', v.name, 'shop_slug', v.slug, 'shop_area', (select a.name from public.areas a where a.id = v.area_id),
    'open_now', app_private.vendor_is_open(v.id), 'food', app_private.vendor_sells_food(v.id),
    'distance_m', v_q -> 'distance_m', 'delivery_kobo', v_q -> 'fee_kobo', 'too_far', coalesce((v_q ->> 'too_far')::boolean, false),
    'free_over_kobo', v.free_delivery_over_kobo);
end $$;

-- ---------------------------------------------------------------- the shop card
create function app_private.shop_card(p_vendor uuid, p_lat double precision, p_lng double precision) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_q jsonb; v_open boolean;
begin
  select * into v from public.vendors where id = p_vendor;
  v_open := app_private.vendor_is_open(v.id);
  if p_lat is not null then v_q := app_private.delivery_quote(v.id, p_lat, p_lng, 0, 0); end if;
  return jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'description', v.description, 'area', (select a.name from public.areas a where a.id = v.area_id),
    'category', (select c.slug from public.categories c where c.id = v.category_id), 'category_name', (select c.name from public.categories c where c.id = v.category_id),
    'open_now', v_open, 'opens_at', case when not v_open and not v.temporarily_closed then app_private.vendor_opens_at(v.id, now()) end, 'away', v.temporarily_closed,
    'food', app_private.vendor_sells_food(v.id), 'prep_minutes', v.prep_minutes, 'delivery_by', v.delivery_by, 'free_over_kobo', v.free_delivery_over_kobo,
    'rating_tenths', case when v.rating_count > 0 then round(v.rating_sum * 10.0 / v.rating_count)::int end, 'rating_count', v.rating_count,
    'banner', (select extract(epoch from b.updated_at)::bigint from public.vendor_banners b where b.vendor_id = v.id),
    'products', (select count(*) from public.products p where p.vendor_id = v.id and p.status = 'active'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'photo', t.at)) from (
        select p.id, extract(epoch from i.updated_at)::bigint as at from public.products p join public.product_images i on i.product_id = p.id
         where p.vendor_id = v.id and p.status = 'active' order by p.sold_count desc, p.created_at desc limit 3) t), '[]'::jsonb),
    'distance_m', v_q -> 'distance_m', 'delivery_kobo', v_q -> 'fee_kobo', 'too_far', coalesce((v_q ->> 'too_far')::boolean, false));
end $$;

-- ---------------------------------------------------------------- the finder behind every list
-- Gives product ids in order. With words it ranks by how well the name fits; otherwise by what sells, what is near, what has a photo and what is on offer.
-- Every open shop at once: whether it is open now, whether it sells food, how far it is and how far it delivers.
create function app_private.shops_now(p_lat double precision, p_lng double precision)
returns table (id uuid, open_now boolean, food boolean, metres double precision, reach double precision)
language sql stable security definer set search_path to '' as $$
  with t as materialized (select extract(dow from (now() at time zone 'Africa/Lagos'))::int as d, (now() at time zone 'Africa/Lagos')::time as at,
                                 app_private.setting_int('delivery_max_km', 35) as max_km),
  open as materialized (select distinct h.vendor_id from public.store_hours h, t
     where (h.opens < h.closes and h.weekday = t.d and t.at >= h.opens and t.at < h.closes)
        or (h.opens >= h.closes and ((h.weekday = t.d and t.at >= h.opens) or (h.weekday = (t.d + 6) % 7 and t.at < h.closes)))),
  food as materialized (select distinct vc.vendor_id from public.vendor_categories vc join public.categories c on c.id = vc.category_id where c.is_food)
  select v.id, not v.temporarily_closed and o.vendor_id is not null, coalesce(c.is_food, false) or f.vendor_id is not null,
         case when p_lat is not null then app_private.road_metres(coalesce(v.lat, a.lat, 10.5175), coalesce(v.lng, a.lng, 7.4306), p_lat, p_lng) end,
         least(coalesce(v.max_delivery_km, 1000), t.max_km) * 1000.0
    from public.vendors v cross join t left join public.areas a on a.id = v.area_id left join public.categories c on c.id = v.category_id
         left join open o on o.vendor_id = v.id left join food f on f.vendor_id = v.id
   where v.status = 'approved'
$$;

create function app_private.find_products(p_words text[], p_patterns text[], p_close boolean, p_category uuid, p_vendor uuid, p_lat double precision, p_lng double precision,
    p_deals boolean, p_open_only boolean, p_min bigint, p_max bigint, p_condition text, p_sort text, p_ads boolean, p_skip uuid[], p_limit int, p_offset int)
returns table (id uuid, ord bigint, boost uuid)
language plpgsql stable security definer set search_path to '' set plan_cache_mode to 'force_custom_plan' as $$
declare v_has boolean := coalesce(cardinality(p_patterns), 0) > 0; v_from bigint := greatest(coalesce(p_offset, 0), 0);
begin
  -- how alike a word must be to count as a spelling mistake (lets the index do that search)
  if v_has and p_close then perform set_config('pg_trgm.word_similarity_threshold', '0.45', true); end if;
  return query
  with shops as materialized (select * from app_private.shops_now(p_lat, p_lng)), cand as materialized (
    select p.id, p.vendor_id, p.name, p.created_at, p.sold_count, p.rating_count, p.rating_sum, d.deal,
           p.is_available and (p.stock_quantity is null or p.stock_quantity > 0) as available,
           case when d.deal then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end as price,
           case when not v_has then 0
                when p_close then (select sum(extensions.word_similarity(w, t.short)) * 6 from unnest(p_words) w)
                else (select sum(case when t.name ~ ('^' || w) then 14 when t.name ~ ('\m' || w) then 11
                                      when position(w in t.name) > 0 then 8 when t.place ~ ('\m' || w) then 5 else 3 end)
                        from unnest(p_words) w) end::double precision as fit
      from public.products p,
           lateral (select p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at as deal) d,
           lateral (select split_part(p.search_text, ' | ', 1) as name, split_part(p.search_text, ' | ', 2) as place,
                           split_part(p.search_text, ' | ', 1) || ' ' || split_part(p.search_text, ' | ', 2) as short) t
     where p.status = 'active'
       and (p_vendor is null or p.vendor_id = p_vendor)
       and (p_skip is null or p.id <> all (p_skip))
       and (p_condition is null or p.condition = p_condition)
       and (not coalesce(p_deals, false) or d.deal)
       and (p_category is null or p.category_id = p_category
            or (p.category_id is null and exists (select 1 from public.vendor_categories vc where vc.vendor_id = p.vendor_id and vc.category_id = p_category)))
       and (not v_has
            or (p_close and p.search_text operator(extensions.%>) p_words[1] and (select bool_and(extensions.word_similarity(w, t.short) >= 0.45) from unnest(p_words) w))
            or (not p_close and p.search_text ~ p_patterns[1] and (p_patterns[2] is null or p.search_text ~ p_patterns[2]) and (p_patterns[3] is null or p.search_text ~ p_patterns[3])
                and (p_patterns[4] is null or p.search_text ~ p_patterns[4]) and (p_patterns[5] is null or p.search_text ~ p_patterns[5]) and (p_patterns[6] is null or p.search_text ~ p_patterns[6])))
  ), scored as (
    select c.*, s.metres,
           (not c.available)::int + (coalesce(s.metres, 0) > s.reach)::int * 2 as behind,
           c.fit * 3 + ln(1 + c.sold_count) * 2.2 + case when c.deal then 2.5 else 0 end
             + case when c.rating_count >= 3 then (c.rating_sum::double precision / c.rating_count - 3.5) * 2 else 0 end
             + case when i.product_id is not null then 4 else 0 end
             + case when c.created_at > now() - interval '14 days' then 1.5 else 0 end
             + case when s.food and not s.open_now then -6 when s.open_now then 1 else 0 end
             - least(coalesce(s.metres, 0) / 1000.0, 40) * 0.12 as score
      from cand c join shops s on s.id = c.vendor_id left join public.product_images i on i.product_id = c.id
     where (not coalesce(p_open_only, false) or s.open_now) and (p_min is null or c.price >= p_min) and (p_max is null or c.price <= p_max)
  ), ads as (
    select t.id, t.boost, row_number() over (order by t.r) as place from (
      select distinct on (s.vendor_id) s.id, b.id as boost, random() as r from scored s join public.boosts b on b.product_id = s.id and b.status = 'active' and now() between b.starts_at and b.ends_at
       where coalesce(p_ads, false) and v_from = 0 and s.behind = 0 order by s.vendor_id, random()) t
     order by t.r limit 2
  ), rest as (
    -- only as many as are asked for are sorted
    select s.id, s.behind, s.score, lower(s.name) as low,
           case when p_sort = 'price_asc' then s.price when p_sort = 'price_desc' then -s.price when p_sort = 'nearest' then s.metres
                when p_sort = 'popular' then -s.sold_count when p_sort = 'newest' then -extract(epoch from s.created_at) end::double precision as wish
      from scored s where not exists (select 1 from ads where ads.id = s.id)
     order by s.behind, wish, s.score desc, low, s.id limit v_from + p_limit
  ), lined as (
    select r.id, null::uuid as boost, row_number() over (order by r.behind, r.wish, r.score desc, r.low, r.id) + (select count(*) from ads) as place from rest r
  )
  select q.id, q.place, q.boost from (select a.id, a.boost, a.place from ads a union all select l.id, l.boost, l.place from lined l) q
   where q.place > v_from and q.place <= v_from + p_limit order by q.place;
end $$;

-- ---------------------------------------------------------------- lists for everyone
drop function public.browse_products(text, text, boolean, bigint, text, integer, integer);
drop function public.search_products(text, bigint, boolean, integer, integer);
drop function public.browse_vendors(text, text, boolean, integer, integer);
drop function public.get_product(uuid);
drop function public.get_vendor_menu(text);
drop function public.wishlist_list();
drop function app_private.search_rank(text, text, text, text, text, text);

create function public.browse_products(p_q text default null, p_category text default null, p_area uuid default null, p_deals boolean default false,
    p_open_only boolean default false, p_min bigint default null, p_max bigint default null, p_condition text default null, p_shop text default null,
    p_sort text default 'recommended', p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_words text[]; v_patterns text[]; v_cat uuid; v_shop uuid; v_pt record; v_close boolean := false; v_items jsonb;
        v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 3000);
        v_sort text := case when p_sort in ('price_asc', 'price_desc', 'newest', 'nearest', 'popular') then p_sort else 'recommended' end;
begin
  if p_category is not null then select c.id into v_cat from public.categories c where c.slug = p_category; if v_cat is null then return jsonb_build_object('items', '[]'::jsonb, 'more', false, 'close', false); end if; end if;
  if p_shop is not null then select v.id into v_shop from public.vendors v where v.slug = p_shop and v.status = 'approved'; if v_shop is null then return jsonb_build_object('items', '[]'::jsonb, 'more', false, 'close', false); end if; end if;
  select * into v_pt from app_private.area_point(p_area);
  if coalesce(btrim(p_q), '') <> '' then
    select array_agg(w.word order by w.n), array_agg(w.pattern order by w.n) into v_words, v_patterns from app_private.search_words(p_q) w;
    if v_words is null then return jsonb_build_object('items', '[]'::jsonb, 'more', false, 'close', false); end if;
  end if;
  for v_close in select x from unnest(case when v_words is null then array[false] else array[false, true] end) x loop
    select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) || jsonb_build_object('sponsored', f.boost) order by f.ord) into v_items
      from app_private.find_products(v_words, v_patterns, v_close, v_cat, v_shop, v_pt.lat, v_pt.lng, p_deals, p_open_only, p_min, p_max, p_condition, v_sort,
             v_shop is null and v_sort = 'recommended' and app_private.setting_on('boost_enabled'), null, v_limit + 1, v_offset) f join public.products p on p.id = f.id;
    exit when v_items is not null or v_offset > 0;
  end loop;
  v_items := coalesce(v_items, '[]'::jsonb);
  return jsonb_build_object('items', case when jsonb_array_length(v_items) > v_limit then v_items - v_limit else v_items end,
                            'more', jsonb_array_length(v_items) > v_limit, 'close', v_close and jsonb_array_length(v_items) > 0);
end $$;

create function public.browse_vendors(p_q text default null, p_category text default null, p_area uuid default null, p_open_only boolean default false,
    p_sort text default 'recommended', p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_patterns text[]; v_sellers uuid[]; v_cat uuid; v_pt record; v_items jsonb; v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 2000);
begin
  if p_category is not null then select c.id into v_cat from public.categories c where c.slug = p_category; if v_cat is null then return jsonb_build_object('items', '[]'::jsonb, 'more', false); end if; end if;
  select * into v_pt from app_private.area_point(p_area);
  if coalesce(btrim(p_q), '') <> '' then
    select array_agg(w.pattern order by w.n) into v_patterns from app_private.search_words(p_q) w;
    if v_patterns is null then return jsonb_build_object('items', '[]'::jsonb, 'more', false); end if;
  end if;
  if v_patterns is not null then
    -- shops that sell what was typed
    select array_agg(distinct p.vendor_id) into v_sellers from public.products p
     where p.status = 'active' and p.search_text ~ v_patterns[1] and (select bool_and(p.search_text ~ r) from unnest(v_patterns) r);
  end if;
  select jsonb_agg(app_private.shop_card(t.id, v_pt.lat, v_pt.lng) order by t.place) into v_items from (
    select x.id, row_number() over (order by x.far, case when p_sort = 'nearest' then x.metres end, case when p_sort = 'name' then lower(x.name) end,
              (not x.open_now)::int, x.named desc, x.rating desc nulls last, x.metres nulls last, lower(x.name), x.id) as place from (
      select v.id, v.name, s.open_now, case when v.rating_count >= 3 then round(v.rating_sum::numeric / v.rating_count, 1) end as rating,
             s.metres, coalesce(s.metres, 0) > s.reach as far,
             case when v_patterns is null then 0 else (select count(*) from unnest(v_patterns) r where app_private.plain(v.name) ~ r) end as named
        from app_private.shops_now(v_pt.lat, v_pt.lng) s join public.vendors v on v.id = s.id left join public.areas a on a.id = v.area_id
       where (v_cat is null or exists (select 1 from public.vendor_categories vc where vc.vendor_id = v.id and vc.category_id = v_cat))
         and (v_patterns is null or v.id = any (v_sellers)
              or (select bool_and(app_private.plain(v.name || ' | ' || concat_ws(' ', v.description, a.name, app_private.vendor_cat_text(v.id))) ~ r) from unnest(v_patterns) r))
    ) x where not coalesce(p_open_only, false) or x.open_now
  ) t where t.place > v_offset and t.place <= v_offset + v_limit + 1;
  v_items := coalesce(v_items, '[]'::jsonb);
  return jsonb_build_object('items', case when jsonb_array_length(v_items) > v_limit then v_items - v_limit else v_items end, 'more', jsonb_array_length(v_items) > v_limit);
end $$;

-- A row on the front page: the same order, but no more than a few items of one shop come first, so that people see many shops.
create function app_private.many_shops(p_ids uuid[], p_each integer, p_limit integer) returns uuid[]
language sql stable security definer set search_path to '' as $$
  select array_agg(t.id order by t.place) from (
    select y.id, row_number() over (order by y.nth > p_each, y.i) as place from (
      select x.id, x.i, row_number() over (partition by p.vendor_id order by x.i) as nth
        from unnest(p_ids) with ordinality x(id, i) join public.products p on p.id = x.id) y) t
   where t.place <= p_limit
$$;

-- Everything the front page shows, in one call.
create function public.home_feed(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_pt record; v_deals uuid[]; v_popular uuid[]; v_fresh uuid[]; v_ads jsonb := '{}'::jsonb;
begin
  select * into v_pt from app_private.area_point(p_area);
  select array_agg(f.id order by f.ord) into v_deals from app_private.find_products(null, null, false, null, null, v_pt.lat, v_pt.lng, true, false, null, null, null, 'recommended', false, null, 40, 0) f;
  v_deals := app_private.many_shops(v_deals, 3, 10);
  select array_agg(f.id order by f.ord), coalesce(jsonb_object_agg(f.id, f.boost) filter (where f.boost is not null), '{}'::jsonb) into v_popular, v_ads
    from app_private.find_products(null, null, false, null, null, v_pt.lat, v_pt.lng, false, false, null, null, null, 'recommended', app_private.setting_on('boost_enabled'), v_deals, 60, 0) f;
  v_popular := app_private.many_shops(v_popular, 3, 12);
  -- the newest that can be bought and brought here
  select array_agg(n.id order by n.created_at desc, n.id) into v_fresh from (
      select p.id, p.vendor_id, p.created_at from public.products p
       where p.status = 'active' and p.is_available and (p.stock_quantity is null or p.stock_quantity > 0) and p.id <> all (coalesce(v_deals, '{}') || coalesce(v_popular, '{}'))
       order by p.created_at desc limit 300) n
    join app_private.shops_now(v_pt.lat, v_pt.lng) s on s.id = n.vendor_id and coalesce(s.metres, 0) <= s.reach;
  v_fresh := app_private.many_shops(v_fresh, 2, 10);
  return jsonb_build_object(
    'deals', coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by x.i) from unnest(v_deals) with ordinality x(id, i) join public.products p on p.id = x.id), '[]'::jsonb),
    'popular', coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) || jsonb_build_object('sponsored', v_ads -> p.id::text) order by x.i) from unnest(v_popular) with ordinality x(id, i) join public.products p on p.id = x.id), '[]'::jsonb),
    'fresh', coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by x.i) from unnest(v_fresh) with ordinality x(id, i) join public.products p on p.id = x.id), '[]'::jsonb),
    'shops', public.browse_vendors(null, null, p_area, false, 'recommended', 8, 0) -> 'items',
    'categories', public.list_categories());
end $$;

create or replace function public.list_categories() returns jsonb
language sql stable security definer set search_path to '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'food', c.is_food, 'products', coalesce(n.n, 0),
      'photo', (select jsonb_build_object('id', p.id, 'photo', extract(epoch from i.updated_at)::bigint) from public.products p
                  join public.vendors v on v.id = p.vendor_id and v.status = 'approved' join public.product_images i on i.product_id = p.id
                 where p.category_id = c.id and p.status = 'active' order by p.sold_count desc, p.created_at desc limit 1)) order by c.sort_order, c.name), '[]'::jsonb)
    from public.categories c left join (
      select t.cid, count(*) as n from (
        select p.category_id as cid from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved' where p.status = 'active' and p.category_id is not null
        union all
        select vc.category_id from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved' join public.vendor_categories vc on vc.vendor_id = v.id
         where p.status = 'active' and p.category_id is null) t group by t.cid) n on n.cid = c.id
   where c.is_active
$$;

-- One product with everything its page needs.
create function public.get_product(p_product uuid, p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare p public.products%rowtype; v_pt record; v_cat uuid; v_near uuid[]; v_more uuid[]; v_now bigint;
begin
  select x.* into p from public.products x join public.vendors v on v.id = x.vendor_id where x.id = p_product and x.status = 'active' and v.status = 'approved';
  if not found then return null; end if;
  select * into v_pt from app_private.area_point(p_area);
  v_now := app_private.unit_price(p, 1);
  v_cat := coalesce(p.category_id, (select v.category_id from public.vendors v where v.id = p.vendor_id));
  select array_agg(f.id order by f.ord) into v_more from app_private.find_products(null, null, false, null, p.vendor_id, v_pt.lat, v_pt.lng, false, false, null, null, null, 'recommended', false, array[p.id], 8, 0) f;
  select array_agg(f.id order by f.ord) into v_near from app_private.find_products(null, null, false, v_cat, null, v_pt.lat, v_pt.lng, false, false, null, null, null, 'recommended', false,
           (select array_agg(o.id) from public.products o where o.vendor_id = p.vendor_id), 8, 0) f;
  return jsonb_build_object(
    'product', app_private.product_card(p, v_pt.lat, v_pt.lng) || jsonb_build_object(
      'description', p.description, 'category_name', (select c.name from public.categories c where c.id = v_cat), 'category', (select c.slug from public.categories c where c.id = v_cat),
      'photos', coalesce((select jsonb_agg(jsonb_build_object('slot', h.slot, 'photo', extract(epoch from h.updated_at)::bigint) order by h.slot) from public.product_photos h where h.product_id = p.id), '[]'::jsonb),
      'bulk_prices', coalesce((select jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) order by b.min_qty) from public.product_bulk_prices b
                                where b.product_id = p.id and b.unit_price_kobo < v_now and b.min_qty > 1), '[]'::jsonb),
      'options', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min', g.min_select, 'max', g.max_select,
          'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo, 'available', o.is_available) order by o.sort_order, o.name), '[]'::jsonb)
                        from public.product_options o where o.group_id = g.id)) order by g.sort_order) from public.product_option_groups g where g.product_id = p.id), '[]'::jsonb)),
    'shop', app_private.shop_card(p.vendor_id, v_pt.lat, v_pt.lng),
    'area', (select jsonb_build_object('id', a.id, 'name', a.name) from public.areas a where a.id = p_area and a.is_active),
    'door', app_private.door_ok(p.vendor_id, v_now),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'rating', t.rating, 'comment', t.comment, 'created_at', t.created_at, 'area', t.area) order by t.created_at desc) from (
        select r.id, r.rating, r.comment, r.created_at, (select a.name from public.areas a where a.id = o.area_id) as area
          from public.reviews r join public.orders o on o.id = r.order_id
         where r.status = 'published' and r.order_id in (select i.order_id from public.order_items i where i.product_id = p.id) order by (r.comment is null), r.created_at desc limit 6) t), '[]'::jsonb),
    'more', coalesce((select jsonb_agg(app_private.product_card(q, v_pt.lat, v_pt.lng) order by x.i) from unnest(v_more) with ordinality x(id, i) join public.products q on q.id = x.id), '[]'::jsonb),
    'similar', coalesce((select jsonb_agg(app_private.product_card(q, v_pt.lat, v_pt.lng) order by x.i) from unnest(v_near) with ordinality x(id, i) join public.products q on q.id = x.id), '[]'::jsonb));
end $$;

-- One shop: who they are, when they open and what they sell (sections in the shop's own order, at most 300 items; search inside the shop finds the rest).
create function public.get_shop(p_slug text, p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v public.vendors%rowtype; v_pt record;
begin
  select * into v from public.vendors where slug = p_slug and status = 'approved';
  if not found then return null; end if;
  select * into v_pt from app_private.area_point(p_area);
  return jsonb_build_object(
    'shop', app_private.shop_card(v.id, v_pt.lat, v_pt.lng) || jsonb_build_object('address', v.pickup_location_text, 'since', v.created_at,
        'max_delivery_km', v.max_delivery_km, 'door', app_private.door_ok(v.id, 0),
        'orders_done', (select count(*) from public.orders o where o.vendor_id = v.id and o.status in ('COMPLETED', 'PARTIALLY_REFUNDED')),
        'categories', (select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name) order by c.sort_order), '[]'::jsonb) from public.vendor_categories vc join public.categories c on c.id = vc.category_id where vc.vendor_id = v.id)),
    'area', (select jsonb_build_object('id', a.id, 'name', a.name) from public.areas a where a.id = p_area and a.is_active),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) order by h.weekday, h.opens), '[]'::jsonb)
                from public.store_hours h where h.vendor_id = v.id),
    'products', coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by t.i) from (
        select x.id, row_number() over (order by x.section nulls last, x.sort_order, x.sold_count desc, x.name) as i from public.products x where x.vendor_id = v.id and x.status = 'active' limit 300) t
        join public.products p on p.id = t.id), '[]'::jsonb));
end $$;

-- Cards for a short list of ids the phone remembers (recently looked at).
create function public.product_cards(p_ids uuid[], p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_pt record;
begin
  if p_ids is null or cardinality(p_ids) > 24 then return '[]'::jsonb; end if;
  select * into v_pt from app_private.area_point(p_area);
  return coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by x.i) from unnest(p_ids) with ordinality x(id, i)
                     join public.products p on p.id = x.id and p.status = 'active' join public.vendors v on v.id = p.vendor_id and v.status = 'approved'), '[]'::jsonb);
end $$;

-- As you type.
create function public.search_suggest(p_q text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_words text[]; v_patterns text[];
begin
  select array_agg(w.word order by w.n), array_agg(w.pattern order by w.n) into v_words, v_patterns from app_private.search_words(p_q) w;
  if v_words is null then return jsonb_build_object('products', '[]'::jsonb, 'shops', '[]'::jsonb, 'categories', '[]'::jsonb); end if;
  return jsonb_build_object(
    'products', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'price_kobo', app_private.unit_price(p, 1), 'shop', (select v.name from public.vendors v where v.id = p.vendor_id),
                   'photo', (select extract(epoch from i.updated_at)::bigint from public.product_images i where i.product_id = p.id)) order by f.ord)
        from app_private.find_products(v_words, v_patterns, false, null, null, null, null, false, false, null, null, null, 'recommended', false, null, 6, 0) f join public.products p on p.id = f.id), '[]'::jsonb),
    'shops', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name)) from (select v.slug, v.name from public.vendors v where v.status = 'approved'
        and (select bool_and(app_private.plain(v.name) ~ r) from unnest(v_patterns) r) order by v.rating_count desc, v.name limit 3) t), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name)) from (select c.slug, c.name from public.categories c where c.is_active
        and (select bool_and(app_private.plain(c.name || ' ' || c.slug) ~ r) from unnest(v_patterns) r) order by c.sort_order limit 3) t), '[]'::jsonb));
end $$;

create function public.search_note(p_q text, p_found integer, p_area uuid default null) returns void
language plpgsql security definer set search_path to '' as $$
declare v text := left(app_private.plain(p_q), 60);
begin
  -- a phone number or an e-mail address typed by mistake is never kept
  if char_length(v) < 2 or v ~ '[0-9]{7,}' or v like '%@%' then return; end if;
  insert into public.search_log (words, found, area_id) values (v, greatest(coalesce(p_found, 0), 0), (select a.id from public.areas a where a.id = p_area));
end $$;

-- ---------------------------------------------------------------- for the signed-in customer
create function public.wishlist_list(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_pt record;
begin
  select * into v_pt from app_private.area_point(p_area);
  return coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by w.created_at desc)
                     from public.wishlist_items w join public.products p on p.id = w.product_id join public.vendors v on v.id = p.vendor_id
                    where w.user_id = v_actor and p.status = 'active' and v.status = 'approved'), '[]'::jsonb);
end $$;

create function public.wishlist_ids() returns uuid[]
language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(w.product_id), '{}') from public.wishlist_items w where w.user_id = (select auth.uid())
$$;

-- Things this customer bought before and can buy again now, latest first.
create function public.buy_again(p_area uuid default null, p_limit integer default 12) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_pt record;
begin
  select * into v_pt from app_private.area_point(p_area);
  return coalesce((select jsonb_agg(app_private.product_card(p, v_pt.lat, v_pt.lng) order by t.at desc) from (
      select i.product_id, max(o.created_at) as at from public.orders o join public.order_items i on i.order_id = o.id join public.products q on q.id = i.product_id and q.status = 'active' and q.is_available
        join public.vendors v on v.id = q.vendor_id and v.status = 'approved'
       where o.customer_id = v_actor and o.status in ('COMPLETED', 'PARTIALLY_REFUNDED') group by i.product_id order by max(o.created_at) desc limit least(greatest(coalesce(p_limit, 12), 1), 24)) t
      join public.products p on p.id = t.product_id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- the shop's side
drop function public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb);
create function public.product_upsert(p_vendor uuid, p_product uuid, p_name text, p_description text, p_price bigint, p_section text, p_available boolean, p_stock integer, p_options jsonb,
    p_category uuid default null, p_condition text default 'new', p_unit text default null) returns uuid
language plpgsql security definer set search_path to '' as $$
declare g jsonb; o jsonb; v_id uuid := p_product; v_group uuid; v_gi int := 0; v_oi int; v_min int; v_max int;
begin
  perform app_private.require_vendor_actor(p_vendor, false);
  p_options := coalesce(p_options, '[]'::jsonb);
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) > 10 then raise exception 'invalid options' using errcode = '22023'; end if;
  if p_category is not null and not exists (select 1 from public.categories c where c.id = p_category and c.is_active) then raise exception 'unknown_category' using errcode = '22023'; end if;
  if v_id is null then
    if (select count(*) from public.products x where x.vendor_id = p_vendor and x.status = 'active') >= 5000 then raise exception 'too_many_products' using errcode = '22023'; end if;
    insert into public.products (vendor_id, name, description, section, price_kobo, is_available, stock_quantity, category_id, condition, unit)
    values (p_vendor, btrim(p_name), nullif(btrim(p_description), ''), nullif(btrim(p_section), ''), p_price, coalesce(p_available, true), p_stock, p_category, coalesce(p_condition, 'new'), nullif(btrim(p_unit), ''))
    returning id into v_id;
  else
    update public.products set name = btrim(p_name), description = nullif(btrim(p_description), ''), section = nullif(btrim(p_section), ''), price_kobo = p_price,
      is_available = coalesce(p_available, true), stock_quantity = p_stock, category_id = p_category, condition = coalesce(p_condition, 'new'), unit = nullif(btrim(p_unit), '')
     where id = v_id and vendor_id = p_vendor and status = 'active';
    if not found then raise exception 'unknown product' using errcode = 'P0002'; end if;
    delete from public.product_option_groups where product_id = v_id;
  end if;
  for g in select * from jsonb_array_elements(p_options) loop
    v_min := coalesce((g->>'min')::int, 0); v_max := coalesce((g->>'max')::int, 1);
    if jsonb_typeof(g->'options') <> 'array' or jsonb_array_length(g->'options') not between 1 and 20 then raise exception 'each option group needs 1-20 options' using errcode = '22023'; end if;
    if v_min > v_max or v_max > jsonb_array_length(g->'options') then raise exception 'invalid option group limits' using errcode = '22023'; end if;
    insert into public.product_option_groups (product_id, name, min_select, max_select, sort_order) values (v_id, btrim(g->>'name'), v_min, v_max, v_gi) returning id into v_group;
    v_oi := 0;
    for o in select * from jsonb_array_elements(g->'options') loop
      insert into public.product_options (group_id, name, price_delta_kobo, is_available, sort_order)
      values (v_group, btrim(o->>'name'), coalesce((o->>'price_delta_kobo')::bigint, 0), coalesce((o->>'available')::boolean, true), v_oi);
      v_oi := v_oi + 1;
    end loop;
    v_gi := v_gi + 1;
  end loop;
  perform app_private.audit_write((select auth.uid()), case when p_product is null then 'product.created' else 'product.updated' end, 'product', v_id::text, jsonb_build_object('vendor_id', p_vendor));
  return v_id;
end $$;

create function public.product_photo_set(p_product uuid, p_slot integer, p_jpeg bytea) returns void
language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  if p_slot is null or p_slot not between 1 and 4 then raise exception 'invalid_slot' using errcode = '22023'; end if;
  if p_jpeg is null or octet_length(p_jpeg) not between 500 and 400000 or get_byte(p_jpeg, 0) <> 255 or get_byte(p_jpeg, 1) <> 216 or get_byte(p_jpeg, 2) <> 255 then
    raise exception 'invalid_image' using errcode = '22023';
  end if;
  insert into public.product_photos (product_id, slot, jpeg) values (p_product, p_slot, p_jpeg) on conflict (product_id, slot) do update set jpeg = excluded.jpeg, updated_at = now();
end $$;

create function public.product_photo_remove(p_product uuid, p_slot integer) returns void
language plpgsql security definer set search_path to '' as $$
declare v_vendor uuid;
begin
  select vendor_id into v_vendor from public.products where id = p_product;
  if v_vendor is null then raise exception 'forbidden' using errcode = '42501'; end if;
  perform app_private.require_vendor_actor(v_vendor, false);
  delete from public.product_photos where product_id = p_product and slot = p_slot;
end $$;

-- ---------------------------------------------------------------- ratings
-- A review is for an order, so it counts for the shop and for every product in that order.
create function app_private.count_rating() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v int := case when tg_op = 'INSERT' then (new.status = 'published')::int else (new.status = 'published')::int - (old.status = 'published')::int end;
begin
  if v = 0 then return null; end if;
  update public.vendors set rating_count = greatest(rating_count + v, 0), rating_sum = greatest(rating_sum + v * new.rating, 0) where id = new.vendor_id;
  update public.products p set rating_count = greatest(p.rating_count + v, 0), rating_sum = greatest(p.rating_sum + v * new.rating, 0)
   where p.id in (select i.product_id from public.order_items i where i.order_id = new.order_id and i.product_id is not null);
  return null;
end $$;
create trigger reviews_count after insert or update of status on public.reviews for each row execute function app_private.count_rating();

-- ---------------------------------------------------------------- for search engines
create function public.sitemap_entries(p_part integer default 0) returns jsonb
language sql stable security definer set search_path to '' as $$
  -- part 0: the shops, and how many parts of items there are. Part 1 and up: ten thousand items each, the oldest first, so that an item keeps its part
  select case when coalesce(p_part, 0) < 1 then jsonb_build_object(
      'parts', (select least(ceil(count(*) / 10000.0), 500)::int from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved' where p.status = 'active'),
      'shops', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'at', t.updated_at)) from (
          select v.slug, v.updated_at from public.vendors v where v.status = 'approved' order by v.created_at, v.id limit 10000) t), '[]'::jsonb))
    else jsonb_build_object(
      'products', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'at', t.updated_at)) from (
          select p.id, p.updated_at from public.products p join public.vendors v on v.id = p.vendor_id and v.status = 'approved'
           where p.status = 'active' order by p.created_at, p.id limit 10000 offset (least(p_part, 500) - 1) * 10000) t), '[]'::jsonb)) end
$$;

grant execute on function public.browse_products(text, text, uuid, boolean, boolean, bigint, bigint, text, text, text, integer, integer),
  public.browse_vendors(text, text, uuid, boolean, text, integer, integer), public.home_feed(uuid), public.get_product(uuid, uuid), public.get_shop(text, uuid),
  public.product_cards(uuid[], uuid), public.search_suggest(text), public.sitemap_entries(integer) to anon, authenticated;
grant execute on function public.wishlist_list(uuid), public.wishlist_ids(), public.buy_again(uuid, integer),
  public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb, uuid, text, text), public.product_photo_set(uuid, integer, bytea), public.product_photo_remove(uuid, integer) to authenticated;
-- written by the server only, after a search
grant execute on function public.search_note(text, integer, uuid) to service_role;
