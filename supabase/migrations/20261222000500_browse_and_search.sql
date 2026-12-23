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

-- What a list shows first, before it knows who is looking: what sells, what buyers liked, what has a photo. Kept with the item, so that a list
-- of a whole town does not have to work it out for every item each time.
alter table public.products add column photo_at timestamptz;
alter table public.products add column standing double precision generated always as (
  ln(1 + sold_count::double precision) * 2.2
    + case when rating_count >= 3 then (rating_sum::double precision / rating_count - 3.5) * 2 else 0 end
    + case when photo_at is not null then 4 else 0 end) stored;
comment on column public.products.photo_at is 'When the main photo was put there. A copy of product_images.updated_at, kept by a trigger.';
create index products_category_idx on public.products (category_id, standing desc) where status = 'active';
create index products_best_idx on public.products (standing desc) where status = 'active';
create index products_shop_best_idx on public.products (vendor_id, standing desc, id) where status = 'active';
create index products_price_idx on public.products (price_kobo) where status = 'active';

create function app_private.photo_noted() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'DELETE' then update public.products set photo_at = null where id = old.product_id;
  else update public.products set photo_at = new.updated_at where id = new.product_id; end if;
  return null;
end $$;
create trigger product_images_noted after insert or update or delete on public.product_images for each row execute function app_private.photo_noted();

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

-- ---------------------------------------------------------------- plain text for search
create function app_private.plain(p text) returns text
language sql immutable parallel safe as $$
  -- small letters, Hausa hooked letters written plainly, no apostrophes, single spaces. Nothing "set" here, so that Postgres can work it into a question
  -- instead of calling it for every row
  select btrim(regexp_replace(translate(lower(coalesce(p, '')), 'ɓɗƙƴ’‘ʼ''', 'bdky'), '\s+', ' ', 'g'))
$$;

alter table public.vendors add column plain_name text generated always as (app_private.plain(name)) stored;

-- name | section, category and shop | description. A "|" that somebody typed becomes a space, so there are always these three parts.
create function app_private.product_text(p_vendor uuid, p_category uuid, p_name text, p_section text, p_description text) returns text
language sql stable security definer set search_path to '' as $$
  select app_private.plain(translate(p_name, '|', ' ')) || ' | ' || app_private.plain(translate(concat_ws(' ', p_section,
           coalesce((select c.name || ' ' || c.slug from public.categories c where c.id = p_category), app_private.vendor_cat_text(p_vendor)),
           (select v.name from public.vendors v where v.id = p_vendor)), '|', ' '))
         || ' | ' || app_private.plain(translate(p_description, '|', ' '))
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

