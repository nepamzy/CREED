-- The guard on its rounds. Every five minutes it looks at what is new and follows fixed rules; at night it checks Creed itself. What it is sure of it
-- stops at once (a hold on money, a lock); what only looks odd it tells the owner. The owner can undo all of it on the page "Security".

create index known_devices_first_idx on app_private.known_devices (first_at);
create index payment_groups_created_idx on public.payment_groups (created_at);

-- ---------------------------------------------------------------- what the rules lean on
create function app_private.buys_from_own_shop(p_vendor uuid, p_customer uuid) returns boolean
language plpgsql stable security definer set search_path to '' as $$
begin
  return exists (select 1 from public.vendor_staff vs where vs.vendor_id = p_vendor and (vs.user_id = p_customer or vs.user_id in (select app_private.other_selves(p_customer))));
end $$;

-- Who carries an order, or carried it. (orders.assigned_rider_id is something else: the rider a shop has picked out of its own.)
create function app_private.rider_of(p_order uuid) returns uuid
language plpgsql stable security definer set search_path to '' as $$
begin
  return (select a.rider_id from public.delivery_assignments a where a.order_id = p_order and a.status <> 'released' order by a.assignment_no desc limit 1);
end $$;

create function app_private.lock_account(p_user uuid, p_why text, p_until timestamptz default null) returns void
language plpgsql security definer set search_path to '' as $$
begin
  insert into app_private.account_locks (user_id, reason, until) values (p_user, left(p_why, 300), p_until) on conflict (user_id) do nothing;
  if not found then return; end if;
  delete from auth.sessions where user_id = p_user;
  perform app_private.audit_write(null, 'guard.account_locked', 'user', p_user::text, jsonb_build_object('why', p_why, 'until', p_until));
end $$;

create function app_private.name_of(p_user uuid) returns text
language sql stable security definer set search_path to '' as $$ select coalesce(nullif(btrim(p.display_name), ''), 'Somebody without a name') from public.profiles p where p.id = p_user $$;

