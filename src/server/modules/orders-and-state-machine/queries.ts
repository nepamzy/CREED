import 'server-only'
import { z } from 'zod'
import { pickupCodeSecret } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { decryptField } from '@/server/security/field-crypto'
import { answer } from '@/server/modules/shared/answer'
import { derivePickupCode, hashPickupCode } from './pickup-code'

export type OrderRow = {
  id: string
  order_number: string
  customer_id: string
  vendor_id: string
  vendor_name: string
  fulfilment: 'pickup' | 'delivery'
  /** who brings it: Creed's riders, or the shop's own */
  delivery_by: 'creed' | 'shop'
  /** where it goes, in one line */
  delivery_point_label: string | null
  area_id: string | null
  distance_m: number | null
  pickup_location_snapshot: string | null
  prep_minutes_snapshot: number | null
  status: string
  items_total_kobo: number
  delivery_fee_kobo: number
  platform_fee_kobo: number
  /** money off that the shop gave */
  discount_kobo: number
  /** money off that Creed gave, welcome gift included */
  creed_discount_kobo: number
  gift_kobo: number
  credit_kobo: number
  promo_code: string | null
  total_kobo: number
  expires_at: string | null
  payment_timing: 'now' | 'on_delivery'
  checkout_id: string | null
  /** the shop's own rider chosen for this delivery (empty: any of them may take it) */
  assigned_rider_id: string | null
  created_at: string
}
export type OrderItemRow = {
  id: string
  product_id: string | null
  product_name: string
  quantity: number
  /** the price before a deal, the price that counted, and the same with the chosen extras */
  regular_price_kobo: number | null
  base_price_kobo: number
  unit_price_kobo: number
  line_total_kobo: number
  options: { group: string; name: string; price_delta_kobo: number }[]
}
export type HistoryRow = {
  id: number
  from_status: string | null
  to_status: string
  reason: string | null
  created_at: string
}

const COLS =
  'id, order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_by, delivery_point_label, area_id, distance_m, pickup_location_snapshot, prep_minutes_snapshot, status, items_total_kobo, delivery_fee_kobo, platform_fee_kobo, discount_kobo, creed_discount_kobo, gift_kobo, credit_kobo, promo_code, total_kobo, expires_at, payment_timing, checkout_id, assigned_rider_id, created_at'
const ITEM_COLS =
  'id, order_id, product_id, product_name, quantity, regular_price_kobo, base_price_kobo, unit_price_kobo, line_total_kobo, options'

/** Orders that no longer need anyone's attention (everything else is "unfinished"). */
export const FINISHED_ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'COMPLETED',
  'CANCELLED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'RETURNED_TO_VENDOR',
] as const

export type ListOrdersOpts = {
  /** Only the orders this person placed. Staff may see everybody's, so "my orders" always says whose. */
  customerId?: string
  vendorId?: string
  /** Newest first, at most this many (default 50). Ignored when `page` is given. */
  limit?: number
  /** 1-based page of `pageSize` rows (default 25). With `page`, `hasMore` is reported by listOrdersPage. */
  page?: number
  pageSize?: number
  /** Only these statuses / everything except these statuses. */
  finished?: boolean
  /** Only these exact statuses. */
  statuses?: string[]
  oldestFirst?: boolean
  /** Order-number search (letters, digits and dashes only). */
  q?: string
  /** For staff: the search also finds a shop's name and the number of a report. */
  wide?: boolean
}

/** RLS decides what is visible: a customer gets their own orders; a vendor member its vendor's; staff all. */
export async function listOrdersPage(
  opts: ListOrdersOpts = {},
): Promise<{ orders: OrderRow[]; hasMore: boolean }> {
  const sb = await createSupabaseServerClient()
  const pageSize = opts.pageSize ?? 25
  const page = Math.max(1, Math.min(opts.page ?? 1, 1000))
  let q = sb
    .from('orders')
    .select(COLS)
    .order('created_at', { ascending: Boolean(opts.oldestFirst) })
  if (opts.customerId) q = q.eq('customer_id', opts.customerId)
  if (opts.vendorId) q = q.eq('vendor_id', opts.vendorId)
  const finished = `(${FINISHED_ORDER_STATUSES.join(',')})`
  if (opts.statuses) q = q.in('status', opts.statuses)
  if (opts.finished === true) q = q.in('status', [...FINISHED_ORDER_STATUSES])
  if (opts.finished === false) q = q.not('status', 'in', finished)
  const needle = (opts.q ?? '').replace(opts.wide ? /[^A-Za-z0-9 -]/g : /[^A-Za-z0-9-]/g, '')
  if (needle && opts.wide) {
    const cases =
      answer<{ order_id: string }[]>(
        await sb.from('support_cases').select('order_id').ilike('case_no', `%${needle}%`).limit(50),
        'reports',
      ) ?? []
    q = q.or(
      [
        `order_number.ilike."%${needle}%"`,
        `vendor_name.ilike."%${needle}%"`,
        ...(cases.length ? [`id.in.(${cases.map((c) => c.order_id).join(',')})`] : []),
      ].join(','),
    )
  } else if (needle) q = q.ilike('order_number', `%${needle.slice(0, 30)}%`)
  const from = (page - 1) * pageSize
  // one extra row tells whether another page exists
  const rows = answer<OrderRow[]>(await q.range(from, from + pageSize), 'orders') ?? []
  return { orders: rows.slice(0, pageSize), hasMore: rows.length > pageSize }
}

