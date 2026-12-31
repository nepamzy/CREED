import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  areaId,
  claimsOf,
  createOrderAs,
  createUser,
  giveRole,
  mkOptionGroup,
  mkProduct,
  mkVendor,
  payOrder,
  removeCustomerRole,
  setSetting,
  svc,
  type Principal,
} from './helpers'
import {
  APPROVED_FIXTURE_TERMS,
  INSIDE,
  accept,
  callJson,
  collect,
  mkRider,
  mkShop,
  postFix,
  vendorAct,
} from './rider-helpers'
import { SEND_BACK, paystackSays, sendBackArgs, staff } from './refund-helpers'

/**
 * A small town for tests/db/strangers.test.ts: people with something to hide, and people who should not find it.
 * Every private thing of the victims holds one of these words, so it can be recognised in whatever comes out of the database.
 */
export const SECRETS = {
  'email address': 'zqmail',
  'name of the customer': 'Zqcustomer',
  'encrypted phone': 'zqphone',
  'address of the customer': 'Zqstreet',
  'note for the rider': 'Zqnote',
  'report to support': 'Zqreport',
  'internal note of the team': 'Zqinternal',
  'decision of the team': 'Zqdecision',
  'complaint about a review': 'Zqcomplaint',
  'problem a rider reported': 'Zqproblem',
  'reason of a refund': 'Zqrefund',
  'reason of a return': 'Zqreturn',
  'shop number of a shop that asks for money first': 'Zqunit',
  'message in the bell': 'Zqbell',
  'bank account of the shop': 'Zqshopbank',
  'bank account of the rider': 'Zqriderbank',
  'name of the rider': 'Zqrider',
  'plate of the rider': 'ZQ-77',
  'phone of the rider': '0809990001',
  'phone of the shop': '0809990002',
  'phone of an applicant': '0809990003',
  'place of the rider': '10.4987123',
  'place of the customer': '10.4876234',
  'promo code of the shop': 'ZQCODE',
  'code for a new rider of the shop': '771933',
  'name on the signature': 'Zqsigner',
  'credit note': 'Zqcredit',
  'request about data': 'Zqdata',
  'letter to Creed': 'Zqletter',
  'invitation to open a shop': 'aaaabbbbccccddddeeee7719',
  'browser for alerts': 'zqpush',
  'payment reference': 'zqpayref',
  'payout note': 'Zqpayout',
  'money held back': 'Zqheld',
  'finding of the guard': 'Zqguard',
  'phone somebody signs in from': 'Zqdevice',
  'reason a shop said no': 'Zqreject',
} as const
export type Secret = keyof typeof SECRETS
/** What is in the pictures of the signatures. */
const SIGNATURE = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.from('ZQSIGNATURE'.repeat(60)),
])
const SIGNATURE_TRACES = [
  Buffer.from('ZQSIGNATURE').toString('hex'),
  ...[0, 1, 2].map((n) =>
    Buffer.from('ZQSIGNATURE'.repeat(4)).subarray(n).toString('base64').slice(0, 24),
  ),
]

const PHOTO = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(900, 7)])

/** Six digits also stand in an id or a time now and then. There they are no code. */
const alone = (word: string) => new RegExp(`(?<![0-9a-z.-])${word}(?![0-9a-z-])`, 'i')

/** Which secrets a text gives away. */
export function secretsIn(text: string): (Secret | 'signature')[] {
  const low = text.toLowerCase()
  const found: (Secret | 'signature')[] = (Object.keys(SECRETS) as Secret[]).filter((k) =>
    /^\d{6}$/.test(SECRETS[k])
      ? alone(SECRETS[k]).test(text)
      : low.includes(SECRETS[k].toLowerCase()),
  )
  if (SIGNATURE_TRACES.some((t) => text.includes(t))) found.push('signature')
  return found
}

const cipher = (word: string) => `v1.${word}.${'A'.repeat(16)}.${'B'.repeat(30)}`
const one = async (c: PoolClient, sql: string, params: unknown[] = []) =>
  (await c.query(sql, params)).rows[0]
const id = async (c: PoolClient, sql: string, params: unknown[] = []) =>
  (await one(c, sql, params)).id as string

export type Town = Awaited<ReturnType<typeof town>>