-- ---------------------------------------------------------------- rule: a shop that buys from itself, a rider who delivers to themself
-- People do this to turn Creed's gifts into money, to turn a stolen card into money, or to get good reviews. A single order without Creed's money is
-- only noted: that is how an owner tries out a shop.
create function app_private.guard_rule_same_person(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare o record; s record; v_times int; v_sum bigint;
begin
  for o in select x.id, x.order_number, x.vendor_id, x.vendor_name, x.customer_id, x.vendor_due_kobo, app_private.rider_of(x.id) as rider, x.delivery_by, x.rider_pay_kobo, x.creed_discount_kobo + x.credit_kobo as gift, x.creed_delivery_kobo
             from public.orders x where x.created_at > p_from - interval '3 days' and x.updated_at > p_from - interval '10 minutes' and x.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED')
  loop
    if app_private.buys_from_own_shop(o.vendor_id, o.customer_id) then
      select count(*), coalesce(sum(y.total_kobo), 0) into v_times, v_sum from public.orders y where y.vendor_id = o.vendor_id and y.created_at > now() - interval '7 days'
         and y.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED') and app_private.buys_from_own_shop(y.vendor_id, y.customer_id);
      if o.gift > 0 then
        perform app_private.hold_money(o.vendor_id, null, o.id, o.vendor_due_kobo, 'Order ' || o.order_number || ' came from the shop''s own phone and was partly paid by Creed');
        perform app_private.guard_report('own_shop_gift', 'warning', o.id::text, 'A shop bought from itself with Creed''s money',
          format('Order %s at %s came from a phone the shop itself uses, and %s of it was a gift, a code or credit from Creed.', o.order_number, o.vendor_name, app_private.naira(o.gift)),
          'The shop''s money for this order is held back.', '/admin/orders/' || o.id::text, interval '30 days');
      elsif v_times >= 4 or v_sum >= 10000000 then
        for s in select y.id, y.order_number, y.vendor_due_kobo from public.orders y where y.vendor_id = o.vendor_id and y.created_at > now() - interval '7 days'
                    and y.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED') and app_private.buys_from_own_shop(y.vendor_id, y.customer_id) loop
          perform app_private.hold_money(o.vendor_id, null, s.id, s.vendor_due_kobo, 'Order ' || s.order_number || ' came from the shop''s own phone');
        end loop;
        perform app_private.guard_report('own_shop', 'warning', o.vendor_id::text, 'A shop buys a lot from itself',
          format('%s orders at %s worth %s came from phones the shop itself uses, all within a week. People do this with stolen cards, or for good reviews.', v_times, o.vendor_name, app_private.naira(v_sum)),
          'The shop''s money for these orders is held back.', '/admin/vendors/' || o.vendor_id::text, interval '7 days');
      else
        perform app_private.guard_report('own_shop', 'note', o.vendor_id::text, 'A shop bought from itself',
          format('Order %s at %s came from a phone the shop itself uses. That is fine for a test.', o.order_number, o.vendor_name), null, '/admin/orders/' || o.id::text, interval '7 days');
      end if;
    end if;
    if o.delivery_by = 'creed' and o.rider in (select app_private.other_selves(o.customer_id)) then
      if o.creed_delivery_kobo > 0 then perform app_private.hold_money(null, o.rider, o.id, o.rider_pay_kobo, 'Order ' || o.order_number || ' went to the rider''s own phone'); end if;
      perform app_private.guard_report('own_delivery', case when o.creed_delivery_kobo > 0 then 'warning' else 'note' end, o.rider::text, 'A rider delivered to themself',
        format('Order %s went to a customer who uses the same phone as the rider.', o.order_number), case when o.creed_delivery_kobo > 0 then 'The rider''s pay for this trip is held back, because Creed paid for it.' end,
        '/admin/orders/' || o.id::text, interval '7 days');
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: one person with many accounts
create function app_private.guard_rule_gifts(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  for r in select f.referrer_id, count(*) as n from public.referrals f
            where f.created_at > now() - interval '7 days' and f.referrer_id in (select g.referrer_id from public.referrals g where g.created_at > p_from - interval '10 minutes')
              and f.referred_id in (select app_private.other_selves(f.referrer_id)) group by f.referrer_id having count(*) >= 3
  loop
    perform app_private.guard_report('own_friends', 'warning', r.referrer_id::text, 'Somebody invites themselves',
      format('%s of the friends that %s invited this week use the same phone or the same number.', r.n, app_private.name_of(r.referrer_id)), 'No gift and no credit is given for these accounts.', '/admin/users/' || r.referrer_id::text, interval '7 days');
  end loop;
  for r in select d.device, count(*) as n, (array_agg(d.user_id order by d.first_at desc))[1] as one from app_private.known_devices d
            where d.first_at > now() - interval '7 days' and d.device in (select x.device from app_private.known_devices x where x.first_at > p_from - interval '10 minutes')
            group by d.device having count(*) >= 6
  loop
    perform app_private.guard_report('many_accounts', case when r.n >= 12 then 'warning' else 'note' end, left(r.device, 16), 'Many accounts on one phone',
      format('%s accounts signed in on the same phone or computer within a week. The page of each account lists the others.', r.n), 'They get no gifts for new customers.', '/admin/users/' || r.one::text, interval '7 days');
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: parcels that "never came", shops that many people complain about
create function app_private.guard_rule_complaints(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record; v_all int;
begin
  if not exists (select 1 from public.support_cases c where c.created_at > p_from - interval '10 minutes') then return; end if;
  for r in select c.reporter_id, count(distinct c.order_id) as n from public.support_cases c
            where c.case_type = 'not_received' and c.opened_by_staff is null and c.created_at > now() - interval '60 days'
              and c.reporter_id in (select x.reporter_id from public.support_cases x where x.case_type = 'not_received' and x.created_at > p_from - interval '10 minutes')
            group by c.reporter_id having count(distinct c.order_id) >= 3
  loop
    select count(*) into v_all from public.orders o where o.customer_id = r.reporter_id and o.created_at > now() - interval '60 days' and o.status not in ('PENDING_PAYMENT', 'CANCELLED');
    if r.n * 3 >= v_all then
      perform app_private.guard_report('never_came', 'warning', r.reporter_id::text, 'A customer often says that nothing came',
        format('%s says so about %s of %s orders in sixty days. Look at the signature, the time and the place of each delivery before you send money back.', app_private.name_of(r.reporter_id), r.n, v_all), null, '/admin/users/' || r.reporter_id::text, interval '14 days');
    end if;
  end loop;
  for r in select x.rider, count(distinct x.reporter_id) as n
             from (select app_private.rider_of(c.order_id) as rider, c.reporter_id from public.support_cases c where c.case_type = 'not_received' and c.created_at > now() - interval '14 days') x
            where x.rider is not null group by x.rider having count(distinct x.reporter_id) >= 3
  loop
    perform app_private.guard_report('lost_parcels', 'warning', r.rider::text, 'Parcels of one rider did not arrive',
      format('%s customers say within two weeks that a parcel from %s never came.', r.n, app_private.name_of(r.rider)), null, '/admin/riders/' || r.rider::text, interval '14 days');
  end loop;
  for r in select o.vendor_id, max(o.vendor_name) as shop, count(distinct c.reporter_id) as n from public.support_cases c join public.orders o on o.id = c.order_id
            where c.case_type in ('wrong_item', 'missing_item', 'damaged', 'quality') and c.created_at > now() - interval '14 days' group by o.vendor_id having count(distinct c.reporter_id) >= 4
  loop
    select count(*) into v_all from public.orders o where o.vendor_id = r.vendor_id and o.created_at > now() - interval '14 days' and o.status not in ('PENDING_PAYMENT', 'CANCELLED');
    if r.n * 10 >= v_all then
      perform app_private.guard_report('bad_shop', 'warning', r.vendor_id::text, 'Many people complain about one shop',
        format('%s customers of %s reported a wrong, broken, missing or bad item within two weeks. The shop had %s orders in that time.', r.n, r.shop, v_all), null, '/admin/vendors/' || r.vendor_id::text, interval '14 days');
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: parcels handed over far from the door
create function app_private.guard_rule_far(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  for r in select l.rider_id, count(*) as n from public.delivery_locations l join public.delivery_assignments a on a.id = l.assignment_id
            where l.recorded_at > now() - interval '7 days' and l.source = 'rider_phone' and l.accuracy_m <= 100 and a.dest_lat is not null
              and app_private.haversine_m(l.lat, l.lng, a.dest_lat, a.dest_lng) > greatest(coalesce(a.dest_radius_m, 0), 100) + 1500
              and l.rider_id in (select x.rider_id from public.delivery_locations x where x.recorded_at > p_from - interval '10 minutes')
            group by l.rider_id having count(*) >= 3
  loop
    perform app_private.guard_report('far_from_door', 'warning', r.rider_id::text, 'A rider hands parcels over far from the door',
      format('%s parcels of %s were signed for more than a kilometre and a half away from the address, within a week. Ask the customers if they have them.', r.n, app_private.name_of(r.rider_id)), null, '/admin/riders/' || r.rider_id::text, interval '7 days');
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: somebody of the team who collects people's data
create function app_private.guard_rule_team(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record; v_admin boolean;
begin
  for r in select a.actor_id, count(distinct a.entity_id) as n from public.audit_events a where a.occurred_at > now() - interval '1 hour' and a.actor_id is not null
              and a.action in ('admin.user_viewed', 'order.viewed_by_staff', 'case.bundle_viewed', 'delivery_proof.viewed_by_staff')
            group by a.actor_id having count(distinct a.entity_id) >= 80
  loop
    v_admin := exists (select 1 from public.role_assignments x where x.user_id = r.actor_id and x.role = 'platform_admin' and x.status = 'active');
    if not v_admin then perform app_private.lock_account(r.actor_id, 'Opened the details of very many people within an hour'); end if;
    perform app_private.guard_report('data_collector', 'danger', r.actor_id::text, 'Somebody of the team looks at very many people',
      format('%s opened the details of %s orders or people within one hour. That is more than work needs.', app_private.name_of(r.actor_id), r.n),
      case when v_admin then 'The account belongs to an administrator, so it is still open. Call them. If it was not them, lock it.' else 'The account is locked and signed out.' end, '/admin/users/' || r.actor_id::text, interval '2 hours');
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: much money from few strangers in a new shop, which is how stolen cards are cashed
create function app_private.guard_rule_new_shop(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record; o record;
begin
  for r in select x.vendor_id, max(x.vendor_name) as shop, sum(x.total_kobo) as total, count(distinct x.customer_id) as people
             from public.orders x join public.vendors v on v.id = x.vendor_id join auth.users u on u.id = x.customer_id
            where v.approved_at > now() - interval '30 days' and x.created_at > now() - interval '7 days' and x.payment_timing = 'now' and x.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED')
              and u.created_at > x.created_at - interval '3 days'
              and exists (select 1 from public.orders y where y.vendor_id = x.vendor_id and y.created_at > p_from - interval '3 days' and y.updated_at > p_from - interval '10 minutes')
            group by x.vendor_id having sum(x.total_kobo) >= 30000000 and count(distinct x.customer_id) <= 3
  loop
    if exists (select 1 from app_private.guard_incidents i where i.kind = 'new_shop_money' and i.subject = r.vendor_id::text and i.status = 'handled' and i.handled_at > now() - interval '7 days') then continue; end if;
    for o in select x.id, x.order_number, x.vendor_due_kobo from public.orders x join auth.users u on u.id = x.customer_id
              where x.vendor_id = r.vendor_id and x.created_at > now() - interval '7 days' and x.payment_timing = 'now' and x.status not in ('PENDING_PAYMENT', 'CANCELLED', 'REFUNDED') and u.created_at > x.created_at - interval '3 days' loop
      perform app_private.hold_money(r.vendor_id, null, o.id, o.vendor_due_kobo, 'Order ' || o.order_number || ' is part of a lot of money from few new people in a new shop');
    end loop;
    perform app_private.guard_report('new_shop_money', 'warning', r.vendor_id::text, 'A new shop earns a lot from few new people',
      format('%s got %s this week from %s, whose accounts were only days old. Stolen cards are turned into money like this. Call the buyers before you pay the shop.', r.shop, app_private.naira(r.total::bigint), case when r.people = 1 then 'one person' else r.people || ' people' end),
      'The shop''s money for these orders is held back.', '/admin/vendors/' || r.vendor_id::text);
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: one person starts payment after payment
create function app_private.guard_rule_cards(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record;
begin
  for r in select g.customer_id, count(*) as n from public.payment_groups g where g.created_at > now() - interval '1 hour' group by g.customer_id having count(*) >= 20 and count(*) filter (where g.status = 'succeeded') = 0
  loop
    perform app_private.guard_report('card_testing', 'warning', r.customer_id::text, 'Somebody may be trying out stolen cards',
      format('%s started %s payments within an hour and none of them worked. Paystack checks every card itself. If you do not know this person, lock the account.', app_private.name_of(r.customer_id), r.n), null, '/admin/users/' || r.customer_id::text, interval '1 day');
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: many accounts from one place that nobody confirms
create function public.door_opened(p_user uuid, p_place text, p_device text) returns void
language plpgsql security definer set search_path to '' as $$ begin perform app_private.signal('signed_up', p_place, p_device, p_user); end $$;

create function app_private.guard_rule_sign_ups(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare r record; v_until timestamptz;
begin
  for r in select s.place, count(distinct s.account) as n from app_private.guard_signals s join auth.users u on u.id = s.account
            where s.kind = 'signed_up' and s.at between now() - interval '90 minutes' and now() - interval '15 minutes' and s.place is not null
            group by s.place having count(distinct s.account) >= 30 and count(distinct s.account) filter (where u.email_confirmed_at is not null) * 5 < count(distinct s.account)
  loop
    if exists (select 1 from app_private.guard_blocks b where b.place = r.place and b.accounts and b.until > now() and b.lifted_at is null) then continue; end if;
    v_until := app_private.block_place(r.place, 'Opened many accounts that nobody confirmed', true);
    perform app_private.guard_report('false_accounts', 'warning', r.place, 'Somebody opens many false accounts', format('%s accounts were opened from one internet address, and almost nobody confirmed the email.', r.n),
      format('Until %s only twenty accounts an hour can be opened from there. Accounts that are never confirmed cannot do anything.', app_private.clock(v_until)));
  end loop;
end $$;

-- ---------------------------------------------------------------- rule: the rules themselves
-- A fingerprint of every function, permission, trigger and timer of Creed. It only changes when a new version of Creed is installed.
create function app_private.rules_print() returns text
language plpgsql stable security definer set search_path to '' as $$
declare v_timers text;
begin
  begin execute 'select string_agg(j.jobname || j.schedule || j.command || j.active::text, ''|'' order by j.jobname) from cron.job j' into v_timers; exception when others then v_timers := null; end;
  return md5(concat_ws('#',
    (select md5(string_agg(n.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' || md5(p.prosrc) || p.prosecdef::text || coalesce(array_to_string(p.proconfig, ','), '') || coalesce(array_to_string(p.proacl, ','), ''), '|'
              order by n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)))
       from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'app_private', 'creed_door') and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass and d.objid = p.oid and d.deptype = 'e')),
    (select md5(string_agg(x.schemaname || x.tablename || x.policyname || x.permissive || array_to_string(x.roles, ',') || coalesce(x.cmd, '') || coalesce(x.qual, '') || coalesce(x.with_check, ''), '|' order by x.schemaname, x.tablename, x.policyname))
       from pg_catalog.pg_policies x where x.schemaname in ('public', 'app_private')),
    (select md5(string_agg(n.nspname || '.' || c.relname || c.relrowsecurity::text || coalesce(array_to_string(c.relacl, ','), ''), '|' order by n.nspname, c.relname))
       from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'v', 'm', 'p')),
    (select md5(string_agg(pg_catalog.pg_get_triggerdef(t.oid) || t.tgenabled::text, '|' order by c.oid::pg_catalog.regclass::text, t.tgname))
       from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace where not t.tgisinternal and n.nspname in ('public', 'auth', 'app_private')),
    v_timers));
end $$;

create function app_private.guard_settle(p_kind text, p_subject text, p_note text) returns void
language sql security definer set search_path to '' as $$
  update app_private.guard_incidents set status = 'handled', handled_at = now(), note = left(p_note, 300) where kind = p_kind and subject = p_subject and status = 'open'
$$;

create function app_private.guard_rule_rules(p_from timestamptz) returns void
language plpgsql security definer set search_path to '' as $$
declare v_print text := app_private.rules_print(); v_version text; s app_private.guard_state%rowtype;
begin
  begin execute 'select max(m.version) from supabase_migrations.schema_migrations m' into v_version; exception when others then v_version := null; end;
  select * into s from app_private.guard_state;
  if s.rules is null or s.rules_version is distinct from v_version then
    update app_private.guard_state set rules = v_print, rules_version = v_version where only_one;
    perform app_private.guard_settle('rules_changed', 'database', 'A new version of Creed was installed.');
  elsif s.rules <> v_print then
    perform app_private.guard_report('rules_changed', 'danger', 'database', 'Somebody changed the rules of the database',
      'A function, a permission or a timer is not what the last version of Creed installed. That can only be done with the password of Supabase. If this was not you or your developer, change that password now and put the last backup back.');
  else
    perform app_private.guard_settle('rules_changed', 'database', 'The rules are back to what was installed.');
  end if;
end $$;

-- ---------------------------------------------------------------- the round
create function app_private.guard_watch() returns void
language plpgsql security definer set search_path to '' as $$
declare v_from timestamptz; v_now timestamptz := clock_timestamp(); v_rule text;
begin
  select s.watched_at into v_from from app_private.guard_state s for update skip locked;
  if v_from is null then return; end if; -- the last round is still going on
  v_from := greatest(v_from, now() - interval '2 days');
  foreach v_rule in array array['same_person', 'gifts', 'complaints', 'far', 'team', 'new_shop', 'cards', 'sign_ups', 'rules'] loop
    begin
      execute format('select app_private.%I($1)', 'guard_rule_' || v_rule) using v_from;
    exception when others then
      perform app_private.guard_report('rule_failed', 'warning', v_rule, 'One of the guard''s rules does not work', format('The rule "%s" stopped with: %s. The others go on.', replace(v_rule, '_', ' '), left(sqlerrm, 200)));
    end;
  end loop;
  -- money of an order that was stopped or paid back is nobody's to hold any more
  update app_private.money_holds h set lifted_at = now() from public.orders o where o.id = h.order_id and h.lifted_at is null and o.status in ('CANCELLED', 'REFUNDED');
  update app_private.guard_state set watched_at = v_now where only_one;
end $$;

-- ---------------------------------------------------------------- the check at night, and whenever the owner asks
create function app_private.guard_note(p_name text, p_sort integer, p_ok boolean, p_fine text, p_wrong text, p_level text default 'warning') returns void
language plpgsql security definer set search_path to '' as $$
begin
  insert into app_private.guard_checks as c (name, sort, ok, said) values (p_name, p_sort, p_ok, left(case when p_ok then p_fine else p_wrong end, 400))
    on conflict (name) do update set sort = excluded.sort, ok = excluded.ok, said = excluded.said, at = now();
  if p_ok then
    perform app_private.guard_settle('check_failed', p_name, 'Fine again.');
  else
    perform app_private.guard_report('check_failed', p_level, p_name, 'Creed''s own check found something', p_wrong);
  end if;
end $$;

create function app_private.guard_check() returns void
language plpgsql security definer set search_path to '' as $$
declare v_n bigint; v_list text; v_problems jsonb;
begin
  -- 1. the timers
  begin
    execute $q$ select count(*), string_agg(w.name, ', ') from (values ('creed-expire-orders'), ('creed-answer-in-time'), ('creed-purge-location'), ('creed-wake-app'), ('creed-tidy-logs'), ('creed-guard'), ('creed-guard-check')) w(name)
                 where not exists (select 1 from cron.job j where j.jobname = w.name and j.active) $q$ into v_n, v_list;
    select v_n + count(*), concat_ws(', ', v_list, string_agg(distinct p ->> 'job', ', ')) into v_n, v_list from jsonb_array_elements(app_private.job_problems()) p where p ->> 'kind' in ('stale', 'last_run_failed', 'repeated_failures');
    perform app_private.guard_note('timers', 1, v_n = 0, 'All timers run on time.', 'Some timers do not run: ' || coalesce(v_list, '') || '.');
  exception when others then
    perform app_private.guard_note('timers', 1, false, '', 'This database has no timers of its own (pg_cron), so everything waits for the daily job.');
  end;

  -- 2. to 5. the money
  select count(*), string_agg(x.order_number, ', ') into v_n, v_list from (select o.order_number, count(*) over () from public.orders o
     where o.status not in ('PENDING_PAYMENT', 'CANCELLED') and (o.payment_timing = 'now' or o.status = 'COMPLETED')
       and o.total_kobo > coalesce((select sum(t.amount_kobo) from public.payment_transactions t where t.order_id = o.id and t.status = 'succeeded'), 0) order by o.created_at desc limit 10) x;
  perform app_private.guard_note('paid', 2, v_n = 0, 'Every order that went on was paid in full.', 'These orders went on without the whole payment: ' || coalesce(v_list, '') || '.', 'danger');
  select count(*), string_agg(x.order_number, ', ') into v_n, v_list from (select o.order_number from (select r.order_id, sum(r.amount_kobo) as back from public.refunds r where r.status in ('processing', 'succeeded', 'reconciliation_required') group by r.order_id) b
     join public.orders o on o.id = b.order_id where b.back > app_private.order_received(b.order_id) order by o.created_at desc limit 10) x;
  perform app_private.guard_note('refunds', 3, v_n = 0, 'No order gave back more than it took in.', 'More money went back than came in for: ' || coalesce(v_list, '') || '.', 'danger');
  select count(*), string_agg(x.name, ', ') into v_n, v_list from (select v.name from app_private.shop_balances() b join public.vendors v on v.id = b.vendor_id where b.paid_kobo + b.sent_kobo > b.sales_kobo - b.commission_kobo + 1
     union all select rp.full_name from app_private.rider_balances() b join public.rider_profiles rp on rp.user_id = b.rider_id where b.balance_kobo < 0 and b.paid_kobo > 0 limit 10) x;
  perform app_private.guard_note('payouts', 4, v_n = 0, 'Nobody was paid more than they earned.', 'Paid more than they earned: ' || coalesce(v_list, '') || '.', 'danger');
  select count(*) into v_n from public.reconciliation_flags f where f.resolved_at is null and f.created_at < now() - interval '2 days';
  perform app_private.guard_note('odd_payments', 5, v_n = 0, 'No payment waits for a decision.', format('%s payments have waited more than two days for somebody to look at them.', v_n));

  -- 6. to 8. the walls
  select count(*), string_agg(x.name, ', ') into v_n, v_list from (select c.relname as name from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public', 'app_private') and c.relkind in ('r', 'p')
     and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))
     and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_class'::pg_catalog.regclass and d.objid = c.oid and d.deptype = 'e') limit 10) x;
  perform app_private.guard_note('walls', 6, v_n = 0, 'No table is open to strangers.', 'These tables are open to strangers: ' || coalesce(v_list, '') || '.', 'danger');
  perform app_private.guard_rule_rules(now());
  perform app_private.guard_note('rules', 7, not exists (select 1 from app_private.guard_incidents i where i.kind = 'rules_changed' and i.status = 'open'), 'The rules of the database are as they were installed.', 'The rules of the database were changed by hand.');
  perform app_private.guard_note('second_key', 8, exists (select 1 from app_private.door_keys), 'The database only answers Creed itself.', 'The database has no second key yet, so a leaked key of Supabase would be enough to ask it questions. The README says how to set it.');

  -- 9. and 10. the team
  select count(*), string_agg(app_private.name_of(x.user_id), ', ') into v_n, v_list from (select distinct r.user_id from public.role_assignments r where r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent')
     and r.granted_at < now() - interval '3 days' and not exists (select 1 from auth.mfa_factors f where f.user_id = r.user_id and f.status = 'verified') limit 10) x;
  perform app_private.guard_note('authenticators', 9, v_n = 0, 'Everybody in the team uses an authenticator app.', 'Still without an authenticator app: ' || coalesce(v_list, '') || '. They cannot do anything before they set it up; take the role away if they no longer need it.');
  select count(*), string_agg(app_private.name_of(x.user_id), ', ') into v_n, v_list from (select distinct r.user_id from public.role_assignments r join auth.users u on u.id = r.user_id where r.status = 'active' and r.role in ('platform_admin', 'finance_admin', 'support_agent')
     and r.granted_at < now() - interval '60 days' and coalesce(u.last_sign_in_at, '-infinity') < now() - interval '60 days' limit 10) x;
  perform app_private.guard_note('sleepers', 10, v_n = 0, 'No team account lies unused.', 'Not signed in for sixty days: ' || coalesce(v_list, '') || '. Take the role away if they no longer need it.', 'note');

  -- 11. and 12. what must be gone, and what must go out
  select count(*) into v_n from public.rider_location_history h where h.received_at < now() - make_interval(hours => app_private.setting_int('location_history_retention_hours', 24)::int) - interval '3 hours';
  perform app_private.guard_note('trails', 11, v_n = 0, 'Old routes of riders are deleted.', format('%s old places of riders should have been deleted.', v_n));
  select coalesce(jsonb_agg(p), '[]'::jsonb) into v_problems from jsonb_array_elements(app_private.job_problems()) p where p ->> 'kind' in ('messages_failed', 'messages_waiting', 'write_errors');
  perform app_private.guard_note('messages', 12, v_problems = '[]'::jsonb, 'Messages and emails go out.', format('%s messages could not be written or sent. The page "Messages and jobs" shows why.', (select coalesce(sum((p ->> 'count')::int), 0) from jsonb_array_elements(v_problems) p)));
end $$;

-- The daily job of the hosting calls this too, for a database without timers.
create function public.guard_run() returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.timer('guard');
  perform app_private.guard_check();
end $$;

-- ---------------------------------------------------------------- the page "Security"
create function public.guard_overview() returns jsonb
language plpgsql stable security definer set search_path to '' as $$
begin
  perform app_private.require_staff(array['platform_admin']::public.app_role[]);
  return jsonb_build_object(
    'watched_at', (select s.watched_at from app_private.guard_state s),
    'modes', coalesce((select jsonb_agg(jsonb_build_object('what', m.what, 'reason', m.reason, 'since', m.since, 'until', m.until, 'by', app_private.name_of(m.set_by)) order by m.since) from app_private.guard_modes m where m.until is null or m.until > now()), '[]'::jsonb),
    'open_count', (select count(*) from app_private.guard_incidents i where i.status = 'open' and i.level <> 'note'),
    -- the newest twelve of each kind, so that a flood of one kind cannot push another one off the page
    'open', coalesce((select jsonb_agg(to_jsonb(x) - 'nr' order by x.rank, x.last_at desc, x.id desc) from (select i.id, i.kind, i.level, i.title, i.story, i.did, i.link, i.times, i.first_at, i.last_at,
        case i.level when 'danger' then 0 when 'warning' then 1 else 2 end as rank, count(*) over w as alike, row_number() over (w order by i.last_at desc, i.id desc) as nr
        from app_private.guard_incidents i where i.status = 'open' window w as (partition by i.kind, i.level)) x where x.nr <= 12), '[]'::jsonb),
    'handled', coalesce((select jsonb_agg(to_jsonb(x) order by x.handled_at desc) from (select i.id, i.level, i.title, i.story, i.link, i.last_at, i.handled_at, i.note, app_private.name_of(i.handled_by) as by
        from app_private.guard_incidents i where i.status = 'handled' order by i.handled_at desc limit 20) x), '[]'::jsonb),
    'blocks', coalesce((select jsonb_agg(to_jsonb(x) order by x.since desc) from (select b.id, b.reason, b.since, b.until from app_private.guard_blocks b where b.lifted_at is null and b.until > now() order by b.since desc limit 40) x), '[]'::jsonb),
    'locks', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (select l.user_id, app_private.name_of(l.user_id) as name, l.reason, l.locked_at as at, l.until, l.locked_by is null as by_guard from app_private.account_locks l where l.until is null or l.until > now() order by l.locked_at desc limit 40) x), '[]'::jsonb),
    'holds', coalesce((select jsonb_agg(to_jsonb(x) order by x.since desc) from (select h.id, case when h.vendor_id is null then 'rider' else 'shop' end as whose, coalesce(h.vendor_id, h.rider_id) as who_id,
        coalesce((select v.name from public.vendors v where v.id = h.vendor_id), app_private.name_of(h.rider_id)) as name, h.order_id, h.amount_kobo, h.reason, h.since, h.held_by is null as by_guard from app_private.money_holds h where h.lifted_at is null order by h.since desc limit 60) x), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('name', c.name, 'ok', c.ok, 'said', c.said, 'at', c.at) order by c.ok, c.sort) from app_private.guard_checks c), '[]'::jsonb),
    'week', (select jsonb_build_object('wrong_passwords', count(*) filter (where s.kind = 'wrong_password'), 'wrong_codes', count(*) filter (where s.kind in ('wrong_code', 'wrong_authenticator')), 'forged_payments', count(*) filter (where s.kind = 'forged_payment'), 'signed_in', count(*) filter (where s.kind = 'signed_in'))
               || jsonb_build_object('blocks', (select count(*) from app_private.guard_blocks b where b.since > now() - interval '7 days'), 'holds', (select count(*) from app_private.money_holds h where h.since > now() - interval '7 days' and h.held_by is null),
                                     'locks', (select count(*) from app_private.account_locks l where l.locked_at > now() - interval '7 days' and l.locked_by is null))
               from app_private.guard_signals s where s.at > now() - interval '7 days'));