-- The words of an item with their places, for an index that finds them at once: "rice", "=rice" when it is in the name, and the ends of the long words
-- of a name ("~phone" for "earphone"), because people look for the second half too.
create function app_private.word_index(p_text text) returns tsvector
language sql immutable parallel safe set search_path to '' as $$
  select coalesce(string_agg('''' || x.w || ''':' || x.i, ' '), '')::tsvector from (
    select t.w, t.i + (part.n - 1) * 400 as i from generate_series(1, 3) part(n), regexp_split_to_table(split_part(p_text, ' | ', part.n), '[^a-z0-9]+') with ordinality t(w, i) where t.w <> ''
    union all select '=' || t.w, t.i from regexp_split_to_table(split_part(p_text, ' | ', 1), '[^a-z0-9]+') with ordinality t(w, i) where t.w <> ''
    union all select '~' || substr(t.w, k), t.i from regexp_split_to_table(split_part(p_text, ' | ', 1), '[^a-z0-9]+') with ordinality t(w, i), generate_series(2, length(t.w) - 4) k) x
$$;
alter table public.products add column words tsvector generated always as (app_private.word_index(search_text)) stored;
create index products_words_idx on public.products using gin (words) where status = 'active';

-- "rice" or "power bank" as a question to that index: words one after the other, and the last one may go on ("ban" finds "bank").
create function app_private.look_for(p_terms text[], p_mark text) returns text
language plpgsql immutable security definer set search_path to '' as $$
begin
  return (select string_agg('(' || q.t || ')', ' | ') from unnest(p_terms) x, lateral (
    select string_agg('''' || p_mark || t.w || '''' || case when t.i = t.n then ':*' else '' end, ' <-> ' order by t.i) as t
      from (select r.w, row_number() over (order by r.i) as i, count(*) over () as n from regexp_split_to_table(x, '[^a-z0-9]+') with ordinality r(w, i) where r.w <> '') t) q
   where q.t is not null);
end $$;

-- One row per word typed: the word itself; a pattern that also covers plurals, Hausa and related words; and the same as a question to the index,
-- anywhere (`look`) or in the name (`named`).
create function app_private.search_words(p_q text) returns table (n int, word text, pattern text, look text, named text)
language plpgsql stable security definer set search_path to '' as $$
declare v_q text := left(app_private.plain(p_q), 60); s record; v_tok text; v_alt text[]; v_more text[]; v_inside text;
begin
  n := 0;
  -- names made of two words first ("kwano rufi", "power bank")
  for s in select y.term, y.expands from public.search_synonyms y where position(' ' in y.term) > 0 and position(y.term in v_q) > 0 order by length(y.term) desc loop
    n := n + 1; word := s.term;
    v_more := array(select app_private.plain(x) from unnest(array[s.term] || s.expands) x);
    pattern := '(' || (select string_agg('\m' || regexp_replace(x, '([^a-z0-9 ])', '\\\1', 'g'), '|') from unnest(v_more) x) || ')';
    look := app_private.look_for(v_more, ''); named := app_private.look_for(v_more, '=');
    v_q := replace(v_q, s.term, ' ');
    return next;
  end loop;
  for v_tok in select t.x from regexp_split_to_table(v_q, '[^a-z0-9]+') with ordinality t(x, i)
                where t.x <> '' and t.x not in ('and', 'the', 'of', 'with', 'a', 'in', 'for', 'to', 'an', 'da', 'na', 'ta', 'i', 'my', 'me', 'buy', 'want', 'need') order by t.i loop
    exit when n >= 6;
    v_alt := array[v_tok];
    if length(v_tok) > 4 and right(v_tok, 2) = 'es' then v_alt := v_alt || left(v_tok, length(v_tok) - 2); end if;
    if length(v_tok) > 3 and right(v_tok, 1) = 's' then v_alt := v_alt || left(v_tok, length(v_tok) - 1); end if;
    v_more := array(select distinct app_private.plain(x) from public.search_synonyms y, unnest(y.expands) x where y.term = any (v_alt) and app_private.plain(x) ~ '[a-z0-9]');
    n := n + 1; word := v_tok;
    -- A word is looked for at the start of words. In a name, a word of five letters or more may also sit inside another ("phone" in "earphone"),
    -- but not a shorter one, and never in a description: "rice" would find everything sold "at a good price".
    pattern := '(' || (select string_agg('\m' || x || case when length(x) > 4 then '|^[^|]*' || x else '' end, '|') from unnest(v_alt) x)
               || coalesce((select '|' || string_agg('\m' || regexp_replace(x, '([^a-z0-9 ])', '\\\1', 'g'), '|') from unnest(v_more) x), '') || ')';
    v_inside := coalesce((select ' | ' || string_agg('''~' || x || ''':*', ' | ') from unnest(v_alt) x where length(x) > 4), '');
    look := app_private.look_for(v_alt || v_more, '') || v_inside; named := app_private.look_for(v_alt || v_more, '=') || v_inside;
    return next;
  end loop;
end $$;

-- Everything typed, put together once and handed on. `words` is null when nothing useful was typed.
create type app_private.typed_words as (words text[], patterns text[], look tsquery, named tsquery);
create function app_private.understand(p_q text) returns app_private.typed_words
language plpgsql stable security definer set search_path to '' as $$
declare v app_private.typed_words;
begin
  select array_agg(w.word order by w.n), array_agg(w.pattern order by w.n), string_agg('(' || w.look || ')', ' & ')::tsquery, string_agg('(' || w.named || ')', ' & ')::tsquery
    into v.words, v.patterns, v.look, v.named from app_private.search_words(p_q) w;
  return v;
end $$;

-- ---------------------------------------------------------------- the shops right now
-- For all shops or only the ones asked for: open now, sells food, how far it is, how far it delivers and what the trip costs. A page asks this once
-- and hands the answer on to everything that needs it. (Everything here is PL/pgSQL because that keeps its plan; an SQL function plans anew each time.)
create type app_private.shop_here as (id uuid, open_now boolean, food boolean, metres double precision, reach double precision, fee_kobo bigint);

create function app_private.shops_now(p_lat double precision, p_lng double precision, p_ids uuid[] default null) returns setof app_private.shop_here
language plpgsql stable security definer set search_path to '' as $$
declare v_at time := (now() at time zone 'Africa/Lagos')::time; v_day smallint := extract(dow from (now() at time zone 'Africa/Lagos'))::smallint; v_eve smallint := (v_day + 6) % 7;
        v_max bigint := app_private.setting_int('delivery_max_km', 35); v_base bigint := app_private.setting_int('delivery_base_kobo', 70000);
        v_base_km bigint := app_private.setting_int('delivery_base_km', 2); v_per_km bigint := app_private.setting_int('delivery_per_km_kobo', 13000);
begin
  if p_ids is null then p_ids := array(select v.id from public.vendors v where v.status = 'approved'); end if;
  return query
  with open as materialized (select distinct h.vendor_id from public.store_hours h
     where h.vendor_id = any (p_ids)
       and ((h.weekday = v_day and ((h.opens < h.closes and v_at >= h.opens and v_at < h.closes) or (h.opens >= h.closes and v_at >= h.opens)))
         or (h.weekday = v_eve and h.opens >= h.closes and v_at < h.closes))),
  food as materialized (select distinct vc.vendor_id from public.vendor_categories vc join public.categories c on c.id = vc.category_id
     where c.is_food and vc.vendor_id = any (p_ids))
  select v.id, not v.temporarily_closed and o.vendor_id is not null, coalesce(c.is_food, false) or f.vendor_id is not null, r.m, (least(coalesce(v.max_delivery_km, 1000), v_max) * 1000)::double precision,
         case when r.m is null then null when v.delivery_by = 'shop' and v.delivery_fee_kobo is not null then v.delivery_fee_kobo else app_private.trip_price(r.m, v_base, v_base_km, v_per_km) end
    from public.vendors v left join public.areas a on a.id = v.area_id left join public.categories c on c.id = v.category_id left join open o on o.vendor_id = v.id left join food f on f.vendor_id = v.id
         -- `offset 0` keeps this apart, so that the way is worked out once and not three times
         cross join lateral (select case when p_lat is not null and p_lng is not null then app_private.road_metres(coalesce(v.lat, a.lat, 10.5175), coalesce(v.lng, a.lng, 7.4306), p_lat, p_lng) end as m offset 0) r
   where v.status = 'approved' and v.id = any (p_ids);
end $$;
create function app_private.shops_here(p_area uuid, p_ids uuid[] default null) returns app_private.shop_here[]
language plpgsql stable security definer set search_path to '' as $$
declare v_lat double precision; v_lng double precision;
begin
  if p_area is not null then select a.lat, a.lng into v_lat, v_lng from public.areas a where a.id = p_area and a.is_active; end if;
  return array(select s from app_private.shops_now(v_lat, v_lng, p_ids) s);
end $$;

-- ---------------------------------------------------------------- the product card
-- The cards of a whole list in one go, in the order of the ids; an item of a shop that is not in `p_here` is left out. The price is always
-- `unit_price` for one piece: the normal price or a running deal.
-- (`force_generic_plan`: what is looked up by its id is always looked up the same way, so the plan is kept instead of being made anew.)
create function app_private.cards(p_ids uuid[], p_here app_private.shop_here[]) returns table (id uuid, place bigint, card jsonb)
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
begin
  return query
  with s as materialized (select * from unnest(p_here))
  select p.id, x.i, jsonb_build_object(
    'id', p.id, 'name', p.name, 'unit', p.unit, 'condition', p.condition,
    'price_kobo', n.price, 'regular_kobo', case when n.price < p.price_kobo then p.price_kobo end,
    'deal_ends_at', case when n.price < p.price_kobo then p.deal_ends_at end,
    'bulk', (select jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) from public.product_bulk_prices b
              where b.product_id = p.id and b.unit_price_kobo < n.price order by b.min_qty limit 1),
    'available', p.is_available and (p.stock_quantity is null or p.stock_quantity > 0),
    'stock_left', case when p.stock_quantity between 1 and 5 then p.stock_quantity end,
    'photo', extract(epoch from p.photo_at)::bigint,
    'rating_tenths', case when p.rating_count > 0 then round(p.rating_sum * 10.0 / p.rating_count)::int end, 'rating_count', p.rating_count,
    'sold', case when p.sold_count >= 5 then p.sold_count end,
    'needs_choice', exists (select 1 from public.product_option_groups g where g.product_id = p.id and g.min_select > 0),
    'section', p.section, 'category', c.slug, 'shop', v.name, 'shop_slug', v.slug, 'shop_area', a.name,
    'open_now', s.open_now, 'food', s.food, 'distance_m', s.metres, 'delivery_kobo', s.fee_kobo, 'too_far', coalesce(s.metres > s.reach, false),
    'free_over_kobo', v.free_delivery_over_kobo)
    from unnest(p_ids) with ordinality x(id, i) join public.products p on p.id = x.id join s on s.id = p.vendor_id
         join public.vendors v on v.id = p.vendor_id left join public.areas a on a.id = v.area_id left join public.categories c on c.id = coalesce(p.category_id, v.category_id)
         cross join lateral (select case when p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end as price offset 0) n;
end $$;
-- The same as one list, ready to send. Without `p_here` it asks about the shops of these items itself.
create function app_private.card_list(p_ids uuid[], p_here app_private.shop_here[]) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  return (select coalesce(jsonb_agg(t.card order by t.place), '[]'::jsonb) from app_private.cards(p_ids, p_here) t);
end $$;
create function app_private.card_list(p_ids uuid[], p_area uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if coalesce(cardinality(p_ids), 0) = 0 then return '[]'::jsonb; end if;
  return app_private.card_list(p_ids, app_private.shops_here(p_area, array(select distinct p.vendor_id from public.products p where p.id = any (p_ids))));
end $$;

-- ---------------------------------------------------------------- the shop card
create function app_private.shop_cards(p_ids uuid[], p_here app_private.shop_here[]) returns jsonb
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
begin
  return (with s as materialized (select * from unnest(p_here))
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'description', v.description, 'area', a.name, 'category', c.slug, 'category_name', c.name,
    'open_now', s.open_now, 'opens_at', case when not s.open_now and not v.temporarily_closed then app_private.vendor_opens_at(v.id, now()) end, 'away', v.temporarily_closed,
    'food', s.food, 'prep_minutes', v.prep_minutes, 'delivery_by', v.delivery_by, 'free_over_kobo', v.free_delivery_over_kobo,
    'rating_tenths', case when v.rating_count > 0 then round(v.rating_sum * 10.0 / v.rating_count)::int end, 'rating_count', v.rating_count,
    'banner', (select extract(epoch from b.updated_at)::bigint from public.vendor_banners b where b.vendor_id = v.id),
    'products', (select count(*) from public.products p where p.vendor_id = v.id and p.status = 'active'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'photo', extract(epoch from t.photo_at)::bigint)) from (
        select p.id, p.photo_at from public.products p where p.vendor_id = v.id and p.status = 'active' and p.photo_at is not null order by p.standing desc, p.id limit 3) t), '[]'::jsonb),
    'distance_m', s.metres, 'delivery_kobo', s.fee_kobo, 'too_far', coalesce(s.metres > s.reach, false)) order by x.i), '[]'::jsonb)
    from unnest(p_ids) with ordinality x(id, i) join s on s.id = x.id join public.vendors v on v.id = x.id
         left join public.areas a on a.id = v.area_id left join public.categories c on c.id = v.category_id);