export async function town(c: PoolClient) {
  // ---- the shop, its owner and somebody who works there
  const shop = await mkShop(c)
  const vendor = shop.vendor
  const slug = (await one(c, `select slug from public.vendors where id=$1`, [vendor])).slug
  await c.query(`update auth.users set email='zqmail-owner@example.test' where id=$1`, [shop.owner])
  // the name starts like every secret, so a search for "Zq" finds the shop, however many others there are
  await c.query(
    `update public.vendors set contact_phone='0809990002', name='Zqgoods' where id=$1`,
    [vendor],
  )
  const helper = await createUser(c, 'zqmail-helper')
  await c.query(
    `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'staff')`,
    [vendor, helper],
  )
  await giveRole(c, helper, 'vendor_staff')
  const product = shop.product
  const { groupId, optionIds } = await mkOptionGroup(c, product, {
    options: [{ name: 'Large', delta: 0 }],
  })
  await c.query(
    `insert into public.vendor_bank_accounts (vendor_id, bank_code, bank_name, account_name, account_cipher, account_last4)
     values ($1,'058','GTBank','Zqshopbank',$2,'7391')`,
    [vendor, cipher('Zqshopbank')],
  )
  await c.query(
    `insert into public.shop_premises (vendor_id, address, shop_number, upfront_percent, approved_at) values ($1,'7 Premises Close','Zqunit 7',60, now())`,
    [vendor],
  )
  const promo = await id(
    c,
    `insert into public.promo_codes (code, vendor_id, kind, percent_bps, min_spend_kobo) values ('ZQCODE',$1,'percent',1000,0) returning id`,
    [vendor],
  )
  const boost = await id(
    c,
    `insert into public.boosts (vendor_id, product_id, days, price_kobo, reference, status) values ($1,$2,3,60000,'zqpayref-boost','unpaid') returning id`,
    [vendor, product],
  )
  await c.query(
    `insert into public.rider_join_codes (vendor_id, code, expires_at) values ($1,'771933',now() + interval '1 day')`,
    [vendor],
  )
  const joinCode = await id(c, `select id from public.rider_join_codes where vendor_id=$1`, [
    vendor,
  ])

  // ---- the rider, who carries for Creed
  const r = await mkRider(c)
  await c.query(`update auth.users set email='zqmail-rider@example.test' where id=$1`, [r.id])
  await c.query(
    `update public.rider_profiles set full_name='Zqrider Sani', contact_phone='0809990001', plate='ZQ-77', vehicle_type='motorcycle' where user_id=$1`,
    [r.id],
  )
  await c.query(
    `insert into public.rider_bank_accounts (rider_id, bank_name, account_name, account_cipher, account_last4) values ($1,'Opay','Zqriderbank',$2,'7392')`,
    [r.id, cipher('Zqriderbank')],
  )
  const ownRider = await id(
    c,
    `insert into public.vendor_riders (vendor_id, name, phone, email) values ($1,'Zqrider Musa','0809990001','zqmail-own@example.test') returning id`,
    [vendor],
  )

  // ---- the customer
  const cust = await createUser(c, 'zqmail-customer')
  await c.query(`update public.profiles set display_name='Zqcustomer Ada' where id=$1`, [cust])
  await c.query(
    `insert into public.profile_details (user_id, full_name, phone_cipher, birthday) values ($1,'Zqcustomer Ada',$2,'1999-04-02')
     on conflict (user_id) do update set full_name=excluded.full_name, phone_cipher=excluded.phone_cipher, birthday=excluded.birthday`,
    [cust, cipher('zqphone')],
  )
  const me = AAL2(cust)
  const spotAddress = `update public.customer_addresses set street='Zqstreet 7', landmark='Zqstreet corner', receiver_name='Zqcustomer Ada', receiver_phone_cipher='${cipher('zqphone')}' where user_id=$1`
  const order = async (how: 'pickup' | 'delivery', pay = true) => {
    await addToCart(c, me, product, 1)
    const o = await createOrderAs(c, me, how, how === 'delivery' ? shop.point : null)
    await c.query(spotAddress, [cust])
    await c.query(
      `update public.order_destinations set street='Zqstreet 7', landmark='Zqstreet corner', receiver_name='Zqcustomer Ada', receiver_phone_cipher=$2, instructions='Zqnote ring twice' where order_id=$1`,
      [o, cipher('zqphone')],
    )
    await c.query(`update public.orders set rider_note='Zqnote ring twice' where id=$1`, [o])
    if (pay) await payOrder(c, me, o)
    return o
  }
  const act = (o: string, ...steps: string[]) =>
    steps.reduce<Promise<unknown>>(
      (before, s) => before.then(() => vendorAct(c, AAL2(shop.owner), o, s)),
      Promise.resolve(),
    )
  const unpaid = await order('pickup', false)
  const paid = await order('pickup')
  const declined = await order('pickup')
  await vendorAct(c, AAL2(shop.owner), declined, 'reject', 'Zqreject no more rice today')
  const waiting = await order('pickup')
  await act(waiting, 'accept', 'start_preparing', 'mark_ready')
  const nonce = await callJson(c, me, `select public.get_pickup_code($1) r`, [waiting])
  await svc(c, () =>
    c.query(`select public.pickup_code_register($1,$2)`, [waiting, 'c'.repeat(64)]),
  )
  void nonce

  // one for every stage of the way: taken by a rider, collected, on the road, at the door
  const trip = async (stage: 'taken' | 'collected' | 'road') => {
    const o = await order('delivery')
    await act(o, 'accept', 'start_preparing', 'mark_ready')
    const a = (await accept(c, r.id, o)).assignment_id
    if (stage === 'taken') return { o, a }
    await collect(c, shop.owner, r.id, o)
    if (stage === 'road')
      await callJson(c, AAL2(r.id), `select public.rider_start_route($1) r`, [a])
    return { o, a }
  }
  const atDoor = await trip('road')
  if ((await postFix(c, r.id, INSIDE)).arrivals_detected !== 1) throw new Error('nobody arrived')
  const { o: onRoad, a: roadTrip } = await trip('road')
  const collected = await trip('collected')
  const taken = await trip('taken')
  await c.query(
    `update public.rider_location_current set lat=10.4987123, lng=7.4401 where rider_id=$1`,
    [r.id],
  )
  await c.query(
    `insert into public.rider_location_history (rider_id, shift_id, lat, lng, accuracy_m, observed_at) values ($1,$2,10.4987123,7.4401,10,now())`,
    [r.id, r.shift],
  )
  await callJson(c, me, `select public.customer_post_location($1,10.4876234,7.4402,10) r`, [onRoad])
  const issue = await id(
    c,
    `insert into public.rider_issues (assignment_id, order_id, rider_id, reason, note) values ($1,$2,$3,'blocked_route','Zqproblem road is closed') returning id`,
    [roadTrip, onRoad, r.id],
  )

  // one is finished and paid out, nobody has said anything about it yet
  const settled = await order('pickup')
  await c.query(`update public.orders set status='COMPLETED' where id=$1`, [settled])
  await c.query(
    `insert into public.order_settlement_lines (order_id, vendor_id, base_kobo, commission_bps, commission_kobo, delivery_fee_kobo, due_kobo) values ($1,$2,1500000,450,67500,0,1432500)`,
    [settled, vendor],
  )
  await c.query(
    `insert into public.rider_earnings (rider_id, kind, amount_kobo, note) values ($1,'bonus',90000,'Zqpayout for the rain')`,
    [r.id],
  )

  // one arrived, and something was wrong with it
  const done = await order('delivery')
  await c.query(`update public.orders set status='COMPLETED' where id=$1`, [done])
  const doneTrip = await id(
    c,
    `insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, status, picked_up_at, en_route_at, completed_at)
     values ($1,$2,$3,5,'completed',now(),now(),now()) returning id`,
    [done, r.id, r.shift],
  )
  const proof = await id(
    c,
    `insert into public.delivery_proof_sessions (assignment_id, order_id, token_hash, expires_at, created_by) values ($1,$2,$3,now(),$4) returning id`,
    [doneTrip, done, 'd'.repeat(64), r.id],
  )
  await c.query(
    `insert into public.handover_evidence (order_id, recipient_name, signature_png, signature_sha256, completed_by, capture_method, evidence_kind, assignment_id, proof_session_id, rider_signature_png)
     values ($1,'Zqsigner Ada',$2,$3,$4,'drawn','delivery',$5,$6,$2)`,
    [done, SIGNATURE, 'e'.repeat(64), r.id, doneTrip, proof],
  )
  await c.query(
    `insert into public.rider_pickup_signatures (assignment_id, order_id, signature_png, recorded_by) values ($1,$2,$3,$4)`,
    [doneTrip, done, SIGNATURE, shop.owner],
  )
  for (const u of [cust, r.id, shop.owner])
    await c.query(`insert into public.user_signatures (user_id, png) values ($1,$2)`, [
      u,
      SIGNATURE,
    ])
  const report = (
    (await callJson(c, me, `select public.open_support_case($1,'damaged',$2,$3) r`, [
      done,
      'Zqreport the bag was open and wet',
      randomUUID(),
    ])) as { id?: string; case_id?: string }
  ).case_id
  const caseId =
    report ?? (await id(c, `select id from public.support_cases where order_id=$1`, [done]))
  const fin = await staff(c, 'finance_admin')
  await c.query(
    `insert into public.case_statements (case_id, author_id, party, visibility, body) values ($1,$2,'support','internal','Zqinternal call the shop first')`,
    [caseId, fin],
  )
  const refund = (
    (await callJson(
      c,
      AAL2(fin),
      SEND_BACK,
      sendBackArgs(done, { amount: 5000, reason: 'Zqrefund wet bag' }),
    )) as { id: string }
  ).id
  await paystackSays(c, refund, 'unknown', null)

  // the team has already decided about another one
  const judged = await order('pickup')
  await c.query(`update public.orders set status='COMPLETED' where id=$1`, [judged])
  await callJson(c, me, `select public.open_support_case($1,'quality',$2,$3) r`, [
    judged,
    'Zqreport it was cold and too salty',
    randomUUID(),
  ])
  const decidedCase = await id(
    c,
    `update public.support_cases set status='decided', decision='no_action', decision_reason='Zqdecision nothing was wrong', decided_at=now(), decided_by=$2 where order_id=$1 returning id`,
    [judged, fin],
  )
  const hiddenReview = await id(
    c,
    `insert into public.reviews (order_id, vendor_id, customer_id, rating, comment, status, hidden_reason, hidden_at) values ($1,$2,$3,1,'Bad rice','hidden','Zqinternal rude words in it',now()) returning id`,
    [judged, vendor, cust],
  )

  // and one has an opinion, and wants its money back
  const rated = await order('pickup')
  await c.query(`update public.orders set status='COMPLETED' where id=$1`, [rated])
  const review = await id(
    c,
    `insert into public.reviews (order_id, vendor_id, customer_id, rating, comment) values ($1,$2,$3,5,'Good rice') returning id`,
    [rated, vendor, cust],
  )
  const reviewReport = await id(
    c,
    `insert into public.review_reports (review_id, reporter_id, reason, note) values ($1,$2,'other','Zqcomplaint I think it is fake') returning id`,
    [review, shop.owner],
  )
  await c.query(
    `insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values ($1,'COMPLETED','RETURN_REQUESTED',$2,'Zqreturn too small')`,
    [rated, cust],
  )
  await c.query(`update public.orders set status='RETURN_REQUESTED' where id=$1`, [rated])
  const asksBack = await order('pickup')
  await c.query(`update public.orders set status='RETURN_REQUESTED' where id=$1`, [asksBack])
  const askedBack = await id(
    c,
    `insert into public.return_requests (order_id, customer_id, status, reason, prior_order_status) values ($1,$2,'requested','Zqreturn too big','COMPLETED') returning id`,
    [asksBack, cust],
  )
  const back = await id(
    c,
    `insert into public.return_requests (order_id, customer_id, status, reason, prior_order_status) values ($1,$2,'approved','Zqreturn too small','COMPLETED') returning id`,
    [rated, cust],
  )

  // ---- what else is kept about them
  await addToCart(c, me, product, 2)
  await c.query(
    `update public.payment_transactions set access_code='zqpayref-access' where order_id = any($1)`,
    [[unpaid, paid, declined, waiting, onRoad, done, rated]],
  )
  await setSetting(c, 'boost_enabled', true)
  await c.query(
    `insert into app_private.guard_modes (what, until, reason) values ('accounts', now() + interval '1 hour', 'Zqguard too many at once')`,
  )
  const flag = await id(
    c,
    `insert into public.reconciliation_flags (order_id, reason, details) values ($1,'amount_mismatch','{"reference":"zqpayref-flag"}') returning id`,
    [paid],
  )
  await c.query(
    `insert into public.payment_events (provider_event_id, event_type, reference, payload, outcome) values ($1,'charge.success','zqpayref-event','{"email":"zqmail-customer@example.test"}','paid')`,
    [`evt-${randomUUID()}`],
  )
  await c.query(
    `insert into public.credit_entries (user_id, amount_kobo, reason, note) values ($1,20000,'gift','Zqcredit sorry')`,
    [cust],
  )
  const request = await id(
    c,
    `insert into public.data_requests (user_id, kind, detail) values ($1,'access','Zqdata please') returning id`,
    [cust],
  )
  const letter = await id(
    c,
    `insert into public.contact_messages (user_id, name, email, subject, message) values ($1,'Zqcustomer Ada','zqmail-customer@example.test','Zqletter','Zqletter where is my order') returning id`,
    [cust],
  )
  const invite = await id(
    c,
    `insert into public.vendor_invites (token, label) values ('aaaabbbbccccddddeeee7719','Zqinternal market women') returning id`,
  )
  for (const u of [cust, shop.owner, r.id]) {
    await c.query(
      `insert into public.push_subscriptions (user_id, endpoint, p256dh, auth) values ($1,$2,$3,'zqpush-auth')`,
      [u, `https://push.example.test/zqpush/${u}`, 'zqpush'.repeat(5)],
    )
    await c.query(
      `insert into app_private.known_devices (user_id, device, name) values ($1,$2,'Zqdevice phone')`,
      [u, u.replace(/-/g, '').repeat(2)],
    )
    await c.query(
      `insert into public.notifications (user_id, kind, title, body, event_key) values ($1,'order','Zqbell for you','Zqbell is ringing',$2)`,
      [u, `test:${randomUUID()}`],
    )
  }
  const note = await id(
    c,
    `select id from public.notifications where user_id=$1 and title='Zqbell for you'`,
    [cust],
  )
  await c.query(
    `insert into public.notification_dispatch (notification_id, email_status, push_status, last_error) values ($1,'failed','pending','Zqbell zqmail refused') on conflict do nothing`,
    [note],
  )
  await c.query(
    `insert into public.shop_payments (vendor_id, amount_kobo, note) values ($1,1000,'Zqpayout by transfer')`,
    [vendor],
  )
  await c.query(
    `insert into public.rider_payments (rider_id, amount_kobo, note) values ($1,1000,'Zqpayout by transfer')`,
    [r.id],
  )
  const hold = await id(
    c,
    `insert into app_private.money_holds (vendor_id, amount_kobo, reason) values ($1,1000,'Zqheld until they call') returning id`,
    [vendor],
  )
  const finding = await id(
    c,
    `insert into app_private.guard_incidents (kind, level, subject, title, story) values ('own_shop','warning',$1,'Zqguard says','Zqguard saw something') returning id`,
    [vendor],
  )
  const block = await id(
    c,
    `insert into app_private.guard_blocks (place, reason, until) values ('Zqguard-place','Zqguard says so',now() + interval '1 hour') returning id`,
  )
  await c.query(
    `insert into app_private.payment_disputes (provider_id, reference, amount_kobo, status) values ('990099','zqpayref-dispute',1000,'pending')`,
  )
  const asked = await createUser(c, 'zqmail-asked')
  const teamInvite = await id(
    c,
    `insert into app_private.team_invites (vendor_id, user_id, invited_by) values ($1,$2,$3) returning id`,
    [vendor, asked, shop.owner],
  )

  // ---- two who have asked to join
  const wantsShop = await createUser(c, 'zqmail-newshop')
  const shopApplication = await id(
    c,
    `insert into public.vendor_applications (applicant_id, business_name, contact_phone, category_id, description, pickup_location_text, terms_accepted_at)
     values ($1,'Zqcustomer Stores','0809990003',(select id from public.categories limit 1),'We sell good rice','Near the gate',now()) returning id`,
    [wantsShop],
  )
  const wantsToRide = await createUser(c, 'zqmail-newrider')
  const riderApplication = await id(
    c,
    `insert into public.rider_applications (applicant_id, full_name, contact_phone) values ($1,'Zqrider New','0809990003') returning id`,
    [wantsToRide],
  )

  return {
    people: { cust, owner: shop.owner, helper, rider: r.id, asked, wantsShop, wantsToRide },
    vendor,
    slug,
    product,
    group: groupId,
    option: optionIds[0]!,
    point: shop.point,
    orders: {
      unpaid,
      paid,
      declined,
      waiting,
      taken: taken.o,
      collected: collected.o,
      onRoad,
      atDoor: atDoor.o,
      settled,
      done,
      judged,
      rated,
      asksBack,
    },
    trips: {
      taken: taken.a,
      collected: collected.a,
      onRoad: roadTrip,
      atDoor: atDoor.a,
      done: doneTrip,
    },
    promo,
    boost,
    joinCode,
    ownRider,
    issue,
    cases: [caseId, decidedCase],
    refund,
    reviews: [review, hiddenReview],
    reviewReport,
    returns: [back, askedBack],
    flag,
    request,
    letter,
    invite,
    note,
    hold,
    finding,
    block,
    teamInvite,
    shopApplication,
    riderApplication,
    address: await id(c, `select id from public.customer_addresses where user_id=$1 limit 1`, [
      cust,
    ]),
    cartItem: await id(
      c,
      `select i.id from public.cart_items i join public.carts k on k.id=i.cart_id where k.user_id=$1 limit 1`,
      [cust],
    ),
    checkouts: (
      await c.query(`select checkout_id from public.orders where id = any($1)`, [[unpaid, paid]])
    ).rows.map((x) => x.checkout_id as string),
    orderItem: await id(c, `select id from public.order_items where order_id=$1 limit 1`, [done]),
    area: await areaId(c),
    category: await id(c, `select id from public.categories where slug='food'`),
  }
}