export async function listOrders(opts: ListOrdersOpts = {}): Promise<OrderRow[]> {
  if (opts.page) return (await listOrdersPage(opts)).orders
  const sb = await createSupabaseServerClient()
  let q = sb
    .from('orders')
    .select(COLS)
    .order('created_at', { ascending: Boolean(opts.oldestFirst) })
    .limit(opts.limit ?? 50)
  if (opts.customerId) q = q.eq('customer_id', opts.customerId)
  if (opts.vendorId) q = q.eq('vendor_id', opts.vendorId)
  if (opts.statuses) q = q.in('status', opts.statuses)
  if (opts.finished === true) q = q.in('status', [...FINISHED_ORDER_STATUSES])
  if (opts.finished === false) q = q.not('status', 'in', `(${FINISHED_ORDER_STATUSES.join(',')})`)
  return answer<OrderRow[]>(await q, 'orders') ?? []
}

export async function getOrder(id: string) {
  if (!z.uuid().safeParse(id).success) return null
  const sb = await createSupabaseServerClient()
  const order = answer<OrderRow>(
    await sb.from('orders').select(COLS).eq('id', id).maybeSingle(),
    'order',
  )
  if (!order) return null
  const [items, history, pay] = await Promise.all([
    sb.from('order_items').select(ITEM_COLS).eq('order_id', id).order('product_name'),
    sb
      .from('order_status_history')
      .select('id, from_status, to_status, reason, created_at')
      .eq('order_id', id)
      .order('id'),
    sb
      .from('payment_attempts')
      .select('provider, status, amount_kobo, created_at')
      .eq('order_id', id),
  ])
  return {
    order,
    items: answer<OrderItemRow[]>(items, 'order items') ?? [],
    history: answer<HistoryRow[]>(history, 'order history') ?? [],
    payments:
      answer<{ provider: string; status: string; amount_kobo: number; created_at: string }[]>(
        pay,
        'order payments',
      ) ?? [],
  }
}

export type Destination = {
  area: string
  zone: string | null
  street: string | null
  landmark: string | null
  spot: string | null
  instructions: string | null
  /** what the customer wrote for the rider */
  note: string | null
  receiver_name: string | null
  receiver_phone: string | null
  /** the delivery fee is not in: a shop that brings it is not told the place yet */
  fee_due: boolean
  /** the customer chose "Use my location": their moving position may be offered to the rider */
  follow?: boolean
  lat: number | null
  lng: number | null
  /** how exact the point on the map is: a pin, a known spot, or only the middle of the area */
  kind: 'pin' | 'spot' | 'area' | null
}

/** Where a delivery goes. The database decides who may see it; the receiver's number is stored encrypted and opened here. */
export async function getDestination(orderId: string): Promise<Destination | null> {
  if (!z.uuid().safeParse(orderId).success) return null
  const data = answer<
    Omit<Destination, 'receiver_phone'> & { receiver_phone_cipher: string | null }
  >(
    await (await createSupabaseServerClient()).rpc('order_destination', { p_order: orderId }),
    'where an order goes',
  )
  if (!data) return null
  const { receiver_phone_cipher, ...d } = data
  let receiver_phone: string | null = null
  try {
    receiver_phone = receiver_phone_cipher ? decryptField(receiver_phone_cipher) : null
  } catch {
    receiver_phone = null
  }
  return { ...d, receiver_phone }
}

export type OrderRider = { name: string; vehicle: string | null; plate: string | null }

/** Who carries the order right now: first name, vehicle and plate, for the customer only. */
export async function getOrderRider(orderId: string) {
  const sb = await createSupabaseServerClient()
  return answer<OrderRider>(await sb.rpc('order_rider', { p_order: orderId }), 'order rider')
}

/** The public addresses of shops, to link to them from orders. Shops that are not open to the public are left out. */
export async function shopSlugs(vendorIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(vendorIds)]
  if (ids.length === 0) return new Map()
  const { data } = await createSupabaseServiceClient()
    .from('vendors')
    .select('id, slug')
    .in('id', ids)
    .eq('status', 'approved')
  return new Map((data ?? []).map((v) => [v.id as string, v.slug as string]))
}