end $$;

-- ---------------------------------------------------------------- the finder behind every list
-- What a shop adds to all its items in a list: open is better than closed (much better for food), near is better than far.
create function app_private.shop_lift(p_open boolean, p_food boolean, p_metres double precision) returns double precision
language sql immutable parallel safe as $$
  select (case when p_food and not p_open then -6 when p_open then 1 else 0 end)::double precision - least(coalesce(p_metres, 0) / 1000.0, 40) * 0.12
$$;

-- First step: which items come into question. An index hands them over best first, so a list of a whole town looks at some hundred items and not at
-- all of them. The shops come in with their lift, the best first; a big list takes something from every quarter of them, or the near shops would be
-- lost behind the famous ones. What moves an item up later (a running deal, new this week, a paid place) is taken in as well.
-- `p_all`: also what is sold out or too far away, for when there is not enough of the rest.
create function app_private.items_in_question(p_typed app_private.typed_words, p_close boolean, p_shops uuid[], p_lift double precision[], p_category uuid, p_deals boolean, p_min bigint, p_max bigint,
    p_condition text, p_sort text, p_ads boolean, p_skip uuid[], p_need bigint, p_all boolean) returns uuid[]
language plpgsql stable security definer set search_path to '' as $$
declare v_typed boolean := p_typed.words is not null; v_ids uuid[]; v_sql text := ''; v_what text; v_cat text := ''; v_order text; v_shops int := cardinality(p_shops); v_parts int; v_part text; i int;
        v_deal constant text := '(p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at)';
        v_price constant text := '(case when ' || v_deal || ' then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end)';
        v_items constant text := 'select p.id from public.products p where ';
        v_lifted constant text := 'select p.id from public.products p join unnest($1, $2) s(id, lift) on s.id = p.vendor_id where ';
        v_by_lift constant text := ' order by p.standing + s.lift + case when ' || v_deal || $q$ then 2.5 else 0 end + case when p.created_at > now() - interval '14 days' then 1.5 else 0 end desc limit $q$;
