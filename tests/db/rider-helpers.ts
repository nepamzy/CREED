import type { PoolClient } from 'pg'
import {
  derivePickupCode,
  hashPickupCode,
} from '../../src/server/modules/orders-and-state-machine/pickup-code'
import {
  AAL2,
  addToCart,
  as,
  createOrderAs,
  createUser,
  failure,
  fixPricing,
  giveRole,
  mkDeliveryPoint,
  mkProduct,
  mkVendor,
  payOrder,
  PNG,
  svc,
  type Principal,
} from './helpers'

/** SYNTHETIC coordinates (Gulf of Guinea, "Null Island" area) - deliberately not any real place. */
export const SYNTH = { lat: 0.0, lng: 0.0 }
export const POINT = { lat: 0.01, lng: 0.01, radius: 60 }

export const APPROVED_FIXTURE_TERMS = 'test-approved-fixture-1'

/**
 * TEST-ONLY fixture (Batch 5, A8): installs a clearly synthetic NON-placeholder terms version and makes it current, so
 * rider operations can be exercised. The shipped version stays the default outside tests. Use inside a rolled-back transaction (or restore the setting afterwards).
 */
export async function installApprovedTerms(c: PoolClient) {
  await c.query(
    `insert into public.rider_terms_versions (version, title, body, is_placeholder)
       values ($1, 'TEST FIXTURE - not real terms', 'Synthetic test fixture.', false)
     on conflict (version) do nothing`,
    [APPROVED_FIXTURE_TERMS],
  )
  await c.query(
    `update public.platform_settings set value = to_jsonb($1::text) where key='rider_terms_current_version'`,
    [APPROVED_FIXTURE_TERMS],
  )
  return APPROVED_FIXTURE_TERMS
}

/** The current version; installs the approved fixture first (so riders made by these helpers can act). */
export async function currentTermsVersion(c: PoolClient) {
  await installApprovedTerms(c)
  return (
    await c.query(
      `select value #>> '{}' v from public.platform_settings where key='rider_terms_current_version'`,
    )
  ).rows[0].v as string
}

/** An approved rider. Optionally with terms acknowledged and an active shift. */
export async function mkRider(
  c: PoolClient,
  o: {
    terms?: boolean
    active?: boolean
    status?: 'approved' | 'suspended' | 'pending'
    role?: boolean
  } = {},
) {
  await installApprovedTerms(c) // riders made here can act; tests of the placeholder rule switch back explicitly
  const id = await createUser(c, 'rider')
  if (o.role !== false) await giveRole(c, id, 'rider')
  await c.query(
    `insert into public.rider_profiles (user_id, full_name, contact_phone, status, in_pool) values ($1,'Test Rider','08000000000',$2,true)`,
    [id, o.status ?? 'approved'],
  )
  if (o.terms ?? true)
    await c.query(
      `insert into public.rider_terms_acknowledgements (user_id, version) values ($1,$2)`,
      [id, await currentTermsVersion(c)],
    )
  let shift: string | null = null
  if (o.active ?? true)
    shift = (
      await c.query(`insert into public.rider_shifts (rider_id) values ($1) returning id`, [id])
    ).rows[0].id as string
  return { id, shift }
}

export const rider = (id: string) => AAL2(id)

export const callJson = async (
  c: PoolClient,
  who: Principal,
  sql: string,
  params: unknown[] = [],
) => as(c, who, async () => (await c.query(sql, params)).rows[0].r)

export const callFails = (c: PoolClient, who: Principal, sql: string, params: unknown[] = []) =>
  as(c, who, () => failure(c, sql, params))

export const vendorAct = (
  c: PoolClient,
  who: Principal,
  order: string,
  action: string,
  reason: string | null = null,
) =>
  as(
    c,
    who,
    async () =>
      (await c.query(`select public.vendor_transition_order($1,$2,$3) r`, [order, action, reason]))
        .rows[0].r as string,
  )

