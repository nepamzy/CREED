import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  areaId,
  as,
  createOrderAs,
  createUser,
  giveRole,
  mkProduct,
  mkVendor,
  payOrder,
  pool,
  setSetting,
  withTx,
} from './helpers'
import {
  callFails,
  callJson,
  completeDelivery,
  journeyToArrival,
  mkRider,
  proofBegin,
} from './rider-helpers'
import { letters } from '../random'

afterAll(async () => {
  await pool.end()
})

/**
 * With 150,000 orders a list took eight seconds, because the access rules asked "who is this?" once for every row, and because
 * lists asked one small question per shop. These tests hold the ways that made it quick, and prove that they give the same answers.
 */

describe('access rules', () => {
  it('ask who somebody is once for a whole question, never once per row', async () => {
    const r = await pool.query(`
      select tablename || ': ' || policyname as rule, coalesce(qual, '') || ' ' || coalesce(with_check, '') as body
        from pg_policies where schemaname = 'public'`)
    expect(r.rowCount).toBeGreaterThan(80)
    const slow = r.rows
      .filter((x) => /(?<!SELECT )(app_private\.\w+|auth\.uid|auth\.jwt)\(/.test(x.body))
      .map((x) => x.rule)
    // a call belongs inside "(select …)", and "is it my shop" is "vendor_id in (select app_private.my_shop_ids())"
    expect(slow).toEqual([])
  })
  it('a person in two shops sees the orders of both, and nobody else’s', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c)
      const a = await mkVendor(c, { owner })
      const b = await mkVendor(c, { owner })
      const other = await mkVendor(c, { owner: await createUser(c) })
      const orders: string[] = []
      for (const v of [a, b, other]) {
        const p = await mkProduct(c, v.id, { price: 200000 })
        const buyer = AAL2(await createUser(c))
        await addToCart(c, buyer, p)
        orders.push(await createOrderAs(c, buyer))
      }
      const seen = await as(
        c,
        AAL2(owner),
        async () =>
          (await c.query(`select id from public.orders where id = any($1)`, [orders])).rows,
      )
      expect(seen.map((r) => r.id).sort()).toEqual([orders[0], orders[1]].sort())
    })
  })
})