begin
  -- The question is put together from the fixed pieces written here. Everything that comes from outside is passed as a value, never as text.
  v_what := $q$p.status = 'active'$q$;
  if not p_all then v_what := v_what || ' and p.is_available and (p.stock_quantity is null or p.stock_quantity > 0)'; end if;
  if p_deals then v_what := v_what || ' and ' || v_deal; end if;
  if p_condition is not null then v_what := v_what || ' and p.condition = $5'; end if;
  if p_min is not null then v_what := v_what || ' and ' || v_price || ' >= $6'; end if;
  if p_max is not null then v_what := v_what || ' and ' || v_price || ' <= $7'; end if;
  if p_skip is not null then v_what := v_what || ' and p.id <> all ($8)'; end if;
  if p_category is not null then v_cat := ' and (p.category_id = $3 or (p.category_id is null and p.vendor_id = any ($4)))'; end if;
  v_order := case p_sort when 'price_asc' then 'p.price_kobo' when 'price_desc' then 'p.price_kobo desc' when 'newest' then 'p.created_at desc' when 'popular' then 'p.sold_count desc' else 'p.standing desc' end;
  if v_typed then
    -- a word finds its items through the index; those with the word in the name come first
    if p_close then
      v_what := v_what || $q$ and p.search_text operator(extensions.%>) $9[1]
        and (select bool_and(extensions.word_similarity(w, split_part(p.search_text, ' | ', 1) || ' ' || split_part(p.search_text, ' | ', 2)) >= 0.45) from unnest($9) w)$q$;
    else
      v_what := v_what || ' and p.words @@ $10';
    end if;
    v_sql := '(' || v_items || v_what || ' and p.vendor_id = any ($1)' || v_cat || ' order by '
          || case when p_sort in ('recommended', 'nearest') then '(p.words @@ $11) desc, p.standing desc' when p_sort like 'price%' then replace(v_order, 'p.price_kobo', v_price) else v_order end || ' limit $12 * 3)';
  elsif p_sort = 'recommended' and (p_deals or p_condition is not null or p_min is not null or p_max is not null) then
    -- a wish that few items fit: all that fit it are lined up at once
    v_sql := '(' || v_lifted || v_what || v_cat || v_by_lift || '$12)';
  elsif p_sort = 'nearest' then
    -- shop after shop, the nearest first, until there are enough
    v_sql := '(select x.id from (select * from unnest($1, $2) s(id, lift) order by s.lift desc) s cross join lateral (' || v_items || v_what || v_cat || ' and p.vendor_id = s.id order by p.standing desc limit $12) x limit $12)';
  else
    v_parts := case when p_sort = 'recommended' and v_shops > 40 then 4 else 1 end;
    for i in 1 .. v_parts loop
      v_part := v_items || v_what || format(' and p.vendor_id = any (($1)[%s:%s])', (i - 1) * v_shops / v_parts + 1, i * v_shops / v_parts);
      v_order := split_part(v_order, ' limit', 1) || case when v_parts > 1 then ' limit $12 / 3' else ' limit $12' end;
      v_sql := v_sql || case when i > 1 then ' union all ' else '' end || case when p_category is null then '(' || v_part || ' order by ' || v_order || ')'
        else '(' || v_part || ' and p.category_id = $3 order by ' || v_order || ') union all (' || v_part || ' and p.category_id is null and p.vendor_id = any ($4) order by ' || v_order || ')' end;
    end loop;
    if p_sort = 'recommended' then
      v_sql := v_sql || ' union all (' || v_lifted || v_what || v_cat || ' and ' || v_deal || v_by_lift || '100)'
                     || ' union all (' || v_lifted || v_what || v_cat || $q$ and p.created_at > now() - interval '14 days'$q$ || v_by_lift || '100)';
    elsif p_sort = 'price_asc' and not p_deals then
      v_sql := v_sql || ' union all (' || v_items || v_what || ' and p.vendor_id = any ($1)' || v_cat || ' and ' || v_deal || ' order by p.deal_price_kobo limit $12)';
    end if;
  end if;
  if p_ads then
    v_sql := v_sql || ' union all (' || v_items || v_what || ' and p.vendor_id = any ($1)' || v_cat
          || $q$ and p.id in (select b.product_id from public.boosts b where b.status = 'active' and now() between b.starts_at and b.ends_at) limit 200)$q$;
  end if;
  execute 'select array(' || v_sql || ')' into v_ids
    using p_shops, p_lift, p_category, case when p_category is not null then array(select vc.vendor_id from public.vendor_categories vc where vc.category_id = p_category) end,
          p_condition, p_min, p_max, p_skip, p_typed.words, p_typed.look, p_typed.named, greatest(p_need * 3, 500);
  return v_ids;
