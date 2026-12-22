// Fills the LOCAL database with made-up shops, items, orders and people, so the app can be looked at and tested.
// It refuses to run anywhere else. Passwords are random and written to .demo-login.json, which is never committed.
// Usage: pnpm demo   (after pnpm db:reset)
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createClient } from '@supabase/supabase-js'
import pg from 'pg'
import sharp from 'sharp'
import { BUYERS, SHOPS } from './demo-shops.mjs'

const url = process.env.SUPABASE_URL ?? ''
const dbUrl = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
const local = /^\w+:\/\/([^@/]*@)?(127\.0\.0\.1|localhost)[:/]/
if (!local.test(url) || !local.test(dbUrl)) {
  console.error('Refusing to run: this is only for the database on your own computer.')
  process.exit(1)
}
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})
const db = new pg.Client({ connectionString: dbUrl })
await db.connect()
const q = async (sql, args = []) => (await db.query(sql, args)).rows
const one = async (sql, args = []) => (await q(sql, args))[0]
if ((await one(`select count(*)::int as n from public.vendors`)).n > 0) {
  console.error('There are shops in this database already. Run pnpm db:reset first.')
  process.exit(1)
}
// people left over from a run that stopped half way
await q(`delete from auth.users where email like '%@demo.creed.test'`)

// the same numbers every time, so pictures of the app can be compared
let turn = 7
const chance = () => {
  turn = (turn * 16807) % 2147483647
  return turn / 2147483647
}
const pick = (list) => list[Math.floor(chance() * list.length)]

const password = `Creed-${randomBytes(9).toString('base64url')}7a`
async function person(key, name, role) {
  const email = `${key}@demo.creed.test`
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { adult_declared: true },
  })
  if (error) throw new Error(`${email}: ${error.message}`)
  await q(`update public.profiles set display_name = $2 where id = $1`, [data.user.id, name])
  if (role)
    await q(`insert into public.role_assignments (user_id, role) values ($1, $2) on conflict do nothing`, [
      data.user.id,
      role,
    ])
  return data.user.id
}
/** Shops, riders and staff do not buy. */
const notCustomer = (id) =>
  q(`update public.role_assignments set status = 'revoked', revoked_at = now() where user_id = $1 and role = 'customer'`, [id])

const people = {
  customer: await person('customer', 'Aisha Bello', null),
  admin: await person('admin', 'Creed Admin', 'platform_admin'),
  support: await person('support', 'Creed Support', 'support_agent'),
}
await notCustomer(people.admin)
await notCustomer(people.support)

const area = async (name) =>
  one(`select id, lat, lng from public.areas where name = $1 and zone <> 'Zaria'`, [name])
const category = async (slug) => (await one(`select id from public.categories where slug = $1`, [slug])).id