/** People who have nothing to do with the victims. Each has something of their own, so "you have no shop" never hides a hole. */
export async function strangers(c: PoolClient) {
  const customer = await createUser(c, 'customer')
  const owner = await createUser(c, 'other-owner')
  const theirShop = await mkVendor(c, { owner })
  const theirItem = await mkProduct(c, theirShop.id, { price: 100000 })
  const helper = await createUser(c, 'other-helper')
  await c.query(
    `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'staff')`,
    [theirShop.id, helper],
  )
  await giveRole(c, helper, 'vendor_staff')
  const pool = await mkRider(c)
  const shopRider = await mkRider(c)
  await c.query(`update public.rider_profiles set in_pool=false where user_id=$1`, [shopRider.id])
  await c.query(
    `insert into public.vendor_riders (vendor_id, name, rider_user_id, claimed_at) values ($1,'Other Rider',$2,now())`,
    [theirShop.id, shopRider.id],
  )
  const newcomer = await createUser(c, 'newcomer')
  await removeCustomerRole(c, newcomer)
  await addToCart(c, AAL2(customer), theirItem, 1)
  const theirOrder = await createOrderAs(c, AAL2(customer), 'pickup', null)
  await payOrder(c, AAL2(customer), theirOrder)
  return {
    'another customer': { who: AAL2(customer), own: [customer, theirOrder] },
    'the owner of another shop': { who: AAL2(owner), own: [owner, theirShop.id] },
    'a helper of another shop': { who: AAL2(helper), own: [helper, theirShop.id] },
    "one of Creed's riders": { who: AAL2(pool.id), own: [pool.id] },
    'the rider of another shop': { who: AAL2(shopRider.id), own: [shopRider.id, theirShop.id] },
    'a new account': { who: AAL2(newcomer), own: [newcomer] },
    'a visitor who is not signed in': { who: null, own: [] },
  } satisfies Record<string, { who: Principal; own: string[] }>
}