describe('all shops at once', () => {
  it('says the same as asking one shop at a time: open or closed, food or not, how far', async () => {
    await withTx(async (c) => {
      const hours = (id: string, daysOn: number, opens: string, closes: string) =>
        c.query(
          `insert into public.store_hours (vendor_id, weekday, opens, closes)
           values ($1, (extract(dow from now() at time zone 'Africa/Lagos')::int + $2::int) % 7, $3, $4)`,
          [id, daysOn, opens, closes],
        )
      const made = {
        always: await mkVendor(c, { category: 'food' }),
        never: await mkVendor(c, { hours: false, category: 'clothing' }),
        night: await mkVendor(c, { hours: false, category: 'food' }),
        yesterday: await mkVendor(c, { hours: false }),
        away: await mkVendor(c, { at: { lat: 10.6, lng: 7.45 } }),
        closed: await mkVendor(c, { status: 'suspended' }),
      }
      await hours(made.night.id, 0, '18:00', '06:00')
      await hours(made.yesterday.id, 6, '18:00', '17:00') // from yesterday evening until this afternoon
      await c.query(`update public.vendors set temporarily_closed = true where id = $1`, [
        made.away.id,
      ])
      await c.query(`update public.vendors set max_delivery_km = 3 where id = $1`, [made.always.id])
      const rows = (
        await c.query(`
          select s.id, s.open_now = app_private.vendor_is_open(s.id) as open_same, s.food = app_private.vendor_sells_food(s.id) as food_same,
                 s.metres = (q ->> 'distance_m')::double precision as far_same, (s.metres > s.reach) = (q ->> 'too_far')::boolean as reach_same
            from app_private.shops_now(10.45, 7.40) s, lateral app_private.delivery_quote(s.id, 10.45, 7.40, 0, 0) q`)
      ).rows
      const ids = rows.map((r) => r.id)
      for (const [name, v] of Object.entries(made))
        expect(ids.includes(v.id), name).toBe(name !== 'closed')
      for (const r of rows)
        expect(r).toMatchObject({
          open_same: true,
          food_same: true,
          far_same: true,
          reach_same: true,
        })
    })
  })

  it('a row on the front page shows many shops before a second helping of one', async () => {
    await withTx(async (c) => {
      const one = await mkVendor(c)
      const two = await mkVendor(c)
      const three = await mkVendor(c)
      const a = [1, 2, 3, 4, 5].map(() => mkProduct(c, one.id))
      const ids = [
        ...(await Promise.all(a)),
        await mkProduct(c, two.id),
        await mkProduct(c, three.id),
      ]
      const pick = async (each: number, limit: number) =>
        (await c.query(`select app_private.many_shops($1::uuid[], $2, $3) r`, [ids, each, limit]))
          .rows[0].r as string[]
      expect(await pick(2, 4)).toEqual([ids[0], ids[1], ids[5], ids[6]])
      // with few shops it fills up with what there is, in the same order
      expect(await pick(2, 7)).toEqual([ids[0], ids[1], ids[5], ids[6], ids[2], ids[3], ids[4]])
      expect(await pick(9, 3)).toEqual(ids.slice(0, 3))
    })
  })

  it('a new item is on the front page at once; one that is gone or too far away is not', async () => {
    await withTx(async (c) => {
      const near = await mkVendor(c, { at: { lat: 10.52, lng: 7.43 } })
      const far = await mkVendor(c, { at: { lat: 11.2, lng: 7.9 } })
      const fresh = await mkProduct(c, near.id)
      const gone = await mkProduct(c, near.id, { available: false })
      const away = await mkProduct(c, far.id)
      const area = await areaId(c)
      const feed = await as(
        c,
        null,
        async () => (await c.query(`select public.home_feed($1) r`, [area])).rows[0].r,
      )
      const shown = ['deals', 'popular', 'fresh'].flatMap((k) =>
        feed[k].map((p: { id: string }) => p.id),
      )
      expect(new Set(shown).size).toBe(shown.length)
      expect(shown).toContain(fresh)
      expect(feed.fresh.map((p: { id: string }) => p.id)).not.toContain(gone)
      expect(feed.fresh.map((p: { id: string }) => p.id)).not.toContain(away)
    })
  })
})

