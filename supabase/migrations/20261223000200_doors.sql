-- The doors of Creed: who comes in, from which phone, and what a person has to show.
--
-- A password alone is not much: people use the same one everywhere, and lists of stolen ones are sold. So Creed remembers the phones and computers an
-- account was opened on. A phone it knows comes in with the password. A phone it does not know may be asked for a code from the account's own email.

-- ---------------------------------------------------------------- phones and computers that signed in before
create table app_private.known_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device text not null check (char_length(device) = 64),
  name text not null check (char_length(name) between 1 and 60),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (user_id, device)
);
comment on table app_private.known_devices is 'Phones and computers an account signed in on. device is the fingerprint of a random cookie; the cookie itself is only on the phone.';
create index known_devices_device_idx on app_private.known_devices (device);
alter table app_private.known_devices enable row level security;

create table app_private.sign_in_codes (
  user_id uuid not null references auth.users(id) on delete cascade,
  device text not null check (char_length(device) = 64),
  code_hash text not null check (char_length(code_hash) = 64),
  tries smallint not null default 0,
  sent_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  primary key (user_id, device)
);
comment on table app_private.sign_in_codes is 'Codes sent by email to somebody who signs in on a phone Creed does not know. Only a keyed fingerprint of the code is kept.';
alter table app_private.sign_in_codes enable row level security;

-- True when it is a new one. An account has at most twenty; the one that was away longest is forgotten first.
create function app_private.device_add(p_user uuid, p_device text, p_name text) returns boolean
language plpgsql security definer set search_path to '' as $$
declare v_name text := coalesce(nullif(left(btrim(coalesce(p_name, '')), 60), ''), 'A phone or computer');
begin
  if p_device is null then return true; end if;
  update app_private.known_devices d set last_at = now(), name = v_name where d.user_id = p_user and d.device = p_device;
  if found then return false; end if;
  insert into app_private.known_devices (user_id, device, name) values (p_user, p_device, v_name) on conflict do nothing;
  delete from app_private.known_devices d where d.user_id = p_user
     and d.device in (select x.device from app_private.known_devices x where x.user_id = p_user order by x.last_at desc, x.device offset 20);
  return true;
end $$;

create function app_private.name_mark(p_email text) returns text
language sql immutable set search_path to '' as $$ select encode(sha256(convert_to(lower(btrim(p_email)), 'UTF8')), 'hex') $$;