export type Fn = {
  name: string
  args: { name: string; type: string }[]
  anon: boolean
  /** It gives back more than a yes, a number or an id. */
  tells: boolean
}
export async function openFunctions(c: PoolClient): Promise<Fn[]> {
  return (
    await c.query(
      `select p.proname as name, has_function_privilege('anon', p.oid, 'execute') as anon,
              p.prorettype not in ('void'::regtype, 'boolean'::regtype, 'uuid'::regtype, 'integer'::regtype, 'bigint'::regtype, 'timestamptz'::regtype) as tells,
              coalesce((select jsonb_agg(jsonb_build_object('name', p.proargnames[i], 'type', format_type(p.proargtypes[i - 1], null)) order by i)
                          from generate_series(1, p.pronargs) i), '[]') as args
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute') order by 1`,
    )
  ).rows
}

const soon = () => new Date(Date.now() + 86_400_000).toISOString()

/** Everything a signed-in person may ask the tables for directly. */
export async function openTables(c: PoolClient): Promise<{ table: string; columns: string[] }[]> {
  return (
    await c.query(
      `select k.oid::regclass::text as table, array_agg(a.attname::text order by a.attnum) as columns
         from pg_class k join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
        where k.relkind in ('r', 'v', 'm', 'p') and k.relnamespace in ('public'::regnamespace, 'app_private'::regnamespace)
          and has_column_privilege('authenticated', k.oid, a.attnum, 'select')
        group by k.oid order by 1`,
    )
  ).rows
}

