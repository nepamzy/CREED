-- A signature that must look like the saved one can be practised when nobody counts the tries. Twelve for one person and one order in a day;
-- after that only the code helps, and the guard asks a person of Creed to look. The app asks this before it compares.
create function public.signature_try(p_order uuid, p_of uuid, p_by uuid) returns boolean
language plpgsql security definer set search_path to '' as $$
declare v_number text;
begin
  if p_order is null or p_of is null then return false; end if;
  if public.rate_limit_hit('signature:' || p_order::text || ':' || p_of::text, 86400, 12) then return true; end if;
  select o.order_number into v_number from public.orders o where o.id = p_order;
  if v_number is not null then
    perform app_private.guard_report('signatures', 'warning', p_order::text, 'Somebody may be copying a signature',
      format('For order %s twelve signatures were drawn that should be the one of %s, on the phone of %s. Ask the customer if the order arrived.', v_number, app_private.name_of(p_of), app_private.name_of(p_by)),
      'Signing is closed for this order until tomorrow. The code still works.', '/admin/orders/' || p_order::text, interval '1 day');
  end if;
  return false;
end $$;