end $$;

create function public.guard_handle(p_incident bigint, p_note text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v_kind text;
begin
  update app_private.guard_incidents set status = 'handled', handled_by = v_actor, handled_at = now(), note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = p_incident and status = 'open' returning kind into v_kind;
  if v_kind is null then raise exception 'incident_gone' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'guard.incident_handled', 'security', p_incident::text, jsonb_build_object('kind', v_kind));
end $$;

-- Every open one of a kind at once. What came in after the page was made (p_seen) stays open: nobody has read it yet.
create function public.guard_handle_alike(p_kind text, p_level text, p_seen timestamptz, p_note text) returns int
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); v_n int;
begin
  update app_private.guard_incidents set status = 'handled', handled_by = v_actor, handled_at = now(), note = nullif(left(btrim(coalesce(p_note, '')), 300), '')
   where kind = p_kind and level = p_level and level <> 'danger' and status = 'open' and last_at <= p_seen;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'incident_gone' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'guard.incident_handled', 'security', p_kind, jsonb_build_object('kind', p_kind, 'count', v_n));
  return v_n;
end $$;

create function public.guard_lift_block(p_block uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  update app_private.guard_blocks set lifted_at = now(), lifted_by = v_actor where id = p_block and lifted_at is null and until > now();
  if not found then raise exception 'block_gone' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'guard.block_lifted', 'security', p_block::text, '{}'::jsonb);
