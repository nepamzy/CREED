import { afterAll, describe, expect, it } from 'vitest'
import { AAL2, as, createUser, failure, pool, svc, withTx } from './helpers'
import { paidOrder } from './refund-helpers'
import {
  accept,
  callFails,
  callJson,
  currentTermsVersion,
  deliveryOrder,
  installApprovedTerms,
  mkRider,
  mkShop,
  orderStatus,
  rider,
  vendorAct,
} from './rider-helpers'
import type { PoolClient } from 'pg'

afterAll(async () => {
  await pool.end()
})

/** Moves the moment the order was paid into the past, as if `minutes` had gone by. */
const agePaid = async (c: PoolClient, order: string, minutes: number) => {
  // the history is append-only; inside this rolled-back test transaction the guard is switched off to move time
  await c.query(
    `alter table public.order_status_history disable trigger order_status_history_append_only`,
  )
  await c.query(
    `update public.order_status_history set created_at = now() - make_interval(mins => $2) where order_id = $1 and to_status = 'PAID'`,
    [order, minutes],
  )
  await c.query(
    `alter table public.order_status_history enable trigger order_status_history_append_only`,
  )
}
const setAuto = (c: PoolClient, vendor: string, minutes: number | null) =>
  c.query(
    `update public.vendors set auto_ready_enabled = $2, auto_ready_minutes = $3 where id = $1`,
    [vendor, minutes !== null, minutes],
  )
const run = async (c: PoolClient) =>
  (await c.query(`select public.auto_ready_run() n`)).rows[0].n as number

describe('automatic ready', () => {
  it('a shop that turned it on gets "ready" by itself once the chosen time since payment has passed, not before', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c, { status: 'PAID' })
      await setAuto(c, o.vendor, 60)
      await vendorAct(c, AAL2(o.owner), o.order, 'accept')
      await agePaid(c, o.order, 30)
      await run(c)
      expect(await orderStatus(c, o.order)).toBe('PREPARING')
      await agePaid(c, o.order, 61)
      await run(c)
      expect(await orderStatus(c, o.order)).toBe('PICKUP_AWAITING_HANDOVER')
      const why = (
        await c.query(
          `select reason from public.order_status_history where order_id=$1 and to_status='READY'`,
          [o.order],
        )
      ).rows[0].reason
      expect(why).toBe('auto_ready')
      expect(
        (
          await c.query(`select count(*)::int n from public.pickup_codes where order_id=$1`, [
            o.order,
          ])
        ).rows[0].n,
      ).toBe(1)
    })
  })
  it('does nothing for a shop that did not turn it on, or for an order nobody accepted; a delivery order goes on offer', async () => {
    await withTx(async (c) => {
      const off = await paidOrder(c, { status: 'PAID' })
      await vendorAct(c, AAL2(off.owner), off.order, 'accept')
      await agePaid(c, off.order, 999)
      const unanswered = await paidOrder(c, { status: 'PAID' })
      await setAuto(c, unanswered.vendor, 30)
      await agePaid(c, unanswered.order, 999)
      await run(c)
      expect(await orderStatus(c, off.order)).toBe('PREPARING')
      expect(await orderStatus(c, unanswered.order)).toBe('PAID')
      const d = await deliveryOrder(c, { ready: false })
      await setAuto(c, d.vendor, 30)
      await vendorAct(c, AAL2(d.owner), d.order, 'accept')
      await agePaid(c, d.order, 31)
      await run(c)
      expect(await orderStatus(c, d.order)).toBe('AWAITING_RIDER')
    })
  })
  it('only a shop owner can change the setting, with one of the allowed times; browsers cannot run the timers', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c, { status: 'PAID' })
      await as(c, AAL2(o.owner), () =>
        c.query(`select public.vendor_set_auto_ready($1, true, 120)`, [o.vendor]),
      )
      expect(
        (
          await c.query(
            `select auto_ready_enabled e, auto_ready_minutes m from public.vendors where id=$1`,
            [o.vendor],
          )
        ).rows[0],
      ).toEqual({ e: true, m: 120 })
      expect(
        (
          await callFails(c, AAL2(o.owner), `select public.vendor_set_auto_ready($1, true, 45)`, [
            o.vendor,
          ])
        ).message,
      ).toMatch(/invalid_minutes/)
      const stranger = await createUser(c, 'str')
      expect(
        (
          await callFails(c, AAL2(stranger), `select public.vendor_set_auto_ready($1, true, 60)`, [
            o.vendor,
          ])
        ).code,
      ).toBe('42501')
      for (const sql of [
        `select public.auto_ready_run()`,
        `select public.auto_decline_unanswered()`,
      ])
        expect((await callFails(c, AAL2(o.owner), sql)).code).toBe('42501')
    })
  })
})