end $$;

-- Second step: in which order. With words it counts how well the name fits; otherwise what sells, what is near, what has a photo and what is on offer.
create function app_private.find_products(p_typed app_private.typed_words, p_close boolean, p_here app_private.shop_here[], p_category uuid, p_deals boolean, p_open_only boolean,
    p_min bigint, p_max bigint, p_condition text, p_sort text, p_ads boolean, p_skip uuid[], p_limit integer, p_offset integer) returns table (id uuid, ord bigint, boost uuid)
language plpgsql stable security definer set search_path to '' as $$
declare v_typed boolean := p_typed.words is not null; v_close boolean := coalesce(p_close, false); v_deals boolean := coalesce(p_deals, false); v_ads boolean := coalesce(p_ads, false) and coalesce(p_offset, 0) <= 0;
        v_from bigint := greatest(coalesce(p_offset, 0), 0); v_need bigint := v_from + p_limit; v_ids uuid[]; v_shops uuid[]; v_lift double precision[]; v_near uuid[]; v_near_lift double precision[];
        v_sort text := case when p_sort in ('price_asc', 'price_desc', 'newest', 'popular') or (p_sort = 'nearest' and p_here[1].metres is not null) then p_sort else 'recommended' end;
begin
  -- how alike a word must be to count as a spelling mistake (lets the index do that search)
  if v_typed and v_close then perform set_config('pg_trgm.word_similarity_threshold', '0.45', true); end if;
  select array_agg(t.id order by t.lift desc, t.id), array_agg(t.lift order by t.lift desc, t.id), array_agg(t.id order by t.lift desc, t.id) filter (where t.near), array_agg(t.lift order by t.lift desc, t.id) filter (where t.near)
    into v_shops, v_lift, v_near, v_near_lift
    from (select s.id, coalesce(s.metres, 0) <= s.reach as near, case when v_sort = 'nearest' then -s.metres else app_private.shop_lift(s.open_now, s.food, s.metres) end as lift
            from unnest(p_here) s where not coalesce(p_open_only, false) or s.open_now) t;
  if v_shops is null then return; end if;
  -- (a search for something that looks like the word is slow, so that one is asked once, for everything)
  if v_near is not null and not v_close then
    v_ids := app_private.items_in_question(p_typed, v_close, v_near, v_near_lift, p_category, v_deals, p_min, p_max, p_condition, v_sort, v_ads, p_skip, v_need, false);
  end if;
  if coalesce(cardinality(v_ids), 0) < v_need then
    v_ids := v_ids || app_private.items_in_question(p_typed, v_close, v_shops, v_lift, p_category, v_deals, p_min, p_max, p_condition, v_sort, false, p_skip, v_need, true);
  end if;
  if coalesce(cardinality(v_ids), 0) = 0 then return; end if;
  return query
  with s as materialized (select h.id, h.metres, h.reach, app_private.shop_lift(h.open_now, h.food, h.metres) as lift from unnest(p_here) h), scored as materialized (
    select p.id, p.vendor_id, p.name, p.created_at, p.sold_count, s.metres,
           (not (p.is_available and (p.stock_quantity is null or p.stock_quantity > 0)))::int + (coalesce(s.metres, 0) > s.reach)::int * 2 as behind,
           case when d.deal then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end as price,
           case when not v_typed then 0
                when v_close then (select sum(extensions.word_similarity(w, t.name || ' ' || t.place)) * 18 from unnest(p_typed.words) w)
                else (select sum(case when starts_with(t.name, w) then 42 when position(' ' || w in translate(t.name, '-/.,()+&"*:;#%_', '               ')) > 0 then 33 when position(w in t.name) > 0 then 24
                                      when position(' ' || w in ' ' || t.place) > 0 then 15 else 9 end) from unnest(p_typed.words) w) end::double precision
             + p.standing + case when d.deal then 2.5 else 0 end + case when p.created_at > now() - interval '14 days' then 1.5 else 0 end + s.lift as score
      from public.products p join s on s.id = p.vendor_id,
           lateral (select p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at as deal) d,
           lateral (select split_part(p.search_text, ' | ', 1) as name, split_part(p.search_text, ' | ', 2) as place) t
     where p.id = any (v_ids)
  ), ads as (
    select t.id, t.boost, row_number() over (order by t.r) as place from (
      select distinct on (s.vendor_id) s.id, b.id as boost, random() as r from scored s join public.boosts b on b.product_id = s.id and b.status = 'active' and now() between b.starts_at and b.ends_at
       where v_ads and s.behind = 0 order by s.vendor_id, random()) t
     order by t.r limit 2
  ), rest as (
    -- only as many as are asked for are sorted
    select s.id, s.behind, s.score, lower(s.name) as low,
           case v_sort when 'price_asc' then s.price when 'price_desc' then -s.price when 'nearest' then s.metres
                when 'popular' then -s.sold_count when 'newest' then -extract(epoch from s.created_at) end::double precision as wish
      from scored s where not exists (select 1 from ads where ads.id = s.id)
     order by s.behind, wish, s.score desc, low, s.id limit v_need
  ), lined as (
    select r.id, null::uuid as boost, row_number() over (order by r.behind, r.wish, r.score desc, r.low, r.id) + (select count(*) from ads) as place from rest r
  )
  select q.id, q.place, q.boost from (select a.id, a.boost, a.place from ads a union all select l.id, l.boost, l.place from lined l) q
   where q.place > v_from and q.place <= v_need order by q.place;
end $$;

