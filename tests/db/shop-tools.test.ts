import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PNG,
  PRIV_DENIED,
  addToCart,
  areaId,
  as,
  createOrderAs,
  createUser,
  ensurePoolRider,
  fixPricing,
  giveRole,
  mkAddress,
  mkProduct,
  mkVendor,
  payOrder,
  pool,
  quoteAs,
  setSetting,
  svc,
  withTx,
  type Principal,
} from './helpers'
import { callFails, callJson } from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

/** What a shop does with its own items, prices, pictures, place and offers. Nobody else may, and wrong values are refused. */

const JPEG = (n = 600) =>
  Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(Math.max(n - 4, 0), 7)])
const inHours = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()

async function mkTwoShops(c: PoolClient, category = 'food') {
  await fixPricing(c, { delivery: 50000 })
  const owner = await createUser(c, 'owner')
  const helper = await createUser(c, 'helper')
  const other = await createUser(c, 'other')
  const stranger = await createUser(c, 'stranger')
  const shop = await mkVendor(c, { owner, category })
  const otherShop = await mkVendor(c, { owner: other, category })
  await c.query(
    `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'staff')`,
    [shop.id, helper],
  )
  await giveRole(c, helper, 'vendor_staff')
  return {
    owner,
    helper,
    other,
    stranger,
    vendor: shop.id,
    slug: shop.slug,
    otherVendor: otherShop.id,
    item: await mkProduct(c, shop.id, { price: 100000, stock: 500 }),
    otherItem: await mkProduct(c, otherShop.id, { price: 100000, stock: 500 }),
  }
}
/** Refused for everybody in the list, whatever the call. */
async function refused(c: PoolClient, who: Principal[], sql: string, params: unknown[]) {
  for (const p of who)
    expect((await callFails(c, p, sql, params)).code, `${sql} ${JSON.stringify(p)}`).toBe(
      PRIV_DENIED,
    )
}
const outsiders = (x: { other: string; stranger: string; owner: string }): Principal[] => [
  AAL2(x.other),
  AAL2(x.stranger),
  AAL1(x.owner),
  null,
]
/** Pays and finishes an order, so the shop has money coming. */
async function finish(c: PoolClient, order: string) {
  await c.query(`update public.orders set status='PICKUP_AWAITING_HANDOVER' where id=$1`, [order])
  await c.query(
    `select app_private.step_order($1,'PICKUP_AWAITING_HANDOVER','COMPLETED',null,'test_completed')`,
    [order],
  )
}

describe('deals', () => {
  const SET = `select public.product_set_deal($1,$2,$3,$4) r`

  it('the shop sets at least 5% off, for half an hour up to a month; customers see it and pay it', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      await refused(c, outsiders(x), SET, [x.item, 80000, null, inHours(5)])
      for (const [price, start, end, message] of [
        [95001, null, inHours(5), /deal_too_small/],
        [0, null, inHours(5), /deal_too_small/],
        [null, null, inHours(5), /deal_too_small/],
        [80000, null, inHours(0.3), /invalid_deal_time/],
        [80000, null, inHours(24 * 40), /invalid_deal_time/],
        [80000, null, null, /invalid_deal_time/],
        [80000, inHours(24 * 40), inHours(24 * 41), /invalid_deal_time/],
      ] as const)
        expect(
          (await callFails(c, AAL2(x.owner), SET, [x.item, price, start, end])).message,
        ).toMatch(message)

      const seen = async () =>
        (await callJson(c, null, `select public.get_product($1) -> 'product' r`, [x.item])) as {
          price_kobo: number
          regular_kobo: number
        }
      await callJson(c, AAL2(x.helper), SET, [x.item, 95000, null, inHours(5)])
      expect(await seen()).toMatchObject({ price_kobo: 95000, regular_kobo: 100000 })
      await callJson(c, AAL2(x.owner), SET, [x.item, 80000, null, inHours(5)])
      await addToCart(c, AAL2(x.stranger), x.item, 2)
      expect((await quoteAs(c, AAL2(x.stranger))).items_total_kobo).toBe(160000)

      // one that starts later changes nothing yet
      await callJson(c, AAL2(x.owner), SET, [x.item, 80000, inHours(2), inHours(5)])
      expect((await seen()).price_kobo).toBe(100000)

      const CLEAR = `select public.product_clear_deal($1) r`
      await callJson(c, AAL2(x.owner), SET, [x.item, 80000, null, inHours(5)])
      await refused(c, outsiders(x), CLEAR, [x.item])
      await callJson(c, AAL2(x.helper), CLEAR, [x.item])
      expect((await quoteAs(c, AAL2(x.stranger))).items_total_kobo).toBe(200000)
    })
  })

  it('no false deals: raising the price ends the deal and closes deals for seven days', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const row = async () =>
        (
          await c.query(
            `select deal_price_kobo, price_raised_at from public.products where id=$1`,
            [x.item],
          )
        ).rows[0]
      await callJson(c, AAL2(x.owner), SET, [x.item, 80000, null, inHours(5)])
      await c.query(`update public.products set price_kobo=120000 where id=$1`, [x.item])
      expect((await row()).deal_price_kobo).toBeNull()
      expect((await row()).price_raised_at).not.toBeNull()
      expect(
        (await callFails(c, AAL2(x.owner), SET, [x.item, 90000, null, inHours(5)])).message,
      ).toMatch(/price_raised_recently/)
      await c.query(
        `update public.products set price_raised_at = now() - interval '8 days' where id=$1`,
        [x.item],
      )
      await callJson(c, AAL2(x.owner), SET, [x.item, 90000, null, inHours(5)])
      // the normal price drops under the deal: there is no deal any more
      await c.query(`update public.products set price_kobo=85000 where id=$1`, [x.item])
      expect((await row()).deal_price_kobo).toBeNull()
    })
  })
})