-- ---------------------------------------------------------------- signing in
-- Asked before every try. A phone that signed in before has a counter of its own, so nobody who guesses can lock the owner out of it.
create function public.door_knock(p_email text, p_place text, p_device text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare v_mark text := app_private.name_mark(p_email); v_user uuid; v_known boolean; v_go boolean;
begin
  select u.id into v_user from auth.users u where u.email = lower(btrim(p_email)) and u.is_sso_user = false;
  v_known := v_user is not null and exists (select 1 from app_private.known_devices d where d.user_id = v_user and d.device = p_device);
  if v_known then
    v_go := public.rate_limit_hit('door:own:' || v_user::text || ':' || left(p_device, 16), 900, 10);
  else
    v_go := public.rate_limit_hit('door:name:' || v_mark, 900, 5) and public.rate_limit_hit('door:day:' || v_mark, 86400, 20)
        and public.rate_limit_hit('door:place:' || p_place, 900, 300);
  end if;
  return jsonb_build_object('go', v_go, 'user', v_user, 'known', v_known,
                            'careful', not v_known and (app_private.place_blocked(p_place) or app_private.guard_on('alarm')));
end $$;

create function public.door_wrong(p_email text, p_user uuid, p_place text, p_device text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.signal('wrong_password', p_place, p_device, p_user, left(app_private.name_mark(p_email), 16));
  perform app_private.guard_weigh(p_place, p_user);
end $$;

-- The password was right. What now: 'go' (a phone we know, or the authenticator comes next), 'new' (in, on a phone we did not know), 'code' (send the
-- code p_code), 'code_wait' (one was sent a moment ago), 'code_many', 'code_wrong', 'code_over', or 'locked'.
-- p_mail: Creed can send email at all. p_typed: the fingerprint of what the person typed. p_code: the fingerprint of a fresh code.
create function public.door_right(p_user uuid, p_place text, p_device text, p_name text, p_mail boolean, p_typed text, p_code text) returns text
language plpgsql security definer set search_path to '' as $$
declare v_mark text; c app_private.sign_in_codes%rowtype; v_known boolean;
begin
  if app_private.account_locked(p_user) then return 'locked'; end if;
  v_known := exists (select 1 from app_private.known_devices d where d.user_id = p_user and d.device = p_device);
  if not v_known and p_mail
     -- somebody with an authenticator shows its code next, which is stronger than an email
     and not exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified')
     and not exists (select 1 from public.role_assignments r where r.user_id = p_user and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent'))
     and ( -- shops and riders hold goods and money
          exists (select 1 from public.role_assignments r where r.user_id = p_user and r.status = 'active' and r.role in ('vendor_owner', 'vendor_staff', 'rider'))
          or app_private.place_blocked(p_place) or app_private.guard_on('alarm')
          or (select count(*) from app_private.guard_signals s where s.account = p_user and s.kind = 'wrong_password' and s.at > now() - interval '24 hours'
                and s.device is distinct from p_device) >= 3) then
    select * into c from app_private.sign_in_codes x where x.user_id = p_user and x.device = p_device for update;
    if p_typed is null then
      if c.sent_at > now() - interval '1 minute' then return 'code_wait'; end if;
      if not (public.rate_limit_hit('door:code:' || p_user::text, 3600, 5) and public.rate_limit_hit('door:code-day:' || p_user::text, 86400, 12)) then return 'code_many'; end if;
      insert into app_private.sign_in_codes as x (user_id, device, code_hash) values (p_user, p_device, p_code)
        on conflict (user_id, device) do update set code_hash = excluded.code_hash, tries = 0, sent_at = now(), expires_at = now() + interval '10 minutes';
      return 'code';
    end if;
    if c.user_id is null or c.expires_at < now() or c.tries >= 5 then return 'code_over'; end if;
    if c.code_hash <> p_typed then
      update app_private.sign_in_codes x set tries = x.tries + 1 where x.user_id = p_user and x.device = p_device;
      perform app_private.signal('wrong_code', p_place, p_device, p_user);
      perform app_private.guard_weigh(p_place, null);
      return 'code_wrong';
    end if;
    delete from app_private.sign_in_codes x where x.user_id = p_user;
  end if;
  -- signing in with the right password is no try at guessing it
  select app_private.name_mark(u.email) into v_mark from auth.users u where u.id = p_user;
  perform public.rate_limit_undo(k) from unnest(case when v_known then array['door:own:' || p_user::text || ':' || left(p_device, 16)]
                                                      else array['door:name:' || v_mark, 'door:day:' || v_mark, 'door:place:' || p_place] end) k;
  perform app_private.signal('signed_in', p_place, p_device, p_user);
  if v_known then perform app_private.device_add(p_user, p_device, p_name); return 'go'; end if;
  if exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified') or exists (select 1 from public.role_assignments r where r.user_id = p_user
       and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent')) then return 'go'; end if;
  perform app_private.device_add(p_user, p_device, p_name);
  return 'new';
end $$;

-- The phone has proved more than a password: the authenticator, the code of a new account, or a new password. True when we did not know it.
create function public.door_remember(p_user uuid, p_device text, p_name text) returns boolean
language plpgsql security definer set search_path to '' as $$
declare v_new boolean := app_private.device_add(p_user, p_device, p_name); v_roles text; v_name text;
begin
  if not v_new then return false; end if;
  select string_agg(case r.role when 'platform_admin' then 'administrator' when 'finance_admin' then 'finance' else 'support' end, ', ' order by r.role) into v_roles
    from public.role_assignments r where r.user_id = p_user and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent');
  if v_roles is null then return true; end if;
  select coalesce(p.display_name, 'Somebody') into v_name from public.profiles p where p.id = p_user;
  -- the only administrator there is hears about it by the email that everybody gets
  perform app_private.guard_report('team_new_phone', case when exists (select 1 from public.role_assignments r where r.role = 'platform_admin' and r.status = 'active' and r.user_id <> p_user) then 'warning' else 'note' end,
    p_user::text, 'Your team signed in on a new phone or computer', format('%s (%s) used %s, with the password and the authenticator code. If it was not them, lock the account now.', coalesce(v_name, 'Somebody'), v_roles, coalesce(nullif(p_name, ''), 'a device we do not know')),
    null, '/admin/users/' || p_user::text);
  return true;
end $$;

-- A wrong code from an authenticator app, typed by somebody who knew the password.
create function public.door_wrong_authenticator(p_user uuid, p_place text, p_device text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_n int; v_staff boolean;
begin
  perform app_private.signal('wrong_authenticator', p_place, p_device, p_user);
  select count(*) into v_n from app_private.guard_signals s where s.account = p_user and s.kind = 'wrong_authenticator' and s.at > now() - interval '24 hours';
  if v_n < 5 then return; end if;
  v_staff := exists (select 1 from public.role_assignments r where r.user_id = p_user and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent'));
  perform app_private.notify(p_user, 'safety', 'Somebody may know your password', 'The password was right, but the code from the authenticator app was wrong several times. If that was not you, choose a new password now.',
                             '/account/security', 'authenticator:' || to_char(now(), 'YYYYMMDD'), true);
  perform app_private.guard_report('wrong_authenticator', case when v_staff then 'danger' else 'warning' end, p_user::text,
    case when v_staff then 'Somebody may know the password of a team account' else 'Somebody may know a person''s password' end,
    format('The password was right, but the code from the authenticator app was wrong %s times within a day.', v_n), 'They did not get in. The person has been told to choose a new password.', '/admin/users/' || p_user::text);
end $$;

-- ---------------------------------------------------------------- opening an account
-- Null: nobody has this address. waiting: opened, but the address was never confirmed; join says which sign-up that was. closed: the owner has stopped new accounts.
-- p_place: from where somebody wants to open an account. Null when it is only a question about one that is there.
create function public.door_account(p_email text, p_place text default null) returns jsonb
language plpgsql security definer set search_path to '' as $$
begin
  if p_place is not null and app_private.guard_on('accounts') then return jsonb_build_object('closed', true); end if;
  -- many false accounts came from this address. A few an hour are still let through, because thousands of phones can share one address.
  if exists (select 1 from app_private.guard_blocks b where b.place = p_place and b.accounts and b.until > now() and b.lifted_at is null)
     and not public.rate_limit_hit('door:accounts:' || p_place, 3600, 20) then return jsonb_build_object('closed', true, 'crowded', true); end if;
  return (select jsonb_build_object('id', u.id, 'waiting', u.email_confirmed_at is null and u.banned_until is null, 'join', u.raw_app_meta_data ->> 'join')
            from auth.users u where u.email = lower(btrim(p_email)) and u.is_sso_user = false);
end $$;

-- Whose account the link in a confirmation email belongs to. Looking does not use the link up.
create function public.door_link(p_token text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('id', u.id, 'email', u.email, 'join', u.raw_app_meta_data ->> 'join')
    from auth.one_time_tokens t join auth.users u on u.id = t.user_id
   where t.token_hash = p_token and t.token_type = 'confirmation_token' and u.email_confirmed_at is null and u.banned_until is null
     and u.confirmation_sent_at > now() - interval '1 hour' limit 1
$$;

-- Somebody typed a wrong code from a confirmation email.
create function public.door_wrong_code(p_place text, p_device text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.signal('wrong_code', p_place, p_device);
  perform app_private.guard_weigh(p_place, null);
end $$;

-- Somebody opens an account with an address that another sign-up left unconfirmed. Whatever that one had tied to the account is taken off: it may have been a stranger.
create function public.door_take_over(p_user uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from auth.users u where u.id = p_user and u.email_confirmed_at is not null) then raise exception 'forbidden' using errcode = '42501'; end if;
  delete from public.vendor_riders where rider_user_id = p_user;
  delete from public.rider_profiles where user_id = p_user;
  delete from public.role_assignments where user_id = p_user and role = 'rider';
  delete from app_private.known_devices where user_id = p_user;
end $$;

-- ---------------------------------------------------------------- a forgotten password
alter table public.password_reset_codes add column link_hash text check (char_length(link_hash) = 64), add column link_until timestamptz;
create unique index password_reset_codes_link_idx on public.password_reset_codes (link_hash) where link_hash is not null;

create function public.password_reset_issue(p_user uuid, p_hash text, p_link text) returns void
language sql security definer set search_path to '' as $$
  insert into public.password_reset_codes (user_id, code_hash, attempts, expires_at, link_hash, link_until, created_at)
  values (p_user, p_hash, 0, now() + interval '15 minutes', p_link, now() + interval '60 minutes', now())
  on conflict (user_id) do update set code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at, link_hash = excluded.link_hash, link_until = excluded.link_until, created_at = now()
$$;

-- 'ok', 'invalid', 'locked' (five wrong tries: ask for a new code), or 'link_only' (somebody is guessing codes, so only the link in the email works).
create function public.password_reset_check(p_user uuid, p_hash text, p_place text) returns text
language plpgsql security definer set search_path to '' as $$
declare r public.password_reset_codes%rowtype;
begin
  if app_private.place_blocked(p_place)
     or (select count(*) from app_private.guard_signals s where s.account = p_user and s.kind = 'wrong_code' and s.at > now() - interval '24 hours') >= 10
     or (select count(*) from (select 1 from app_private.guard_signals s where s.kind = 'wrong_code' and s.at > now() - interval '1 hour' limit 300) x) >= 300 then return 'link_only'; end if;
  select * into r from public.password_reset_codes where user_id = p_user for update;
  if not found or r.expires_at < now() then return 'invalid'; end if;
  if r.attempts >= 5 then return 'locked'; end if;
  if r.code_hash = p_hash then
    delete from public.password_reset_codes where user_id = p_user;
    return 'ok';
  end if;
  update public.password_reset_codes set attempts = attempts + 1 where user_id = p_user;
  perform app_private.signal('wrong_code', p_place, null, p_user);
  perform app_private.guard_weigh(p_place, null);
  return 'invalid';
end $$;

-- Whose password the link in the email changes, for the page that asks for the new one. Looking does not use it up.
create function public.password_reset_look(p_link text) returns text
language sql stable security definer set search_path to '' as $$
  select u.email from public.password_reset_codes c join auth.users u on u.id = c.user_id where c.link_hash = p_link and c.link_until > now()
$$;

-- The link in the email. It works once.
create function public.password_reset_link(p_link text) returns uuid
language sql security definer set search_path to '' as $$
  delete from public.password_reset_codes where link_hash = p_link and link_until > now() returning user_id
$$;

-- After a new password only the phone in the hand is known; whoever was in before starts again.
create function public.door_new_password(p_user uuid, p_device text, p_name text) returns void
language plpgsql security definer set search_path to '' as $$
begin
  delete from app_private.known_devices where user_id = p_user;
  delete from app_private.sign_in_codes where user_id = p_user;
  delete from auth.sessions where user_id = p_user;
  perform app_private.audit_write(p_user, 'auth.password_reset_done', 'security', null, '{}'::jsonb);
  if p_device is not null and not exists (select 1 from auth.mfa_factors f where f.user_id = p_user and f.status = 'verified') then
    perform app_private.device_add(p_user, p_device, p_name);
  end if;
end $$;

-- ---------------------------------------------------------------- my phones and computers
create function public.my_devices(p_device text) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', d.name, 'first_at', d.first_at, 'last_at', d.last_at, 'this', d.device = p_device) order by d.device = p_device desc, d.last_at desc)
                     from app_private.known_devices d where d.user_id = v_me), '[]'::jsonb);
end $$;

-- Signs every other phone and computer out and forgets it.
create function public.sign_out_others(p_device text) returns integer
language plpgsql security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid()); v_n int;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  delete from app_private.known_devices where user_id = v_me and device is distinct from p_device;
  delete from auth.sessions s where s.user_id = v_me and s.id is distinct from nullif((select auth.jwt()) ->> 'session_id', '')::uuid;
  get diagnostics v_n = row_count;
  perform app_private.audit_write(v_me, 'auth.others_signed_out', 'security', null, jsonb_build_object('sessions', v_n));
  return v_n;
end $$;

-- ---------------------------------------------------------------- Creed's own team
-- When the code of the authenticator app was typed last in this session.
create function app_private.code_typed_at() returns timestamptz
language plpgsql stable set search_path to '' as $$
declare v jsonb := (select auth.jwt()) -> 'amr'; v_at double precision;
begin
  if jsonb_typeof(v) is distinct from 'array' then return null; end if;
  select max((m ->> 'timestamp')::double precision) into v_at from jsonb_array_elements(v) m where m ->> 'method' = 'totp' and jsonb_typeof(m -> 'timestamp') = 'number';
  return to_timestamp(v_at);
end $$;

-- Before money, roles and settings the code has to be fresh: a phone left open on a table is not enough.
create function app_private.require_fresh_code() returns void
language plpgsql stable set search_path to '' as $$
begin
  if coalesce(app_private.code_typed_at(), '-infinity'::timestamptz) < now() - interval '30 minutes' then raise exception 'code_again' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- the account money is paid into
-- A thief who gets into a shop first changes the account number. So a changed account is only paid after a waiting time, and everybody concerned hears about it.
alter table public.vendor_bank_accounts add column ready_at timestamptz;
alter table public.rider_bank_accounts add column ready_at timestamptz;
comment on column public.vendor_bank_accounts.ready_at is 'A changed account is paid into from this moment. Null: the first account, paid at once.';
comment on column public.rider_bank_accounts.ready_at is 'A changed account is paid into from this moment. Null: the first account, paid at once.';

-- Something about an account that makes a new bank account suspicious. Null: nothing.
create function app_private.lately_new(p_user uuid) returns text
language plpgsql stable security definer set search_path to '' as $$
begin
  if exists (select 1 from public.audit_events a where a.actor_id = p_user and a.action = 'auth.password_reset_done' and a.occurred_at > now() - interval '3 days') then
    return 'The password was changed shortly before.';
  elsif exists (select 1 from app_private.known_devices d where d.user_id = p_user and d.first_at > now() - interval '3 days')
        and exists (select 1 from app_private.known_devices d where d.user_id = p_user and d.first_at <= now() - interval '3 days') then
    return 'A new phone signed in shortly before.';
  end if;
  return null;
end $$;

-- From when a bank account may be paid into. Null: at once, which is so for the first account of somebody who did nothing odd.
create function app_private.bank_ready_from(p_user uuid, p_change boolean) returns timestamptz
language plpgsql stable security definer set search_path to '' as $$
declare v_hours int := app_private.setting_int('bank_change_wait_hours', 48);
begin
  if v_hours <= 0 or not (p_change or app_private.lately_new(p_user) is not null) then return null; end if;
  return now() + make_interval(hours => v_hours);
end $$;

-- Tells the person, and the owner of Creed when something about it is odd: a new password or a new phone in the three days before.
create function app_private.bank_was_changed(p_user uuid, p_whose text, p_bank text, p_last4 text, p_ready timestamptz, p_link text, p_admin_link text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_odd text := app_private.lately_new(p_user);
begin
  perform app_private.notify(p_user, 'safety', 'Your bank account on Creed was changed',
    format('We pay into %s ending %s%s. Not you? Choose a new password now and write to us.', left(p_bank, 60), p_last4, case when p_ready is null then ' from now on' else ' from ' || app_private.clock(p_ready) end),
    p_link, 'bank:' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'), true);
  perform app_private.guard_report('bank_changed', case when v_odd is null then 'note' else 'warning' end, p_user::text, 'A bank account was changed',
    format('%s is paid into %s ending %s from now on.%s', coalesce(p_whose, 'Somebody'), p_bank, p_last4, coalesce(' ' || v_odd || ' Call them before you pay.', '')),
    case when p_ready is not null then 'Nothing can be paid into it before ' || app_private.clock(p_ready) || '. They have been told by email.' else 'They have been told by email.' end, p_admin_link);
end $$;

-- What stands between a shop or a rider and their money at the moment, for the page where the money is paid.
create function app_private.pay_brakes(p_vendor uuid, p_rider uuid, p_balance bigint, p_ready timestamptz) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('ready_at', case when p_ready > now() then p_ready end, 'held_kobo', app_private.money_held(p_vendor, p_rider, p_balance),
    'held_why', (select string_agg(h.reason, '. ' order by h.since) from app_private.money_holds h where h.lifted_at is null and (h.vendor_id = p_vendor or h.rider_id = p_rider)))
$$;

-- Asked before every payout, whoever makes it.
create function app_private.may_be_paid(p_vendor uuid, p_rider uuid, p_amount bigint, p_balance bigint) returns void
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_fresh_code();
  if app_private.guard_on('payouts') then raise exception 'payouts_stopped' using errcode = '22023'; end if;
  if p_amount > p_balance - coalesce(app_private.money_held(p_vendor, p_rider, p_balance), 0) then raise exception 'money_held' using errcode = '22023'; end if;
  if exists (select 1 from public.vendor_bank_accounts b where b.vendor_id = p_vendor and b.ready_at > now())
     or exists (select 1 from public.rider_bank_accounts b where b.rider_id = p_rider and b.ready_at > now()) then raise exception 'bank_too_new' using errcode = '22023'; end if;
end $$;

insert into public.platform_settings (key, value, note) values
  ('bank_change_wait_hours', '48', 'Hours before Creed pays into a bank account that a shop or a rider has just changed.'),
  ('staff_refund_day_kobo', '50000000', 'The most one person of the team can send back to customers in a day, in kobo. 50000000 is 500,000 naira.');

create index notifications_safety_idx on public.notifications (created_at) where kind = 'safety';

-- ---------------------------------------------------------------- somebody new in a shop's team says yes first
create table app_private.team_invites (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references public.vendors(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (vendor_id, user_id)
);
create index team_invites_user_idx on app_private.team_invites (user_id);
alter table app_private.team_invites enable row level security;

create function public.my_team_invites() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid());
begin
  if v_me is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (select i.id, v.name as shop, i.created_at as at
                     from app_private.team_invites i join public.vendors v on v.id = i.vendor_id where i.user_id = v_me and i.created_at > now() - interval '14 days' and v.status in ('approved', 'pending')
                    order by i.created_at desc limit 10) x), '[]'::jsonb);
end $$;

create function public.team_invite_answer(p_invite uuid, p_yes boolean) returns void
language plpgsql security definer set search_path to '' as $$
declare v_me uuid := (select auth.uid()); i app_private.team_invites%rowtype; v_shop text;
begin
  if v_me is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  delete from app_private.team_invites x where x.id = p_invite and x.user_id = v_me and x.created_at > now() - interval '14 days' returning * into i;
  if i.id is null then raise exception 'invite_gone' using errcode = 'P0002'; end if;
  select v.name into v_shop from public.vendors v where v.id = i.vendor_id and v.status in ('approved', 'pending');
  if v_shop is null then raise exception 'invite_gone' using errcode = 'P0002'; end if;
  if not coalesce(p_yes, false) then return; end if;
  if exists (select 1 from public.vendor_staff vs where vs.user_id = v_me) or app_private.has_role('rider') or app_private.has_privileged_role() then raise exception 'one_shop_only' using errcode = '22023'; end if;
  insert into public.vendor_staff (vendor_id, user_id, staff_role) values (i.vendor_id, v_me, 'staff');
  insert into public.role_assignments (user_id, role, granted_by) values (v_me, 'vendor_staff', i.invited_by) on conflict (user_id, role) where status = 'active' do nothing;
  delete from app_private.team_invites x where x.user_id = v_me;
  perform app_private.audit_write(v_me, 'vendor.staff_joined', 'vendor', i.vendor_id::text, jsonb_build_object('user_id', v_me, 'invited_by', i.invited_by));
  perform app_private.notify(v.owner_id, 'admin', 'Your team has one more person', 'They said yes and can now work in your shop.', '/vendor/profile', 'team:' || i.id::text) from public.vendors v where v.id = i.vendor_id and v.owner_id is not null;
end $$;

-- ---------------------------------------------------------------- the same person with two accounts
-- An account that used the phone number, or the phone itself, of another one.
create function app_private.other_selves(p_user uuid) returns setof uuid
language plpgsql stable security definer set search_path to '' as $$
begin
  return query
    select o.user_id from public.profile_details m join public.profile_details o on o.phone_hash = m.phone_hash and o.user_id <> m.user_id where m.user_id = p_user and m.phone_hash is not null
    union
    select o.user_id from app_private.known_devices m join app_private.known_devices o on o.device = m.device and o.user_id <> m.user_id where m.user_id = p_user;
end $$;

-- ---------------------------------------------------------------- who may call what
grant execute on function public.door_knock(text, text, text), public.door_wrong(text, uuid, text, text), public.door_right(uuid, text, text, text, boolean, text, text),
  public.door_remember(uuid, text, text), public.door_wrong_authenticator(uuid, text, text), public.door_account(text, text), public.door_link(text), public.door_wrong_code(text, text), public.door_take_over(uuid), public.password_reset_look(text),
  public.password_reset_issue(uuid, text, text), public.password_reset_check(uuid, text, text), public.password_reset_link(text), public.door_new_password(uuid, text, text) to service_role;
grant execute on function public.my_devices(text), public.sign_out_others(text), public.my_team_invites(), public.team_invite_answer(uuid, boolean) to authenticated;
