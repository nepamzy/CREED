import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  giveRole,
  pool,
  svc,
  withTx,
} from './helpers'
import { staff } from './refund-helpers'
import {
  callFails,
  callJson,
  completeDelivery,
  journeyToArrival,
  mkRider,
  mkShop,
  proofBegin,
} from './rider-helpers'
import { paidOrder } from './refund-helpers'

afterAll(async () => {
  await pool.end()
})

const erase = (
  c: PoolClient,
  who: string,
  user: string,
  reason = 'Requested by the account holder',
  dr: string | null = null,
) =>
  callJson(c, AAL2(who), `select public.admin_erase_account($1,$2,$3) r`, [
    user,
    reason,
    dr,
  ]) as Promise<{
    erased: boolean
    already_erased?: boolean
    blockers?: string[]
    retained?: string[]
  }>
const cipher = `v1.t1.AAAAAAAAAAAAAAAA.${'q'.repeat(30)}`
const n = async (c: PoolClient, sql: string, p: unknown[] = []) =>
  Number((await c.query(sql, p)).rows[0].n)

describe('account erasure: authorisation', () => {
  it('only a platform administrator at aal2 may erase; nobody may erase themselves; unknown accounts are refused', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const finance = await staff(c, 'finance_admin')
      const victim = await createUser(c, 'victim')
      for (const who of [AAL2(finance), AAL2(victim), AAL1(admin), null])
        expect(
          (
            await callFails(
              c,
              who,
              `select public.admin_erase_account($1,'Requested by the account holder',null) r`,
              [victim],
            )
          ).code,
        ).toBe(PRIV_DENIED)
      expect(
        (
          await callFails(
            c,
            AAL2(admin),
            `select public.admin_erase_account($1,'Requested by the account holder',null) r`,
            [admin],
          )
        ).code,
      ).toBe(PRIV_DENIED)
      expect(
        (
          await callFails(c, AAL2(admin), `select public.admin_erase_account($1,'short',null) r`, [
            victim,
          ])
        ).code,
      ).toBe('22023')
      expect(
        (
          await callFails(
            c,
            AAL2(admin),
            `select public.admin_erase_account(gen_random_uuid(),'Requested by the account holder',null) r`,
          )
        ).code,
      ).toBe('P0002')
      expect(
        await n(c, `select count(*) n from public.account_erasures where user_id=$1`, [victim]),
      ).toBe(0)
    })
  })
})