-- The shops of a list, in order: the ones that deliver here, open ones, a name that fits, then the best rated and the nearest.
create function app_private.find_shops(p_typed app_private.typed_words, p_here app_private.shop_here[], p_category uuid, p_open_only boolean, p_sort text, p_limit integer, p_offset integer) returns uuid[]
language plpgsql stable security definer set search_path to '' as $$
declare v_typed boolean := p_typed.words is not null; v_sellers uuid[];
begin
  if v_typed then
    -- shops that sell what was typed
    v_sellers := array(select distinct p.vendor_id from public.products p where p.status = 'active' and p.words @@ p_typed.look);
  end if;
  return array(
    select x.id from (
      select v.id, lower(v.name) as low, s.open_now, case when v.rating_count >= 3 then round(v.rating_sum::numeric / v.rating_count, 1) end as rating, s.metres, coalesce(s.metres, 0) > s.reach as far,
             case when v_typed then (select count(*) from unnest(p_typed.patterns) r where v.plain_name ~ r) else 0 end as named
        from unnest(p_here) s join public.vendors v on v.id = s.id left join public.areas a on a.id = v.area_id
       where (not coalesce(p_open_only, false) or s.open_now)
         and (p_category is null or exists (select 1 from public.vendor_categories vc where vc.vendor_id = v.id and vc.category_id = p_category))
         and (not v_typed or v.id = any (v_sellers)
              or (select bool_and(t.t ~ r) from (select v.plain_name || ' | ' || app_private.plain(concat_ws(' ', v.description, a.name, app_private.vendor_cat_text(v.id))) as t offset 0) t, unnest(p_typed.patterns) r))) x
     order by x.far, case when p_sort = 'nearest' then x.metres end, case when p_sort = 'name' then x.low end, x.open_now desc, x.named desc, x.rating desc nulls last, x.metres nulls last, x.low, x.id
     limit p_limit offset greatest(coalesce(p_offset, 0), 0));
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
declare v_typed app_private.typed_words; v_here app_private.shop_here[]; v_cat uuid; v_shop uuid; v_close boolean; v_ids uuid[]; v_ads uuid[];
        v_none constant jsonb := '{"items": [], "more": false, "close": false}';
        v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 3000);
        v_sort text := case when p_sort in ('price_asc', 'price_desc', 'newest', 'nearest', 'popular') then p_sort else 'recommended' end;
begin
  if p_category is not null then select c.id into v_cat from public.categories c where c.slug = p_category; if v_cat is null then return v_none; end if; end if;
  if p_shop is not null then select v.id into v_shop from public.vendors v where v.slug = p_shop and v.status = 'approved'; if v_shop is null then return v_none; end if; end if;
  if coalesce(btrim(p_q), '') <> '' then
    v_typed := app_private.understand(p_q);
    if v_typed.words is null then return v_none; end if;
  end if;
  v_here := app_private.shops_here(p_area, case when v_shop is not null then array[v_shop] end);
  -- first as it was typed; only when that finds nothing, also what looks like it
  foreach v_close in array case when v_typed.words is null then array[false] else array[false, true] end loop
    select array_agg(f.id order by f.ord), array_agg(f.boost order by f.ord) into v_ids, v_ads
      from app_private.find_products(v_typed, v_close, v_here, v_cat, p_deals, p_open_only, p_min, p_max, p_condition, v_sort,
             v_shop is null and v_sort = 'recommended' and app_private.setting_on('boost_enabled'), null, v_limit + 1, v_offset) f;
    exit when v_ids is not null or v_offset > 0;
  end loop;
  return jsonb_build_object('more', coalesce(cardinality(v_ids), 0) > v_limit, 'close', v_close and v_ids is not null,
    'items', (select coalesce(jsonb_agg(t.card || jsonb_build_object('sponsored', v_ads[t.place]) order by t.place), '[]'::jsonb) from app_private.cards(v_ids[1:v_limit], v_here) t));
end $$;