end $$;

create function public.guard_lift_hold(p_hold uuid) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]); h app_private.money_holds%rowtype;
begin
  perform app_private.require_fresh_code();
  update app_private.money_holds set lifted_at = now(), lifted_by = v_actor where id = p_hold and lifted_at is null returning * into h;
  if h.id is null then raise exception 'hold_gone' using errcode = 'P0002'; end if;
  perform app_private.audit_write(v_actor, 'guard.hold_lifted', case when h.vendor_id is null then 'rider' else 'vendor' end, coalesce(h.vendor_id, h.rider_id)::text, jsonb_build_object('order', h.order_id, 'amount_kobo', h.amount_kobo, 'reason', h.reason));
end $$;

-- All the money of one shop or one rider, held by hand. Holding needs no fresh code; letting go does.
create function public.guard_hold(p_vendor uuid, p_rider uuid, p_reason text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin', 'finance_admin']::public.app_role[]);
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 300 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if num_nonnulls(p_vendor, p_rider) <> 1 or (p_vendor is not null and not exists (select 1 from public.vendors v where v.id = p_vendor)) or (p_rider is not null and not exists (select 1 from public.rider_profiles r where r.user_id = p_rider)) then
    raise exception 'unknown account' using errcode = 'P0002'; end if;
  if exists (select 1 from app_private.money_holds h where h.lifted_at is null and h.order_id is null and h.amount_kobo is null and (h.vendor_id = p_vendor or h.rider_id = p_rider)) then return; end if;
  perform app_private.hold_money(p_vendor, p_rider, null, null, btrim(p_reason), v_actor);
end $$;

-- The emergency stops: no new accounts, no payouts, no refunds. Stopping is one tap; starting again needs a fresh code.
create function public.guard_stop(p_what text, p_reason text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  if p_what is null or p_what not in ('accounts', 'payouts', 'refunds') then raise exception 'invalid_choice' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 5 and 300 then raise exception 'a reason is required' using errcode = '22023'; end if;
  insert into app_private.guard_modes (what, reason, set_by) values (p_what, btrim(p_reason), v_actor)
    on conflict (what) do update set reason = excluded.reason, since = now(), until = null, set_by = excluded.set_by;
  perform app_private.audit_write(v_actor, 'guard.stopped', 'security', p_what, jsonb_build_object('reason', btrim(p_reason)));
  perform app_private.guard_report('stopped', 'warning', p_what, case p_what when 'accounts' then 'New accounts are stopped' when 'payouts' then 'Payouts are stopped' else 'Refunds are stopped' end,
    format('%s stopped this: %s', app_private.name_of(v_actor), btrim(p_reason)), null, '/admin/security');
end $$;

create function public.guard_start(p_what text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  delete from app_private.guard_modes where what = p_what;
  if not found then raise exception 'stop_gone' using errcode = 'P0002'; end if;
  perform app_private.guard_settle('stopped', p_what, 'Started again.');
  perform app_private.audit_write(v_actor, 'guard.started_again', 'security', p_what, '{}'::jsonb);
end $$;

create function public.guard_check_now() returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  if not public.rate_limit_hit('guard:check-now', 60, 3) then raise exception 'slow_down' using errcode = '22023'; end if;
  perform app_private.guard_watch();
  perform app_private.guard_check();
end $$;

-- "The change to the database was mine."
create function public.guard_accept_rules() returns void
language plpgsql security definer set search_path to '' as $$
declare v_actor uuid := app_private.require_staff(array['platform_admin']::public.app_role[]);
begin
  perform app_private.require_fresh_code();
  update app_private.guard_state set rules = app_private.rules_print() where only_one;
  update app_private.guard_incidents set status = 'handled', handled_by = v_actor, handled_at = now(), note = 'The change was ours.' where kind = 'rules_changed' and status = 'open';
  perform app_private.audit_write(v_actor, 'guard.rules_accepted', 'security', null, '{}'::jsonb);
  perform app_private.guard_note('rules', 7, true, 'The rules of the database are as they were installed.', '');
end $$;

-- Somebody of the team wanted to send back more than one person may in a day. The refund itself was refused, so the app says so here.
create function public.guard_refund_limit(p_user uuid, p_order uuid) returns void
language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.guard_report('refund_limit', 'danger', p_user::text, 'Somebody of the team sends a lot of money back',
    format('%s wanted to send back more than one person may in a day (%s) or more than twenty times in an hour.', app_private.name_of(p_user), app_private.naira(app_private.setting_int('staff_refund_day_kobo', 50000000))),
    'This refund was refused. If it was right, another person of the team can send it, or raise the limit under Settings.', '/admin/orders/' || p_order::text);
end $$;

grant execute on function public.guard_overview(), public.guard_handle(bigint, text), public.guard_handle_alike(text, text, timestamptz, text), public.guard_lift_block(uuid), public.guard_lift_hold(uuid), public.guard_hold(uuid, uuid, text), public.guard_stop(text, text),
  public.guard_start(text), public.guard_check_now(), public.guard_accept_rules() to authenticated;
grant execute on function public.guard_run(), public.guard_refund_limit(uuid, uuid), public.door_opened(uuid, text, text) to service_role;

-- ---------------------------------------------------------------- when it goes on its rounds
do $$ begin
  perform cron.schedule('creed-guard', '*/5 * * * *', $c$select app_private.timer('guard')$c$);
  perform cron.schedule('creed-guard-check', '40 2 * * *', 'select app_private.guard_check()');
exception when others then
  raise notice 'pg_cron is not available here: the daily job does this work instead (%).', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------
-- The first page of the administration says when the guard needs somebody.
-- ---------------------------------------------------------------------------------------------------------------------------
do $$
declare v text := pg_get_functiondef('public.admin_overview()'::regprocedure); w text;
begin
  w := replace(v, $q$'vendor_applications_pending', $q$, $q$'guard_open', (select count(*) from app_private.guard_incidents i where i.status = 'open' and i.level <> 'note'),
      'vendor_applications_pending', $q$);
  if w = v then raise exception 'admin_overview has changed'; end if;
  execute w;
end $$;