/**
 * The ordering customer's one-time pickup code. The database proves identity/aal2/status and hands back a nonce;
 * the code is derived here from the server-only secret. If the secret is missing we return nothing (fail closed).
 */
export async function getPickupCode(orderId: string) {
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('get_pickup_code', { p_order: orderId })
  if (error || !data) return null
  const r = data as {
    available: boolean
    nonce?: string
    registered?: boolean
    expires_at?: string
  }
  if (!r.available || !r.nonce) return null
  try {
    const code = derivePickupCode(pickupCodeSecret(), orderId, r.nonce)
    if (!r.registered) await registerPickupCode(orderId, code)
    return { code, expiresAt: r.expires_at ?? null }
  } catch (e) {
    logger.error('pickup code unavailable', { err: String(e) })
    return null
  }
}

/** Stores the hash of the derived code (only if none is stored yet). Service role; the code itself is never stored. */
async function registerPickupCode(orderId: string, code: string) {
  await createSupabaseServiceClient().rpc('pickup_code_register', {
    p_order: orderId,
    p_hash: hashPickupCode(code),
  })
}

/** Called right after a vendor marks a pickup order ready, so the hash exists before the customer opens the page. */
export async function registerPickupCodeForOrder(orderId: string) {
  const svc = createSupabaseServiceClient()
  const { data } = await svc
    .from('pickup_codes')
    .select('nonce, code_hash')
    .eq('order_id', orderId)
    .maybeSingle()
  if (!data || data.code_hash) return
  await registerPickupCode(
    orderId,
    derivePickupCode(pickupCodeSecret(), orderId, data.nonce as string),
  )
}

export async function getHandoverEvidence(orderId: string) {
  const sb = await createSupabaseServerClient()
  const { data } = await sb
    .from('handover_evidence')
    .select(
      'recipient_name, signature_png, completed_at, capture_method, typed_text, evidence_kind, arrival_detected_at',
    )
    .eq('order_id', orderId)
    .maybeSingle()
  return data as {
    recipient_name: string
    signature_png: string | null
    completed_at: string
    capture_method: 'drawn' | 'typed_acknowledgement' | 'qr'
    typed_text: string | null
    evidence_kind: 'pickup' | 'delivery'
    arrival_detected_at: string | null
  } | null
}

/** The same for the people of Creed who may look at signatures. The database writes down that they did. */
export async function staffHandoverEvidence(
  orderId: string,
): Promise<Awaited<ReturnType<typeof getHandoverEvidence>>> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('staff_get_delivery_proof', {
    p_order: orderId,
    p_purpose: 'Opened the receipt of the order',
    p_include_signature: true,
  })
  const e = data as {
    found: boolean
    kind: 'pickup' | 'delivery'
    method: 'drawn' | 'typed_acknowledgement' | 'qr'
    recipient: string
    completed_at: string
    arrival_detected_at: string | null
    signature_png_base64: string | null
  } | null
  if (!e?.found) return null
  return {
    recipient_name: e.recipient,
    signature_png: e.signature_png_base64
      ? `\\x${Buffer.from(e.signature_png_base64, 'base64').toString('hex')}`
      : null,
    completed_at: e.completed_at,
    capture_method: e.method,
    typed_text: null,
    evidence_kind: e.kind,
    arrival_detected_at: e.arrival_detected_at,
  }
}

/** Item lines for several orders at once (vendors need to know what to prepare). RLS applies. */
export async function listItemsForOrders(orderIds: string[]) {
  const map = new Map<string, OrderItemRow[]>()
  if (orderIds.length === 0) return map
  const sb = await createSupabaseServerClient()
  const rows = answer<(OrderItemRow & { order_id: string })[]>(
    await sb.from('order_items').select(ITEM_COLS).in('order_id', orderIds).order('product_name'),
    'items of orders',
  )
  for (const r of rows ?? []) {
    map.set(r.order_id, [...(map.get(r.order_id) ?? []), r])
  }
  return map
}

/**
 * The names of the customers behind a list of orders, for the shop and staff screens that already show those orders (the order
 * rows themselves were read under row security, so the caller may see them). Name only, nothing else about the customer.
 */
export async function customerNamesFor(customerIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(customerIds)].filter((id) => z.uuid().safeParse(id).success)
  const out = new Map<string, string>()
  if (ids.length === 0) return out
  const { data } = await createSupabaseServiceClient()
    .from('profiles')
    .select('id, display_name')
    .in('id', ids)
  for (const p of (data ?? []) as { id: string; display_name: string | null }[])
    if (p.display_name) out.set(p.id, p.display_name)
  return out
}