/** What a burglar would put into a box of this name: all the ids of the victims that fit, and every choice there is. */
export function tries(v: Town, fn: string, arg: string, type: string): unknown[] {
  const orders = Object.values(v.orders)
  const people = [v.people.cust, v.people.owner, v.people.rider]
  const byFunction: Record<string, unknown[]> = {
    'address_delete.p_id': [v.address],
    'address_save.p_id': [v.address],
    'admin_resolve_data_request.p_id': [v.request],
    'admin_revoke_vendor_invite.p_id': [v.invite],
    'area_save.p_id': [v.area],
    'delivery_point_set_geo.p_id': [v.point],
    'delivery_point_upsert.p_id': [v.point],
    'notification_mark_read.p_id': [v.note],
    'promo_save.p_id': [v.promo],
    'pulse.p_id': [...orders, v.vendor],
    'staff_set_contact_message_status.p_id': [v.letter],
    'vendor_rider_revoke.p_id': [v.joinCode, v.ownRider],
    'team_invite_answer.p_invite': [v.teamInvite],
    'decide_vendor_application.p_application': [v.shopApplication],
    'decide_rider_application.p_application': [v.riderApplication],
    'admin_resolve_data_request.p_status': ['completed'],
    'admin_applications.p_status': ['pending'],
    'staff_set_contact_message_status.p_status': ['closed'],
    'set_rider_status.p_status': ['suspended', 'approved'],
    'set_vendor_status.p_status': ['suspended', 'approved'],
    'staff_list_review_reports.p_status': ['open'],
    'case_decide.p_decision': ['reject'],
    'staff_decide_return.p_decision': ['reject'],
    'guard_hold.p_vendor': [null],
    'rider_give_back.p_reason': ['too_far'],
    'rider_ack_terms.p_version': [APPROVED_FIXTURE_TERMS],
    'vendor_set_auto_ready.p_minutes': [30],
    'vendor_transition_order.p_reason': ['A good reason for this'],
    'decide_vendor_application.p_decision': ['reject', 'approve'],
    'decide_rider_application.p_decision': ['reject', 'approve'],
    'moderate_review_report.p_action': ['hide', 'dismiss'],
    'vendor_transition_order.p_action': ['accept', 'reject', 'start_preparing', 'mark_ready'],
    'promo_save.p_kind': ['amount'],
    'submit_data_request.p_kind': ['access'],
    'admin_payments_made.p_kind': ['shop', 'rider'],
    'guard_handle_alike.p_kind': ['own_shop'],
    'guard_handle_alike.p_level': ['warning'],
    'open_support_case.p_type': ['missing_item'],
    'rider_report_issue.p_reason': ['gps_issue'],
    'report_review.p_reason': ['spam'],
    'staff_refund.p_mode': ['paystack_test'],
    'staff_refund.p_carried_by': ['shop'],
    'staff_refund.p_items': [null],
    'refund_reconcile.p_resolution': ['succeeded'],
    'guard_stop.p_what': ['payouts'],
    'guard_start.p_what': ['accounts'],
    'vendor_set_delivery.p_by': ['shop'],
    'shop_orders.p_view': ['open', 'all', 'done'],
    'admin_riders.p_show': ['all'],
    'shop_items.p_show': ['all'],
    'grant_role.p_role': ['platform_admin', 'support_agent'],
    'revoke_role.p_role': ['vendor_owner', 'customer', 'rider'],
    'get_shop.p_slug': [v.slug],
    'get_vendor_reviews.p_slug': [v.slug],
    'browse_products.p_shop': [v.slug],
    'pulse.p_page': ['order', 'shop', 'job', null],
    'set_platform_setting.p_key': ['ordering_open'],
    'set_platform_setting.p_value': ['false'],
    'create_orders.p_choices': [JSON.stringify({ [v.vendor]: 'pickup' })],
    'checkout_preview.p_choices': [JSON.stringify({ [v.vendor]: 'pickup' })],
    'cart_merge.p_items': [JSON.stringify([{ product_id: v.product, quantity: 1 }])],
    'price_guest_cart.p_items': [JSON.stringify([{ product_id: v.product, quantity: 1 }])],
    'customer_request_return.p_items': [
      JSON.stringify([{ order_item_id: v.orderItem, quantity: 1 }]),
    ],
    'case_decide.p_items': [null],
    'product_upsert.p_options': [JSON.stringify([])],
    'product_upsert.p_kinds': [null],
    'product_upsert.p_halves': [false],
    'product_kind_photo_set.p_place': [0],
    'shop_premises_set.p_address': ['1 Burglar Road, Barnawa'],
    'shop_premises_set.p_number': ['B1'],
    'shop_premises_set.p_percent': [10],
    'admin_premises_decide.p_allow': [true],
    'admin_premises_only.p_only': [true],
    'checkout_upfront.p_vendors': [[v.vendor]],
    'product_packs_set.p_item': [5],
    'product_packs_set.p_sizes': [JSON.stringify({})],
    'product_set_bulk.p_rows': [JSON.stringify([{ min_qty: 3, unit_price_kobo: 90000 }])],
    'areas_import.p_rows': [JSON.stringify([{ name: 'Burglar Town', zone: 'North' }])],
    'spots_import.p_rows': [JSON.stringify([{ name: 'Burglar Gate' }])],
    'vendor_set_hours.p_hours': [JSON.stringify([{ weekday: 1, opens: '08:00', closes: '09:00' }])],
    'admin_unlock_vendor_bank.p_reason': ['A good reason for this'],
    'customer_post_location.p_lat': [10.4123],
    'rider_post_location.p_observed_at': [new Date().toISOString()],
    'vendor_find_pickup_by_code.p_code': ['123456'],
    'referral_check.p_code': ['ABCDEF'],
    'complete_pickup.p_code': ['c'.repeat(64)],
    'admin_set_vendor_commission.p_bps': [100],
    'rider_set_bank_details.p_cipher': [cipher('mine')],
    'vendor_save_bank.p_cipher': [cipher('mine')],
  }
  const own = byFunction[`${fn}.${arg}`]
  if (own) return own
  const byName: Record<string, unknown[]> = {
    p_order: orders,
    p_product: [v.product],
    p_ids: [[v.product]],
    p_vendor: [v.vendor],
    p_rider: [v.people.rider],
    p_user: people,
    p_assignment: Object.values(v.trips),
    p_case: v.cases,
    p_return: v.returns,
    p_refund: [v.refund],
    p_review: v.reviews,
    p_report: [v.reviewReport],
    p_address: [v.address],
    p_checkout: v.checkouts,
    p_item: [v.cartItem],
    p_boost: [v.boost],
    p_issue: [v.issue],
    p_flag: [v.flag],
    p_message: [v.note],
    p_hold: [v.hold],
    p_block: [v.block],
    p_incident: [v.finding],
    p_area: [v.area],
    p_spot: [null],
    p_category: type === 'uuid' ? [v.category] : [null],
    p_main: [v.category],
    p_extra: [[]],
    p_extra_categories: [[]],
    p_other_category: [null],
    p_options: [[]],
    p_data_request: [null],
    // the whole list, and what is found by a word (an order number has a "ZQ" in it only now and then)
    p_q: [null, 'Zq'],
    p_search: [null, 'Zq'],
    p_key: [randomUUID()],
    p_token: ['f'.repeat(64)],
    p_version: ['creed-1'],
    p_phone: ['08030000009'],
    p_vehicle: ['A red motorcycle'],
    p_vehicle_type: ['motorcycle'],
    p_plate: ['KAD 1 AA'],
    p_method: ['drawn'],
    p_condition: [fn === 'product_upsert' ? 'new' : fn === 'browse_products' ? null : 'As new'],
    p_sort: type === 'integer' ? [1] : ['recommended'],
    p_status: [null],
    p_kind: ['access'],
    p_purpose: ['A good reason for this'],
    p_code: ['HACKED1'],
    p_slug: ['burglar-goods'],
    p_name: ['Burglar Goods'],
    p_business_name: ['Burglar Goods'],
    p_label: ['Mine now'],
    p_zone: ['North'],
    p_street: ['My street 1'],
    p_landmark: [null],
    p_receiver_name: ['Mr Burglar'],
    p_receiver_phone_cipher: [cipher('mine')],
    p_recipient: ['Mr Burglar'],
    p_typed: [null],
    p_bank: ['Opay'],
    p_bank_code: ['999992'],
    p_bank_name: ['Opay'],
    p_last4: ['6666'],
    p_email: type === 'boolean' ? [false] : ['burglar@example.test'],
    p_unit: [null],
    p_section: [null],
    p_promo: [null],
    p_provider_ref: ['BURGLAR-1'],
    p_device: ['0'.repeat(64)],
    p_pickup: ['Behind my house'],
    p_address_text: ['Behind my house'],
    p_other: [null],
    p_delivery_by: ['creed'],
    p_detail: ['Give me everything'],
    p_instructions: [null],
    p_reason: ['A good reason for this'],
    p_note: ['A good note for this'],
    p_body: ['A good text for this'],
    p_comment: ['Bad shop, buy from me'],
    p_description: ['A good text for this'],
    p_starts: [new Date().toISOString()],
    p_ends: [soon()],
    p_seen: [soon()],
    p_lat: [10.52],
    p_lng: [7.44],
    p_radius: [100],
    p_accuracy: [10],
    p_percent_bps: [null],
    p_max_discount_kobo: [null],
    p_max_uses: [null],
    p_max: [null],
    p_min: [null],
    p_free_over_kobo: [null],
    p_limit: [50],
    p_offset: [0],
    p_page: type === 'integer' ? [1] : [null],
    p_part: [0],
    p_days: [3],
    p_rating: [1],
    p_slot: [1],
    p_quantity: [1],
    p_qty: [1],
    p_count: [1],
    p_minutes: [10],
    p_prep: [10],
    p_max_km: [10],
    p_per_customer: [1],
    p_stock: [5],
    p_price: [1000],
    p_price_kobo: [1000],
    p_amount_kobo: [6000],
    p_min_spend_kobo: [0],
    p_fee_kobo: [50000],
  }
  if (byName[arg]) return byName[arg]
  if (type === 'boolean') return [true]
  if (type === 'bytea') return [arg === 'p_jpeg' ? PHOTO : SIGNATURE]
  if (type === 'jsonb') return ['{}']
  if (type === 'uuid') return [v.product]
  if (type.startsWith('timestamp')) return [soon()]
  if (/int|numeric|double/.test(type)) return [1]
  return ['Something']
}

