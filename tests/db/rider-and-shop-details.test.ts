import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PNG,
  PRIV_DENIED,
  addToCart,
  areaId,
  createOrderAs,
  createUser,
  failure,
  giveRole,
  mkVendor,
  pool,
  setSetting,
  svc,
  withTx,
  type Principal,
} from './helpers'
import {
  INSIDE,
  accept,
  callFails,
  callJson,
  deliveryOrder,
  journeyToArrival,
  mkRider,
  mkShop,
  orderStatus,
  postFix,
  rider,
  readyToGo,
} from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const cipher = (x: string) => `v1.k1.${'A'.repeat(16)}.${x.repeat(24)}`
const refused = async (c: PoolClient, who: Principal[], sql: string, params: unknown[]) => {
  for (const p of who)
    expect((await callFails(c, p, sql, params)).code, `${sql} ${JSON.stringify(p)}`).toBe(
      PRIV_DENIED,
    )
}

describe('the rider', () => {
  it('can give a trip back until the parcel is collected; the next rider can take it', async () => {
    await withTx(async (c) => {
      const x = await deliveryOrder(c)
      const [r, next] = [await mkRider(c), await mkRider(c)]
      const a = await accept(c, r.id, x.order)
      const BACK = `select public.rider_give_back($1,$2) r`
      expect(
        (await callFails(c, rider(next.id), BACK, [a.assignment_id, 'too_far'])).message,
      ).toMatch(/assignment_not_found/)
      expect((await callFails(c, rider(r.id), BACK, [a.assignment_id, 'bored'])).message).toMatch(
        /invalid_reason/,
      )
      await callJson(c, rider(r.id), BACK, [a.assignment_id, 'vehicle_problem'])
      expect(await orderStatus(c, x.order)).toBe('AWAITING_RIDER')
      expect((await accept(c, next.id, x.order)).already_assigned).toBe(false)
      const y = await journeyToArrival(c)
      expect(
        (await callFails(c, rider(y.r.id), BACK, [y.a.assignment_id, 'too_far'])).message,
      ).toMatch(/parcel_collected/)
    })
  })

  it('keeps phone, vehicle and home area up to date; a motorcycle needs a plate, a bicycle has none', async () => {
    await withTx(async (c) => {
      const r = await mkRider(c)
      const area = await areaId(c)
      const SAVE = `select public.rider_save_details($1,$2,$3,$4) r`
      for (const [args, message] of [
        [['12', 'motorcycle', 'KAD 1', area], /invalid_phone/],
        [['08031234567', 'horse', 'KAD 1', area], /invalid_vehicle/],
        [['08031234567', 'motorcycle', ' ', area], /plate_required/],
        [['08031234567', 'car', 'X'.repeat(16), area], /invalid_plate/],
        [['08031234567', 'car', 'KAD 12 AB', crypto.randomUUID()], /unknown_area/],
      ] as const)
        expect((await callFails(c, rider(r.id), SAVE, [...args])).message).toMatch(message)
      await refused(c, [AAL2(await createUser(c, 'cust')), AAL1(r.id), null], SAVE, [
        '08031234567',
        'car',
        'KAD 12 AB',
        area,
      ])
      const row = async () =>
        (
          await c.query(
            `select contact_phone, vehicle_type, plate from public.rider_profiles where user_id=$1`,
            [r.id],
          )
        ).rows[0]
      await callJson(c, rider(r.id), SAVE, ['08031234567', 'motorcycle', ' kad 12 ab ', area])
      expect(await row()).toEqual({
        contact_phone: '08031234567',
        vehicle_type: 'motorcycle',
        plate: 'KAD 12 AB',
      })
      await callJson(c, rider(r.id), SAVE, ['08031234567', 'bicycle', 'KAD 12 AB', area])
      expect((await row()).plate).toBeNull()
    })
  })

  it('saves a bank account, sees only its last digits, and can replace it', async () => {
    await withTx(async (c) => {
      const r = await mkRider(c)
      const SAVE = `select public.rider_set_bank_details($1,$2,$3,$4) r`
      const MINE = `select public.my_rider_bank_details() r`
      expect(await callJson(c, rider(r.id), MINE)).toEqual({ set: false })
      const good = ['Zenith Bank', cipher('B'), '6789', 'Musa Bello']
      await refused(c, [AAL2(await createUser(c, 'cust')), AAL1(r.id), null], SAVE, good)
      for (const bad of [
        ['Z', cipher('B'), '6789', 'Musa Bello'],
        ['Zenith Bank', '0123456789', '6789', 'Musa Bello'], // never an open account number
        ['Zenith Bank', cipher('B'), '67', 'Musa Bello'],
        ['Zenith Bank', cipher('B'), '6789', 'M'],
      ])
        expect((await callFails(c, rider(r.id), SAVE, bad)).message).toMatch(/invalid_bank_details/)
      expect(await callJson(c, rider(r.id), SAVE, good)).toMatchObject({
        saved: true,
        bank_name: 'Zenith Bank',
        account_masked: expect.stringMatching(/^\*+6789$/),
      })
      await callJson(c, rider(r.id), SAVE, ['Kuda', cipher('C'), '4321', 'Musa Bello'])
      const mine = await callJson(c, rider(r.id), MINE)
      expect(mine).toMatchObject({ set: true, bank_name: 'Kuda', encrypted: true })
      expect(JSON.stringify(mine)).not.toContain('v1.k1')
      expect(
        (await callFails(c, rider(r.id), `select * from public.rider_bank_accounts`)).code,
      ).toBe(PRIV_DENIED)
    })
  })

  it('may sign for the parcel on the phone of the shop; only that shop, only the rider who is waited for', async () => {
    await withTx(async (c) => {
      const x = await deliveryOrder(c)
      const other = await mkShop(c)
      const r = await mkRider(c)
      const SIGNED = `select public.vendor_rider_pickup_signed($1,$2,$3) r`
      const signed = (actor: string, png: Buffer | null = PNG()) =>
        svc(c, async () => (await c.query(SIGNED, [actor, x.order, png])).rows[0].r)
      const fails = (actor: string, png: Buffer | null = PNG()) =>
        svc(c, () => failure(c, SIGNED, [actor, x.order, png]))
      await refused(c, [AAL2(x.owner), AAL2(r.id), null], SIGNED, [x.owner, x.order, PNG()])
      expect(await signed(x.owner)).toEqual({ ok: false, reason: 'no_pending_pickup' })
      await accept(c, r.id, x.order)
      await readyToGo(c, rider(r.id), x.order)
      expect((await fails(other.owner)).code).toBe(PRIV_DENIED)
      expect((await fails(r.id)).code).toBe(PRIV_DENIED)
      expect((await fails(x.owner, PNG(10))).message).toMatch(/signature_required/)
      expect((await fails(x.owner, null)).message).toMatch(/signature_required/)
      expect(await signed(x.owner)).toMatchObject({ ok: true })
      expect(await orderStatus(c, x.order)).toBe('PICKED_UP_BY_RIDER')
      expect(
        (
          await c.query(
            `select count(*)::int n from public.rider_pickup_signatures where order_id=$1 and recorded_by=$2`,
            [x.order, x.owner],
          )
        ).rows[0].n,
      ).toBe(1)
    })
  })
})