// ---- shops and items -------------------------------------------------------------------------------------------------
const items = []
for (const [i, s] of SHOPS.entries()) {
  const owner = await person(i === 2 ? 'shop' : `shop-${s.slug}`, `${s.name} owner`, 'vendor_owner')
  await notCustomer(owner)
  if (i === 2) people.shop = owner
  const a = await area(s.area)
  const main = await category(s.category)
  const { id } = await one(
    `insert into public.vendors (name, slug, status, category_id, owner_id, description, pickup_location_text, prep_minutes, contact_phone,
        area_id, lat, lng, delivery_by, free_delivery_over_kobo, created_at, approved_at)
     values ($1, $2, 'approved', $3, $4, $5, $6, $7, '08000000000', $8, $9, $10, 'creed', $11, now() - interval '70 days', now() - interval '69 days') returning id`,
    [
      s.name, s.slug, main, owner, s.about, `Shop ${i + 3}, main road, ${s.area}`, s.category === 'food' ? 30 : 20,
      a.id, a.lat + (chance() - 0.5) / 180, a.lng + (chance() - 0.5) / 180, s.free ? s.free * 100 : null,
    ],
  )
  await q(`insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1, $2, 'owner')`, [id, owner])
  for (const c of s.extra ?? [])
    await q(`insert into public.vendor_categories (vendor_id, category_id) values ($1, $2) on conflict do nothing`, [id, await category(c)])
  for (let d = 0; d < 7; d++)
    await q(`insert into public.store_hours (vendor_id, weekday, opens, closes) values ($1, $2, $3, $4)`, [id, d, process.env.DEMO_ALWAYS_OPEN ? '00:00' : s.hours[0], process.env.DEMO_ALWAYS_OPEN ? '23:59:59' : s.hours[1]])
  // the picture at the top of the shop: three of its items side by side
  const strip = await Promise.all(
    s.items.slice(0, 3).map(async (it, n) => ({
      input: await sharp(`public/catalogue/${it[2]}.jpg`).resize(500, 480, { fit: 'cover' }).toBuffer(),
      left: n * 500,
      top: 0,
    })),
  )
  const banner = await sharp({ create: { width: 1500, height: 480, channels: 3, background: '#fef3f7' } })
    .composite(strip).jpeg({ quality: 80 }).toBuffer()
  await q(`insert into public.vendor_banners (vendor_id, jpeg) values ($1, $2)`, [id, banner])

  for (const [n, [name, naira, photo, o = {}]] of s.items.entries()) {
    const p = await one(
      `insert into public.products (vendor_id, name, description, section, price_kobo, stock_quantity, sort_order, category_id, unit, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - make_interval(hours => $10)) returning id`,
      [id, name, o.text ?? null, o.section ?? null, naira * 100, o.stock ?? null, n, o.category ? await category(o.category) : main, o.unit ?? null, Math.round(20 + chance() * 1400)],
    )
    const jpeg = await sharp(readFileSync(`public/catalogue/${photo}.jpg`)).resize(900, 900, { fit: 'cover' }).jpeg({ quality: 82 }).toBuffer()
    await q(`insert into public.product_images (product_id, jpeg) values ($1, $2)`, [p.id, jpeg])
    if (o.deal)
      await q(
        `update public.products set deal_price_kobo = $2, deal_starts_at = now() - interval '1 day', deal_ends_at = now() + make_interval(hours => $3) where id = $1`,
        [p.id, o.deal * 100, Math.round(9 + chance() * 90)],
      )
    for (const [min, price] of o.bulk ?? [])
      await q(`insert into public.product_bulk_prices (product_id, min_qty, unit_price_kobo) values ($1, $2, $3)`, [p.id, min, price * 100])
    for (const [g, group] of (o.options ?? []).entries()) {
      const made = await one(
        `insert into public.product_option_groups (product_id, name, min_select, max_select, sort_order) values ($1, $2, $3, $4, $5) returning id`,
        [p.id, group.name, group.min, group.max, g],
      )
      for (const [x, [label, extra]] of group.options.entries())
        await q(`insert into public.product_options (group_id, name, price_delta_kobo, sort_order) values ($1, $2, $3, $4)`, [made.id, label, extra, x])
    }
    items.push({ id: p.id, vendor: id, shop: s, name, kobo: naira * 100, sold: o.sold ?? 0 })
  }
}