describe('what Creed owes everybody', () => {
  const staff = async (c: PoolClient, role: string) => {
    const id = await createUser(c, role)
    await giveRole(c, id, role)
    return id
  }
  it('adds up to the same as asking one shop or rider at a time', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const x = await journeyToArrival(c)
      const { token } = await proofBegin(c, AAL2(x.cust), x.order)
      await completeDelivery(c, AAL2(x.cust), x.order, token)
      await callJson(c, AAL2(admin), `select public.admin_pay_shop($1,$2,$3) r`, [
        x.vendor,
        50000,
        'Part',
      ])
      await callJson(c, AAL2(admin), `select public.admin_adjust_rider_pay($1,$2,$3) r`, [
        x.r.id,
        -10000,
        'Counted twice',
      ])
      const wrong = await c.query(`
        select 'shop' as who from app_private.shop_balances() b where b.balance_kobo <> app_private.shop_balance(b.vendor_id)
        union all select 'rider' from app_private.rider_balances() b where b.balance_kobo <> app_private.rider_balance(b.rider_id)`)
      expect(wrong.rows).toEqual([])
      const line = (
        await c.query(`select * from app_private.shop_balances() where vendor_id = $1`, [x.vendor])
      ).rows[0]
      expect(Number(line.orders)).toBe(1)
      expect(Number(line.paid_kobo)).toBe(50000)
      expect(line.last_paid_at).not.toBeNull()
    })
  })

  it('the lists of people to pay come twenty at a time, with a search, and the sums are always about everybody', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const tag = letters(7)
      const riders: string[] = []
      for (let i = 0; i < 23; i++) {
        const r = await mkRider(c)
        await c.query(`update public.rider_profiles set full_name = $2 where user_id = $1`, [
          r.id,
          `${tag} ${String.fromCharCode(97 + i)}`,
        ])
        await c.query(
          `insert into public.rider_earnings (rider_id, kind, amount_kobo, note, created_by) values ($1, 'bonus', $2, 'Test', $3)`,
          [r.id, 100000 - i * 1000, admin],
        )
        riders.push(r.id)
      }
      const list = (q: string | null, page: number) =>
        callJson(c, AAL2(admin), `select public.admin_rider_pay($1,$2) r`, [q, page])
      const one = await list(tag.toUpperCase(), 1)
      const two = await list(tag, 2)
      expect(one.found).toBe(23)
      expect([one.rows.length, one.more, two.rows.length, two.more]).toEqual([20, true, 3, false])
      expect([...one.rows, ...two.rows].map((r: { rider_id: string }) => r.rider_id)).toEqual(
        riders,
      ) // the biggest amount first
      expect(one.waiting).toBeGreaterThanOrEqual(23)
      expect(one.to_pay_kobo).toBe((await list(null, 1)).to_pay_kobo)
      expect((await list('nobody at all', 1)).rows).toEqual([])
    })
  })

  it('the list of riders: groups with their numbers, a search by name, shop or phone, fifty at a time', async () => {
    await withTx(async (c) => {
      const admin = await staff(c, 'platform_admin')
      const support = await staff(c, 'support_agent')
      const tag = letters(7)
      const r = await mkRider(c)
      const s = await mkRider(c)
      await c.query(
        `update public.rider_profiles set full_name = $2, contact_phone = '+2348091234567' where user_id = $1`,
        [r.id, `${tag} One`],
      )
      await c.query(
        `update public.rider_profiles set full_name = $2, status = 'suspended' where user_id = $1`,
        [s.id, `${tag} Two`],
      )
      const list = (who: string, show: string, q: string | null, page = 1) =>
        callJson(c, AAL2(who), `select public.admin_riders($1,$2,$3) r`, [show, q, page])
      const ids = (p: { rows: { id: string }[] }) => p.rows.map((x) => x.id)
      const all = await list(admin, 'all', tag)
      expect(ids(all)).toEqual([r.id, s.id]) // a stopped rider comes last
      expect(ids(await list(admin, 'stopped', tag))).toEqual([s.id])
      expect(ids(await list(admin, 'creed', tag))).toEqual([r.id])
      expect(ids(await list(admin, 'all', '0809 123 4567'))).toContain(r.id)
      expect(ids(await list(admin, 'all', tag, 2))).toEqual([])
      expect(all.counts.all).toBeGreaterThanOrEqual(2)
      expect(all.counts.stopped).toBeGreaterThanOrEqual(1)
      expect(all.rows[0].balance_kobo).toBe(0)
      expect((await list(support, 'all', tag)).rows[0].balance_kobo).toBeNull() // money is not for support
      expect((await callFails(c, AAL2(r.id), `select public.admin_riders()`)).code).toBe('42501')
    })
  })
})

describe('a busy shop', () => {
  it('gets new orders first, then the oldest, and the bell knows every new one whatever page is open', async () => {
    await withTx(async (c) => {
      await setSetting(c, 'pay_on_delivery_enabled', false)
      const owner = await createUser(c)
      const v = await mkVendor(c, { owner })
      const p = await mkProduct(c, v.id, { price: 200000 })
      const buyer = await createUser(c)
      const made: string[] = []
      for (let i = 0; i < 3; i++) {
        await addToCart(c, AAL2(buyer), p)
        const id = await createOrderAs(c, AAL2(buyer))
        await payOrder(c, AAL2(buyer), id)
        await c.query(
          `update public.orders set created_at = now() - make_interval(hours => $2) where id = $1`,
          [id, 10 - i],
        )
        made.push(id)
      }
      await callJson(c, AAL2(owner), `select public.vendor_transition_order($1,'accept',null) r`, [
        made[0],
      ])
      const open = await callJson(c, AAL2(owner), `select public.shop_orders($1) r`, [v.id])
      expect(open.rows.map((o: { id: string }) => o.id)).toEqual([made[1], made[2], made[0]])
      expect([...open.new_ids].sort()).toEqual([made[1], made[2]].sort())
      expect(open.to_do).toBe(3)
      const next = await callJson(c, AAL2(owner), `select public.shop_orders($1,'open',2) r`, [
        v.id,
      ])
      expect(next.rows).toEqual([])
      expect(next.new_ids).toHaveLength(2)
      const done = await callJson(c, AAL2(owner), `select public.shop_orders($1,'done') r`, [v.id])
      expect(done).toMatchObject({ rows: [], new_ids: [], to_do: 0 })
    })
  })
})
