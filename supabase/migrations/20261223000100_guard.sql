-- Creed's guard.
-- It lives inside the database: nobody can talk to it, trick it with words or walk around it through the app. It notes what looks wrong, decides by
-- fixed rules, stops what is clearly an attack, and tells the owner in plain words what happened and what it did about it. Everything it does can be
-- undone on the page "Security", and everything is written down.
--
-- MTN and Airtel put thousands of phones behind one internet address. So the guard never shuts the shop for an address: an address it blocks can still
-- look around and buy, and a phone that has signed in before is always let in. Only a stranger from there has to prove more.

-- A message about safety always goes by email as well, also to those who switched other emails off.
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('order', 'refund', 'return', 'case', 'review', 'admin', 'offer', 'safety'));

-- ---------------------------------------------------------------- what it keeps
create table app_private.guard_signals (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  place text check (char_length(place) between 8 and 64),
  device text check (char_length(device) between 8 and 64),
  account uuid,
  subject text check (char_length(subject) <= 120)
);
comment on table app_private.guard_signals is 'Small things that mean nothing alone: a wrong password, a wrong code. place is a keyed fingerprint of the internet address, never the address. Kept for eight days.';
create index guard_signals_kind_idx on app_private.guard_signals (kind, at);
create index guard_signals_place_idx on app_private.guard_signals (place, at) where place is not null;
create index guard_signals_account_idx on app_private.guard_signals (account, at) where account is not null;

create table app_private.guard_blocks (
  id uuid primary key default gen_random_uuid(),
  place text not null check (char_length(place) between 8 and 64),
  reason text not null check (char_length(reason) between 3 and 200),
  accounts boolean not null default false,
  since timestamptz not null default now(),
  until timestamptz not null,
  lifted_at timestamptz,
  lifted_by uuid references auth.users(id) on delete set null
);
comment on table app_private.guard_blocks is 'Internet addresses from which strangers have to prove more before they get in. accounts: many false accounts came from there, so only a few new ones an hour are let through.';
create index guard_blocks_place_idx on app_private.guard_blocks (place, until desc);

create table app_private.guard_modes (
  what text primary key check (what in ('alarm', 'accounts', 'payouts', 'refunds')),
  reason text not null check (char_length(reason) between 3 and 300),
  since timestamptz not null default now(),
  until timestamptz,
  set_by uuid references auth.users(id) on delete set null
);
comment on table app_private.guard_modes is 'What is switched on for the whole of Creed: "alarm" by the guard itself, the other three are emergency stops of the owner.';

create table app_private.guard_incidents (
  id bigint generated always as identity primary key,
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  level text not null check (level in ('note', 'warning', 'danger')),
  subject text not null check (char_length(subject) between 1 and 120),
  title text not null check (char_length(title) between 3 and 80),
  story text not null check (char_length(story) between 3 and 600),
  did text check (char_length(did) <= 400),
  link text,
  times integer not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'handled')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  note text check (char_length(note) <= 300)
);
comment on table app_private.guard_incidents is 'What the owner should know. One open line for each kind and subject; when it happens again the line counts up.';
create unique index guard_incidents_open_idx on app_private.guard_incidents (kind, subject) where status = 'open';
create index guard_incidents_last_idx on app_private.guard_incidents (last_at desc);

create table app_private.money_holds (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid references public.vendors(id) on delete cascade,
  rider_id uuid references auth.users(id) on delete cascade,
  order_id uuid references public.orders(id) on delete cascade,
  amount_kobo bigint check (amount_kobo > 0),
  reason text not null check (char_length(reason) between 3 and 300),
  since timestamptz not null default now(),
  held_by uuid references auth.users(id) on delete set null,
  lifted_at timestamptz,
  lifted_by uuid references auth.users(id) on delete set null,
  check (num_nonnulls(vendor_id, rider_id) = 1)
);
comment on table app_private.money_holds is 'Money of a shop or a rider that must not be paid out yet. amount_kobo null: all of it.';
create index money_holds_vendor_idx on app_private.money_holds (vendor_id) where lifted_at is null;
create index money_holds_rider_idx on app_private.money_holds (rider_id) where lifted_at is null;
create unique index money_holds_order_idx on app_private.money_holds (order_id, coalesce(vendor_id, rider_id)) where lifted_at is null and order_id is not null;