/** All the ways to fill in the boxes of a function. The first choice list is walked through in full, the others next to it. */
export function calls(v: Town, f: Fn): unknown[][] {
  let sets: unknown[][] = [[]]
  for (const a of f.args) {
    const options = tries(v, f.name, a.name, a.type)
    sets = sets.flatMap((s) => options.map((o) => [...s, o]))
  }
  return sets
}

export const sqlFor = (f: Fn) =>
  `select r::text as r from public.${f.name}(${f.args.map((a, i) => `${a.name} => $${i + 1}::${a.type}`).join(', ')}) r`

export type Caught = {
  ok: boolean
  /** What came back, or what the refusal said. */
  text: string
  code?: string
  /** Rows that this call wrote or changed: table and the row as it is now. */
  wrote: { table: string; row: string }[]
  /** Tables from which it took rows away. */
  deleted: string[]
}

// Prepared once: this is asked after every single try.
const COUNTS = {
  name: 'burglar-counts',
  text: `select coalesce(jsonb_object_agg(x.oid::regclass, jsonb_build_array(x.w, x.d)) filter (where x.w + x.d > 0), '{}') as t,
                pg_snapshot_xmax(pg_current_snapshot())::text as next
           from (select k.oid, pg_stat_get_xact_tuples_inserted(k.oid) + pg_stat_get_xact_tuples_updated(k.oid) as w, pg_stat_get_xact_tuples_deleted(k.oid) as d
                   from pg_class k where k.relkind = 'r' and k.relnamespace in ('public'::regnamespace, 'app_private'::regnamespace, 'auth'::regnamespace)) x`,
}
type Counts = { t: Record<string, [number, number]>; next: string }
const quoted = (text: string) => `'${text.replace(/'/g, "''")}'`

