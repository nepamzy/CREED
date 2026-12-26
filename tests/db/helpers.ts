import { Pool, type PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import { letters } from '../random'

export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

export const pool = new Pool({ connectionString: DATABASE_URL, max: 16 })

export type Aal = 'aal1' | 'aal2'
export type Principal = { id: string; aal: Aal } | null // null => anon

/** Run fn inside a transaction that is always rolled back (setup rows disappear). */
export async function withTx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('begin')
    return await fn(c)
  } finally {
    await c.query('rollback').catch(() => undefined)
    c.release()
  }
}

/**
 * Test users have a VERIFIED authenticator by default, so an "aal1" caller is someone who still owes the second step
 * (the original meaning of these tests). Pass `{ mfa: false }` for a person who never set one up: for them the
 * second step is optional.
 */
export async function createUser(
  c: PoolClient,
  label = 'u',
  opts: { mfa?: boolean } = {},
): Promise<string> {
  const id = randomUUID()
  await c.query(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '',
       now(), '{}'::jsonb, '{}'::jsonb, now(), now())`,
    [id, `${label}-${id}@example.test`],
  )
  if (opts.mfa !== false)
    await c.query(
      `insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
       values (gen_random_uuid(), $1, 'test', 'totp', 'verified', now(), now())`,
      [id],
    )
  return id
}

export async function giveRole(c: PoolClient, userId: string, role: string) {
  await c.query(
    `insert into public.role_assignments (user_id, role) values ($1, $2::public.app_role)
     on conflict do nothing`,
    [userId, role],
  )
}

export async function removeCustomerRole(c: PoolClient, userId: string) {
  await c.query(
    `update public.role_assignments set status='revoked', revoked_at=now()
     where user_id=$1 and role='customer'`,
    [userId],
  )
}

/** What a real sign-in carries: with an authenticator, also the time of its last code (`minutes` ago). */
export const claimsOf = (who: NonNullable<Principal>, minutes = 0) => ({
  sub: who.id,
  role: 'authenticated',
  aal: who.aal,
  ...(who.aal === 'aal2' && {
    amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) - minutes * 60 }],
  }),
})

/** Execute fn as the given principal (simulating a PostgREST request), then restore superuser. */
export async function as<T>(c: PoolClient, who: Principal, fn: () => Promise<T>): Promise<T> {
  if (who) {
    const claims = JSON.stringify(claimsOf(who))
    await c.query(
      `select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)`,
      [claims, who.id],
    )
    await c.query('set local role authenticated')
  } else {
    await c.query(
      `select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true)`,
    )
    await c.query('set local role anon')
  }
  try {
    return await fn()
  } finally {
    await c.query('reset role').catch(() => undefined)
  }
}

/** Run a statement that must fail; return the Postgres error (code + message). */
export async function failure(c: PoolClient, sql: string, params: unknown[] = []) {
  await c.query('savepoint sp')
  try {
    await c.query(sql, params)
  } catch (e) {
    await c.query('rollback to savepoint sp')
    return e as { code?: string; message: string; detail?: string }
  }
  await c.query('release savepoint sp')
  throw new Error(`expected statement to fail but it succeeded: ${sql}`)
}

export const PRIV_DENIED = '42501'

// ---------------------------------------------------------------------------------------------
// Batch 2 fixtures (all run as the superuser-like setup role; tests then act via `as(...)`)
// ---------------------------------------------------------------------------------------------
export type Q = { query: PoolClient['query'] }

/** An area of the shipped list. */
export async function areaId(c: Q, slug = 'city-centre'): Promise<string> {
  const r = await c.query(`select id from public.areas where slug = $1`, [slug])
  if (!r.rows[0]) throw new Error(`no area ${slug}`)
  return r.rows[0].id as string
}

export async function mkVendor(
  c: PoolClient,
  o: {
    owner?: string
    status?: 'approved' | 'suspended' | 'pending'
    name?: string
    hours?: boolean
    category?: string
    /** Where the shop stands. Without it: the middle of its area. */
    at?: { lat: number; lng: number }
  } = {},
) {
  const slug = `v-${letters(8)}`
  const cat = await c.query(`select id from public.categories where slug = $1`, [
    o.category ?? 'food',
  ])
  const v = await c.query(
    `insert into public.vendors (name, slug, status, category_id, owner_id, pickup_location_text, prep_minutes, area_id, lat, lng)
     values ($1, $2, $3, $4, $5, 'Sample pickup point (placeholder)', 15, $6, $7, $8) returning id, slug`,
    [
      o.name ?? `Vendor ${slug}`,
      slug,
      o.status ?? 'approved',
      cat.rows[0].id,
      o.owner ?? null,
      await areaId(c),
      o.at?.lat ?? null,
      o.at?.lng ?? null,
    ],
  )
  const id = v.rows[0].id as string
  if (o.owner) {
    await c.query(
      `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1, $2, 'owner')`,
      [id, o.owner],
    )
    await giveRole(c, o.owner, 'vendor_owner')
  }
  if (o.hours !== false) {
    for (let d = 0; d < 7; d++) {
      await c.query(
        `insert into public.store_hours (vendor_id, weekday, opens, closes) values ($1, $2, '00:00', '23:59:59')`,
        [id, d],
      )
    }
  }
  return { id, slug: v.rows[0].slug as string }
}

export async function mkProduct(
  c: PoolClient,
  vendorId: string,
  o: {
    name?: string
    price?: number
    stock?: number | null
    available?: boolean
    status?: 'active' | 'archived'
  } = {},
) {
  const r = await c.query(
    `insert into public.products (vendor_id, name, price_kobo, stock_quantity, is_available, status)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [
      vendorId,
      o.name ?? `Product ${letters(6)}`,
      o.price ?? 100000,
      o.stock === undefined ? null : o.stock,
      o.available ?? true,
      o.status ?? 'active',
    ],
  )
  return r.rows[0].id as string
}