create table app_private.guard_checks (
  name text primary key check (name ~ '^[a-z_]{3,40}$'),
  sort smallint not null,
  ok boolean not null,
  said text not null check (char_length(said) between 3 and 400),
  at timestamptz not null default now()
);
comment on table app_private.guard_checks is 'The last answers of the guard''s own check of Creed, one line for each question.';

-- what the last visit of the guard was, and the fingerprint of the rules it guards
create table app_private.guard_state (
  only_one boolean primary key default true check (only_one),
  watched_at timestamptz not null default now(),
  rules text,
  rules_version text
);
insert into app_private.guard_state default values;

alter table app_private.guard_signals enable row level security;
alter table app_private.guard_blocks enable row level security;
alter table app_private.guard_modes enable row level security;
alter table app_private.guard_incidents enable row level security;
alter table app_private.money_holds enable row level security;
alter table app_private.guard_checks enable row level security;
alter table app_private.guard_state enable row level security;

-- ---------------------------------------------------------------- its hands
create function app_private.clock(p_at timestamptz) returns text
language sql stable set search_path to '' as $$
  select case when (p_at at time zone 'Africa/Lagos')::date = (now() at time zone 'Africa/Lagos')::date then to_char(p_at at time zone 'Africa/Lagos', 'HH24:MI')
              else to_char(p_at at time zone 'Africa/Lagos', 'FMDD Mon, HH24:MI') end
$$;

create function app_private.guard_on(p_what text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app_private.guard_modes m where m.what = p_what and (m.until is null or m.until > now()))
$$;

create function app_private.place_blocked(p_place text) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from app_private.guard_blocks b where b.place = p_place and b.until > now() and b.lifted_at is null)
$$;

