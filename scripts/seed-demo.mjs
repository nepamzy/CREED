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
  global: { headers: { 'x-creed-door': process.env.SUPABASE_DOOR_KEY ?? '' } },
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
    await q(
      `insert into public.role_assignments (user_id, role) values ($1, $2) on conflict do nothing`,
      [data.user.id, role],
    )
  return data.user.id
}
/** Shops, riders and staff do not buy. */
const notCustomer = (id) =>
  q(
    `update public.role_assignments set status = 'revoked', revoked_at = now() where user_id = $1 and role = 'customer'`,
    [id],
  )

const people = {
  customer: await person('customer', 'Aisha Bello', null),
  admin: await person('admin', 'Creed Admin', 'platform_admin'),
  support: await person('support', 'Creed Support', 'support_agent'),
  money: await person('money', 'Creed Accounts', 'finance_admin'),
}
await notCustomer(people.admin)
await notCustomer(people.support)
await notCustomer(people.money)

const area = async (name) =>
  one(`select id, lat, lng from public.areas where name = $1 and zone <> 'Zaria'`, [name])
const category = async (slug) =>
  (await one(`select id from public.categories where slug = $1`, [slug])).id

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
      s.name,
      s.slug,
      main,
      owner,
      s.about,
      `Shop ${i + 3}, main road, ${s.area}`,
      s.category === 'food' ? 30 : 20,
      a.id,
      a.lat + (chance() - 0.5) / 180,
      a.lng + (chance() - 0.5) / 180,
      s.free ? s.free * 100 : null,
    ],
  )
  await q(
    `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1, $2, 'owner')`,
    [id, owner],
  )
  for (const c of s.extra ?? [])
    await q(
      `insert into public.vendor_categories (vendor_id, category_id) values ($1, $2) on conflict do nothing`,
      [id, await category(c)],
    )
  for (let d = 0; d < 7; d++)
    await q(
      `insert into public.store_hours (vendor_id, weekday, opens, closes) values ($1, $2, '00:00', '23:59:59')`,
      [id, d],
    )
  // the picture at the top of the shop: three of its items side by side
  const strip = await Promise.all(
    s.items.slice(0, 3).map(async (it, n) => ({
      input: await sharp(`public/catalogue/${it[2]}.jpg`)
        .resize(500, 480, { fit: 'cover' })
        .toBuffer(),
      left: n * 500,
      top: 0,
    })),
  )
  const banner = await sharp({
    create: { width: 1500, height: 480, channels: 3, background: '#fef3f7' },
  })
    .composite(strip)
    .jpeg({ quality: 80 })
    .toBuffer()
  await q(`insert into public.vendor_banners (vendor_id, jpeg) values ($1, $2)`, [id, banner])

  for (const [n, [name, naira, photo, o = {}]] of s.items.entries()) {
    const p = await one(
      `insert into public.products (vendor_id, name, description, section, price_kobo, stock_quantity, sort_order, category_id, unit, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() - make_interval(hours => $10)) returning id`,
      [
        id,
        name,
        o.text ?? null,
        o.section ?? null,
        naira * 100,
        o.stock ?? null,
        n,
        o.category ? await category(o.category) : main,
        o.unit ?? null,
        Math.round(20 + chance() * 1400),
      ],
    )
    const jpeg = await sharp(readFileSync(`public/catalogue/${photo}.jpg`))
      .resize(900, 900, { fit: 'cover' })
      .jpeg({ quality: 82 })
      .toBuffer()
    await q(`insert into public.product_images (product_id, jpeg) values ($1, $2)`, [p.id, jpeg])
    if (o.deal)
      await q(
        `update public.products set deal_price_kobo = $2, deal_starts_at = now() - interval '1 day', deal_ends_at = now() + make_interval(hours => $3) where id = $1`,
        [p.id, o.deal * 100, Math.round(9 + chance() * 90)],
      )
    for (const [min, price] of o.bulk ?? [])
      await q(
        `insert into public.product_bulk_prices (product_id, min_qty, unit_price_kobo) values ($1, $2, $3)`,
        [p.id, min, price * 100],
      )
    for (const [g, group] of (o.options ?? []).entries()) {
      const made = await one(
        `insert into public.product_option_groups (product_id, name, min_select, max_select, sort_order) values ($1, $2, $3, $4, $5) returning id`,
        [p.id, group.name, group.min, group.max, g],
      )
      for (const [x, [label, extra]] of group.options.entries())
        await q(
          `insert into public.product_options (group_id, name, price_delta_kobo, sort_order) values ($1, $2, $3, $4)`,
          [made.id, label, extra, x],
        )
    }
    items.push({
      id: p.id,
      vendor: id,
      owner,
      shop: s,
      name,
      kobo: naira * 100,
      sold: o.sold ?? 0,
      plain: !o.options?.length,
    })
  }
}