create function public.browse_vendors(p_q text default null, p_category text default null, p_area uuid default null, p_open_only boolean default false,
    p_sort text default 'recommended', p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_typed app_private.typed_words; v_here app_private.shop_here[]; v_cat uuid; v_ids uuid[]; v_none constant jsonb := '{"items": [], "more": false}';
        v_limit int := least(greatest(coalesce(p_limit, 24), 1), 60); v_offset int := least(greatest(coalesce(p_offset, 0), 0), 2000);
begin
  if p_category is not null then select c.id into v_cat from public.categories c where c.slug = p_category; if v_cat is null then return v_none; end if; end if;
  if coalesce(btrim(p_q), '') <> '' then
    v_typed := app_private.understand(p_q);
    if v_typed.words is null then return v_none; end if;
  end if;
  v_here := app_private.shops_here(p_area);
  v_ids := app_private.find_shops(v_typed, v_here, v_cat, p_open_only, p_sort, v_limit + 1, v_offset);
  return jsonb_build_object('items', app_private.shop_cards(v_ids[1:v_limit], v_here), 'more', cardinality(v_ids) > v_limit);
end $$;

-- A row on the front page: the same order, but no more than a few items of one shop come first, so that people see many shops.
create function app_private.many_shops(p_ids uuid[], p_each integer, p_limit integer) returns uuid[]
language plpgsql stable security definer set search_path to '' as $$
begin
  return (select array_agg(t.id order by t.place) from (
    select y.id, row_number() over (order by y.nth > p_each, y.i) as place from (
      select x.id, x.i, row_number() over (partition by p.vendor_id order by x.i) as nth
        from unnest(p_ids) with ordinality x(id, i) join public.products p on p.id = x.id) y) t
   where t.place <= p_limit);
end $$;

-- Everything the front page shows, in one call.
create function public.home_feed(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_here app_private.shop_here[] := app_private.shops_here(p_area); v_nothing_typed app_private.typed_words; v_deals uuid[]; v_popular uuid[]; v_fresh uuid[]; v_ads jsonb;
begin
  select array_agg(f.id order by f.ord) into v_deals from app_private.find_products(v_nothing_typed, false, v_here, null, true, false, null, null, null, 'recommended', false, null, 40, 0) f;
  v_deals := app_private.many_shops(v_deals, 3, 10);
  select array_agg(f.id order by f.ord), coalesce(jsonb_object_agg(f.id, f.boost) filter (where f.boost is not null), '{}'::jsonb) into v_popular, v_ads
    from app_private.find_products(v_nothing_typed, false, v_here, null, false, false, null, null, null, 'recommended', app_private.setting_on('boost_enabled'), v_deals, 60, 0) f;
  v_popular := app_private.many_shops(v_popular, 3, 12);
  -- the newest that can be bought and brought here
  v_fresh := app_private.items_in_question(v_nothing_typed, false, array(select s.id from unnest(v_here) s where coalesce(s.metres, 0) <= s.reach), null, null, false, null, null, null, 'newest', false,
                                           coalesce(v_deals, '{}') || coalesce(v_popular, '{}'), 100, false);
  v_fresh := app_private.many_shops(v_fresh, 2, 10);
  return jsonb_build_object(
    'deals', app_private.card_list(v_deals, v_here),
    'popular', coalesce((select jsonb_agg(t.card || jsonb_build_object('sponsored', v_ads -> t.id::text) order by t.place) from app_private.cards(v_popular, v_here) t), '[]'::jsonb),
    'fresh', app_private.card_list(v_fresh, v_here),
    'shops', app_private.shop_cards(app_private.find_shops(v_nothing_typed, v_here, null, false, 'recommended', 8, 0), v_here));
end $$;

create or replace function public.list_categories() returns jsonb
language sql stable security definer set search_path to '' as $$
  -- the picture is the one of the item that stands best; an item without a category of its own counts for every category of its shop
  with shops as materialized (select v.id from public.vendors v where v.status = 'approved'),
  own as materialized (select p.category_id as cid, count(*) as n from public.products p where p.status = 'active' and p.category_id is not null and p.vendor_id in (select id from shops) group by 1),
  rest as materialized (select p.vendor_id, count(*) as n from public.products p where p.status = 'active' and p.category_id is null and p.vendor_id in (select id from shops) group by 1),
  shared as materialized (select vc.category_id as cid, sum(r.n) as n from rest r join public.vendor_categories vc on vc.vendor_id = r.vendor_id group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'food', c.is_food, 'products', coalesce(o.n, 0) + coalesce(h.n, 0),
      'photo', (select jsonb_build_object('id', p.id, 'photo', extract(epoch from p.photo_at)::bigint) from public.products p
                 where p.category_id = c.id and p.status = 'active' and p.photo_at is not null and exists (select 1 from public.vendors v where v.id = p.vendor_id and v.status = 'approved')
                 order by p.standing desc limit 1)) order by c.sort_order, c.name), '[]'::jsonb)
    from public.categories c left join own o on o.cid = c.id left join shared h on h.cid = c.id
   where c.is_active
$$;

-- One item with everything its page needs. (Items like it come from the list of its category, which the app keeps for everybody.)
create function public.get_product(p_product uuid, p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
declare p public.products%rowtype; v_here app_private.shop_here[]; v_cat uuid; v_more uuid[]; v_now bigint;
begin
  select x.* into p from public.products x join public.vendors v on v.id = x.vendor_id where x.id = p_product and x.status = 'active' and v.status = 'approved';
  if not found then return null; end if;
  v_here := app_private.shops_here(p_area, array[p.vendor_id]);
  v_now := app_private.unit_price(p, 1);
  v_cat := coalesce(p.category_id, (select v.category_id from public.vendors v where v.id = p.vendor_id));
  -- the best of the same shop: running deals first, then what sells and is liked
  v_more := array(select x.id from public.products x where x.status = 'active' and x.vendor_id = p.vendor_id and x.id <> p.id and x.is_available and (x.stock_quantity is null or x.stock_quantity > 0)
                   order by x.standing + case when x.deal_price_kobo is not null and now() >= x.deal_starts_at and now() < x.deal_ends_at then 2.5 else 0 end desc, x.id limit 8);
  return jsonb_build_object(
    'product', (app_private.card_list(array[p.id], v_here) -> 0) || jsonb_build_object(
      'description', p.description, 'category_name', (select c.name from public.categories c where c.id = v_cat), 'category', (select c.slug from public.categories c where c.id = v_cat),
      'photos', coalesce((select jsonb_agg(jsonb_build_object('slot', h.slot, 'photo', extract(epoch from h.updated_at)::bigint) order by h.slot) from public.product_photos h where h.product_id = p.id), '[]'::jsonb),
      'bulk_prices', coalesce((select jsonb_agg(jsonb_build_object('min_qty', b.min_qty, 'unit_price_kobo', b.unit_price_kobo) order by b.min_qty) from public.product_bulk_prices b
                                where b.product_id = p.id and b.unit_price_kobo < v_now and b.min_qty > 1), '[]'::jsonb),
      'options', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'min', g.min_select, 'max', g.max_select,
          'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'price_delta_kobo', o.price_delta_kobo, 'available', o.is_available) order by o.sort_order, o.name), '[]'::jsonb)
                        from public.product_options o where o.group_id = g.id)) order by g.sort_order) from public.product_option_groups g where g.product_id = p.id), '[]'::jsonb)),
    'shop', app_private.shop_cards(array[p.vendor_id], v_here) -> 0,
    'area', (select jsonb_build_object('id', a.id, 'name', a.name) from public.areas a where a.id = p_area and a.is_active),
    'door', app_private.door_ok(p.vendor_id, v_now),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'rating', t.rating, 'comment', t.comment, 'created_at', t.created_at, 'area', t.area) order by t.created_at desc) from (
        select r.id, r.rating, r.comment, r.created_at, (select a.name from public.areas a where a.id = o.area_id) as area
          from public.reviews r join public.orders o on o.id = r.order_id
         where r.status = 'published' and r.order_id in (select i.order_id from public.order_items i where i.product_id = p.id) order by (r.comment is null), r.created_at desc limit 6) t), '[]'::jsonb),
    'more', app_private.card_list(v_more, v_here));
