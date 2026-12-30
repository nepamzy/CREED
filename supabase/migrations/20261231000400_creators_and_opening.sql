-- The opening of ordering, and the offer for creators' shops: no Creed fee for three months and a month among the first shops,
-- both counted from the day their shop can take orders.

alter table public.vendor_invites add column deal boolean not null default false;

create table app_private.shop_deals (
  vendor_id uuid primary key references public.vendors (id) on delete cascade,
  free_from timestamptz,
  free_until timestamptz,
  top_until timestamptz,
  created_at timestamptz not null default now()
);
alter table app_private.shop_deals enable row level security;

create function app_private.ordering_is_open() returns boolean language plpgsql stable security definer set search_path to '' as $$
begin
  return coalesce((select s.value #>> '{}' from public.platform_settings s where s.key = 'ordering_open'), 'false') = 'true';
end $$;
revoke all on function app_private.ordering_is_open() from public;

create function app_private.deals_start() returns void language sql security definer set search_path to '' as $$
  update app_private.shop_deals set free_from = now(), free_until = now() + interval '3 months', top_until = now() + interval '1 month' where free_from is null
$$;
revoke all on function app_private.deals_start() from public;

create function app_private.deal_on_approval() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'approved' and new.vendor_id is not null
     and exists (select 1 from public.vendor_invites i where i.used_by = new.applicant_id and i.deal) then
    insert into app_private.shop_deals (vendor_id) values (new.vendor_id) on conflict (vendor_id) do nothing;
    if app_private.ordering_is_open() then perform app_private.deals_start(); end if;
  end if;
  return new;
end $$;
revoke all on function app_private.deal_on_approval() from public;
create trigger vendor_applications_deal after insert or update of status on public.vendor_applications for each row execute function app_private.deal_on_approval();

-- while the offer runs, what Creed would keep goes to the shop
create function app_private.deal_commission() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from app_private.shop_deals d where d.vendor_id = new.vendor_id and now() >= d.free_from and now() < d.free_until) then
    new.vendor_due_kobo := new.vendor_due_kobo + new.commission_kobo;
    new.commission_kobo := 0;
    new.commission_bps := 0;
  end if;
  return new;
end $$;
revoke all on function app_private.deal_commission() from public;
create trigger orders_deal_commission before insert on public.orders for each row execute function app_private.deal_commission();

-- When the team turns ordering on: the offers start, and everybody with an account hears it (once a day at the most).
create function app_private.ordering_opened() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_who uuid[];
begin
  if new.key = 'ordering_open' and new.value #>> '{}' = 'true' and old.value #>> '{}' is distinct from 'true' then
    perform app_private.deals_start();
    v_who := array(select u.id from auth.users u where u.email_confirmed_at is not null);
    perform app_private.notify_crowd(v_who, 'Shopping is open on Creed', array['You can order now from shops around Kaduna.'], '/products',
      'opened:' || to_char(now() at time zone 'Africa/Lagos', 'YYYYMMDD'));
  end if;
  return new;
end $$;
revoke all on function app_private.ordering_opened() from public;
create trigger platform_settings_opened after update of value on public.platform_settings for each row execute function app_private.ordering_opened();

-- A creator's link: like any invitation, and the shop that uses it gets the offer.
create function public.admin_create_creator_invite(p_label text) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_platform_admin(); v_label text := nullif(btrim(coalesce(p_label, '')), '');
begin
  perform app_private.require_fresh_code();
  if char_length(coalesce(v_label, '')) not between 2 and 60 then raise exception 'creator_name_needed' using errcode = '22023'; end if;
  insert into public.vendor_invites (token, label, created_by, deal) values (encode(extensions.gen_random_bytes(12), 'hex'), v_label, v_actor, true);
  perform app_private.audit_write(v_actor, 'vendor_invites.creator', 'vendor_invite', 'one', jsonb_build_object('label', v_label));
end $$;
revoke all on function public.admin_create_creator_invite(text) from public;
grant execute on function public.admin_create_creator_invite(text) to authenticated;

create function public.admin_creator_invites() returns uuid[] language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_platform_admin();
  return array(select i.id from public.vendor_invites i where i.deal);
end $$;
revoke all on function public.admin_creator_invites() from public;
grant execute on function public.admin_creator_invites() to authenticated;

-- Who has brought how many, most first.
create function public.admin_creator_ranking() returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_platform_admin();
  return coalesce((select jsonb_agg(to_jsonb(t) order by t.open desc, t.total desc, t.code) from (
    select c.code, coalesce(d.full_name, c.code) as name,
           count(b.applicant_id) as total,
           count(b.applicant_id) filter (where exists (select 1 from public.vendor_applications a where a.applicant_id = b.applicant_id and a.status = 'approved')) as open
      from public.shop_codes c left join public.profile_details d on d.user_id = c.user_id
      left join public.shops_brought b on b.referrer_id = c.user_id
     group by c.user_id, c.code, d.full_name
     order by open desc, total desc, c.code limit 200) t), '[]'::jsonb);
end $$;
revoke all on function public.admin_creator_ranking() from public;
grant execute on function public.admin_creator_ranking() to authenticated;

-- What a person who types a code is told: the shop of its owner, or their first name. Asked by the server only.
create function public.shop_code_owner(p_code text) returns text language plpgsql stable security definer set search_path to '' as $$
begin
  return (select coalesce((select v.name from public.vendor_staff s join public.vendors v on v.id = s.vendor_id where s.user_id = c.user_id and v.status = 'approved' limit 1),
                          (select split_part(btrim(d.full_name), ' ', 1) from public.profile_details d where d.user_id = c.user_id), c.code)
            from public.shop_codes c where c.code = app_private.code_of(p_code));
end $$;
revoke all on function public.shop_code_owner(text) from public;
grant execute on function public.shop_code_owner(text) to service_role;

-- A shop in its offer month stands with the shops the team picked.
create or replace function app_private.shop_turns(p_shops uuid[], p_at timestamptz default now()) returns table (id uuid, turn bigint)
language sql stable security definer set search_path to '' as $$
  select x.id, row_number() over (order by
           case when f.vendor_id is not null or o.top_until > p_at then 0
                when coalesce((select max(a.decided_at) from public.vendor_applications a where a.vendor_id = x.id and a.status = 'approved'), v.created_at) > p_at - interval '7 days' then 1
                else 2 end,
           md5(x.id::text || floor(extract(epoch from p_at) / 10800)::text), x.id)
    from unnest(p_shops) x(id) join public.vendors v on v.id = x.id left join public.featured_shops f on f.vendor_id = x.id left join app_private.shop_deals o on o.vendor_id = x.id
$$;
