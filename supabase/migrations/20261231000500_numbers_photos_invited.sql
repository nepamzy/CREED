-- Phone numbers: a customer gets no shop's number, and a shop gets a customer's only when it is about to bring the order.
-- A review can carry a photo. A shop shows who invited it.

-- a customer never gets the shop's number: only the rider who is on the way
do $patch$
declare d text; old text := $t$return jsonb_build_object('shop', v_shop, 'rider', v_rider);$t$; new text := $t$return jsonb_build_object('rider', v_rider);$t$;
begin
  select pg_get_functiondef('public.delivery_contacts'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: delivery_contacts'; end if;
  execute replace(d, old, new);
end $patch$;

-- a shop gets the customer's number only when it brings the order itself and is about to set off
do $patch$
declare d text; old text := $t$v_cipher := case when v_phone then d.receiver_phone_cipher end;$t$; new text := $t$v_cipher := case when v_phone and (not v_shop or o.status = 'PICKUP_AWAITING_HANDOVER') then d.receiver_phone_cipher end;$t$;
begin
  select pg_get_functiondef('public.order_destination'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: order_destination'; end if;
  execute replace(d, old, new);
end $patch$;

create table app_private.review_photos (
  review_id uuid primary key references public.reviews (id) on delete cascade,
  jpeg bytea not null check (octet_length(jpeg) between 500 and 250000 and substr(jpeg, 1, 2) = '\xffd8'::bytea),
  at timestamptz not null default now()
);
alter table app_private.review_photos enable row level security;

create function public.add_review_photo(p_order uuid, p_jpeg bytea) returns void language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_id uuid;
begin
  select r.id into v_id from public.reviews r where r.order_id = p_order and r.customer_id = v_actor and r.created_at > now() - interval '1 hour';
  if v_id is null then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into app_private.review_photos (review_id, jpeg) values (v_id, p_jpeg) on conflict (review_id) do nothing;
end $$;
revoke all on function public.add_review_photo(uuid, bytea) from public;
grant execute on function public.add_review_photo(uuid, bytea) to authenticated;

-- asked by the server only; a hidden review has no photo
create function public.review_photo(p_review uuid) returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  return (select jsonb_build_object('v', floor(extract(epoch from p.at))::bigint, 'jpeg', encode(p.jpeg, 'base64'))
            from app_private.review_photos p join public.reviews r on r.id = p.review_id join public.vendors v on v.id = r.vendor_id
           where p.review_id = p_review and r.status = 'published' and v.status = 'approved');
end $$;
revoke all on function public.review_photo(uuid) from public;
grant execute on function public.review_photo(uuid) to service_role;

do $patch$
declare d text; old text := $t$'created_at', x.created_at$t$; new text := $t$'created_at', x.created_at, 'photo', exists (select 1 from app_private.review_photos p where p.review_id = x.id)$t$;
begin
  select pg_get_functiondef('public.get_vendor_reviews'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: get_vendor_reviews'; end if;
  execute replace(d, old, new);
end $patch$;

-- Who invited a shop, for the shop itself and the team.
create function public.shop_invited_by(p_vendor uuid) returns text language plpgsql stable security definer set search_path to '' as $$
begin
  if (select auth.uid()) is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not (app_private.is_vendor_member(p_vendor) or app_private.has_any_role(array['platform_admin', 'support_agent']::public.app_role[])) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return (select public.shop_code_owner(c.code)
            from public.vendor_applications a join public.shops_brought b on b.applicant_id = a.applicant_id join public.shop_codes c on c.user_id = b.referrer_id
           where a.vendor_id = p_vendor order by a.created_at desc limit 1);
end $$;
revoke all on function public.shop_invited_by(uuid) from public;
grant execute on function public.shop_invited_by(uuid) to authenticated;