// ---- people who bought, and what they said ----------------------------------------------------------------------------
const buyers = []
for (const [i, name] of BUYERS.entries()) buyers.push(await person(`buyer${i + 1}`, name, null))
const areas = await q(`select id, name, zone from public.areas where is_active and zone <> 'Zaria' order by sort_order limit 18`)
let number = 0
async function finishedOrder(who, vendor, shopName, lines, daysAgo, place) {
  const total = lines.reduce((n, l) => n + l.kobo * l.quantity, 0)
  const fee = 70000 + Math.round(chance() * 8) * 13000
  const commission = Math.round(total * 0.05)
  const when = `now() - make_interval(hours => ${Math.round(daysAgo * 24 + chance() * 10)})`
  number += 1
  const order = await one(
    `insert into public.orders (order_number, customer_id, vendor_id, vendor_name, fulfilment, delivery_point_label, status, items_total_kobo, delivery_fee_kobo,
        platform_fee_kobo, total_kobo, idempotency_key, payment_timing, checkout_id, area_id, delivery_by, distance_m, delivery_cost_kobo, rider_pay_kobo,
        commission_bps, commission_kobo, vendor_due_kobo, created_at)
     values ($1, $2, $3, $4, 'delivery', $5, 'COMPLETED', $6, $7, 0, $8, $9, $10, $11, $12, 'creed', $13, $7, $14, 500, $15, $16, ${when}) returning id`,
    [
      `CRD-D${String(number).padStart(5, '0')}`, who, vendor, shopName, place.name, total, fee, total + fee, `demo-${randomUUID()}`,
      chance() > 0.45 ? 'on_delivery' : 'now', randomUUID(), place.id, Math.round(1200 + chance() * 9000), Math.round(fee * 0.8), commission, total - commission,
    ],
  )
  for (const l of lines)
    await q(
      `insert into public.order_items (order_id, product_id, product_name, base_price_kobo, unit_price_kobo, quantity, line_total_kobo) values ($1, $2, $3, $4, $4, $5, $6)`,
      [order.id, l.id, l.name, l.kobo, l.quantity, l.kobo * l.quantity],
    )
  return order.id
}
for (let day = 59; day >= 0; day--) {
  // the shop front grows a little every week
  const today = Math.round(3 + (59 - day) / 9 + chance() * 4)
  for (let k = 0; k < today; k++) {
    const first = pick(items)
    const lines = [{ ...first, quantity: 1 + Math.floor(chance() * 2.4) }]
    const more = items.filter((x) => x.vendor === first.vendor && x.id !== first.id)
    if (chance() > 0.5 && more.length) lines.push({ ...pick(more), quantity: 1 })
    await finishedOrder(pick(buyers), first.vendor, first.shop.name, lines, day, pick(areas))
  }
}
for (const s of SHOPS) {
  const own = items.filter((x) => x.shop === s)
  for (const [n, [rating, comment]] of s.reviews.entries()) {
    const it = own[n % Math.min(own.length, 3)]
    const who = buyers[(n * 5 + s.name.length) % buyers.length]
    const order = await finishedOrder(who, it.vendor, s.name, [{ ...it, quantity: 1 }], 3 + n * 6, pick(areas))
    await q(
      `insert into public.reviews (order_id, vendor_id, customer_id, rating, comment, created_at) values ($1, $2, $3, $4, $5, now() - make_interval(days => $6))`,
      [order, it.vendor, who, rating, comment, 2 + n * 6],
    )
  }
}
for (const x of items) await q(`update public.products set sold_count = $2 where id = $1`, [x.id, x.sold])

// ---- two riders, a second address, a promo code -----------------------------------------------------------------------
for (const [key, name, vehicle, plate, where] of [
  ['rider', 'Sani Garba', 'motorcycle', 'KAD 412 QK', 'Kawo'],
  ['rider2', 'John Peter', 'tricycle', 'KAD 220 XA', 'Barnawa'],
]) {
  const id = await person(key, name, 'rider')
  await notCustomer(id)
  await q(
    `insert into public.rider_profiles (user_id, status, full_name, contact_phone, in_pool, vehicle_type, plate, area_id) values ($1, 'approved', $2, '08000000001', true, $3, $4, $5)`,
    [id, name, vehicle, plate, (await area(where)).id],
  )
  if (key === 'rider') people.rider = id
}
const malali = await area('Malali')
await q(
  `insert into public.customer_addresses (user_id, label, area_id, street, landmark, lat, lng, is_default) values ($1, 'Home', $2, '14 Rabah Road, blue gate', 'Behind the filling station', $3, $4, true)`,
  [people.customer, malali.id, malali.lat + 0.0021, malali.lng - 0.0014],
)
await q(
  `insert into public.promo_codes (code, kind, percent_bps, max_discount_kobo, min_spend_kobo, first_order_only, created_by) values ('WELCOME10', 'percent', 1000, 200000, 300000, true, $1)`,
  [people.admin],
)
await db.end()

const logins = Object.fromEntries(Object.keys(people).map((k) => [k, `${k}@demo.creed.test`]))
writeFileSync('.demo-login.json', JSON.stringify({ password, ...logins }, null, 2))
console.log(`${SHOPS.length} shops, ${items.length} items, ${number} finished orders.`)
console.log('Sign-in names and the password are in .demo-login.json')