describe('cheaper by the dozen', () => {
  const SET = `select public.product_set_bulk($1,$2::jsonb) r`
  const rows = (...r: [number, number][]) =>
    JSON.stringify(r.map(([min_qty, unit_price_kobo]) => ({ min_qty, unit_price_kobo })))

  it('the more somebody buys the less each piece costs, and the lowest price always wins', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      await refused(c, outsiders(x), SET, [x.item, rows([5, 90000])])
      for (const bad of [
        rows([1, 90000]), // one piece is the normal price
        rows([5, 100000]), // not cheaper
        rows([5, 90000], [10, 90000]), // more pieces, same price
        rows([5, 80000], [10, 90000]), // more pieces, dearer
        rows([5, 0]),
        rows([1001, 90000]),
        rows([2, 99000], [3, 98000], [4, 97000], [5, 96000], [6, 95000]), // five steps
        '{"min_qty":5}',
        '[{"min_qty":5}]',
      ])
        expect((await callFails(c, AAL2(x.owner), SET, [x.item, bad])).message, bad).toMatch(
          /invalid_bulk/,
        )
      await callJson(c, AAL2(x.helper), SET, [x.item, rows([10, 80000], [5, 90000])]) // any order
      const who = AAL2(x.stranger)
      const sum = async () => (await quoteAs(c, who)).items_total_kobo as number
      await addToCart(c, who, x.item, 4)
      expect(await sum()).toBe(400000)
      await addToCart(c, who, x.item, 1)
      expect(await sum()).toBe(450000)
      await callJson(c, AAL2(x.owner), `select public.product_set_deal($1,85000,null,$2) r`, [
        x.item,
        inHours(5),
      ])
      expect(await sum()).toBe(425000) // the deal beats the price for five
      await addToCart(c, who, x.item, 5)
      expect(await sum()).toBe(800000) // the price for ten beats the deal
      await callJson(c, AAL2(x.owner), SET, [x.item, '[]'])
      expect(await sum()).toBe(850000)
      // a lower normal price removes the steps that are no longer cheaper
      await callJson(c, AAL2(x.owner), SET, [x.item, rows([5, 90000], [10, 80000])])
      await c.query(`update public.products set price_kobo=90000 where id=$1`, [x.item])
      expect(
        (
          await c.query(`select min_qty from public.product_bulk_prices where product_id=$1`, [
            x.item,
          ])
        ).rows,
      ).toEqual([{ min_qty: 10 }])
    })
  })
})

