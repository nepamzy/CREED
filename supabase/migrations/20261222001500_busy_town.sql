-- What keeps Creed quick when all of Kaduna is on it. Tried with 800 shops, 32,000 items, 12,000 customers and 150,000 orders.

-- Orders: the newest of everybody, the ones that still need something, and a part of an order number.
drop index if exists public.orders_vendor_idx;                       -- the same as orders_vendor_created_idx
create index orders_created_idx on public.orders (created_at desc);
create index orders_open_idx on public.orders (status, created_at)
  where status not in ('PENDING_PAYMENT', 'COMPLETED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED', 'PARTIALLY_REFUNDED', 'RETURNED_TO_VENDOR');
create index orders_number_trgm on public.orders using gin (order_number extensions.gin_trgm_ops);

-- What belongs to an order or an item, found without reading everything.
create index order_items_product_idx on public.order_items (product_id);
create index order_status_history_done_idx on public.order_status_history (created_at) where to_status = 'COMPLETED';
create index delivery_assignments_order_idx on public.delivery_assignments (order_id, assignment_no desc);
create index order_settlement_adjustments_line_idx on public.order_settlement_adjustments (line_id);
create index return_requests_time_idx on public.return_requests (created_at desc);