describe('the shop', () => {
  it('only the owner changes the bank account; a new account drops the old Paystack one and stays on record', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c, 'owner')
      const helper = await createUser(c, 'helper')
      const v = await mkVendor(c, { owner })
      const other = await createUser(c, 'other')
      await mkVendor(c, { owner: other })
      await c.query(
        `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'staff')`,
        [v.id, helper],
      )
      const SAVE = `select public.vendor_save_bank($1,$2,$3,$4,$5,$6) r`
      const one = [v.id, '057', 'Zenith Bank', cipher('B'), '6789', 'Ada Stores']
      await refused(c, [AAL2(helper), AAL2(other), AAL1(owner), null], SAVE, one)
      // the first account is paid at once
      expect(await callJson(c, AAL2(owner), SAVE, one)).toMatchObject({
        saved: true,
        replaced: false,
        ready_at: null,
      })
      const SUB = `select public.payout_set_subaccount($1,$2) r`
      await refused(c, [AAL2(owner), null], SUB, [v.id, 'ACCT_test123'])
      await svc(c, () => c.query(SUB, [v.id, 'ACCT_test123']))
      const changed = (await callJson(c, AAL2(owner), SAVE, [
        v.id,
        '50211',
        'Kuda',
        cipher('C'),
        '4321',
        'Ada Stores',
      ])) as { ready_at: string }
      expect(changed).toMatchObject({
        saved: true,
        replaced: true,
        old_subaccount: 'ACCT_test123',
      })
      // a changed one only after the waiting time, which is the time to notice a thief
      const hours = (new Date(changed.ready_at).getTime() - Date.now()) / 3_600_000
      expect(hours).toBeGreaterThan(47.9)
      expect(hours).toBeLessThanOrEqual(48.1)
      expect(
        (
          await c.query(
            `select paystack_subaccount_code from public.vendor_bank_accounts where vendor_id=$1`,
            [v.id],
          )
        ).rows[0].paystack_subaccount_code,
      ).toBeNull()
      const MINE = `select public.my_vendor_bank($1) r`
      const mine = await callJson(c, AAL2(owner), MINE, [v.id])
      expect(mine).toMatchObject({ set: true, bank_name: 'Kuda', account_masked: '******4321' })
      expect(JSON.stringify(mine)).not.toContain('v1.k1')
      expect(await callJson(c, AAL2(helper), MINE, [v.id])).toEqual({ set: true })
      await refused(c, [AAL2(other), null], MINE, [v.id])
      const log = await c.query(
        `select action, details from public.audit_events where entity_id=$1 and action like 'vendor.bank%' order by id`,
        [v.id],
      )
      expect(log.rows.map((r) => r.action)).toEqual(['vendor.bank_verified', 'vendor.bank_changed'])
      expect(log.rows[1].details).toMatchObject({ from_ending: '6789', to_ending: '4321' })
    })
  })

  it('a shop that delivers itself chooses which of its riders goes', async () => {
    await withTx(async (c) => {
      const shop = await mkShop(c)
      await c.query(
        `update public.vendors set delivery_by='shop', delivery_fee_kobo=80000 where id=$1`,
        [shop.vendor],
      )
      const [one, two, pool_] = [await mkRider(c), await mkRider(c), await mkRider(c)]
      for (const r of [one, two]) {
        await c.query(
          `insert into public.vendor_riders (vendor_id, name, phone, rider_user_id, claimed_at) values ($1,'Shop Rider','08031234567',$2,now())`,
          [shop.vendor, r.id],
        )
        await c.query(`update public.rider_profiles set in_pool=false where user_id=$1`, [r.id])
      }
      const x = await deliveryOrder(c, { shop })
      const ASSIGN = `select public.vendor_assign_rider($1,$2) r`
      const offers = async (id: string) =>
        (
          (await callJson(c, rider(id), `select public.list_delivery_offers() r`)) as {
            order_id: string
          }[]
        ).map((o) => o.order_id)
      expect(await offers(two.id)).toContain(x.order)
      await refused(c, [AAL2(x.cust), AAL2(one.id), AAL1(x.owner), null], ASSIGN, [x.order, one.id])
      expect((await callFails(c, AAL2(x.owner), ASSIGN, [x.order, pool_.id])).message).toMatch(
        /not_your_rider/,
      )
      await callJson(c, AAL2(x.owner), ASSIGN, [x.order, one.id])
      expect(await offers(one.id)).toContain(x.order)
      expect(await offers(two.id)).not.toContain(x.order)
      await callJson(c, AAL2(x.owner), ASSIGN, [x.order, null]) // anybody of the shop again
      expect(await offers(two.id)).toContain(x.order)
      await accept(c, two.id, x.order)
      expect((await callFails(c, AAL2(x.owner), ASSIGN, [x.order, one.id])).message).toMatch(
        /invalid_transition/,
      )
      // Creed sends its own riders for the others
      const y = await deliveryOrder(c)
      expect((await callFails(c, AAL2(y.owner), ASSIGN, [y.order, one.id])).message).toMatch(
        /creed_delivers/,
      )
    })
  })

  it('invitation links: made by administrators, good for one shop, and useless once withdrawn', async () => {
    await withTx(async (c) => {
      const admin = await createUser(c, 'adm')
      await giveRole(c, admin, 'platform_admin')
      const support = await createUser(c, 'sup')
      await giveRole(c, support, 'support_agent')
      const MAKE = `select public.admin_create_vendor_invites($1,$2) r`
      await refused(c, [AAL2(support), AAL2(await createUser(c, 'cust')), null], MAKE, [1, 'x'])
      for (const n of [0, 201, null])
        expect((await callFails(c, AAL2(admin), MAKE, [n, 'Market day'])).message).toMatch(
          /invalid count/,
        )
      const made = (await callJson(c, AAL2(admin), MAKE, [2, 'Market day'])) as {
        id: string
        token: string
      }[]
      expect(new Set(made.map((m) => m.token)).size).toBe(2)
      expect(made[0]!.token).toMatch(/^[0-9a-f]{24}$/)
      const check = (t: string) =>
        svc(
          c,
          async () => (await c.query(`select public.vendor_invite_check($1) r`, [t])).rows[0]?.r,
        )
      const consume = (t: string, u: string) =>
        svc(
          c,
          async () =>
            (await c.query(`select public.vendor_invite_consume($1,$2) r`, [t, u])).rows[0].r,
        )
      const [a, b] = made as [{ id: string; token: string }, { id: string; token: string }]
      expect(await check(a.token)).toEqual({ label: 'Market day #1' })
      expect(await check('nonsense')).toBeFalsy()
      const [hauwa, late] = [await createUser(c, 'hauwa'), await createUser(c, 'late')]
      await refused(c, [AAL2(hauwa), null], `select public.vendor_invite_consume($1,$2)`, [
        a.token,
        hauwa,
      ])
      expect(await consume(a.token, hauwa)).toBe(true)
      expect(await consume(a.token, hauwa)).toBe(true) // the same person again: fine
      expect(await consume(a.token, late)).toBe(false)
      expect(await check(a.token)).toBeFalsy()
      expect(
        await svc(
          c,
          async () =>
            (await c.query(`select public.vendor_invite_progress($1) r`, [a.token])).rows[0].r,
        ),
      ).toMatchObject({ confirmed: true, applied: false, has_shop: false })
      await refused(c, [AAL2(support)], `select public.admin_revoke_vendor_invite($1)`, [b.id])
      await callJson(c, AAL2(admin), `select public.admin_revoke_vendor_invite($1) r`, [b.id])
      expect(await check(b.token)).toBeFalsy()
      expect(await consume(b.token, late)).toBe(false)
    })
  })
})