describe('pictures', () => {
  it('one main picture and four more, JPEG only, of a sensible size, by the shop only', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const MAIN = `select public.vendor_set_product_image($1,$2) r`
      const MORE = `select public.product_photo_set($1,$2,$3) r`
      await refused(c, outsiders(x), MAIN, [x.item, JPEG()])
      await refused(c, outsiders(x), MORE, [x.item, 1, JPEG()])
      for (const bad of [PNG(), JPEG(100), JPEG(400001), null]) {
        expect((await callFails(c, AAL2(x.owner), MAIN, [x.item, bad])).message).toMatch(
          /invalid_image/,
        )
        expect((await callFails(c, AAL2(x.owner), MORE, [x.item, 1, bad])).message).toMatch(
          /invalid_image/,
        )
      }
      for (const slot of [0, 5, null])
        expect((await callFails(c, AAL2(x.owner), MORE, [x.item, slot, JPEG()])).message).toMatch(
          /invalid_slot/,
        )
      await callJson(c, AAL2(x.helper), MAIN, [x.item, JPEG()])
      for (const slot of [1, 2, 3, 4, 2])
        await callJson(c, AAL2(x.helper), MORE, [x.item, slot, JPEG()])
      const count = async (t: string) =>
        (await c.query(`select count(*)::int n from public.${t} where product_id=$1`, [x.item]))
          .rows[0].n
      expect(await count('product_photos')).toBe(4)
      await refused(c, outsiders(x), `select public.product_photo_remove($1,2) r`, [x.item])
      await refused(c, outsiders(x), `select public.vendor_remove_product_image($1) r`, [x.item])
      await callJson(c, AAL2(x.owner), `select public.product_photo_remove($1,2) r`, [x.item])
      await callJson(c, AAL2(x.owner), `select public.vendor_remove_product_image($1) r`, [x.item])
      expect(await count('product_photos')).toBe(3)
      expect(await count('product_images')).toBe(0)
    })
  })

  it('the banner belongs to the owner', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const SET = `select public.vendor_set_banner($1,$2) r`
      const VERSION = `select public.shop_banner_version($1) r`
      await refused(c, [...outsiders(x), AAL2(x.helper)], SET, [x.vendor, JPEG()])
      expect((await callFails(c, AAL2(x.owner), SET, [x.vendor, PNG()])).message).toMatch(
        /invalid_image/,
      )
      expect(await callJson(c, AAL2(x.helper), VERSION, [x.vendor])).toBeNull()
      await callJson(c, AAL2(x.owner), SET, [x.vendor, JPEG()])
      expect(Number(await callJson(c, AAL2(x.helper), VERSION, [x.vendor]))).toBeGreaterThan(0)
      await refused(c, outsiders(x), VERSION, [x.vendor])
      await refused(
        c,
        [...outsiders(x), AAL2(x.helper)],
        `select public.vendor_remove_banner($1) r`,
        [x.vendor],
      )
      await callJson(c, AAL2(x.owner), `select public.vendor_remove_banner($1) r`, [x.vendor])
      expect(await callJson(c, AAL2(x.owner), VERSION, [x.vendor])).toBeNull()
    })
  })
})

