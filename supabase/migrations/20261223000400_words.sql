-- What may stand in a text that other people read.
-- The oldest trick on a marketplace: "Call me on 080..., it is cheaper if you pay to my OPay". Then the goods never come, and nobody can give the
-- money back, because it never went through Creed. So no phone number, link, email address, handle or bank account in the name or the text of an
-- item, a shop, a review or a person, and not in the reason a shop gives when it declines an order. src/lib/contact-in-text.ts says the same in the app.

create function app_private.contact_in(p_text text) returns boolean
language plpgsql immutable set search_path to '' as $$
declare t text; v_words constant text[] := array['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
begin
  if p_text is null or p_text = '' then return false; end if;
  -- wide, bold and Arabic digits are digits, and letters without width are not there
  t := lower(regexp_replace(translate(normalize(p_text, nfkc), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[\u200B-\u200F\u2060\uFEFF]', '', 'g'));
  if t ~ '(https?:|www\.|\mwa\.me|\mt\.me/|\mbit\.ly)' then return true; end if;
  if t ~ '@[a-z][a-z0-9_.]{2,}' or t ~ '[a-z0-9]@[a-z0-9-]+\.[a-z]' then return true; end if;
  if t ~ '[a-z0-9-]{3,}\.(com|net|org|ng|africa|xyz)(?![a-z0-9])' or t ~ '[a-z][a-z0-9-]{3,}\.(shop|store|site|online|link)(?![a-z0-9])' then return true; end if;
  -- numbers in words, the letter O for a nought, and digits pulled apart
  for i in 1..10 loop t := regexp_replace(t, '\m' || v_words[i] || '\M', (i - 1)::text, 'g'); end loop;
  t := regexp_replace(t, 'o(?=[0-9])|(?<=[0-9])o', '0', 'g');
  t := regexp_replace(t, '(?<=[0-9])[\s.,()_/*|-]+(?=[0-9])', '', 'g');
  if t ~ '(?<![0-9])(0|2340?)[789][01][0-9]{8}(?![0-9])' then return true; end if;
  -- ten digits alone can be anything; next to one of these words they are an account or a phone
  return t ~ '(?<![0-9])[0-9]{10}(?![0-9])'
     and t ~ '(opay|palm ?pay|monie ?point|kuda|access|gtb|zenith|\muba\M|fidelity|fcmb|sterling|wema|polaris|first ?bank|union ?bank|jaiz|taj ?bank|acct|account|transfer|whats ?app|\mcall\M|phone|contact|text me|\mdm\M)';
end $$;
comment on function app_private.contact_in(text) is 'Does this text send people away from Creed: a phone number, a link, an email address, a handle or a bank account?';

-- Nobody but Creed speaks as Creed. A shop called "Creed Support" could ask people for codes.
create function app_private.sounds_like_creed(p_name text) returns boolean
language sql immutable set search_path to '' as $$
  select translate(lower(coalesce(p_name, '')), '013457@$', 'oieastas') ~ '(\mcre+ds?\M|\mpay ?stack\M|customer ?(care|service|support)|help ?desk|\madmin(istrator)?\M)'
$$;

-- create trigger … execute function app_private.no_contacts('column=box on the form', …)
create function app_private.no_contacts() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_pair text; v_new jsonb := to_jsonb(new); v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; v_text text;
begin
  foreach v_pair in array tg_argv loop
    v_text := v_new ->> split_part(v_pair, '=', 1);
    if v_text is distinct from (v_old ->> split_part(v_pair, '=', 1)) and app_private.contact_in(v_text) then
      raise exception 'contact_in_%', split_part(v_pair, '=', 2) using errcode = '22023';
    end if;
  end loop;
  return new;
end $$;

create function app_private.no_false_creed() returns trigger
language plpgsql security definer set search_path to '' as $$
declare v_name text := to_jsonb(new) ->> tg_argv[0];
begin
  if (tg_op = 'INSERT' or v_name is distinct from (to_jsonb(old) ->> tg_argv[0])) and app_private.sounds_like_creed(v_name) then
    raise exception 'name_like_creed' using errcode = '22023';
  end if;
  return new;
end $$;

create trigger products_words before insert or update of name, description, section, unit on public.products
  for each row execute function app_private.no_contacts('name=name', 'description=description', 'section=section', 'unit=unit');
create trigger product_option_groups_words before insert or update of name on public.product_option_groups for each row execute function app_private.no_contacts('name=options');
create trigger product_options_words before insert or update of name on public.product_options for each row execute function app_private.no_contacts('name=options');
create trigger vendors_words before insert or update of name, description, pickup_location_text, other_category on public.vendors
  for each row execute function app_private.no_contacts('name=businessName', 'description=description', 'pickup_location_text=pickup', 'other_category=otherCategory');
create trigger vendor_applications_words before insert or update of business_name, description, pickup_location_text, other_category on public.vendor_applications
  for each row execute function app_private.no_contacts('business_name=businessName', 'description=description', 'pickup_location_text=pickup', 'other_category=otherCategory');
create trigger vendors_name before insert or update of name on public.vendors for each row execute function app_private.no_false_creed('name');
create trigger vendor_applications_name before insert or update of business_name on public.vendor_applications for each row execute function app_private.no_false_creed('business_name');
create trigger reviews_words before insert or update of comment on public.reviews for each row execute function app_private.no_contacts('comment=comment');
create trigger profiles_words before insert or update of display_name on public.profiles for each row execute function app_private.no_contacts('display_name=fullName');
create trigger rider_profiles_words before insert or update of full_name on public.rider_profiles for each row execute function app_private.no_contacts('full_name=fullName');
create trigger promo_codes_words before insert or update of code on public.promo_codes for each row execute function app_private.no_contacts('code=code');
create trigger order_status_history_words before insert on public.order_status_history for each row when (new.reason like 'vendor_rejected: %') execute function app_private.no_contacts('reason=reason');