describe('paid orders the shop never answers', () => {
  it('are declined after the allowed hours (15 by default), stock returns, and the automatic refund can start without a shop user', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c, { status: 'PAID' })
      await agePaid(c, o.order, 14 * 60)
      expect(
        (await c.query(`select public.auto_decline_unanswered() n`)).rows[0].n,
      ).toBeGreaterThanOrEqual(0)
      expect(await orderStatus(c, o.order)).toBe('PAID')
      await agePaid(c, o.order, 15 * 60 + 5)
      await c.query(`select public.auto_decline_unanswered()`)
      expect(await orderStatus(c, o.order)).toBe('CANCELLED')
      const why = (
        await c.query(
          `select reason, actor_id from public.order_status_history where order_id=$1 and to_status='CANCELLED'`,
          [o.order],
        )
      ).rows[0]
      expect(why.reason).toBe('vendor_rejected: The shop did not answer in time')
      expect(why.actor_id).toBeNull()
      const r = (await c.query(`select public.refund_auto_start($1,'paystack_test') r`, [o.order]))
        .rows[0].r
      expect(r).toMatchObject({ status: 'processing', amount_kobo: o.received })
    })
  })
  it('an accepted order is never declined by the timer', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c, { status: 'PAID' })
      await vendorAct(c, AAL2(o.owner), o.order, 'accept')
      await agePaid(c, o.order, 24 * 60)
      await c.query(`select public.auto_decline_unanswered()`)
      expect(await orderStatus(c, o.order)).toBe('PREPARING')
    })
  })
})