create function app_private.signal(p_kind text, p_place text default null, p_device text default null, p_account uuid default null, p_subject text default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  -- an address that sends thousands of tries is known after the first few hundred: more lines would only fill the table
  if p_place is not null and (select count(*) from (select 1 from app_private.guard_signals s where s.place = p_place and s.at > now() - interval '1 hour' limit 400) x) >= 400 then return; end if;
  insert into app_private.guard_signals (kind, place, device, account, subject) values (p_kind, p_place, p_device, p_account, left(p_subject, 120));
end $$;

-- Writes down what happened and tells the owner. The guard never stands in the way of the business: when its own words cannot be written, the order,
-- the payment or the sign-in goes on, and the failure is on the list of messages that could not be written.
create function app_private.guard_report(p_kind text, p_level text, p_subject text, p_title text, p_story text, p_did text default null, p_link text default null, p_quiet interval default null) returns bigint
language plpgsql security definer set search_path to '' as $$
declare v_id bigint; v_was text; v_rank constant text[] := array['note', 'warning', 'danger'];
begin
  -- the owner has dealt with exactly this a short while ago
  if p_quiet is not null and exists (select 1 from app_private.guard_incidents i where i.kind = p_kind and i.subject = left(p_subject, 120) and i.status = 'handled' and i.handled_at > now() - p_quiet) then return null; end if;
  select i.id, i.level into v_id, v_was from app_private.guard_incidents i where i.kind = p_kind and i.subject = left(p_subject, 120) and i.status = 'open' for update;
  if v_id is null then
    insert into app_private.guard_incidents (kind, level, subject, title, story, did, link)
      values (p_kind, p_level, left(p_subject, 120), left(p_title, 80), left(p_story, 600), left(p_did, 400), p_link)
      on conflict do nothing returning id into v_id;
    if v_id is null then return null; end if; -- somebody else wrote it down in the same moment
  else
    update app_private.guard_incidents i set times = i.times + 1, last_at = now(), title = left(p_title, 80), story = left(p_story, 600), did = coalesce(left(p_did, 400), i.did),
           link = coalesce(p_link, i.link), level = case when array_position(v_rank, p_level) > array_position(v_rank, i.level) then p_level else i.level end where i.id = v_id;
  end if;
  -- told once, and once more when it gets worse; never more than a dozen messages an hour, however busy the attacker is. A danger has a dozen of its
  -- own, so that nobody can hide it behind a lot of noise
  if p_level <> 'note' and (v_was is null or array_position(v_rank, p_level) > array_position(v_rank, v_was)) and public.rate_limit_hit('guard:told:' || p_level, 3600, 12) then
    perform app_private.notify_roles(array['platform_admin']::public.app_role[], left(p_title, 80), left(p_story || coalesce(' ' || p_did, ''), 200), '/admin/security', 'guard:' || v_id || ':' || p_level);
  end if;
  return v_id;
exception when others then
  insert into public.notification_errors (event_key, error) values (left('guard:' || p_kind, 120), left(sqlerrm, 300));
  return null;
end $$;

-- An hour the first time, four hours the second, then a whole day.
create function app_private.block_place(p_place text, p_why text, p_accounts boolean default false) returns timestamptz
language plpgsql security definer set search_path to '' as $$
declare v_until timestamptz; v_before int;
begin
  perform pg_advisory_xact_lock(hashtextextended('guard-place:' || p_place, 0));
  select b.until into v_until from app_private.guard_blocks b where b.place = p_place and b.lifted_at is null and b.until > now() and (b.accounts or not p_accounts) order by b.until desc limit 1;
  if v_until is not null then return v_until; end if;
  select count(*) into v_before from app_private.guard_blocks b where b.place = p_place and b.since > now() - interval '7 days' and b.lifted_at is null;
  v_until := now() + (array['1 hour', '4 hours', '24 hours'])[least(v_before, 2) + 1]::interval;
  insert into app_private.guard_blocks (place, reason, accounts, until) values (p_place, p_why, p_accounts, v_until);
  perform app_private.audit_write(null, 'guard.place_blocked', 'security', left(p_place, 16), jsonb_build_object('why', p_why, 'until', v_until));
  return v_until;
end $$;

create function app_private.hold_money(p_vendor uuid, p_rider uuid, p_order uuid, p_amount bigint, p_why text, p_by uuid default null, p_again boolean default false) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if p_amount is not null and p_amount <= 0 then return; end if;
  -- what a person has set free stays free, unless something new happened
  if p_order is not null and not p_again and exists (select 1 from app_private.money_holds h where h.order_id = p_order and (h.vendor_id = p_vendor or h.rider_id = p_rider) and h.lifted_by is not null) then return; end if;
  insert into app_private.money_holds (vendor_id, rider_id, order_id, amount_kobo, reason, held_by) values (p_vendor, p_rider, p_order, p_amount, left(p_why, 300), p_by) on conflict do nothing;
  perform app_private.audit_write(p_by, 'guard.money_held', case when p_vendor is null then 'rider' else 'vendor' end, coalesce(p_vendor, p_rider)::text,
                                  jsonb_build_object('order', p_order, 'amount_kobo', p_amount, 'why', p_why));
end $$;

-- What of a balance is held back at the moment. Null: nothing is.
create function app_private.money_held(p_vendor uuid, p_rider uuid, p_balance bigint) returns bigint
language sql stable security definer set search_path to '' as $$
  select case when count(*) = 0 then null when bool_or(h.amount_kobo is null) then greatest(p_balance, 0) else least(sum(h.amount_kobo)::bigint, greatest(p_balance, 0)) end
    from app_private.money_holds h where h.lifted_at is null and (h.vendor_id = p_vendor or h.rider_id = p_rider)
$$;

-- ---------------------------------------------------------------- its rules for the doors, asked after every wrong answer
create function app_private.guard_weigh(p_place text, p_account uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_since timestamptz; v_names int; v_wrong int; v_right int; v_codes int; v_until timestamptz; v_staff boolean;
begin
  -- one address tries many names, or many codes. Next to a crowd that also signs in all the time, a few slips mean nothing.
  if p_place is not null and not app_private.place_blocked(p_place) then
    v_since := greatest(now() - interval '1 hour', coalesce((select max(b.lifted_at) from app_private.guard_blocks b where b.place = p_place), '-infinity'));
    select count(distinct s.subject) filter (where s.kind = 'wrong_password'), count(*) filter (where s.kind = 'wrong_password'), count(*) filter (where s.kind = 'signed_in'), count(*) filter (where s.kind = 'wrong_code')
      into v_names, v_wrong, v_right, v_codes from app_private.guard_signals s where s.place = p_place and s.at > v_since;
    if v_names >= 15 and v_wrong > 3 * v_right then
      v_until := app_private.block_place(p_place, 'Tried passwords on many accounts');
      perform app_private.guard_report('password_spray', 'warning', p_place, 'Somebody is trying passwords on many accounts',
        format('One internet address tried %s passwords on %s different accounts within an hour. None of that opens an account by itself.', v_wrong, v_names),
        format('Until %s nobody gets in from there with a password alone: the person also needs a code from the account''s own email. Phones that signed in before are not affected.', app_private.clock(v_until)));
    elsif v_codes >= 15 then
      v_until := app_private.block_place(p_place, 'Guessed codes');
      perform app_private.guard_report('code_guessing', 'warning', p_place, 'Somebody is guessing codes',
        format('One internet address typed %s wrong codes within an hour.', v_codes), format('Until %s a forgotten password can only be replaced from there with the link in the email, not with a code.', app_private.clock(v_until)));
    end if;
  end if;

  -- many tries at one account
  if p_account is not null then
    select count(*) into v_wrong from app_private.guard_signals s where s.account = p_account and s.kind = 'wrong_password' and s.at > now() - interval '24 hours';
    v_staff := exists (select 1 from public.role_assignments r where r.user_id = p_account and r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent'));
    if v_wrong >= (case when v_staff then 6 else 12 end) then
      perform app_private.notify(p_account, 'safety', 'Somebody is guessing your password', 'They did not get in. If your password is short, or you use it on other sites too, choose a new one now.',
                                 '/account/security', 'guess:' || to_char(now(), 'YYYYMMDD'), true);
      perform app_private.guard_report('account_guessing', case when v_staff then 'warning' else 'note' end, p_account::text,
        case when v_staff then 'Somebody is trying to get into a team account' else 'Somebody is guessing one person''s password' end,
        format('%s wrong passwords for this account within a day.', v_wrong), 'New phones need a code from the account''s email. The person has been told.', '/admin/users/' || p_account::text);
    end if;
  end if;

  -- the whole of Creed at once, from many addresses
  select count(*) filter (where s.kind = 'wrong_password'), count(*) filter (where s.kind = 'signed_in') into v_wrong, v_right
    from (select x.kind from app_private.guard_signals x where x.kind in ('wrong_password', 'signed_in') and x.at > now() - interval '10 minutes' limit 5000) s;
  if v_wrong >= 150 and v_wrong > 5 * v_right then
    insert into app_private.guard_modes as m (what, reason, until) values ('alarm', 'Very many wrong passwords from many addresses', now() + interval '30 minutes')
      on conflict (what) do update set until = excluded.until, since = case when m.until < now() then now() else m.since end;
    perform app_private.guard_report('attack', 'danger', 'creed', 'Creed is under attack',
      format('%s wrong passwords within ten minutes, from many addresses.', v_wrong),
      'For now every new phone or computer needs a code from the account''s own email. Shopping goes on as usual. This ends by itself half an hour after the attack.');
  end if;
end $$;

-- ---------------------------------------------------------------- things it hears about the moment they happen
create function app_private.guard_hears_flag() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.reason = 'amount_mismatch' then
    perform app_private.guard_report('wrong_amount', 'danger', coalesce(new.order_id::text, new.id::text), 'A payment does not match its order',
      format('Paystack reported %s, and the order costs %s. The order was not marked as paid.', app_private.naira(coalesce((new.details ->> 'received_kobo')::bigint, 0)), app_private.naira(coalesce((new.details ->> 'expected_kobo')::bigint, 0))),
      'Nothing was sent out. Look at the payment before you decide.', '/admin/payments');
  elsif new.reason in ('unknown_reference', 'refund_outcome_conflict') then
    perform app_private.guard_report('odd_payment', 'warning', new.reason, case new.reason when 'unknown_reference' then 'A payment for an order that is not there' else 'Two different answers about one refund' end,
      'Paystack reported something that does not fit our books. It is on the list of payments to look at.', null, '/admin/payments');
  end if;
  return null;
end $$;
create trigger reconciliation_flags_guard after insert on public.reconciliation_flags for each row execute function app_private.guard_hears_flag();

create function app_private.guard_hears_role() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_name text; v_by text;
begin
  if new.role not in ('platform_admin', 'finance_admin', 'support_agent') or new.status <> 'active' then return null; end if;
  select coalesce(p.display_name, 'Somebody') into v_name from public.profiles p where p.id = new.user_id;
  select coalesce(p.display_name, 'an administrator') into v_by from public.profiles p where p.id = new.granted_by;
  perform app_private.guard_report('new_team_member', 'warning', new.user_id::text || ':' || new.role::text, 'Somebody joined Creed''s team',
    format('%s can now work as %s. %s If you do not know about this, take the role away and lock the account.', coalesce(v_name, 'Somebody'), case new.role when 'platform_admin' then 'an administrator' when 'finance_admin' then 'finance' else 'support' end,
           case when new.granted_by is null then 'This was done directly in the database.' else 'This was done by ' || coalesce(v_by, 'an administrator') || '.' end),
    null, '/admin/roles');
  return null;
end $$;
create trigger role_assignments_guard after insert on public.role_assignments for each row execute function app_private.guard_hears_role();

create function app_private.guard_hears_setting() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.key in ('vendor_commission_bps', 'payment_split_enabled', 'rider_share_bps', 'pay_on_delivery_max_kobo', 'bank_change_wait_hours', 'staff_refund_day_kobo', 'referral_give_kobo', 'referral_get_kobo', 'birthday_gift_kobo')
     and new.value is distinct from old.value and new.updated_by is not null then
    perform app_private.guard_report('money_setting', 'note', new.key, 'A setting about money was changed', format('%s went from %s to %s.', replace(new.key, '_', ' '), old.value #>> '{}', new.value #>> '{}'), null, '/admin/settings');
  end if;
  return null;
end $$;
create trigger platform_settings_guard after update on public.platform_settings for each row execute function app_private.guard_hears_setting();

-- ---------------------------------------------------------------- a customer's bank asks for the money back
create table app_private.payment_disputes (
  provider_id text primary key check (char_length(provider_id) between 1 and 60),
  reference text not null check (char_length(reference) between 1 and 100),
  amount_kobo bigint not null check (amount_kobo >= 0),
  status text not null check (char_length(status) <= 60),
  resolution text check (char_length(resolution) <= 60),
  answer_by timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table app_private.payment_disputes is 'Chargebacks reported by Paystack. The money of the order is held back until it is settled.';
alter table app_private.payment_disputes enable row level security;

create function public.payment_dispute(p_id text, p_reference text, p_amount bigint, p_status text, p_resolution text, p_answer_by timestamptz) returns text
language plpgsql security definer set search_path to '' as $$
declare o record; v_link text := '/admin/payments'; v_numbers text := ''; v_won boolean := p_resolution = 'declined'; v_over boolean := p_resolution is not null;
begin
  insert into app_private.payment_disputes as d (provider_id, reference, amount_kobo, status, resolution, answer_by)
    values (left(p_id, 60), left(p_reference, 100), greatest(coalesce(p_amount, 0), 0), left(coalesce(p_status, 'open'), 60), left(p_resolution, 60), p_answer_by)
    on conflict (provider_id) do update set status = excluded.status, resolution = coalesce(excluded.resolution, d.resolution), answer_by = coalesce(excluded.answer_by, d.answer_by), updated_at = now();
  for o in select distinct x.id, x.order_number, x.vendor_id, x.vendor_due_kobo from public.payment_transactions t join public.orders x on x.id = t.order_id where t.reference = p_reference
           union select x.id, x.order_number, x.vendor_id, x.vendor_due_kobo from public.payment_groups g join public.payment_group_orders go on go.group_id = g.id join public.orders x on x.id = go.order_id where g.reference = p_reference
  loop
    v_link := '/admin/orders/' || o.id::text;
    v_numbers := v_numbers || case when v_numbers = '' then '' else ', ' end || o.order_number;
    if not v_over then
      perform app_private.hold_money(o.vendor_id, null, o.id, nullif(coalesce(o.vendor_due_kobo, 0), 0), 'The customer''s bank asks for the money of order ' || o.order_number || ' back', null, true);
    elsif v_won then
      update app_private.money_holds set lifted_at = now() where order_id = o.id and vendor_id = o.vendor_id and lifted_at is null and reason like 'The customer''s bank asks%';
    end if;
  end loop;
  if v_numbers = '' then v_numbers := 'that we do not know'; end if;
  if not v_over then
    perform app_private.guard_report('dispute', 'danger', p_id, 'A bank asks for a customer''s money back',
      format('%s for order %s. Paystack wants an answer%s. Open Paystack, go to Disputes, and send what the order page shows: the signature, the time and the place of the delivery.',
             app_private.naira(greatest(coalesce(p_amount, 0), 0)), v_numbers, case when p_answer_by is null then ' within 16 hours, or it gives the money back by itself' else ' before ' || app_private.clock(p_answer_by) end),
      'The shop''s money for this order is held back.', v_link);
  else
    perform app_private.guard_report('dispute', 'warning', p_id, case when v_won then 'You won the dispute about a payment' else 'A customer got their money back from the bank' end,
      case when v_won then format('The money for order %s stays with Creed. The shop can be paid.', v_numbers) else format('Paystack took %s for order %s from your balance.', app_private.naira(greatest(coalesce(p_amount, 0), 0)), v_numbers) end,
      case when v_won then 'The shop''s money is free again.' else 'The shop''s money for this order stays held until you decide who carries the loss.' end, v_link);
  end if;
  return case when v_over then 'closed' else 'open' end;
end $$;

-- Somebody sent a message that pretends to come from Paystack. One can be a mistake; ten in an hour are not.
create function public.payment_forged(p_place text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_n int;
begin
  perform app_private.signal('forged_payment', p_place);
  select count(*) into v_n from app_private.guard_signals s where s.kind = 'forged_payment' and s.at > now() - interval '1 hour';
  if v_n >= 10 then
    perform app_private.guard_report('forged_payments', 'warning', 'paystack', 'Somebody sends false payment messages',
      format('%s messages within an hour said they come from Paystack, but the signature is wrong. If you have just changed your Paystack key, put the new one into Vercel.', v_n), 'All of them were thrown away. No order was marked as paid.');
  end if;
end $$;

grant execute on function public.payment_dispute(text, text, bigint, text, text, timestamptz), public.payment_forged(text) to service_role;
