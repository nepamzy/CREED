-- One role for each account. A rider account holds nothing else. A shop may also be a customer, so that its owner can shop.

create or replace function app_private.one_business_role() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if new.status <> 'active' then return new; end if;
  if new.role = 'rider' then
    if exists (select 1 from public.role_assignments r
                where r.user_id = new.user_id and r.status = 'active' and r.role in ('vendor_owner', 'vendor_staff')) then
      raise exception 'one_business_role: this account already runs a shop' using errcode = '23514';
    end if;
    -- an order on the way would be out of reach once the account is a rider's
    if exists (select 1 from public.orders o
                where o.customer_id = new.user_id and o.status not in ('CANCELLED', 'COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED')) then
      raise exception 'rider_has_orders' using errcode = '23514';
    end if;
    update public.role_assignments set status = 'revoked', revoked_at = now(), revoked_by = new.granted_by
     where user_id = new.user_id and role = 'customer' and status = 'active';
  elsif new.role in ('customer', 'vendor_owner', 'vendor_staff') and exists (
    select 1 from public.role_assignments r where r.user_id = new.user_id and r.status = 'active' and r.role = 'rider'
  ) then
    raise exception 'one_business_role: this account is already a rider' using errcode = '23514';
  end if;
  return new;
end $$;

-- Somebody who stops being a rider is a customer again, however it happened. A closed account stays closed.
create function app_private.rider_becomes_customer() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if not exists (select 1 from public.role_assignments r where r.user_id = new.user_id and r.status = 'active')
     and not exists (select 1 from auth.users u where u.id = new.user_id and u.email like '%@erased.invalid') then
    insert into public.role_assignments (user_id, role, granted_by) values (new.user_id, 'customer', new.revoked_by);
  end if;
  return new;
end $$;
revoke all on function app_private.rider_becomes_customer() from public;
create trigger role_assignments_after_rider after update of status on public.role_assignments for each row
  when (old.role = 'rider' and old.status = 'active' and new.status = 'revoked')
  execute function app_private.rider_becomes_customer();

-- accounts that hold both already
update public.role_assignments c set status = 'revoked', revoked_at = now()
 where c.role = 'customer' and c.status = 'active'
   and exists (select 1 from public.role_assignments r where r.user_id = c.user_id and r.status = 'active' and r.role = 'rider');