describe('delivery settings and the place of the shop', () => {
  const DELIVERY = `select public.vendor_set_delivery($1,$2,$3,$4,$5) r`

  it('the owner decides who delivers, how far, and from which amount it is free', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      await refused(c, [...outsiders(x), AAL2(x.helper)], DELIVERY, [
        x.vendor,
        'creed',
        null,
        null,
        null,
      ])
      for (const [args, message] of [
        [['wizard', null, null, null], /invalid_delivery$/],
        [['shop', 2000001, null, null], /invalid_delivery_fee/],
        [['creed', null, 61, null], /invalid_distance/],
        [['creed', null, 0, null], /invalid_distance/],
        [['creed', null, null, 99999], /invalid_free_delivery/],
      ] as const)
        expect((await callFails(c, AAL2(x.owner), DELIVERY, [x.vendor, ...args])).message).toMatch(
          message,
        )

      // free from N2,000: the customer pays nothing for the trip, the shop does
      await callJson(c, AAL2(x.owner), DELIVERY, [x.vendor, 'creed', 70000, null, 200000])
      expect(
        (await c.query(`select delivery_fee_kobo from public.vendors where id=$1`, [x.vendor]))
          .rows[0].delivery_fee_kobo,
      ).toBeNull() // an own fee only counts for shops that deliver themselves
      const who = AAL2(x.stranger)
      // what the shop and the rider get is worked out, but the checkout page is not told
      const inside = async () => {
        const address = await mkAddress(c, x.stranger)
        return (
          await c.query(
            `select app_private.checkout_quote($1,$2::jsonb,$3,false,null,false) -> 'groups' -> 0 g`,
            [x.stranger, JSON.stringify({ [x.vendor]: 'delivery' }), address],
          )
        ).rows[0].g
      }
      await addToCart(c, who, x.item, 1)
      const one = await quoteAs(c, who, 'delivery')
      expect(one).not.toHaveProperty('vendor_due_kobo')
      expect(one).toMatchObject({ delivery_fee_kobo: 50000, to_free_kobo: 100000 })
      await addToCart(c, who, x.item, 1)
      expect(await quoteAs(c, who, 'delivery')).toMatchObject({ delivery_fee_kobo: 0 })
      expect(await inside()).toMatchObject({
        shop_delivery_kobo: 50000,
        vendor_due_kobo: 200000 - 9000 - 50000,
        rider_pay_kobo: 40000, // the rider earns the same
      })

      // the shop delivers itself: its own fee, which it keeps
      await callJson(c, AAL2(x.owner), DELIVERY, [x.vendor, 'shop', 70000, null, null])
      expect(await quoteAs(c, who, 'delivery')).toMatchObject({ delivery_fee_kobo: 70000 })
      expect(await inside()).toMatchObject({
        rider_pay_kobo: 0,
        vendor_due_kobo: 200000 - 9000 + 70000,
      })
    })
  })

  it('an address further away than the shop goes is refused at checkout', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const area = (
        await c.query(`select lat, lng from public.areas where id=$1`, [await areaId(c)])
      ).rows[0]
      await ensurePoolRider(c)
      const who = AAL2(x.stranger)
      const address = await mkAddress(c, x.stranger, {
        at: { lat: area.lat + 0.04, lng: area.lng },
      })
      await addToCart(c, who, x.item, 1)
      const problems = async () =>
        (
          (
            await as(c, who, () =>
              c.query(`select public.checkout_preview($1::jsonb,$2) r`, [
                JSON.stringify({ [x.vendor]: 'delivery' }),
                address,
              ]),
            )
          ).rows[0].r.problems as { code: string }[]
        ).map((p) => p.code)
      expect(await problems()).not.toContain('too_far') // about 5.8 km by road
      await callJson(c, AAL2(x.owner), DELIVERY, [x.vendor, 'creed', null, 5, null])
      expect(await problems()).toContain('too_far')
      await callJson(c, AAL2(x.owner), DELIVERY, [x.vendor, 'creed', null, 7, null])
      expect(await problems()).not.toContain('too_far')
    })
  })

  it('the pin has to be in the area that was chosen', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const SET = `select public.vendor_set_location($1,$2,$3,$4,$5) r`
      const area = await areaId(c)
      const at = (await c.query(`select lat, lng from public.areas where id=$1`, [area])).rows[0]
      const ok = [x.vendor, area, ' 12 Ahmadu Bello Way ', at.lat + 0.01, at.lng]
      await refused(c, [...outsiders(x), AAL2(x.helper)], SET, ok)
      for (const [args, message] of [
        [[x.vendor, crypto.randomUUID(), '12 Street', null, null], /unknown_area/],
        [[x.vendor, area, ' x ', null, null], /invalid_address/],
        [[x.vendor, area, '12 Street', at.lat, null], /invalid_pin/],
        [[x.vendor, area, '12 Street', at.lat + 0.2, at.lng], /pin_outside_area/],
      ] as const)
        expect((await callFails(c, AAL2(x.owner), SET, [...args])).message).toMatch(message)
      await callJson(c, AAL2(x.owner), SET, ok)
      expect(
        (
          await c.query(`select pickup_location_text, lat from public.vendors where id=$1`, [
            x.vendor,
          ])
        ).rows[0],
      ).toEqual({ pickup_location_text: '12 Ahmadu Bello Way', lat: at.lat + 0.01 })
    })
  })
})