describe('account erasure: customers', () => {
  it('is refused while an order is open, with the blocker named and nothing changed', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const o = await paidOrder(c, { status: 'PICKUP_AWAITING_HANDOVER' })
      await c.query(`update public.profiles set display_name='Ada' where id=$1`, [o.cust])
      const r = await erase(c, admin, o.cust)
      expect(r).toMatchObject({ erased: false, blockers: ['open_orders'] })
      expect(
        (await c.query(`select display_name from public.profiles where id=$1`, [o.cust])).rows[0]
          .display_name,
      ).toBe('Ada')
      expect(
        await n(
          c,
          `select count(*) n from public.audit_events where action='account.erasure_refused' and entity_id=$1`,
          [o.cust],
        ),
      ).toBe(1)
    })
  })

  it('anonymises a customer with only finished orders, keeps every financial record, blocks sign-in, and is idempotent', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const o = await paidOrder(c, { status: 'COMPLETED' })
      await c.query(`update public.profiles set display_name='Ada' where id=$1`, [o.cust])
      const before = {
        orders: await n(c, `select count(*) n from public.orders where customer_id=$1`, [o.cust]),
        ledger: await n(
          c,
          `select coalesce(sum(amount_kobo),0) n from public.ledger_entries where order_id=$1`,
          [o.order],
        ),
        settle: await n(
          c,
          `select count(*) n from public.order_settlement_lines where order_id=$1`,
          [o.order],
        ),
      }
      const dr = (
        await c.query(
          `insert into public.data_requests (user_id, kind, detail) values ($1,'deletion','please') returning id`,
          [o.cust],
        )
      ).rows[0].id as string
      const r = await erase(c, admin, o.cust, 'Requested by the account holder', dr)
      expect(r).toMatchObject({ erased: true, already_erased: false })
      expect(r.retained!.length).toBeGreaterThan(3)
      const u = (
        await c.query(
          `select email, encrypted_password, banned_until from auth.users where id=$1`,
          [o.cust],
        )
      ).rows[0]
      expect(u.email).toBe(`erased-${o.cust}@erased.invalid`)
      expect(u.encrypted_password).toBe('')
      expect(u.banned_until).not.toBeNull()
      expect(
        (await c.query(`select display_name from public.profiles where id=$1`, [o.cust])).rows[0]
          .display_name,
      ).toBeNull()
      expect(
        await n(
          c,
          `select count(*) n from public.role_assignments where user_id=$1 and status='active'`,
          [o.cust],
        ),
      ).toBe(0)
      expect(await n(c, `select count(*) n from public.carts where user_id=$1`, [o.cust])).toBe(0)
      // financial history is intact
      expect(
        await n(c, `select count(*) n from public.orders where customer_id=$1`, [o.cust]),
      ).toBe(before.orders)
      expect(
        await n(
          c,
          `select coalesce(sum(amount_kobo),0) n from public.ledger_entries where order_id=$1`,
          [o.order],
        ),
      ).toBe(before.ledger)
      expect(
        await n(c, `select count(*) n from public.order_settlement_lines where order_id=$1`, [
          o.order,
        ]),
      ).toBe(before.settle)
      expect(
        (await c.query(`select status from public.data_requests where id=$1`, [dr])).rows[0].status,
      ).toBe('completed')
      // second call: same answer, no second record
      expect(await erase(c, admin, o.cust)).toMatchObject({ erased: true, already_erased: true })
      expect(
        await n(c, `select count(*) n from public.account_erasures where user_id=$1`, [o.cust]),
      ).toBe(1)
      // the record is append-only
      expect(
        (await svc(c, () => failure(c, `delete from public.account_erasures`))).message,
      ).toMatch(/append-only|not allowed|denied/i)
    })
  })
})