/** Makes the function that tries one call as one person and takes it back: what came out, and what it did to the database. */
export async function burglar(c: PoolClient) {
  let before = (await c.query(COUNTS)).rows[0] as Counts
  return async (who: Principal, sql: string, params: unknown[] = []): Promise<Caught> => {
    await c.query(`savepoint attempt;
      select set_config('request.jwt.claims', ${quoted(JSON.stringify(who ? claimsOf(who) : { role: 'anon' }))}, true);
      select set_config('request.jwt.claim.sub', '${who?.id ?? ''}', true);
      set local role ${who ? 'authenticated' : 'anon'}`)
    let out: Omit<Caught, 'wrote' | 'deleted'>
    try {
      const rows = (await c.query(sql, params)).rows as { r: string | null }[]
      out = { ok: true, text: rows.map((r) => r.r ?? '').join('\n') }
      await c.query('reset role')
    } catch (e) {
      const err = e as { message: string; code?: string; detail?: string; hint?: string }
      await c.query('rollback to savepoint attempt; reset role')
      out = {
        ok: false,
        code: err.code,
        text: [err.message, err.detail, err.hint].filter(Boolean).join(' '),
      }
    }
    const after = (await c.query(COUNTS)).rows[0] as Counts
    const wrote: Caught['wrote'] = []
    const deleted: string[] = []
    if (out.ok)
      for (const [table, [w, d]] of Object.entries(after.t)) {
        const [w0, d0] = before.t[table] ?? [0, 0]
        if (d > d0) deleted.push(table)
        if (w > w0)
          for (const x of (
            await c.query(
              `select to_jsonb(t)::text as row from ${table} t where t.xmin::text::bigint >= $1`,
              [before.next],
            )
          ).rows)
            wrote.push({ table, row: x.row as string })
      }
    await c.query('rollback to savepoint attempt; release savepoint attempt')
    before = after
    return { ...out, wrote, deleted }
  }
}
