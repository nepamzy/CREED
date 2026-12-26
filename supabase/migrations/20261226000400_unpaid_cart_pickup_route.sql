-- An order that is never paid gives its things back to the cart; and somebody coming to collect gets the way by road.

-- what left the cart for an order that still waits for its money
create table app_private.cart_held (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null check (quantity > 0),
  selected_option_ids uuid[] not null default '{}'
);
create index cart_held_order_idx on app_private.cart_held (order_id);
create index cart_held_product_idx on app_private.cart_held (product_id);
alter table app_private.cart_held enable row level security;

do $$ declare d text; old text := 'delete from public.cart_items ci using public.products x where ci.cart_id = v_cart.id';
begin
  select pg_get_functiondef('public.create_orders(jsonb,uuid,text,boolean,text,text,boolean,boolean)'::regprocedure) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: create_orders'; end if;
  execute replace(d, old, 'insert into app_private.cart_held (order_id, product_id, quantity, selected_option_ids)
    select o.id, ci.product_id, ci.quantity, ci.selected_option_ids
      from public.cart_items ci join public.products x on x.id = ci.product_id
      join public.orders o on o.checkout_id = v_checkout and o.vendor_id = x.vendor_id and o.status = ''PENDING_PAYMENT''
     where ci.cart_id = v_cart.id;
  ' || old);
end $$;

-- paid: they are bought. Cancelled unpaid (by the customer or by the clock): they go back, unless chosen again meanwhile.
create function app_private.cart_give_back() returns trigger language plpgsql security definer set search_path to '' as $$
declare v_cart uuid;
begin
  if new.status = 'CANCELLED' then
    select c.id into v_cart from public.carts c where c.user_id = new.customer_id;
    insert into public.cart_items (cart_id, product_id, quantity, selected_option_ids)
      select v_cart, h.product_id, h.quantity, h.selected_option_ids from app_private.cart_held h
       where v_cart is not null and h.order_id = new.id
         and not exists (select 1 from public.cart_items ci where ci.cart_id = v_cart and ci.product_id = h.product_id
                          and ci.selected_option_ids = h.selected_option_ids);
  end if;
  delete from app_private.cart_held h where h.order_id = new.id;
  return new;
end $$;
revoke all on function app_private.cart_give_back() from public;
create trigger orders_cart_give_back after update of status on public.orders for each row
  when (old.status = 'PENDING_PAYMENT' and new.status is distinct from old.status)
  execute function app_private.cart_give_back();

-- the way is kept for somebody who is coming to collect, too
create or replace function public.trip_way(p_order uuid, p_assignment uuid, p_stage text) returns jsonb
language sql stable security definer set search_path to '' as $$
  select jsonb_build_object('order_id', o.id, 'vehicle', r.vehicle_type, 'ways', w.ways, 'made', extract(epoch from w.made_at)::bigint)
    from public.orders o
    left join public.delivery_assignments d on d.order_id = o.id and d.status in ('accepted', 'picked_up', 'en_route')
    left join public.rider_profiles r on r.user_id = d.rider_id
    left join app_private.trip_ways w on w.order_id = o.id and w.stage = p_stage
   where (d.id = p_assignment and o.id = d.order_id)
      or (o.id = p_order and (d.id is not null
          or (o.delivery_by = 'shop' and o.fulfilment = 'delivery' and o.status = 'PICKUP_AWAITING_HANDOVER')
          or (o.fulfilment = 'pickup' and o.status in ('PAID', 'VENDOR_REVIEW', 'ACCEPTED', 'PREPARING', 'READY', 'PICKUP_AWAITING_HANDOVER'))))
   limit 1
$$;

do $$ declare d text; old text := 'where o.id = w.order_id and o.delivery_by = ''shop'' and o.status = ''PICKUP_AWAITING_HANDOVER'')';
begin
  select pg_get_functiondef('public.purge_location_data'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: purge_location_data'; end if;
  execute replace(d, old, old || '
     and not exists (select 1 from public.orders o where o.id = w.order_id and o.fulfilment = ''pickup'' and o.status in (''PAID'', ''VENDOR_REVIEW'', ''ACCEPTED'', ''PREPARING'', ''READY'', ''PICKUP_AWAITING_HANDOVER''))');
end $$;