/** A shop, a customer and a paid DELIVERY order; with `ready` it is taken to AWAITING_RIDER through the real path. */
export async function deliveryOrder(
  c: PoolClient,
  o: { ready?: boolean; shop?: Awaited<ReturnType<typeof mkShop>> } = {},
) {
  const shop = o.shop ?? (await mkShop(c))
  const cust = await createUser(c, 'cust')
  await addToCart(c, AAL2(cust), shop.product, 1)
  const order = await createOrderAs(c, AAL2(cust), 'delivery', shop.point)
  await payOrder(c, AAL2(cust), order)
  if (o.ready ?? true) {
    await vendorAct(c, AAL2(shop.owner), order, 'accept')
    await vendorAct(c, AAL2(shop.owner), order, 'start_preparing')
    await vendorAct(c, AAL2(shop.owner), order, 'mark_ready')
  }
  return { ...shop, cust, order }
}

export async function mkShop(c: PoolClient) {
  await fixPricing(c, { delivery: 50000 })
  const owner = await createUser(c, 'owner')
  const v = await mkVendor(c, { owner, at: SYNTH })
  const product = await mkProduct(c, v.id, { price: 150000, stock: 100 })
  const point = await mkDeliveryPoint(c, { lat: POINT.lat, lng: POINT.lng, radius: POINT.radius })
  return { owner, vendor: v.id, product, point }
}

export const accept = (c: PoolClient, rid: string, order: string) =>
  callJson(c, rider(rid), `select public.rider_accept_order($1) r`, [order]) as Promise<{
    assignment_id: string
    slot: number
    already_assigned: boolean
  }>

export const orderStatus = async (c: PoolClient, order: string) =>
  (await c.query(`select status from public.orders where id=$1`, [order])).rows[0].status as string

/**
 * Leftover rows from earlier browser runs would break tests that count rows globally. Inside the test's own
 * transaction (rolled back afterwards) clear rider-related data and park in-flight orders.
 */
export async function isolateRiderData(c: PoolClient) {
  await c.query(`set local session_replication_role = replica`)
  for (const t of [
    'delivery_proof_sessions',
    'assignment_tokens',
    'rider_issues',
    'rider_location_current',
    'rider_location_history',
    'delivery_assignments',
  ])
    await c.query(`delete from public.${t}`)
  await c.query(
    `update public.orders set status='CANCELLED' where status in ('AWAITING_RIDER','RIDER_ASSIGNED','PICKED_UP_BY_RIDER','EN_ROUTE','ARRIVAL_DETECTED')`,
  )
  await c.query(`set local session_replication_role = origin`)
}
export async function isoTx<T>(fn: (c: PoolClient) => Promise<T>) {
  const { withTx } = await import('./helpers')
  return withTx(async (c) => {
    await isolateRiderData(c)
    return fn(c)
  })
}

/** SYNTHETIC fix ~33 m from the synthetic delivery point (geofence radius 60 m). */
export const INSIDE = { lat: POINT.lat + 0.0003, lng: POINT.lng }

export const postFix = (
  c: PoolClient,
  rid: string,
  f: { lat: number; lng: number; accuracy?: number },
) =>
  callJson(c, rider(rid), `select public.rider_post_location($1,$2,$3, now()) r`, [
    f.lat,
    f.lng,
    f.accuracy ?? 10,
  ]) as Promise<{ accepted: boolean; reason?: string; arrivals_detected?: number }>

/** The photos a parcel needs before it may move on. Put straight in: what is under test elsewhere is not the camera. */
export const photos = (c: PoolClient, order: string, ...stages: ('packed' | 'handover')[]) =>
  c.query(
    `insert into app_private.delivery_photos (order_id, stage, jpeg, taken_by)
     select $1, s, decode('ffd8ffe000104a464946' || repeat('00', 600), 'hex'), gen_random_uuid() from unnest($2::text[]) s on conflict do nothing`,
    [order, stages],
  )

/** The person bringing it has called, the customer can receive it, and both photos are there. */
export async function readyToGo(c: PoolClient, who: Principal, order: string) {
  await callJson(c, who, `select public.delivery_call_yes($1) r`, [order])
  await photos(c, order, 'packed', 'handover')
}