end $$;

-- One shop: who they are, when they open and what they sell (sections in the shop's own order, at most 300 items; search inside the shop finds the rest).
create function public.get_shop(p_slug text, p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' set plan_cache_mode to force_generic_plan as $$
declare v public.vendors%rowtype; v_here app_private.shop_here[];
begin
  select * into v from public.vendors where slug = p_slug and status = 'approved';
  if not found then return null; end if;
  v_here := app_private.shops_here(p_area, array[v.id]);
  return jsonb_build_object(
    'shop', (app_private.shop_cards(array[v.id], v_here) -> 0) || jsonb_build_object('address', v.pickup_location_text, 'since', v.created_at,
        'max_delivery_km', v.max_delivery_km, 'door', app_private.door_ok(v.id, 0),
        'orders_done', (select count(*) from public.orders o where o.vendor_id = v.id and o.status in ('COMPLETED', 'PARTIALLY_REFUNDED')),
        'categories', (select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name) order by c.sort_order), '[]'::jsonb) from public.vendor_categories vc join public.categories c on c.id = vc.category_id where vc.vendor_id = v.id)),
    'area', (select jsonb_build_object('id', a.id, 'name', a.name) from public.areas a where a.id = p_area and a.is_active),
    'hours', (select coalesce(jsonb_agg(jsonb_build_object('weekday', h.weekday, 'opens', to_char(h.opens, 'HH24:MI'), 'closes', to_char(h.closes, 'HH24:MI')) order by h.weekday, h.opens), '[]'::jsonb)
                from public.store_hours h where h.vendor_id = v.id),
    'products', app_private.card_list(array(select x.id from public.products x where x.vendor_id = v.id and x.status = 'active' order by x.section nulls last, x.sort_order, x.sold_count desc, x.name limit 300), v_here));
end $$;

-- Cards for a short list of ids the phone remembers (recently looked at).
create function public.product_cards(p_ids uuid[], p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  if p_ids is null or cardinality(p_ids) > 24 then return '[]'::jsonb; end if;
  return app_private.card_list(array(select x.id from unnest(p_ids) with ordinality x(id, i) join public.products p on p.id = x.id and p.status = 'active' order by x.i), p_area);
end $$;

-- As you type.
create function public.search_suggest(p_q text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_typed app_private.typed_words := app_private.understand(p_q); v_items jsonb;
begin
  if v_typed.words is null then return jsonb_build_object('products', '[]'::jsonb, 'shops', '[]'::jsonb, 'categories', '[]'::jsonb); end if;
  select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'price_kobo', app_private.unit_price(p, 1), 'shop', t.shop, 'photo', extract(epoch from p.photo_at)::bigint) order by t.i) into v_items
    from (select q.id, q.name, v.name as shop, row_number() over (order by starts_with(q.search_text, v_typed.words[1]) desc, q.words @@ v_typed.named desc, q.standing desc, q.id) as i
            from public.products q join public.vendors v on v.id = q.vendor_id and v.status = 'approved'
           where q.status = 'active' and q.is_available and (q.stock_quantity is null or q.stock_quantity > 0) and q.words @@ v_typed.look order by i limit 6) t
         join public.products p on p.id = t.id;
  return jsonb_build_object('products', coalesce(v_items, '[]'::jsonb),
    'shops', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name)) from (select v.slug, v.name from public.vendors v where v.status = 'approved'
        and v.plain_name ~ v_typed.patterns[1] and (select bool_and(v.plain_name ~ r) from unnest(v_typed.patterns) r) order by v.rating_count desc, v.name limit 3) t), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name)) from (select c.slug, c.name from public.categories c where c.is_active
        and (select bool_and(app_private.plain(c.name || ' ' || c.slug) ~ r) from unnest(v_typed.patterns) r) order by c.sort_order limit 3) t), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------- for the signed-in customer
create function public.wishlist_list(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer();
begin
  return app_private.card_list(array(select w.product_id from public.wishlist_items w join public.products p on p.id = w.product_id and p.status = 'active'
                                      where w.user_id = v_actor order by w.created_at desc limit 500), p_area);
end $$;

-- Things this customer bought before and can buy again now, latest first.
create function public.buy_again(p_area uuid default null, p_limit integer default 12) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer();
begin
  -- the last sixty orders are enough to know what somebody likes
  return app_private.card_list(array(select t.product_id from (
      select i.product_id, max(o.created_at) as at from (select x.id, x.created_at from public.orders x where x.customer_id = v_actor and x.status in ('COMPLETED', 'PARTIALLY_REFUNDED') order by x.created_at desc limit 60) o
        join public.order_items i on i.order_id = o.id join public.products q on q.id = i.product_id and q.status = 'active' and q.is_available
        join public.vendors v on v.id = q.vendor_id and v.status = 'approved'
       group by i.product_id order by max(o.created_at) desc limit least(greatest(coalesce(p_limit, 12), 1), 24)) t order by t.at desc), p_area);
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
grant execute on function public.wishlist_list(uuid), public.buy_again(uuid, integer),
  public.product_upsert(uuid, uuid, text, text, bigint, text, boolean, integer, jsonb, uuid, text, text), public.product_photo_set(uuid, integer, bytea), public.product_photo_remove(uuid, integer) to authenticated;
-- written by the server only, after a search
