import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL2,
  addToCart,
  createUser,
  failure,
  as,
  ensurePoolRider,
  mkAddress,
  mkProduct,
  mkVendor,
  pool,
  setSetting,
  svc,
  withTx,
} from './helpers'
import { accept, deliveryOrder, mkRider } from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const SHOP = { lat: 10.5, lng: 7.4 }
const HOME = { lat: 10.52, lng: 7.42 } // 3.1 km as the crow flies, 4.05 km by the old rule

async function cart(c: PoolClient) {
  for (const [k, v] of Object.entries({
    delivery_base_kobo: 70000,
    delivery_base_km: 2,
    delivery_per_km_kobo: 13000,
    delivery_max_km: 35,
  }))
    await setSetting(c, k, v)
  await ensurePoolRider(c)
  const user = await createUser(c, 'cust')
  const v = await mkVendor(c, { at: SHOP })
  await addToCart(c, AAL2(user), await mkProduct(c, v.id, { price: 300000, stock: 10 }), 1)
  const address = await mkAddress(c, user, { at: HOME })
  const wanted = async (who = user) =>
    svc(
      c,
      async () =>
        (await c.query(`select public.roads_wanted($1,$2) r`, [who, address])).rows[0].r as {
          from: typeof SHOP
          to: typeof HOME
        }[],
    )
  const learned = (metres: number | null) =>
    svc(c, () =>
      c.query(`select public.road_learned($1,$2,$3,$4,$5)`, [
        SHOP.lat,
        SHOP.lng,
        HOME.lat,
        HOME.lng,
        metres,
      ]),
    )
  const bill = async () =>
    as(c, AAL2(user), async () => {
      const q = await c.query(`select public.checkout_preview($1::jsonb, $2) q`, [
        JSON.stringify({ [v.id]: 'delivery' }),
        address,
      ])
      const g = q.rows[0].q.groups[0]
      return {
        metres: g.distance_m as number,
        fee: g.delivery_fee_kobo as number,
        problems: g.problems,
      }
    })
  return { user, address, wanted, learned, bill }
}

describe('the price of a delivery', () => {
  it('counts the real road once it is known, and the straight line until then', () =>
    withTx(async (c) => {
      const { wanted, learned, bill } = await cart(c)
      expect(await wanted()).toEqual([{ from: SHOP, to: HOME }])
      expect((await bill()).fee).toBe(100000) // 700 + 2.05 km * 130 = 966, up to the next 50
      await learned(6300)
      expect(await bill()).toMatchObject({ metres: 6300, fee: 130000 }) // 700 + 4.3 * 130 = 1,259
      expect(await wanted()).toEqual([]) // never asked twice
    }))
  it('does not move when the map service has no answer or a senseless one', () =>
    withTx(async (c) => {
      const { wanted, learned, bill } = await cart(c)
      const before = await bill()
      for (const metres of [null, 5, 900_000]) {
        await learned(metres)
        expect(await bill()).toEqual(before)
      }
      expect(await wanted()).toEqual([]) // asked again tomorrow, not with every look at the bill
      await c.query(`update app_private.road_lengths set asked_at = now() - interval '25 hours'`)
      expect(await wanted()).toHaveLength(1)
      await learned(5000)
      await learned(null) // a bad day later does not forget what was known
      expect((await bill()).metres).toBe(5000)
    }))
  it('says too far when the real road is longer than a rider goes', () =>
    withTx(async (c) => {
      const { learned, bill } = await cart(c)
      await setSetting(c, 'delivery_max_km', 5)
      expect((await bill()).problems).toEqual([])
      await learned(5400)
      expect((await bill()).problems).toMatchObject([{ code: 'too_far' }])
    }))
  it('never tells where somebody else lives', () =>
    withTx(async (c) => {
      const { wanted, user, address } = await cart(c)
      expect(await wanted(await createUser(c, 'other'))).toEqual([])
      const err = await as(c, AAL2(user), () =>
        failure(c, `select public.roads_wanted($1,$2)`, [user, address]),
      )
      expect(err?.code).toBe('42501')
    }))
})

describe('the way of a delivery', () => {
  const ways = {
    ways: [
      {
        line: [
          [10.5, 7.4],
          [10.52, 7.42],
        ],
        metres: 4000,
        seconds: 500,
      },
    ],
    foot: null,
  }
  it('is asked for once at a time, kept for everybody who looks, and gone after the trip', () =>
    withTx(async (c) => {
      const r = await mkRider(c)
      const { order } = await deliveryOrder(c)
      const a = await accept(c, r.id, order)
      const read = async (o: string | null, asg: string | null) =>
        svc(
          c,
          async () =>
            (await c.query(`select public.trip_way($1,$2,'to_shop') r`, [o, asg])).rows[0]?.r,
        )
      const ask = async () =>
        svc(
          c,
          async () =>
            (await c.query(`select public.trip_way_ask($1,'to_shop') r`, [order])).rows[0].r,
        )
      expect(await read(order, null)).toMatchObject({ order_id: order, ways: null, made: null })
      expect([await ask(), await ask()]).toEqual([true, false])
      const made = await svc(
        c,
        async () =>
          (
            await c.query(`select public.trip_way_save($1,'to_shop',$2) r`, [
              order,
              JSON.stringify(ways),
            ])
          ).rows[0].r,
      )
      expect(await read(null, a.assignment_id)).toMatchObject({
        order_id: order,
        ways,
        made: Number(made),
      })
      await c.query(`update app_private.trip_ways set asked_at = now() - interval '1 minute'`)
      expect(await ask()).toBe(true)
      await c.query(
        `update app_private.trip_ways set asked_at = now() - interval '1 minute', asks = 20`,
      )
      expect(await ask()).toBe(false)

      const left = async () =>
        (
          await c.query(`select count(*)::int n from app_private.trip_ways where order_id=$1`, [
            order,
          ])
        ).rows[0].n
      await c.query(`select public.purge_location_data()`)
      expect(await left()).toBe(1)
      await c.query(`delete from public.delivery_assignments where order_id=$1`, [order])
      expect((await read(order, null)) ?? null).toBeNull()
      await c.query(`select public.purge_location_data()`)
      expect(await left()).toBe(0)
    }))
})