describe('promo codes', () => {
  type Code = {
    vendor?: string | null
    id?: string | null
    code?: string
    kind?: string
    bps?: number | null
    amount?: number | null
    cap?: number | null
    min?: number | null
    starts?: string | null
    ends?: string | null
    uses?: number | null
    each?: number
    first?: boolean
    active?: boolean
  }
  const SAVE = `select public.promo_save($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) r`
  const args = (o: Code) => [
    o.vendor ?? null,
    o.id ?? null,
    o.code ?? 'SAVE10',
    o.kind ?? 'percent',
    o.bps === undefined ? 1000 : o.bps,
    o.amount ?? null,
    o.cap ?? null,
    o.min ?? null,
    o.starts ?? null,
    o.ends ?? null,
    o.uses ?? null,
    o.each ?? 1,
    o.first ?? false,
    o.active ?? true,
  ]

  it('an owner makes codes for the own shop; Creed’s own codes are for administrators; a code exists once', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const admin = await createUser(c, 'adm')
      await giveRole(c, admin, 'platform_admin')
      const finance = await createUser(c, 'fin')
      await giveRole(c, finance, 'finance_admin')
      const code = `T${crypto.randomUUID().slice(0, 8)}`.toUpperCase()
      await refused(c, [...outsiders(x), AAL2(x.helper)], SAVE, args({ vendor: x.vendor, code }))
      const id = await callJson(
        c,
        AAL2(x.owner),
        SAVE,
        args({ vendor: x.vendor, code: ` ${code.toLowerCase()}-` }),
      )
      expect(
        (await callFails(c, AAL2(x.other), SAVE, args({ vendor: x.otherVendor, code }))).message,
      ).toMatch(/code_taken/)
      expect(
        (await callFails(c, AAL2(x.other), SAVE, args({ vendor: x.otherVendor, id, code })))
          .message,
      ).toMatch(/unknown promo/)
      for (const [bad, message] of [
        [{ code: 'AB' }, /invalid_code/],
        [{ kind: 'gift' }, /invalid_promo/],
        [{ bps: 9500 }, /invalid_promo/],
        [{ bps: null }, /invalid_promo/],
        [{ kind: 'amount', amount: 1000 }, /invalid_promo/],
        [{ kind: 'free_delivery' }, /invalid_promo/], // only Creed can give away the trip
        [{ ends: inHours(-1) }, /invalid_promo/],
        [{ uses: 0 }, /invalid_promo/],
      ] as [Code, RegExp][])
        expect(
          (
            await callFails(
              c,
              AAL2(x.owner),
              SAVE,
              args({ vendor: x.vendor, code: `${code}X`, ...bad }),
            )
          ).message,
          JSON.stringify(bad),
        ).toMatch(message)

      const creed = { vendor: null, code: `${code}C`, cap: 50000 }
      for (const who of [x.owner, finance, x.stranger])
        expect((await callFails(c, AAL2(who), SAVE, args(creed))).code).toBe(PRIV_DENIED)
      expect(
        (await callFails(c, AAL2(admin), SAVE, args({ ...creed, cap: null }))).message,
      ).toMatch(/invalid_promo/) // a percentage paid by Creed needs a ceiling
      await callJson(c, AAL2(admin), SAVE, args(creed))

      const codes = async (who: string, vendor: string | null) =>
        (
          (await callJson(c, AAL2(who), `select public.promo_list($1) r`, [vendor])) as {
            code: string
          }[]
        ).map((r) => r.code)
      expect(await codes(x.helper, x.vendor)).toEqual([code])
      expect(await codes(x.other, x.otherVendor)).toEqual([])
      expect(await codes(finance, null)).toContain(`${code}C`)
      await refused(c, outsiders(x), `select public.promo_list($1) r`, [x.vendor])
      await refused(c, [AAL2(x.owner)], `select public.promo_list(null) r`, [])
    })
  })

  it('the checkout says why a code does not work, a limit counts, and a cancelled order gives the code back', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const cust = await createUser(c, 'cust')
      const second = await createUser(c, 'second')
      const save = (o: Code) => callJson(c, AAL2(x.owner), SAVE, args({ vendor: x.vendor, ...o }))
      const t = crypto.randomUUID().slice(0, 6).toUpperCase()
      await save({ code: `MIN${t}`, min: 200000, uses: 1 })
      await save({ code: `OLD${t}`, starts: inHours(-48), ends: inHours(-1) })
      await save({ code: `SOON${t}`, starts: inHours(24) })
      await save({ code: `OFF${t}`, active: false })
      await save({ code: `FIRST${t}`, first: true })
      await callJson(c, AAL2(x.other), SAVE, args({ vendor: x.otherVendor, code: `ELSE${t}` }))
      const preview = async (who: string, code: string) =>
        (await callJson(
          c,
          AAL2(who),
          `select public.checkout_preview($1::jsonb, null, false, $2) r`,
          [JSON.stringify({ [x.vendor]: 'pickup' }), code],
        )) as { promo: { ok: boolean; problem: string | null }; discount_kobo: number }
      const problem = async (who: string, code: string) => (await preview(who, code)).promo.problem
      await addToCart(c, AAL2(cust), x.item, 1)
      expect(await problem(cust, 'NOSUCH')).toBe('promo_unknown')
      expect(await problem(cust, `OFF${t}`)).toBe('promo_unknown')
      expect(await problem(cust, `MIN${t}`)).toBe('promo_min_spend')
      expect(await problem(cust, `OLD${t}`)).toBe('promo_expired')
      expect(await problem(cust, `SOON${t}`)).toBe('promo_not_started')
      expect(await problem(cust, `ELSE${t}`)).toBe('promo_wrong_shop')
      expect(await problem(cust, `first${t}`)).toBeNull()
      await addToCart(c, AAL2(cust), x.item, 1)
      const good = await preview(cust, ` min${t.toLowerCase()} `)
      expect(good.promo.ok).toBe(true)
      expect(good.discount_kobo).toBe(20000)

      const order = (
        await callJson(
          c,
          AAL2(cust),
          `select public.create_orders($1::jsonb, null, 'promo-limit-key-1', false, null, $2) r`,
          [JSON.stringify({ [x.vendor]: 'pickup' }), `MIN${t}`],
        )
      ).orders[0].id as string
      await addToCart(c, AAL2(second), x.item, 2)
      expect(await problem(second, `MIN${t}`)).toBe('promo_used_up')
      await addToCart(c, AAL2(cust), x.item, 2)
      expect(await problem(cust, `FIRST${t}`)).toBe('promo_first_order')
      await callJson(c, AAL2(cust), `select public.cancel_unpaid_order($1) r`, [order])
      expect(await problem(second, `MIN${t}`)).toBeNull()
      expect(await problem(cust, `FIRST${t}`)).toBeNull()
    })
  })
})

