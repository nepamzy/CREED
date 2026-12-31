import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  addToCart,
  as,
  createOrderAs,
  createUser,
  failure,
  fixPricing,
  giveRole,
  mkVendor,
  payOrder,
  pool,
  quoteAs,
  svc,
  withTx,
} from './helpers'
import { callFails, callJson } from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

/** One item in many kinds: yogurt in flavours and sizes, each with a price, a count and a switch of its own. */

const JPEG = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(596, 7)])
const SAVE = `select public.product_upsert($1,$2,'Yogurt','Cold and fresh',$3,null,true,$4,$5::jsonb,null,'new',null,$6::jsonb,$7) r`
type Row = {
  a: number
  b: number | null
  price: number
  stock?: number | null
  on?: boolean
  keep?: boolean
}
const group = (name: string, options: (string | { id: string; name: string })[], more = {}) => ({
  kind: true,
  name,
  min: 1,
  max: 1,
  options: options.map((o) => (typeof o === 'string' ? { name: o } : o)),
  ...more,
})
const FLAVOURS = group('Flavour', ['Full cream', 'Light'])
const SIZES = group('Size', ['1 litre', '35 cl'])
const SPOON = {
  name: 'Add something',
  min: 0,
  max: 1,
  options: [{ name: 'Spoon', price_delta_kobo: 5_000 }],
}
const FOUR: Row[] = [
  { a: 0, b: 0, price: 250_000, stock: 6 },
  { a: 0, b: 1, price: 80_000, stock: 4 },
  { a: 1, b: 0, price: 270_000, stock: null },
  { a: 1, b: 1, price: 80_000, stock: 9, on: false },
]
const rows = (r: Row[]) =>
  JSON.stringify(
    r.map((x) => ({
      a: x.a,
      b: x.b,
      price_kobo: x.price,
      stock: x.stock ?? null,
      available: x.on ?? true,
      keep: x.keep ?? false,
    })),
  )

async function dairy(c: PoolClient) {
  await fixPricing(c, { delivery: 50_000 })
  const [owner, other, cust] = [
    await createUser(c, 'owner'),
    await createUser(c, 'other'),
    await createUser(c, 'cust'),
  ]
  await giveRole(c, cust, 'customer')
  const shop = await mkVendor(c, { owner, category: 'food' })
  await mkVendor(c, { owner: other, category: 'food' })
  const save = (product: string | null, groups: unknown[], r: Row[], who = owner) =>
    callJson(c, AAL2(who), SAVE, [
      shop.id,
      product,
      null,
      null,
      JSON.stringify(groups),
      rows(r),
      false,
    ]) as Promise<string>
  const item = await save(null, [FLAVOURS, SIZES, SPOON], FOUR)
  const ids = async () =>
    Object.fromEntries(
      (
        await c.query(
          `select o.name, o.id from public.product_options o join public.product_option_groups g on g.id=o.group_id where g.product_id=$1`,
          [item],
        )
      ).rows.map((x) => [x.name, x.id]),
    ) as Record<string, string>
  const product = async () =>
    (
      await c.query(
        `select price_kobo::int price, stock_quantity stock, kinds, from_kobo::int low, top_kobo::int top, deal_price_kobo::int deal, price_raised_at raised from public.products where id=$1`,
        [item],
      )
    ).rows[0]
  const left = async (a: string, b: string | null) =>
    (
      await c.query(
        `select v.stock_quantity n from public.product_variants v join public.product_options a on a.id=v.option_a left join public.product_options b on b.id=v.option_b
          where v.product_id=$1 and a.name=$2 and b.name is not distinct from $3`,
        [item, a, b],
      )
    ).rows[0]?.n
  return { owner, other, cust, vendor: shop.id, item, save, ids, product, left }
}
const page = async (c: PoolClient, item: string) =>
  (await svc(c, () => c.query(`select public.get_product($1) r`, [item]))).rows[0].r.product

