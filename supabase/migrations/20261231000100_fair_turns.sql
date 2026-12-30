-- Every shop gets its turn. In the lists nobody searched or sorted: one or two items of a shop, then the next shop's. The shops the team picked
-- come first, then shops in their first week, then all the others in an order that changes every three hours.

create table public.featured_shops (
  vendor_id uuid primary key references public.vendors (id) on delete cascade,
  added_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
-- no policies: written and read through the functions below only
alter table public.featured_shops enable row level security;
revoke all on public.featured_shops from anon, authenticated;

-- The place of every shop in the queue at a moment: smaller comes first.
create function app_private.shop_turns(p_shops uuid[], p_at timestamptz default now()) returns table (id uuid, turn bigint)
language sql stable security definer set search_path to '' as $$
  select x.id, row_number() over (order by
           case when f.vendor_id is not null then 0
                when coalesce((select max(a.decided_at) from public.vendor_applications a where a.vendor_id = x.id and a.status = 'approved'), v.created_at) > p_at - interval '7 days' then 1
                else 2 end,
           md5(x.id::text || floor(extract(epoch from p_at) / 10800)::text), x.id)
    from unnest(p_shops) x(id) join public.vendors v on v.id = x.id left join public.featured_shops f on f.vendor_id = x.id
$$;
revoke all on function app_private.shop_turns(uuid[], timestamptz) from public;

-- The items of a list in turns. Same answer as find_products, which hands its untyped, unsorted lists of many shops to this.
create function app_private.fair_products(p_here app_private.shop_here[], p_category uuid, p_deals boolean, p_open_only boolean, p_min bigint, p_max bigint,
    p_condition text, p_ads boolean, p_skip uuid[], p_limit integer, p_offset integer) returns table (id uuid, ord bigint, boost uuid)
language plpgsql stable security definer set search_path to '' as $$
declare v_from bigint := greatest(coalesce(p_offset, 0), 0); v_need bigint := v_from + p_limit; v_sellers uuid[];
begin
  if p_category is not null then v_sellers := array(select vc.vendor_id from public.vendor_categories vc where vc.category_id = p_category); end if;
  return query
  with here as (
    select s.id, coalesce(s.metres, 0) > s.reach as far, (s.food and not s.open_now) as asleep
      from unnest(p_here) s where not coalesce(p_open_only, false) or s.open_now
  ), turns as (
    select t.id, t.turn from app_private.shop_turns(array(select h.id from here h)) t
  ), shops as materialized (
    -- no more shops than items asked for can be on the pages up to here
    select h.id, h.far, h.asleep, t.turn from here h join turns t on t.id = h.id
     where exists (select 1 from public.products p where p.vendor_id = h.id and p.status = 'active'
                      and (p_category is null or p.category_id = p_category or (p.category_id is null and h.id = any (v_sellers)))
                      and (not coalesce(p_deals, false) or (p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at)))
     order by h.far, h.asleep, t.turn limit v_need
  ), items as materialized (
    select x.id, s.far, s.asleep, s.turn, x.gone, x.nth
      from shops s cross join lateral (
        select p.id, o.gone, row_number() over (order by o.gone, p.standing + case when d.deal then 2.5 else 0 end
                 + case when p.created_at > now() - interval '14 days' then 1.5 else 0 end desc, p.id) as nth
          from public.products p,
               lateral (select p.deal_price_kobo is not null and now() >= p.deal_starts_at and now() < p.deal_ends_at as deal) d,
               lateral (select not (p.is_available and (p.stock_quantity is null or p.stock_quantity > 0)) as gone) o
         where p.vendor_id = s.id and p.status = 'active'
           and (p_category is null or p.category_id = p_category or (p.category_id is null and s.id = any (v_sellers)))
           and (not coalesce(p_deals, false) or d.deal)
           and (p_condition is null or p.condition = p_condition)
           and (p_min is null or case when d.deal then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end >= p_min)
           and (p_max is null or case when d.deal then least(p.price_kobo, p.deal_price_kobo) else p.price_kobo end <= p_max)
           and (p_skip is null or p.id <> all (p_skip))
         order by nth limit v_need) x
  ), ads as (
    select t.id, t.boost, row_number() over (order by t.r) as place from (
      select distinct on (i.turn) i.id, b.id as boost, random() as r from items i
        join public.boosts b on b.product_id = i.id and b.status = 'active' and now() between b.starts_at and b.ends_at
       where coalesce(p_ads, false) and v_from = 0 and not i.gone and not i.far order by i.turn, random()) t
     order by t.r limit 2
  ), lined as (
    -- two of a shop make one round
    select i.id, row_number() over (order by i.gone, i.far, i.asleep, (i.nth - 1) / 2, i.turn, i.nth) + (select count(*) from ads) as place
      from items i where not exists (select 1 from ads a where a.id = i.id)
  )
  select q.id, q.place, q.boost from (select a.id, a.place, a.boost from ads a union all select l.id, l.place, null::uuid from lined l) q
   where q.place > v_from and q.place <= v_need order by q.place;
end $$;
revoke all on function app_private.fair_products(app_private.shop_here[], uuid, boolean, boolean, bigint, bigint, text, boolean, uuid[], integer, integer) from public;

-- The shops for the team's page.
create function public.admin_featured_shops() returns uuid[]
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_platform_admin();
  return array(select f.vendor_id from public.featured_shops f order by f.created_at);
end $$;

create function public.admin_feature_shop(p_vendor uuid, p_on boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin();
begin
  if coalesce(p_on, false) then
    if not exists (select 1 from public.vendors v where v.id = p_vendor and v.status = 'approved') then
      raise exception 'vendor is not active' using errcode = '22023';
    end if;
    -- one change at a time, so that two taps cannot pass the limit
    perform pg_advisory_xact_lock(hashtext('featured_shops'));
    if not exists (select 1 from public.featured_shops f where f.vendor_id = p_vendor) and (select count(*) from public.featured_shops) >= 6 then
      raise exception 'featured_full' using errcode = '22023';
    end if;
    insert into public.featured_shops (vendor_id, added_by) values (p_vendor, v_actor) on conflict (vendor_id) do nothing;
  else
    delete from public.featured_shops where vendor_id = p_vendor;
  end if;
  perform app_private.audit_write(v_actor, case when p_on then 'vendor.featured' else 'vendor.unfeatured' end, 'vendor', p_vendor::text, '{}'::jsonb);
end $$;
revoke all on function public.admin_featured_shops(), public.admin_feature_shop(uuid, boolean) from public;
grant execute on function public.admin_featured_shops(), public.admin_feature_shop(uuid, boolean) to authenticated;

create or replace function app_private.find_products(p_typed app_private.typed_words, p_close boolean, p_here app_private.shop_here[], p_category uuid, p_deals boolean, p_open_only boolean,
    p_min bigint, p_max bigint, p_condition text, p_sort text, p_ads boolean, p_skip uuid[], p_limit integer, p_offset integer) returns table (id uuid, ord bigint, boost uuid)
language plpgsql stable security definer set search_path to '' as $$
declare v_typed boolean := p_typed.words is not null; v_close boolean := coalesce(p_close, false); v_deals boolean := coalesce(p_deals, false); v_ads boolean := coalesce(p_ads, false) and coalesce(p_offset, 0) <= 0;
        v_from bigint := greatest(coalesce(p_offset, 0), 0); v_need bigint := v_from + p_limit; v_ids uuid[]; v_shops uuid[]; v_lift double precision[]; v_near uuid[]; v_near_lift double precision[];
        v_sort text := case when p_sort in ('price_asc', 'price_desc', 'newest', 'popular') or (p_sort = 'nearest' and p_here[1].metres is not null) then p_sort else 'recommended' end;
begin
  -- nobody typed or asked for an order, and there is more than one shop: every shop gets its turn
  if not v_typed and v_sort = 'recommended' and cardinality(p_here) > 1 then
    return query select * from app_private.fair_products(p_here, p_category, v_deals, p_open_only, p_min, p_max, p_condition, coalesce(p_ads, false), p_skip, p_limit, p_offset);
    return;
  end if;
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

create or replace function app_private.find_shops(p_typed app_private.typed_words, p_here app_private.shop_here[], p_category uuid, p_open_only boolean, p_sort text, p_limit integer, p_offset integer) returns uuid[]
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
             case when v_typed then (select count(*) from unnest(p_typed.patterns) r where v.plain_name ~ r) else 0 end as named, t.turn,
             -- in turns, a shop with nothing to sell yet waits behind the others
             case when t.turn is not null then not exists (select 1 from public.products p where p.vendor_id = v.id and p.status = 'active') end as bare
        from unnest(p_here) s join public.vendors v on v.id = s.id left join public.areas a on a.id = v.area_id
             left join app_private.shop_turns(case when not v_typed and coalesce(p_sort, 'recommended') not in ('nearest', 'name')
                                                  then array(select h.id from unnest(p_here) h) else '{}'::uuid[] end) t on t.id = v.id
       where (not coalesce(p_open_only, false) or s.open_now)
         and (p_category is null or exists (select 1 from public.vendor_categories vc where vc.vendor_id = v.id and vc.category_id = p_category))
         and (not v_typed or v.id = any (v_sellers)
              or (select bool_and(t.t ~ r) from (select v.plain_name || ' | ' || app_private.plain(concat_ws(' ', v.description, a.name, app_private.vendor_cat_text(v.id))) as t offset 0) t, unnest(p_typed.patterns) r))) x
     order by x.far, x.bare, x.turn, case when p_sort = 'nearest' then x.metres end, case when p_sort = 'name' then x.low end, x.open_now desc, x.named desc, x.rating desc nulls last, x.metres nulls last, x.low, x.id
     limit p_limit offset greatest(coalesce(p_offset, 0), 0));
end $$;

create or replace function public.home_feed(p_area uuid default null) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_here app_private.shop_here[] := app_private.shops_here(p_area); v_nothing_typed app_private.typed_words; v_deals uuid[]; v_popular uuid[]; v_fresh uuid[]; v_ads jsonb;
begin
  select array_agg(f.id order by f.ord) into v_deals from app_private.find_products(v_nothing_typed, false, v_here, null, true, false, null, null, null, 'recommended', false, null, 40, 0) f;
  v_deals := app_private.many_shops(v_deals, 2, 10);
  select array_agg(f.id order by f.ord), coalesce(jsonb_object_agg(f.id, f.boost) filter (where f.boost is not null), '{}'::jsonb) into v_popular, v_ads
    from app_private.find_products(v_nothing_typed, false, v_here, null, false, false, null, null, null, 'recommended', app_private.setting_on('boost_enabled'), v_deals, 60, 0) f;
  v_popular := app_private.many_shops(v_popular, 2, 12);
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