// ---- people who bought, and what they said ----------------------------------------------------------------------------
const buyers = []
for (const [i, name] of BUYERS.entries()) buyers.push(await person(`buyer${i + 1}`, name, null))
const areas = await q(
  `select id, name, zone from public.areas where is_active and zone <> 'Zaria' order by sort_order limit 18`,
)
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
      `CRD-D${String(number).padStart(5, '0')}`,
      who,
      vendor,
      shopName,
      place.name,
      total,
      fee,
      total + fee,
      `demo-${randomUUID()}`,
      chance() > 0.45 ? 'on_delivery' : 'now',
      randomUUID(),
      place.id,
      Math.round(1200 + chance() * 9000),
      Math.round(fee * 0.8),
      commission,
      total - commission,
    ],
  )
  for (const l of lines)
    await q(
      `insert into public.order_items (order_id, product_id, product_name, base_price_kobo, unit_price_kobo, quantity, line_total_kobo) values ($1, $2, $3, $4, $4, $5, $6)`,
      [order.id, l.id, l.name, l.kobo, l.quantity, l.kobo * l.quantity],
    )
  await q(
    `insert into public.order_settlement_lines (order_id, vendor_id, base_kobo, commission_bps, commission_kobo, delivery_fee_kobo, due_kobo, created_at)
     select id, vendor_id, items_total_kobo, 500, commission_kobo, delivery_fee_kobo, vendor_due_kobo, created_at from public.orders where id = $1`,
    [order.id],
  )
  // the payment, or the guard says rightly that an order went on without money
  await q(
    `with paid as (insert into public.payment_transactions (order_id, reference, amount_kobo, status, succeeded_at, created_at)
       select id, 'DEMO-' || id, total_kobo, 'succeeded', created_at, created_at from public.orders where id = $1 returning id, order_id, amount_kobo, created_at)
     insert into public.ledger_entries (order_id, transaction_id, entry_type, amount_kobo, created_at)
       select order_id, id, 'payment_received', amount_kobo, created_at from paid`,
    [order.id],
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
    const order = await finishedOrder(
      who,
      it.vendor,
      s.name,
      [{ ...it, quantity: 1 }],
      3 + n * 6,
      pick(areas),
    )
    await q(
      `insert into public.reviews (order_id, vendor_id, customer_id, rating, comment, created_at) values ($1, $2, $3, $4, $5, now() - make_interval(days => $6))`,
      [order, it.vendor, who, rating, comment, 2 + n * 6],
    )
  }
}
for (const x of items)
  await q(`update public.products set sold_count = $2 where id = $1`, [x.id, x.sold])

