-- What the app does not use any more is taken away. Every function that can be called from outside is a door that has to be kept safe,
-- so there are only the ones that lead somewhere.

-- The old overview and report: the pages Today and Growth have their own (admin_today, admin_growth).
drop function if exists public.admin_dashboard();
drop function if exists public.admin_report(integer);

-- A shop's riders join with a code that the shop makes (vendor_rider_code_generate); the older way, where the shop made the account, is gone.
drop function if exists public.vendor_rider_reserve(uuid, text, text, text);
drop function if exists public.vendor_rider_bind(uuid, uuid);
drop function if exists public.vendor_rider_discard(uuid);
drop function if exists public.vendor_rider_list(uuid);
drop function if exists public.rider_claim_code(uuid, text);
drop function if exists public.rider_code_matches(text, text);
drop function if exists public.my_rider_link();

-- "Ready by itself" is chosen in My shop, not while applying.
drop trigger if exists vendors_take_auto_ready on public.vendors;
drop function if exists public.application_set_auto_ready(boolean, integer);
drop function if exists app_private.vendor_take_auto_ready() cascade;
alter table public.vendor_applications drop column if exists auto_ready_enabled, drop column if exists auto_ready_minutes;

-- The ready-made list of items to pick from.
drop function if exists public.vendor_picks_add(uuid, text[]);
drop function if exists public.vendor_picks_list(uuid);
drop function if exists public.vendor_picks_remove(uuid, text);
drop table if exists public.vendor_catalogue_picks;

-- Answers that are part of other functions now (shop_item, shop_orders, wishlist_ids, get_product).
drop function if exists public.vendor_commission_terms();
drop function if exists public.vendor_order_money(uuid);
drop function if exists public.wishlist_contains(uuid);
drop function if exists public.delivery_estimate(text, uuid);
drop function if exists public.cart_clear();
