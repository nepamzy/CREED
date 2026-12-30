-- A code somebody gives to shops. A shop that opens with it shows on that person's page, so they can see whom they brought.

create table public.shop_codes (
  user_id uuid primary key references auth.users (id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
  created_at timestamptz not null default now()
);
alter table public.shop_codes enable row level security;

create table public.shops_brought (
  applicant_id uuid primary key references auth.users (id) on delete cascade,
  referrer_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  check (applicant_id <> referrer_id)
);
create index shops_brought_referrer_idx on public.shops_brought (referrer_id, at desc);
alter table public.shops_brought enable row level security;

-- Capitals and figures only, so "Ada's Kitchen" and ADASKITCHEN are the same code.
create function app_private.code_of(p_text text) returns text language sql immutable set search_path to '' as $$
  select regexp_replace(upper(coalesce(p_text, '')), '[^A-Z0-9]', '', 'g')
$$;
revoke all on function app_private.code_of(text) from public;

create function public.choose_shop_code(p_code text) returns text language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer(); v_code text := app_private.code_of(p_code);
begin
  -- no phone number passed off as a code, and nobody calls itself Creed
  if char_length(v_code) not between 3 and 20 or v_code ~ '[0-9]{7}' or v_code like '%CREED%' then raise exception 'shop_code_not_usable' using errcode = '22023'; end if;
  if exists (select 1 from public.shops_brought b where b.referrer_id = v_actor) then raise exception 'shop_code_in_use' using errcode = '22023'; end if;
  begin
    insert into public.shop_codes (user_id, code) values (v_actor, v_code) on conflict (user_id) do update set code = excluded.code;
  exception when unique_violation then raise exception 'shop_code_taken' using errcode = '23505';
  end;
  perform app_private.audit_write(v_actor, 'shop_code.chosen', 'user', v_actor::text, jsonb_build_object('code', v_code));
  return v_code;
end $$;
revoke all on function public.choose_shop_code(text) from public;
grant execute on function public.choose_shop_code(text) to authenticated;

create function public.my_shop_code() returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_customer();
begin
  return jsonb_build_object(
    'code', (select c.code from public.shop_codes c where c.user_id = v_actor),
    -- only the shop's name and how far it is: nothing about the person behind it
    'shops', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.business_name, 'A shop'), 'status', coalesce(a.status, 'pending'), 'at', b.at) order by b.at desc)
                        from public.shops_brought b
                        left join lateral (select x.business_name, x.status from public.vendor_applications x where x.applicant_id = b.applicant_id order by x.created_at desc limit 1) a on true
                       where b.referrer_id = v_actor), '[]'::jsonb));
end $$;
revoke all on function public.my_shop_code() from public;
grant execute on function public.my_shop_code() to authenticated;

-- The two below are asked by the server only.
create function public.shop_code_known(p_code text) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.shop_codes c where c.code = app_private.code_of(p_code))
$$;
revoke all on function public.shop_code_known(text) from public;
grant execute on function public.shop_code_known(text) to service_role;

create function public.shop_brought_by(p_applicant uuid, p_code text) returns void language plpgsql security definer set search_path to '' as $$
begin
  insert into public.shops_brought (applicant_id, referrer_id)
    select p_applicant, c.user_id from public.shop_codes c where c.code = app_private.code_of(p_code) and c.user_id <> p_applicant
    on conflict (applicant_id) do nothing;
end $$;
revoke all on function public.shop_brought_by(uuid, text) from public;
grant execute on function public.shop_brought_by(uuid, text) to service_role;
