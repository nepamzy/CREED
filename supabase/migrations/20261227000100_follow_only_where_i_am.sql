-- A rider goes to the fixed pin of a saved place. Only when the customer chose "Use my location" may their moving position be
-- offered to the rider, so the order remembers which of the two it was.

alter table public.order_destinations add column follow boolean not null default false;

do $$ declare d text; old text := '(a ->> ''radius_m'')::int);';
begin
  select pg_get_functiondef('public.create_orders'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: create_orders'; end if;
  execute replace(d, old, old || '
      update public.order_destinations set follow = exists (select 1 from public.customer_addresses c where c.id = p_address and c.label = ''Where I am now'')
        where order_id = v_order;');
end $$;

do $$ declare d text; old text := '''fee_due'', app_private.fee_owed(p_order))';
begin
  select pg_get_functiondef('public.order_destination'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: order_destination'; end if;
  execute replace(d, old, '''fee_due'', app_private.fee_owed(p_order), ''follow'', d.follow)');
end $$;