describe('account erasure: what a person leaves behind', () => {
  it('a customer: address book, follows, wishes, birthday, live position and the note for the rider are gone; the shop keeps its order', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const x = await journeyToArrival(c)
      const { token } = await proofBegin(c, AAL2(x.cust), x.order)
      await completeDelivery(c, AAL2(x.cust), x.order, token)
      await c.query(
        `insert into public.profile_details (user_id, full_name, phone_cipher, birthday) values ($1,'Ada Obi',$2,'1999-04-02')
         on conflict (user_id) do update set full_name = excluded.full_name, phone_cipher = excluded.phone_cipher, birthday = excluded.birthday`,
        [x.cust, cipher],
      )
      await c.query(`update public.orders set rider_note='Call my sister Ngozi' where id=$1`, [
        x.order,
      ])
      await callJson(c, AAL2(x.cust), `select public.wishlist_toggle($1) r`, [x.product])
      await callJson(c, AAL2(x.cust), `select public.shop_follow_toggle($1) r`, [x.vendor])
      await c.query(
        `insert into public.customer_location_current (order_id, customer_id, lat, lng, accuracy_m, observed_at)
         values ($1,$2,0.01,0.01,10,now()) on conflict do nothing`,
        [x.order, x.cust],
      )
      expect(await erase(c, admin, x.cust)).toMatchObject({ erased: true })
      for (const [table, column] of [
        ['customer_addresses', 'user_id'],
        ['shop_follows', 'user_id'],
        ['wishlist_items', 'user_id'],
        ['profile_details', 'user_id'],
        ['customer_location_current', 'customer_id'],
        ['user_signatures', 'user_id'],
        ['push_subscriptions', 'user_id'],
      ])
        expect(
          await n(c, `select count(*) n from public.${table} where ${column}=$1`, [x.cust]),
          table,
        ).toBe(0)
      const o = (
        await c.query(
          `select o.rider_note, o.status, o.total_kobo, d.street, d.receiver_name, d.receiver_phone_cipher, d.lat
             from public.orders o join public.order_destinations d on d.order_id = o.id where o.id=$1`,
          [x.order],
        )
      ).rows[0]
      expect(o).toMatchObject({
        rider_note: null,
        status: 'COMPLETED',
        street: '(erased)',
        receiver_name: null,
        receiver_phone_cipher: null,
        lat: null,
      })
      expect(Number(o.total_kobo)).toBeGreaterThan(0)
    })
  })

  it('a rider: paid first, then bank details, name, phone, plate and link to the shop are gone; the earnings stay', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const shop = await mkShop(c)
      const x = await journeyToArrival(c, { shop })
      const { token } = await proofBegin(c, AAL2(x.cust), x.order)
      await completeDelivery(c, AAL2(x.cust), x.order, token)
      await callJson(
        c,
        AAL2(x.r.id),
        `select public.rider_set_bank_details('Zenith Bank',$1,'6789','Test Rider') r`,
        [cipher],
      )
      await c.query(
        `update public.rider_profiles set plate='KAD 123 XY', vehicle_type='motorcycle' where user_id=$1`,
        [x.r.id],
      )
      await c.query(
        `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
         values ($1,'Test Rider','08031234567','rider@example.test',$2, now())`,
        [shop.vendor, x.r.id],
      )
      // Creed still owes them for that trip
      const owed = await n(c, `select app_private.rider_balance($1) n`, [x.r.id])
      expect(owed).toBeGreaterThan(0)
      expect(await erase(c, admin, x.r.id)).toMatchObject({
        erased: false,
        blockers: ['money_owed'],
      })
      await callJson(
        c,
        AAL2(admin),
        `select public.admin_pay_rider($1,$2,'Last pay by transfer') r`,
        [x.r.id, owed],
      )
      expect(await erase(c, admin, x.r.id)).toMatchObject({ erased: true })
      expect(
        await n(c, `select count(*) n from public.rider_bank_accounts where rider_id=$1`, [x.r.id]),
      ).toBe(0)
      expect(
        (
          await c.query(
            `select full_name, contact_phone, status, plate, vehicle_type, area_id from public.rider_profiles where user_id=$1`,
            [x.r.id],
          )
        ).rows[0],
      ).toEqual({
        full_name: 'Former rider',
        contact_phone: '0000000000',
        status: 'suspended',
        plate: null,
        vehicle_type: null,
        area_id: null,
      })
      expect(
        (
          await c.query(
            `select name, phone, email, code, revoked_at is not null as gone from public.vendor_riders where rider_user_id=$1`,
            [x.r.id],
          )
        ).rows[0],
      ).toEqual({ name: 'Former rider', phone: null, email: null, code: null, gone: true })
      expect(
        await n(
          c,
          `select coalesce(sum(amount_kobo),0) n from public.rider_earnings where rider_id=$1`,
          [x.r.id],
        ),
      ).toBe(owed)
    })
  })

  it('refuses to erase a rider with an active delivery, a staff member, or the owner of an active shop', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const riderA = await mkRider(c)
      const o = await paidOrder(c, { status: 'COMPLETED' })
      await c.query(
        `insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, status) values ($1,$2,$3,1,'accepted')`,
        [o.order, riderA.id, riderA.shift],
      )
      expect(await erase(c, admin, riderA.id)).toMatchObject({
        erased: false,
        blockers: ['active_deliveries'],
      })
      const other = await staff(c, 'support_agent')
      expect(await erase(c, admin, other)).toMatchObject({
        erased: false,
        blockers: ['staff_account'],
      })
      expect(await erase(c, admin, o.owner)).toMatchObject({
        erased: false,
        blockers: ['owns_active_shop'],
      })
      void giveRole
    })
  })
})
