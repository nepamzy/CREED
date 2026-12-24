-- Pop-ups for what happens to an account, not only to an order. Each is written by the database, so no way of doing the thing
-- can forget it. E-mails that already go out stay as they are: these are not sent by e-mail a second time.

-- the moment pop-ups are switched on, one arrives, so the person sees that they work
create function app_private.popups_on_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.notify(new.user_id, 'admin', 'Pop-ups are on', 'News about your orders and your account shows like this.',
                             '/notifications', 'popups-on:' || new.id::text, false);
  return new;
end $$;
create trigger popups_on_notice after insert on public.push_subscriptions for each row execute function app_private.popups_on_notice();

-- a shop asked to join: the team hears it; the answer: the applicant hears it
create function app_private.shop_application_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then
    perform app_private.notify_roles(array['platform_admin']::public.app_role[], 'A shop wants to join', new.business_name || ' is waiting for your answer.',
                                     '/admin/applications', 'shop-applied:' || new.id::text);
  elsif new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    perform app_private.notify(new.applicant_id, 'admin',
      case when new.status = 'approved' then 'Your shop is approved' else 'Your shop was not approved' end,
      case when new.status = 'approved' then new.business_name || ' can now be seen on Creed.' else coalesce(new.decision_reason, 'Open Creed to see why.') end,
      case when new.status = 'approved' then '/vendor' else '/account' end, 'shop-decided:' || new.id::text || ':' || new.status, false);
  end if;
  return new;
end $$;
create trigger shop_application_notice after insert or update of status on public.vendor_applications
  for each row execute function app_private.shop_application_notice();

-- a rider typed the shop's code and joined
create function app_private.rider_joined_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.claimed_at is not null and new.revoked_at is null and (tg_op = 'INSERT' or old.claimed_at is null) then
    perform app_private.notify_vendor_members(new.vendor_id, 'A rider joined your shop', new.name || ' can now deliver your orders.',
                                              '/vendor/riders', 'rider-joined:' || new.id::text);
  end if;
  return new;
end $$;
create trigger rider_joined_notice after insert or update of claimed_at on public.vendor_riders
  for each row execute function app_private.rider_joined_notice();

-- a customer rated the shop
create function app_private.shop_review_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  perform app_private.notify_vendor_members(new.vendor_id, 'A customer rated your shop', new.rating || ' out of 5. Open Reviews to read it.',
                                            '/vendor/reviews', 'review:' || new.id::text);
  return new;
end $$;
create trigger shop_review_notice after insert on public.reviews for each row execute function app_private.shop_review_notice();

-- the password was changed
create function app_private.password_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  -- an account whose e-mail nobody has confirmed is not yet anybody's to warn
  if old.email_confirmed_at is not null and old.encrypted_password <> '' and new.encrypted_password is distinct from old.encrypted_password then
    perform app_private.notify(new.id, 'safety', 'Your password was changed', 'If this was not you, reset it now and tell us.',
                               '/account', 'password:' || extract(epoch from clock_timestamp())::bigint::text, false);
  end if;
  return new;
end $$;
create trigger password_notice after update of encrypted_password on auth.users for each row execute function app_private.password_notice();

-- a sign-in on a phone or computer the account has not used before (the first one an account ever has is not news)
create function app_private.new_device_notice() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if exists (select 1 from app_private.known_devices d where d.user_id = new.user_id and d.device <> new.device) then
    perform app_private.notify(new.user_id, 'safety', 'New sign-in to your account',
      'From ' || coalesce(nullif(new.name, ''), 'a new device') || '. If this was not you, change your password.',
      '/account', 'device:' || md5(new.device), false);
  end if;
  return new;
end $$;
create trigger new_device_notice after insert on app_private.known_devices for each row execute function app_private.new_device_notice();