describe("a shop's own riders (the shop makes a code, the rider types it in)", () => {
  const makeCode = async (c: PoolClient, owner: string, vendor: string) =>
    (
      (await callJson(c, AAL2(owner), `select public.vendor_rider_code_generate($1) r`, [
        vendor,
      ])) as { code: string }
    ).code
  const join = (c: PoolClient, user: string, code: string, name = 'Musa Bello') =>
    svc(
      c,
      async () =>
        (
          await c.query(`select public.rider_join_with_code($1,$2,$3,'08031234567') r`, [
            user,
            code,
            name,
          ])
        ).rows[0].r as { vendor_id: string; vendor_name: string },
    )
  const joinFails = (c: PoolClient, user: string, code: string) =>
    svc(c, () =>
      failure(c, `select public.rider_join_with_code($1,$2,'Musa Bello','08031234567')`, [
        user,
        code,
      ]),
    )
  const check = (c: PoolClient, code: string) =>
    svc(
      c,
      async () =>
        (await c.query(`select public.rider_code_check($1) r`, [code])).rows[0].r as unknown,
    )
  const riderRole = async (c: PoolClient, user: string) =>
    (
      await c.query(
        `select count(*)::int n from public.role_assignments where user_id=$1 and role='rider' and status='active'`,
        [user],
      )
    ).rows[0].n as number

  it('only the owner makes codes: six digits, ten minutes, five at a time; the join functions are closed to browsers', async () => {
    await withTx(async (c) => {
      const s = await mkShop(c)
      const code = await makeCode(c, s.owner, s.vendor)
      expect(code).toMatch(/^[1-9][0-9]{5}$/)
      const left = (
        await c.query(
          `select extract(epoch from expires_at - now())::int s from public.rider_join_codes where code=$1`,
          [code],
        )
      ).rows[0].s
      expect(left).toBeGreaterThan(590)
      expect(left).toBeLessThanOrEqual(600)
      const stranger = await createUser(c, 'str2')
      const helper = await createUser(c, 'helper')
      await c.query(
        `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'staff')`,
        [s.vendor, helper],
      )
      for (const who of [stranger, helper])
        for (const fn of ['vendor_rider_code_generate', 'vendor_rider_codes_active'])
          expect((await callFails(c, AAL2(who), `select public.${fn}($1)`, [s.vendor])).code).toBe(
            '42501',
          )
      for (let i = 0; i < 4; i++) await makeCode(c, s.owner, s.vendor)
      expect(
        (
          await callFails(c, AAL2(s.owner), `select public.vendor_rider_code_generate($1)`, [
            s.vendor,
          ])
        ).message,
      ).toMatch(/too_many_codes/)
      for (const sql of [
        `select public.rider_join_with_code(gen_random_uuid(),'123456','A','080')`,
        `select public.rider_code_check('123456')`,
        `select * from public.rider_join_codes`,
        `select * from public.vendor_riders`,
      ])
        expect((await callFails(c, AAL2(s.owner), sql)).code, sql).toBe('42501')
    })
  })

  it('a code works once, for ten minutes, and makes a rider of that shop only', async () => {
    await withTx(async (c) => {
      const s = await mkShop(c)
      const code = await makeCode(c, s.owner, s.vendor)
      expect(await check(c, code)).toMatchObject({ vendor_id: s.vendor })
      expect(await check(c, '000000')).toBeNull()
      const user = await createUser(c, 'musa')
      expect(await riderRole(c, user)).toBe(0)
      expect(await join(c, user, code)).toMatchObject({ vendor_id: s.vendor })
      expect(await riderRole(c, user)).toBe(1)
      expect(
        (
          await c.query(
            `select status, full_name, in_pool from public.rider_profiles where user_id=$1`,
            [user],
          )
        ).rows[0],
      ).toEqual({ status: 'approved', full_name: 'Musa Bello', in_pool: false })
      // used up, for them and for anybody else
      expect(await check(c, code)).toBeNull()
      expect((await joinFails(c, await createUser(c, 'late'), code)).message).toMatch(
        /code_not_found/,
      )
      // one shop at a time
      const second = await makeCode(c, s.owner, s.vendor)
      expect((await joinFails(c, user, second)).message).toMatch(/already_linked/)
      // too late
      await c.query(`update public.rider_join_codes set expires_at = now() where code=$1`, [second])
      expect(await check(c, second)).toBeNull()
      expect((await joinFails(c, await createUser(c, 'late2'), second)).message).toMatch(
        /code_not_found/,
      )
      // somebody Creed has stopped does not come back through a shop
      const stopped = await mkRider(c, { status: 'suspended' })
      const third = await makeCode(c, s.owner, s.vendor)
      expect((await joinFails(c, stopped.id, third)).code).toBe('42501')
      const list = await callJson(c, AAL2(s.owner), `select public.vendor_rider_locations($1) r`, [
        s.vendor,
      ])
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({ rider_id: user, name: 'Musa Bello', on_shift: false })
    })
  })

  it('a rider of the shop sees and takes only what that shop delivers itself; removing them ends their rider access', async () => {
    await withTx(async (c) => {
      const shop = await mkShop(c)
      await c.query(
        `update public.vendors set delivery_by='shop', delivery_fee_kobo=80000 where id=$1`,
        [shop.vendor],
      )
      const user = await createUser(c, 'own')
      await join(c, user, await makeCode(c, shop.owner, shop.vendor), 'Own Rider')
      const mine = await deliveryOrder(c, { shop })
      const other = await deliveryOrder(c)
      await installApprovedTerms(c)
      await c.query(
        `insert into public.rider_terms_acknowledgements (user_id, version) values ($1,$2)`,
        [user, await currentTermsVersion(c)],
      )
      await c.query(`insert into public.rider_shifts (rider_id) values ($1)`, [user])
      const free = await mkRider(c)
      const ids = async (who: string) =>
        (
          (await callJson(c, rider(who), `select public.list_delivery_offers() r`)) as {
            order_id: string
          }[]
        ).map((x) => x.order_id)
      const seen = await ids(user)
      expect(seen).toContain(mine.order)
      expect(seen).not.toContain(other.order)
      // the riders of Creed see the others, not the orders of a shop with its own riders
      const pool_ = await ids(free.id)
      expect(pool_).toContain(other.order)
      expect(pool_).not.toContain(mine.order)
      for (const [who, order] of [
        [user, other.order],
        [free.id, mine.order],
      ] as const)
        expect(
          (await callFails(c, rider(who), `select public.rider_accept_order($1)`, [order])).message,
        ).toMatch(/order_unavailable/)
      expect((await accept(c, user, mine.order)).already_assigned).toBe(false)
      // the shop removes the rider: the order goes back on offer, rider access stops
      const id = (
        await callJson(c, AAL2(shop.owner), `select public.vendor_rider_locations($1) r`, [
          shop.vendor,
        ])
      )[0].id
      const stranger = await createUser(c, 'str3')
      expect(
        (
          await callFails(c, AAL2(stranger), `select public.vendor_rider_revoke($1,$2)`, [
            shop.vendor,
            id,
          ])
        ).code,
      ).toBe('42501')
      await as(c, AAL2(shop.owner), () =>
        c.query(`select public.vendor_rider_revoke($1,$2)`, [shop.vendor, id]),
      )
      expect(await riderRole(c, user)).toBe(0)
      expect(
        (await c.query(`select status from public.rider_profiles where user_id=$1`, [user])).rows[0]
          .status,
      ).toBe('suspended')
      expect(await orderStatus(c, mine.order)).toBe('AWAITING_RIDER')
      expect(
        await callJson(c, AAL2(shop.owner), `select public.vendor_rider_locations($1) r`, [
          shop.vendor,
        ]),
      ).toHaveLength(0)
    })
  })
})