describe('who sees what of an order on its way', () => {
  it('the phone number of the customer: only the rider who carries the order, and only until it is there', async () => {
    await withTx(async (c) => {
      const x = await journeyToArrival(c)
      await c.query(
        `insert into public.profile_details (user_id, full_name, phone_cipher, birthday) values ($1,'Ada Obi',$2,'1999-04-02')
         on conflict (user_id) do update set full_name=excluded.full_name, phone_cipher=excluded.phone_cipher`,
        [x.cust, cipher('P')],
      )
      const CONTACT = `select public.rider_customer_contact($1) r`
      expect(await callJson(c, rider(x.r.id), CONTACT, [x.a.assignment_id])).toMatchObject({
        phone_cipher: cipher('P'),
        name: 'Test Receiver',
      })
      const other = await mkRider(c)
      for (const who of [rider(other.id), AAL2(x.owner), AAL2(x.cust)])
        expect(await callJson(c, who, CONTACT, [x.a.assignment_id])).toBeNull()
      await refused(c, [AAL1(x.r.id), null], CONTACT, [x.a.assignment_id])
      await c.query(
        `update public.delivery_assignments set status='completed', completed_at=now() where id=$1`,
        [x.a.assignment_id],
      )
      expect(await callJson(c, rider(x.r.id), CONTACT, [x.a.assignment_id])).toBeNull()
    })
  })

  it('the shop sees the rider coming to it, and no longer once the parcel is handed over', async () => {
    await withTx(async (c) => {
      const x = await deliveryOrder(c)
      const r = await mkRider(c)
      const MAP = `select public.vendor_rider_map($1) r`
      expect(await callJson(c, AAL2(x.owner), MAP, [x.order])).toEqual({ active: false })
      await accept(c, r.id, x.order)
      await setSetting(c, 'location_min_interval_seconds', 1)
      await postFix(c, r.id, INSIDE)
      expect(await callJson(c, AAL2(x.owner), MAP, [x.order])).toMatchObject({
        active: true,
        rider_name: 'Test Rider',
        rider: { lat: INSIDE.lat, lng: INSIDE.lng, stale: false },
      })
      for (const who of [AAL2(x.cust), AAL2((await mkShop(c)).owner)])
        expect(await callJson(c, who, MAP, [x.order])).toEqual({ active: false })
      const y = await journeyToArrival(c)
      expect(await callJson(c, AAL2(y.owner), MAP, [y.order])).toEqual({ active: false })
    })
  })

  it('whether an order is paid, and the way to the shop, are for the people of that order', async () => {
    await withTx(async (c) => {
      const x = await deliveryOrder(c)
      const nosy = await createUser(c, 'nosy')
      const PAID = `select public.order_payment_view($1) r`
      for (const who of [x.cust, x.owner])
        expect(await callJson(c, AAL2(who), PAID, [x.order])).toMatchObject({
          paid: true,
          pay_at_door: false,
          amount_kobo: 200000,
        })
      expect(await callJson(c, AAL2(nosy), PAID, [x.order])).toBeNull()
      const shop = await mkShop(c)
      const cust = await createUser(c, 'cust')
      await addToCart(c, AAL2(cust), shop.product, 1)
      const pickup = await createOrderAs(c, AAL2(cust), 'pickup')
      const MAP = `select public.customer_pickup_map($1) r`
      expect(await callJson(c, AAL2(cust), MAP, [pickup])).toEqual({ active: false }) // not paid yet
      await c.query(`update public.orders set status='PAID' where id=$1`, [pickup])
      expect(await callJson(c, AAL2(cust), MAP, [pickup])).toMatchObject({
        active: true,
        shop: { lat: 0, lng: 0, approximate: false },
      })
      expect(await callJson(c, AAL2(nosy), MAP, [pickup])).toEqual({ active: false })
      expect(await callJson(c, AAL2(x.cust), MAP, [x.order])).toEqual({ active: false }) // it is brought
    })
  })
})