// ---- two riders, what they carried and what everybody was paid ---------------------------------------------------------
const riders = []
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
  riders.push(id)
  if (key === 'rider') people.rider = id
}
for (const [n, id] of riders.entries()) {
  const shift = await one(
    `insert into public.rider_shifts (rider_id, started_at, ended_at, end_reason) values ($1, now() - interval '61 days', now() - interval '1 hour', 'rider') returning id`,
    [id],
  )
  await q(
    `insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, status, accepted_at, picked_up_at, en_route_at, arrival_detected_at, completed_at, arrival_source)
     select id, $1, $2, 1, 'completed', created_at + interval '35 min', created_at + interval '52 min', created_at + interval '55 min', created_at + interval '78 min',
            created_at + make_interval(mins => 80 + (distance_m / 400)), 'rider_tap'
       from public.orders where status = 'COMPLETED' and created_at < now() - interval '3 hours' and (hashtext(order_number) & 1) = $3`,
    [id, shift.id, n],
  )
  await q(
    `insert into public.rider_earnings (rider_id, order_id, assignment_id, kind, amount_kobo, created_at)
     select d.rider_id, o.id, d.id, 'delivery', o.rider_pay_kobo, d.completed_at from public.delivery_assignments d join public.orders o on o.id = d.order_id where d.rider_id = $1`,
    [id],
  )
}
const LAST_WEEK = `date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos'`
for (const [paid, earned, who, kobo] of [
  ['shop_payments', 'order_settlement_lines', 'vendor_id', 'due_kobo'],
  ['rider_payments', 'rider_earnings', 'rider_id', 'amount_kobo'],
])
  await q(
    `insert into public.${paid} (${who}, amount_kobo, note, paid_by, created_at)
     select ${who}, sum(${kobo}), 'Week of ' || to_char(date_trunc('week', created_at), 'DD Mon'), $1, date_trunc('week', created_at) + interval '7 days 10 hours'
       from public.${earned} where created_at < ${LAST_WEEK} group by ${who}, date_trunc('week', created_at)`,
    [people.admin],
  )

// ---- an address and a promo code ----------------------------------------------------------------------------------------
const malali = await area('Malali')
await q(
  `insert into public.customer_addresses (user_id, label, area_id, street, landmark, lat, lng, is_default) values ($1, 'Home', $2, '14 Rabah Road, blue gate', 'Behind the filling station', $3, $4, true)`,
  [people.customer, malali.id, malali.lat + 0.0021, malali.lng - 0.0014],
)
await q(
  `insert into public.promo_codes (code, kind, percent_bps, max_discount_kobo, min_spend_kobo, first_order_only, created_by) values ('WELCOME10', 'percent', 1000, 200000, 300000, true, $1)`,
  [people.admin],
)

// ---- orders that are under way, made the way the app makes them ------------------------------------------------------------
async function as(id, sql, args = []) {
  await q('begin')
  try {
    await q(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({
        sub: id,
        role: 'authenticated',
        aal: 'aal2',
        amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }],
      }),
    ])
    await q(`set local role authenticated`)
    const row = await one(sql, args)
    await q('commit')
    return row
  } catch (e) {
    await q('rollback')
    throw e
  }
}
async function buy(who, slug, place, street, landmark, note = null, atDoor = true) {
  const own = items.filter((x) => x.shop.slug === slug && x.plain && x.kobo <= 1500000)
  const a = await area(place)
  const { id } = await one(
    `insert into public.customer_addresses (user_id, label, area_id, street, landmark, lat, lng, is_default) values ($1, 'Home', $2, $3, $4, $5, $6, true) returning id`,
    [
      buyers[who],
      a.id,
      street,
      landmark,
      a.lat + (chance() - 0.5) / 200,
      a.lng + (chance() - 0.5) / 200,
    ],
  )
  for (const x of own.slice(0, 2))
    await as(buyers[who], `select public.cart_add_item($1, 1, null, false)`, [x.id])
  const { made } = await as(
    buyers[who],
    `select public.create_orders($1::jsonb, $2, $3, $5, $4) as made`,
    [JSON.stringify({ [own[0].vendor]: 'delivery' }), id, `demo-${randomUUID()}`, note, atDoor],
  )
  return { id: made.orders[0].id, owner: own[0].owner, checkout: made.checkout_id }
}
const step = (o, action) =>
  as(o.owner, `select public.vendor_transition_order($1, $2)`, [o.id, action])