describe('an item in many kinds', () => {
  it('is one item: its cheapest kind is its price, and its count is that of all kinds', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      // one kind has no count, so the item never runs out
      expect(await x.product()).toMatchObject({
        price: 80_000,
        stock: null,
        kinds: 4,
        low: 80_000,
        top: 270_000,
      })
      const p = await page(c, x.item)
      expect(p).toMatchObject({
        price_kobo: 80_000,
        from: true,
        needs_choice: true,
        available: true,
      })
      expect(p.options.map((g: { kind: boolean }) => g.kind)).toEqual([true, true, false])
      const id = await x.ids()
      const kind = (a: string, b: string) =>
        p.kinds.find((k: { a: string; b: string }) => k.a === id[a] && k.b === id[b])
      expect(kind('Full cream', '35 cl')).toMatchObject({
        price_kobo: 80_000,
        available: true,
        stock_left: 4,
      })
      expect(kind('Light', '35 cl')).toMatchObject({ available: false })
      // the cheap ones are gone: lists say what the cheapest is that one can have
      await x.save(
        x.item,
        [FLAVOURS, SIZES],
        FOUR.map((r) => (r.b === 1 ? { ...r, stock: 0 } : r)),
      )
      expect(await page(c, x.item)).toMatchObject({ price_kobo: 250_000, available: true })
      // everything is gone
      await x.save(
        x.item,
        [FLAVOURS, SIZES],
        FOUR.map((r) => ({ ...r, stock: 0 })),
      )
      expect(await x.product()).toMatchObject({ stock: 0 })
      expect(await page(c, x.item)).toMatchObject({ available: false })
    })
  })

  it('goes into the cart, is priced and counted by its kind, and goes back when nobody pays', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const id = await x.ids()
      const [big, small] = [
        [id['Full cream']!, id['1 litre']!],
        [id['Full cream']!, id['35 cl']!],
      ]
      const no = (o: string[]) =>
        as(c, AAL2(x.cust), () =>
          failure(c, `select public.cart_add_item($1,1,$2::uuid[])`, [x.item, o]),
        )
      expect((await no([id['Light']!, id['35 cl']!])).message).toMatch(/option_unavailable/)
      expect((await no([id['Full cream']!])).message).toMatch(
        /option_selection_invalid|option_unavailable/,
      )
      await addToCart(c, AAL2(x.cust), x.item, 2, [...big, id['Spoon']!])
      await addToCart(c, AAL2(x.cust), x.item, 5, small)
      let q = await quoteAs(c, AAL2(x.cust))
      expect(q.lines.map((l: { unit_price_kobo: number }) => l.unit_price_kobo).sort()).toEqual(
        [255_000, 80_000].sort(),
      )
      // four small ones are there, not five; the big ones have a count of their own
      expect(q.problems).toHaveLength(1)
      expect(q.problems[0]).toMatchObject({ code: 'out_of_stock', left: 4 })
      await c.query(`update public.cart_items set quantity=4 where product_id=$1 and quantity=5`, [
        x.item,
      ])
      q = await quoteAs(c, AAL2(x.cust))
      expect(q.problems).toEqual([])
      const order = await createOrderAs(c, AAL2(x.cust))
      expect(await x.left('Full cream', '1 litre')).toBe(4)
      expect(await x.left('Full cream', '35 cl')).toBe(0)
      expect(await x.left('Light', '35 cl')).toBe(9)
      expect((await x.product()).low).toBe(250_000)
      // the shop saves its item while the order waits: ids stay, and the pieces come back to the right kinds
      await x.save(
        x.item,
        [group('Flavour', [{ id: id['Light']!, name: 'Lite' }, 'Full cream']), SIZES],
        [
          { a: 0, b: 0, price: 270_000, keep: true },
          { a: 0, b: 1, price: 80_000, keep: true },
          { a: 1, b: 0, price: 250_000, keep: true },
          { a: 1, b: 1, price: 80_000, keep: true },
        ],
      )
      expect((await x.ids())['Lite']).toBe(id['Light'])
      expect(await x.left('Lite', '35 cl')).toBe(9)
      await as(c, AAL2(x.cust), () => c.query(`select public.cancel_unpaid_order($1)`, [order]))
      expect(await x.left('Full cream', '1 litre')).toBe(6)
      expect(await x.left('Full cream', '35 cl')).toBe(4)
    })
  })

  it('a kind the shop gave up is lost for nobody: the order stays, and cancelling it still works', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const id = await x.ids()
      await addToCart(c, AAL2(x.cust), x.item, 1, [id['Full cream']!, id['35 cl']!])
      const order = await createOrderAs(c, AAL2(x.cust))
      await x.save(
        x.item,
        [group('Flavour', ['Light'])],
        [{ a: 0, b: null, price: 90_000, stock: 3 }],
      )
      expect(await x.product()).toMatchObject({ kinds: 1, stock: 3, price: 90_000 })
      const line = (
        await c.query(`select options from public.order_items where order_id=$1`, [order])
      ).rows[0]
      expect(line.options.map((o: { name: string }) => o.name)).toEqual(['Full cream', '35 cl'])
      await as(c, AAL2(x.cust), () => c.query(`select public.cancel_unpaid_order($1)`, [order]))
      expect(await x.left('Light', null)).toBe(3)
      // and back to an ordinary item
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, x.item, 95_000, 7, '[]', null, false])
      expect(await x.product()).toMatchObject({ kinds: 0, stock: 7, price: 95_000, low: null })
      expect(await page(c, x.item)).toMatchObject({ kinds: [], from: false, price_kobo: 95_000 })
    })
  })

  it('a paid order keeps its pieces', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const id = await x.ids()
      await addToCart(c, AAL2(x.cust), x.item, 3, [id['Full cream']!, id['35 cl']!])
      await payOrder(c, AAL2(x.cust), await createOrderAs(c, AAL2(x.cust)))
      expect(await x.left('Full cream', '35 cl')).toBe(1)
    })
  })

  it('a deal and the price for buying more take the same share off every kind', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const id = await x.ids()
      await callJson(c, AAL2(x.owner), `select public.product_set_bulk($1,$2::jsonb) r`, [
        x.item,
        JSON.stringify([{ min_qty: 5, unit_price_kobo: 60_000 }]),
      ])
      await callJson(
        c,
        AAL2(x.owner),
        `select public.product_set_deal($1,72000,null,now()+interval '3 days') r`,
        [x.item],
      )
      const p = await page(c, x.item)
      expect(p).toMatchObject({ price_kobo: 72_000, regular_kobo: 80_000 })
      const big = p.kinds.find(
        (k: { a: string; b: string }) => k.a === id['Light'] && k.b === id['1 litre'],
      )
      expect(big).toMatchObject({
        price_kobo: 243_000,
        regular_kobo: 270_000,
        bulk: [{ min_qty: 5, unit_price_kobo: 202_500 }],
      })
      await addToCart(c, AAL2(x.cust), x.item, 2, [id['Light']!, id['1 litre']!])
      expect((await quoteAs(c, AAL2(x.cust))).lines[0]).toMatchObject({
        unit_price_kobo: 243_000,
        regular_price_kobo: 270_000,
      })
      // the page and the bill agree when more is bought, also when the pieces are of different kinds
      await addToCart(c, AAL2(x.cust), x.item, 3, [id['Full cream']!, id['1 litre']!])
      expect(
        (await quoteAs(c, AAL2(x.cust))).lines
          .map((l: { unit_price_kobo: number }) => l.unit_price_kobo)
          .sort(),
      ).toEqual([187_500, 202_500])
      // one kind made dearer ends the deal, so nobody can pretend a price went down
      await x.save(
        x.item,
        [FLAVOURS, SIZES],
        FOUR.map((r, i) => (i === 0 ? { ...r, price: 300_000 } : r)),
      )
      const now = await x.product()
      expect(now.deal).toBeNull()
      expect(now.raised).not.toBeNull()
    })
  })

  it('refuses a table that does not fit its names', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const bad = async (groups: unknown[], r: Row[]) =>
        (
          await callFails(c, AAL2(x.owner), SAVE, [
            x.vendor,
            x.item,
            null,
            null,
            JSON.stringify(groups),
            rows(r),
            false,
          ])
        ).message
      expect(await bad([FLAVOURS, SIZES], FOUR.slice(1))).toMatch(/invalid_kinds/)
      expect(await bad([FLAVOURS, SIZES], [...FOUR.slice(1), FOUR[1]!])).toMatch(/invalid_kinds/)
      expect(await bad([FLAVOURS, SIZES], [...FOUR.slice(1), { a: 7, b: 0, price: 5 }])).toMatch(
        /invalid_kinds/,
      )
      expect(await bad([FLAVOURS, SIZES], [...FOUR.slice(1), { a: 0, b: 0, price: 0 }])).toMatch(
        /invalid_kinds/,
      )
      expect(
        await bad(
          [SPOON, FLAVOURS],
          [
            { a: 0, b: null, price: 5 },
            { a: 1, b: null, price: 5 },
          ],
        ),
      ).toMatch(/invalid_kinds/)
      expect(await bad([], FOUR)).toMatch(/invalid_kinds/)
      expect(
        await bad(
          [group('Size', ['S', 's'])],
          [
            { a: 0, b: null, price: 5 },
            { a: 1, b: null, price: 5 },
          ],
        ),
      ).toMatch(/invalid_kinds/)
      expect(await x.product()).toMatchObject({ kinds: 4, price: 80_000 })
    })
  })

  it('a saved form does not bring back what was sold while it was open', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, x.item, 95_000, 7, '[]', null, false])
      await c.query(`update public.products set stock_quantity=5 where id=$1`, [x.item])
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, x.item, 95_000, 7, '[]', null, true])
      expect((await x.product()).stock).toBe(5)
    })
  })

  it('the first choice takes photos, set by the shop only, and they show in the cart', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const SET = `select public.product_kind_photo_set($1,$2,$3) r`
      for (const who of [AAL2(x.other), AAL2(x.cust), AAL1(x.owner), null])
        expect((await callFails(c, who, SET, [x.item, 0, JPEG])).code).toBe(PRIV_DENIED)
      expect((await callFails(c, AAL2(x.owner), SET, [x.item, 2, JPEG])).message).toMatch(
        /invalid_slot/,
      )
      expect(
        (await callFails(c, AAL2(x.owner), SET, [x.item, 0, Buffer.alloc(600)])).message,
      ).toMatch(/invalid_image/)
      await callJson(c, AAL2(x.owner), SET, [x.item, 0, JPEG])
      await callJson(c, AAL2(x.owner), SET, [x.item, 1, JPEG])
      const p = await page(c, x.item)
      expect(p.photos).toEqual([])
      expect(p.options[0].options.map((o: { photo: { slot: number } }) => o.photo.slot)).toEqual([
        11, 12,
      ])
      const id = await x.ids()
      await addToCart(c, AAL2(x.cust), x.item, 1, [id['Light']!, id['1 litre']!])
      expect((await quoteAs(c, AAL2(x.cust))).lines[0]).toMatchObject({ photo_slot: 12 })
      const shown = async (slot: number) =>
        (await svc(c, () => c.query(`select public.item_photo($1,$2,null) r`, [x.item, slot])))
          .rows[0].r
      expect(await shown(12)).toHaveProperty('jpeg')
      // the flavour goes, and its photo with it; the other one keeps its own
      await x.save(
        x.item,
        [group('Flavour', ['Light']), SIZES],
        [
          { a: 0, b: 0, price: 270_000 },
          { a: 0, b: 1, price: 80_000 },
        ],
      )
      expect(await shown(11)).toBeNull()
      expect(await shown(12)).not.toBeNull()
      await callJson(c, AAL2(x.owner), SET, [x.item, 0, null])
      expect(await shown(12)).toBeNull()
    })
  })

  it('can be bought by the half: half, one and a half, two and a half', async () => {
    await withTx(async (c) => {
      const x = await dairy(c)
      const SAVE_HALF = SAVE.replace('$7) r', '$7,true) r')
      const half = (kinds: Row[] | null, stock: number | null, keep = false) =>
        callJson(c, AAL2(x.owner), SAVE_HALF, [
          x.vendor,
          x.item,
          kinds ? null : 100_001,
          kinds ? null : stock,
          kinds ? JSON.stringify([group('Size', ['Small', 'Big'])]) : '[]',
          kinds ? rows(kinds) : null,
          keep,
        ])
      await half(null, 7) // three and a half are there
      const p = await page(c, x.item)
      expect(p).toMatchObject({ halves: true, needs_choice: true, stock_left: 3.5 })
      await addToCart(c, AAL2(x.cust), x.item, 9)
      expect((await quoteAs(c, AAL2(x.cust))).problems[0]).toMatchObject({
        code: 'out_of_stock',
        left: 3.5,
      })
      await c.query(`update public.cart_items set quantity=5 where product_id=$1`, [x.item])
      const q = await quoteAs(c, AAL2(x.cust))
      expect(q).toMatchObject({ pieces: 1 })
      expect(q.lines[0]).toMatchObject({
        quantity: 5,
        halves: true,
        unit_price_kobo: 100_001,
        line_total_kobo: 250_002,
      })
      expect(
        (await as(c, AAL2(x.cust), () => c.query(`select public.cart_count() n`))).rows[0].n,
      ).toBe(1)
      const order = await createOrderAs(c, AAL2(x.cust))
      const line = (await c.query(`select * from public.order_items where order_id=$1`, [order]))
        .rows[0]
      expect(line).toMatchObject({
        quantity: 1,
        half_pieces: 5,
        unit_price_kobo: '250002',
        line_total_kobo: '250002',
      })
      expect(line.options.at(-1)).toMatchObject({ group: 'How much', name: '2½' })
      expect((await x.product()).stock).toBe(2)
      // the shop goes back to whole ones while the order waits: one is left, and three come back
      await callJson(c, AAL2(x.owner), SAVE, [x.vendor, x.item, 100_001, 1, '[]', null, true])
      expect((await x.product()).stock).toBe(1)
      await as(c, AAL2(x.cust), () => c.query(`select public.cancel_unpaid_order($1)`, [order]))
      expect((await x.product()).stock).toBe(4)
      // the same with sizes
      await half(
        [
          { a: 0, b: null, price: 80_000, stock: 5 },
          { a: 1, b: null, price: 200_000, stock: 8 },
        ],
        null,
      )
      const id = await x.ids()
      // what was not paid for is back in the cart: take it out before choosing anew
      await c.query(`delete from public.cart_items`)
      await addToCart(c, AAL2(x.cust), x.item, 3, [id['Big']!])
      expect((await quoteAs(c, AAL2(x.cust))).lines[0]).toMatchObject({ line_total_kobo: 300_000 })
      await payOrder(c, AAL2(x.cust), await createOrderAs(c, AAL2(x.cust)))
      expect(await x.left('Big', null)).toBe(5)
      expect(
        (await page(c, x.item)).kinds.map((k: { stock_left: number }) => k.stock_left).sort(),
      ).toEqual([2.5, 2.5])
    })
  })
})