/** The shop shows a code and the rider scans it: from here on the rider carries the parcel. */
export async function collect(c: PoolClient, owner: string, rid: string, order: string) {
  await readyToGo(c, rider(rid), order)
  const { token } = await callJson(
    c,
    AAL2(owner),
    `select public.vendor_issue_pickup_token($1) r`,
    [order],
  )
  const r = await callJson(c, rider(rid), `select public.rider_confirm_pickup($1) r`, [token])
  if (!r.ok) throw new Error(`the rider did not get the parcel: ${r.reason}`)
}

/** A paid delivery order carried all the way to ARRIVAL_DETECTED through the real server paths. */
export async function journeyToArrival(
  c: PoolClient,
  o: { shop?: Awaited<ReturnType<typeof mkShop>>; rider?: { id: string } } = {},
) {
  const x = await deliveryOrder(c, { shop: o.shop })
  const r = o.rider ?? (await mkRider(c))
  const a = await accept(c, r.id, x.order)
  await collect(c, x.owner, r.id, x.order)
  await callJson(c, rider(r.id), `select public.rider_start_route($1) r`, [a.assignment_id])
  const fix = await postFix(c, r.id, INSIDE)
  if (!fix.accepted || fix.arrivals_detected !== 1) throw new Error('arrival was not detected')
  return { ...x, r, a }
}

// ---- the three ways to finish at the door ------------------------------------------------------------------------------
type Finished = Promise<{ ok: boolean; reason?: string }>
type Code = Promise<{ token: string; expires_at: string }>

export const SIGN = `select public.rider_delivery_complete($1,$2,$3,$4,$5) r`
/** The customer and the rider sign on the rider's phone. The app compares the signatures and then calls this with the server's key. */
export const signAtDoor = (
  c: PoolClient,
  rid: string,
  order: string,
  o: { name?: string; customer?: Buffer | null; rider?: Buffer | null } = {},
): Finished =>
  svc(
    c,
    async () =>
      (
        await c.query(SIGN, [
          rid,
          order,
          o.name ?? 'Ada Test',
          o.customer === undefined ? PNG() : o.customer,
          o.rider === undefined ? PNG(700) : o.rider,
        ])
      ).rows[0].r,
  )
/** The customer shows a code and the rider scans it. */
export const customerCode = (c: PoolClient, cust: string, order: string) =>
  callJson(c, AAL2(cust), `select public.customer_qr_open($1) r`, [order]) as Code
export const riderScans = (c: PoolClient, rid: string, order: string, token: string) =>
  callJson(c, rider(rid), `select public.rider_qr_scan($1,$2) r`, [order, token]) as Finished
/** The rider shows a code and the customer scans it. */
export const riderCode = (c: PoolClient, rid: string, order: string) =>
  callJson(c, rider(rid), `select public.rider_qr_open($1) r`, [order]) as Code
export const customerScans = (c: PoolClient, cust: string, order: string, token: string) =>
  callJson(c, AAL2(cust), `select public.customer_qr_confirm($1,$2) r`, [order, token]) as Finished

export const TEST_PICKUP_SECRET = 'test-only-pickup-secret-0123456789abcdef'

/** A paid PICKUP order taken to PICKUP_AWAITING_HANDOVER, plus the customer's registered code (as the app server does). */
export async function pickupAtHandover(c: PoolClient) {
  const shop = await mkShop(c)
  const cust = await createUser(c, 'cust')
  await addToCart(c, AAL2(cust), shop.product, 1)
  const order = await createOrderAs(c, AAL2(cust), 'pickup', null)
  await payOrder(c, AAL2(cust), order)
  for (const a of ['accept', 'start_preparing', 'mark_ready'])
    await vendorAct(c, AAL2(shop.owner), order, a)
  const r = await callJson(c, AAL2(cust), `select public.get_pickup_code($1) r`, [order])
  const code = derivePickupCode(TEST_PICKUP_SECRET, order, r.nonce as string)
  await svc(c, () =>
    c.query(`select public.pickup_code_register($1,$2)`, [order, hashPickupCode(code)]),
  )
  return { ...shop, cust, order, code }
}