const ready = async (...order) => {
  const o = await buy(...order)
  await step(o, 'accept')
  await step(o, 'mark_ready')
  return o
}
await buy(
  5,
  'kawo-phone-corner',
  'Malali',
  '3 Yakubu Avenue, second floor',
  'Opposite the pharmacy',
)
await step(
  await buy(
    6,
    'kawo-phone-corner',
    'Ungwan Rimi',
    '27 Aliyu Makama Road',
    'White gate with flowers',
  ),
  'accept',
)
const collect = await ready(
  7,
  'kawo-phone-corner',
  'Kakuri',
  '8 Station Road',
  'Beside the water tank',
  'Please call me at the junction, the street has no sign.',
)
const riding = await ready(
  8,
  'turare-and-gold',
  'Sabon Tasha',
  '51 Church Street',
  'Close to the primary school',
)
await ready(9, 'zainab-style-house', 'Narayi', '12 Bayan Dutse', 'After the second speed bump')
await ready(
  10,
  'kakuri-books-and-print',
  'Barnawa',
  '5 Ahmadu Chanchangi Road',
  'Shopping complex, first gate',
)
await ready(11, 'fit-and-play', 'Kawo', '19 Jirgi Street', 'Behind the mosque')
await as(
  people.rider,
  `select public.rider_ack_terms((select value #>> '{}' from public.platform_settings where key = 'rider_terms_current_version'))`,
).catch(async () => as(people.rider, `select public.rider_ack_terms('creed-1')`))
await as(people.rider, `select public.rider_go_active()`)
for (const o of [collect, riding])
  await as(people.rider, `select public.rider_accept_order($1)`, [o.id])
const scribble = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="440"><rect width="600" height="440" fill="#fff"/><path d="M60 280C120 80 200 80 190 260S300 420 330 180s60 160 110 60 60-60 110 20" fill="none" stroke="#111" stroke-width="5"/></svg>',
  ),
)
  .png()
  .toBuffer()
// before anything moves: the rider has called the customer, and the shop has photographed the parcel
await as(people.rider, `select public.delivery_call_yes($1)`, [riding.id])
const parcel = await sharp(
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="440"><rect width="600" height="440" fill="#d9cfc4"/><rect x="170" y="130" width="260" height="200" fill="#b8854a"/><path d="M300 130v200" stroke="#e8d3ad" stroke-width="28"/></svg>',
  ),
)
  .jpeg()
  .toBuffer()
await as(riding.owner, `select public.delivery_photo_save($1, 'packed', $2)`, [riding.id, parcel])
await q(`select public.vendor_rider_pickup_signed($1, $2, $3)`, [riding.owner, riding.id, scribble])
await as(
  people.rider,
  `select public.rider_start_route((select id from public.delivery_assignments where order_id = $1))`,
  [riding.id],
)

// ---- one order that was paid online: the only kind whose money can go back through Paystack ---------------------------------
const online = await buy(
  1,
  'kawo-phone-corner',
  'Television',
  '3 Church Road',
  'Opposite the clinic',
  null,
  false,
)
const bill = (
  await as(buyers[1], `select public.payment_prepare_checkout($1) as bill`, [online.checkout])
).bill
await q(`select public.payment_apply_event($1, 'charge.success', $2, $3, 'NGN', '{}')`, [
  `demo-${randomUUID()}`,
  bill.reference,
  bill.amount_kobo,
])

// ---- everything that waits for the people who run Creed ---------------------------------------------------------------------
people.newshop = await person('newshop', 'Hauwa Garba', null)
await as(
  people.newshop,
  `select public.submit_vendor_application($1, $2, $3, $4, $5, true, $6, null, $7, 'creed')`,
  [
    'Hauwa Fabrics',
    '08035550142',
    await category('fabrics'),
    'Ankara, lace and shadda by the yard. We also sew on order.',
    'Shop 14, first floor, Central Market',
    [await category('tailoring')],
    (await area('City Centre and Central Market')).id,
  ],
)
people.newrider = await person('newrider', 'Musa Danjuma', null)
await as(
  people.newrider,
  `select public.submit_rider_application($1, $2, $3, true, 'motorcycle', $4, $5)`,
  [
    'Musa Danjuma',
    '08065550173',
    'I know Kawo and Malali well.',
    'KDA 482 QA',
    (await area('Kawo')).id,
  ],
)
for (const [name, place, words, lat, lng] of [
  ['Main gate', 'AFIT and NAF Base', 'Wait at the visitors’ bench.', 0.001, 0.0012],
  [
    'Central Market, bank side',
    'City Centre and Central Market',
    'By the row of cash machines.',
    -0.0011,
    0.0008,
  ],
]) {
  const a = await area(place)
  const { id } = await as(
    people.admin,
    `select public.delivery_point_upsert(null, $1, $2, true, 0, $3) as id`,
    [name, words, a.id],
  )
  await as(people.admin, `select public.delivery_point_set_geo($1, $2, $3, 60, true)`, [
    id,
    a.lat + lat,
    a.lng + lng,
  ])
}
for (const [name, subject, message, hours] of [
  [
    'Binta Sule',
    'Do you deliver to Zaria?',
    'Good morning. I live in Samaru. Can the shops in Kaduna send things to me, and what does it cost?',
    5,
  ],
  [
    'Emeka Nwosu',
    'I want to sell in bulk',
    'We sell cement and iron rods from a warehouse in Kakuri. Can a customer order fifty bags at once?',
    28,
  ],
])
  await q(
    `insert into public.contact_messages (name, email, subject, message, created_at) values ($1, $2, $3, $4, now() - make_interval(hours => $5))`,
    [name, `${name.split(' ')[0].toLowerCase()}@example.com`, subject, message, hours],
  )