export async function mkOptionGroup(
  c: PoolClient,
  productId: string,
  o: {
    name?: string
    min?: number
    max?: number
    options: { name: string; delta: number; available?: boolean }[]
  },
) {
  const g = await c.query(
    `insert into public.product_option_groups (product_id, name, min_select, max_select) values ($1, $2, $3, $4) returning id`,
    [productId, o.name ?? 'Group', o.min ?? 0, o.max ?? 1],
  )
  const ids: string[] = []
  for (const opt of o.options) {
    const r = await c.query(
      `insert into public.product_options (group_id, name, price_delta_kobo, is_available) values ($1, $2, $3, $4) returning id`,
      [g.rows[0].id, opt.name, opt.delta, opt.available ?? true],
    )
    ids.push(r.rows[0].id)
  }
  return { groupId: g.rows[0].id as string, optionIds: ids }
}

export async function mkDeliveryPoint(
  c: PoolClient,
  o: { active?: boolean; label?: string; lat?: number; lng?: number; radius?: number } = {},
) {
  const r = await c.query(
    `insert into public.approved_delivery_points (label, is_active, lat, lng, geofence_radius_m, area_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [
      o.label ?? `Sample point ${letters(4)} (placeholder)`,
      o.active ?? true,
      o.lat ?? null,
      o.lng ?? null,
      o.radius ?? null,
      await areaId(c),
    ],
  )
  return r.rows[0].id as string
}

/** A saved address of a customer, at one of the named places when `spot` is given. */
export async function mkAddress(
  c: PoolClient,
  user: string,
  o: { spot?: string | null; at?: { lat: number; lng: number } | null; area?: string } = {},
) {
  const r = await c.query(
    `insert into public.customer_addresses (user_id, label, area_id, spot_id, street, receiver_name, lat, lng)
     values ($1, 'Home', $2, $3, 'Sample street 1', 'Test Receiver', $4, $5) returning id`,
    [user, await areaId(c, o.area), o.spot ?? null, o.at?.lat ?? null, o.at?.lng ?? null],
  )
  return r.rows[0].id as string
}

/** Delivery is only offered while Creed has a rider. Makes sure there is one. */
export async function ensurePoolRider(c: PoolClient) {
  const r = await c.query(
    `select 1 from public.rider_profiles where in_pool and status = 'approved' limit 1`,
  )
  if (r.rowCount) return
  const id = await createUser(c, 'poolrider')
  await giveRole(c, id, 'rider')
  await c.query(
    `insert into public.rider_profiles (user_id, full_name, contact_phone, status, in_pool) values ($1, 'Pool Rider', '08000000001', 'approved', true)`,
    [id],
  )
}

export async function setSetting(c: Q, key: string, value: unknown) {
  await c.query(
    `insert into public.platform_settings (key, value) values ($1, $2::jsonb)
     on conflict (key) do update set value = excluded.value`,
    [key, JSON.stringify(value)],
  )
}

/** Known prices, so sums are the same in every run: one price for every trip, whatever the distance. */
export async function fixPricing(c: Q, o: { delivery?: number } = {}) {
  await setSetting(c, 'delivery_base_kobo', o.delivery ?? 50000)
  await setSetting(c, 'delivery_per_km_kobo', 0)
  await setSetting(c, 'vendor_commission_bps', 450)
  await setSetting(c, 'ordering_open', true)
}

export const AAL2 = (id: string): NonNullable<Principal> => ({ id, aal: 'aal2' })
export const AAL1 = (id: string): NonNullable<Principal> => ({ id, aal: 'aal1' })

export async function addToCart(
  c: PoolClient,
  who: Principal,
  product: string,
  qty = 1,
  options: string[] = [],
  replace = false,
) {
  return as(
    c,
    who,
    async () =>
      (
        await c.query(`select public.cart_add_item($1, $2, $3::uuid[], $4) as r`, [
          product,
          qty,
          options,
          replace,
        ])
      ).rows[0].r,
  )
}

/** What the checkout page sends: every shop in the cart with the same way of getting it, and the address when it is brought. */
export async function checkoutInput(
  c: PoolClient,
  user: string,
  fulfilment: 'pickup' | 'delivery',
  spot: string | null,
) {
  const shops = await c.query(
    `select distinct p.vendor_id from public.cart_items i join public.carts k on k.id = i.cart_id
       join public.products p on p.id = i.product_id where k.user_id = $1`,
    [user],
  )
  if (fulfilment === 'delivery') await ensurePoolRider(c)
  return {
    choices: JSON.stringify(
      Object.fromEntries(shops.rows.map((r) => [r.vendor_id as string, fulfilment])),
    ),
    address: fulfilment === 'delivery' ? await mkAddress(c, user, { spot }) : null,
  }
}

/** Places an order for everything in the cart; gives back the id of the first one. `spot` is a named place (mkDeliveryPoint). */
export async function createOrderAs(
  c: PoolClient,
  who: Principal,
  fulfilment: 'pickup' | 'delivery' = 'pickup',
  spot: string | null = null,
  key?: string,
) {
  await setSetting(c, 'ordering_open', true)
  const input = await checkoutInput(c, who!.id, fulfilment, spot)
  return as(
    c,
    who,
    async () =>
      (
        await c.query(`select public.create_orders($1::jsonb, $2, $3) as r`, [
          input.choices,
          input.address,
          key ?? `key-${randomUUID()}`,
        ])
      ).rows[0].r.orders[0].id as string,
  )
}

/** The bill of the checkout page for everything in the cart (first shop, plus every problem). */
export async function quoteAs(
  c: PoolClient,
  who: Principal,
  fulfilment: 'pickup' | 'delivery' = 'pickup',
  spot: string | null = null,
) {
  const input = await checkoutInput(c, who!.id, fulfilment, spot)
  const q = await as(
    c,
    who,
    async () =>
      (
        await c.query(`select public.checkout_preview($1::jsonb, $2) as q`, [
          input.choices,
          input.address,
        ])
      ).rows[0].q,
  )
  return { ...(q.groups[0] ?? {}), ...q, groups: q.groups, problems: q.problems }
}

/** Deletes rows and everything that points to them, table by table along the foreign keys. */
async function deleteDeep(c: PoolClient, table: string, column: string, ids: unknown[], depth = 0) {
  if (!ids.length || depth > 8) return
  const refs = await c.query(
    `select con.conrelid::regclass::text child, a.attname child_col, fa.attname parent_col
       from pg_constraint con
       join pg_attribute a on a.attrelid = con.conrelid and a.attnum = con.conkey[1]
       join pg_attribute fa on fa.attrelid = con.confrelid and fa.attnum = con.confkey[1]
      where con.contype = 'f' and con.confrelid = $1::regclass and con.conrelid <> con.confrelid
        and con.conrelid::regclass::text not like 'cron.%'`,
    [table],
  )
  for (const r of refs.rows as { child: string; child_col: string; parent_col: string }[]) {
    const keys = await c.query(
      `select distinct ${r.parent_col}::text k from ${table} where ${column}::text = any($1::text[])`,
      [ids],
    )
    // people named in the margin of a row that belongs to somebody else (who approved, who wrote) are only taken out
    const nullable = await c.query(
      `select not a.attnotnull ok from pg_attribute a where a.attrelid = $1::regclass and a.attname = $2`,
      [r.child, r.child_col],
    )
    const list = keys.rows.map((k) => k.k as string).filter(Boolean)
    if (!list.length) continue
    if (table === 'auth.users' && nullable.rows[0].ok)
      await c.query(
        `update ${r.child} set ${r.child_col} = null where ${r.child_col}::text = any($1::text[])`,
        [list],
      )
    else await deleteDeep(c, r.child, r.child_col, list, depth + 1)
  }
  await c.query(`delete from ${table} where ${column}::text = any($1::text[])`, [ids])
}

/** Delete committed fixtures (used by concurrency tests only). Bypasses immutability triggers on purpose. */
export async function purge(
  c: PoolClient,
  o: { users?: string[]; vendors?: string[]; points?: string[] },
) {
  await c.query(`set session_replication_role = replica`)
  try {
    await deleteDeep(c, 'public.orders', 'customer_id', o.users ?? [])
    await deleteDeep(c, 'public.orders', 'vendor_id', o.vendors ?? [])
    await deleteDeep(c, 'public.vendors', 'id', o.vendors ?? [])
    await deleteDeep(c, 'auth.users', 'id', o.users ?? [])
    await deleteDeep(c, 'public.approved_delivery_points', 'id', o.points ?? [])
    // committed rider fixtures make a test version of the rider terms current; put the shipped one back
    await c.query(
      `update public.platform_settings set value = '"creed-1"'::jsonb where key = 'rider_terms_current_version'`,
    )
  } finally {
    await c.query(`set session_replication_role = origin`)
  }
}

/** Run fn as the service role (the webhook/verify path). */
export async function svc<T>(c: PoolClient, fn: () => Promise<T>): Promise<T> {
  await c.query('set local role service_role')
  try {
    return await fn()
  } finally {
    // after an error the transaction refuses everything; the error itself is what the test wants to see
    await c.query('reset role').catch(() => undefined)
  }
}

export const PNG = (n = 600) =>
  Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(n, 7)])

/** Prepare a payment as the customer and return {reference, amount_kobo}. */
export async function prepare(c: PoolClient, who: Principal, order: string) {
  return as(
    c,
    who,
    async () =>
      (await c.query(`select public.payment_prepare($1) as r`, [order])).rows[0].r as {
        reference: string
        amount_kobo: number
        currency: string
      },
  )
}

export async function applyEvent(
  c: PoolClient,
  id: string,
  type: string,
  reference: string,
  amount: number,
  currency = 'NGN',
) {
  return svc(
    c,
    async () =>
      (
        await c.query(`select public.payment_apply_event($1,$2,$3,$4,$5,'{}'::jsonb) as r`, [
          id,
          type,
          reference,
          amount,
          currency,
        ])
      ).rows[0].r as string,
  )
}

/** Drive an order to PAID through the real payment path. */
export async function payOrder(c: PoolClient, who: Principal, order: string) {
  const t = await prepare(c, who, order)
  const out = await applyEvent(
    c,
    `evt-${randomUUID()}`,
    'charge.success',
    t.reference,
    t.amount_kobo,
  )
  if (out !== 'paid') throw new Error(`expected paid, got ${out}`)
  return t
}