describe('sponsored places', () => {
  it('are closed until Creed opens them; the owner pays from what the shop has earned; they follow one another', async () => {
    await withTx(async (c) => {
      const x = await mkTwoShops(c)
      const BUY = `select public.boost_from_balance($1,$2) r`
      await setSetting(c, 'boost_enabled', false)
      await setSetting(c, 'boost_day_price_kobo', 50000)
      expect((await callFails(c, AAL2(x.owner), BUY, [x.item, 3])).message).toMatch(/boosts_closed/)
      await setSetting(c, 'boost_enabled', true)
      expect((await callFails(c, AAL2(x.owner), BUY, [x.item, 2])).message).toMatch(/invalid_days/)
      expect((await callFails(c, AAL2(x.owner), BUY, [x.item, 3])).message).toMatch(
        /balance_too_low/,
      )
      await refused(c, [...outsiders(x), AAL2(x.helper)], BUY, [x.item, 3])

      const cust = AAL2(x.stranger)
      await addToCart(c, cust, x.item, 5)
      const order = await createOrderAs(c, cust)
      await payOrder(c, cust, order)
      await finish(c, order)
      const balance = async () =>
        Number((await c.query(`select app_private.shop_balance($1) n`, [x.vendor])).rows[0].n)
      expect(await balance()).toBe(477500) // N5,000 less 4.5%
      const first = await callJson(c, AAL2(x.owner), BUY, [x.item, 3])
      const next = await callJson(c, AAL2(x.owner), BUY, [x.item, 1])
      expect(await balance()).toBe(477500 - 200000)
      type Boost = { id: string; state: string; starts_at: string; ends_at: string; taps: number }
      const list = async () =>
        (
          (await callJson(c, AAL2(x.helper), `select public.boost_list($1) r`, [x.vendor])) as {
            boosts: Boost[]
          }
        ).boosts
      const by = async (id: string) => (await list()).find((b) => b.id === id)!
      expect((await by(first)).state).toBe('running')
      expect((await by(next)).state).toBe('waiting')
      expect((await by(next)).starts_at).toBe((await by(first)).ends_at)

      const name = (await c.query(`select name from public.products where id=$1`, [x.item])).rows[0]
        .name
      const found = (await callJson(c, null, `select public.browse_products(p_q => $1) r`, [
        name,
      ])) as { items: { id: string; sponsored: unknown }[] }
      expect(found.items[0]).toMatchObject({ id: x.item })
      expect(found.items[0]!.sponsored).toBe(first)

      // taps are counted by the server only
      const TAP = `select public.boost_tap($1) r`
      await refused(c, [AAL2(x.owner), null], TAP, [first])
      await svc(c, () => c.query(TAP, [first]))
      expect((await by(first)).taps).toBe(1)

      const STOP = `select public.boost_stop($1) r`
      await refused(c, outsiders(x), STOP, [first])
      await callJson(c, AAL2(x.helper), STOP, [first])
      expect((await by(first)).state).toBe('stopped')
    })
  })
})