const latest = (n, shop) =>
  one(
    `select o.id, o.customer_id from public.orders o join public.vendors v on v.id = o.vendor_id
      where v.slug = $2 and o.status = 'COMPLETED' and not exists (select 1 from public.support_cases c where c.order_id = o.id)
      order by o.created_at desc offset $1 limit 1`,
    [n, shop],
  )
const missing = await latest(0, 'kawo-phone-corner')
await as(missing.customer_id, `select public.open_support_case($1, 'missing_item', $2, $3)`, [
  missing.id,
  'The charger was not in the bag. I only saw it when the rider had left.',
  randomUUID(),
])
const report = await one(`select id from public.support_cases where order_id = $1`, [missing.id])
await as(
  (await one(`select owner_id from public.vendors where slug = 'kawo-phone-corner'`)).owner_id,
  `select public.case_add_statement($1, $2, false)`,
  [report.id, 'We packed both items. Our camera shows the bag before it was closed.'],
)
const back = await latest(0, 'zainab-style-house')
const wrong = await one(`select id from public.order_items where order_id = $1 limit 1`, [back.id])
await as(back.customer_id, `select public.customer_request_return($1, $2::jsonb, $3, $4)`, [
  back.id,
  JSON.stringify([{ order_item_id: wrong.id, quantity: 1 }]),
  'It is too small. The label says 40, but it fits like 38.',
  randomUUID(),
])
const said = await one(
  `select r.id, v.owner_id from public.reviews r join public.vendors v on v.id = r.vendor_id where r.status = 'published' and r.comment is not null order by r.rating, r.created_at desc limit 1`,
)
await as(said.owner_id, `select public.report_review($1, 'off_topic', $2)`, [
  said.id,
  'This is about another shop. They never bought from us.',
])
await as(
  people.rider,
  `select public.rider_report_issue((select id from public.delivery_assignments where order_id = $1), 'blocked_route', $2)`,
  [riding.id, 'The road by the bridge is closed. I am going around, it takes ten minutes more.'],
)
await as(people.customer, `select public.submit_data_request('access', $1)`, [
  'Please send me everything you know about me.',
])
await as(people.admin, `select public.admin_give_credit($1, 100000, $2)`, [
  people.customer,
  'Sorry for the late delivery last week',
])

if (!process.env.DEMO_ALWAYS_OPEN)
  for (const s of SHOPS)
    await q(
      `update public.store_hours h set opens = $2, closes = $3 from public.vendors v where v.id = h.vendor_id and v.slug = $1`,
      [s.slug, s.hours[0], s.hours[1]],
    )
await db.end()

const logins = Object.fromEntries(Object.keys(people).map((k) => [k, `${k}@demo.creed.test`]))
writeFileSync('.demo-login.json', JSON.stringify({ password, ...logins }, null, 2))
console.log(`${SHOPS.length} shops, ${items.length} items, ${number} finished orders.`)
console.log('Sign-in names and the password are in .demo-login.json')
