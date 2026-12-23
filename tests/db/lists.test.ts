import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { letters } from '../random'
import { areaId, as, mkProduct, mkVendor, pool, setSetting, withTx } from './helpers'

afterAll(async () => {
  await pool.end()
})

// The lists look at the best few hundred items through an index and not at everything. These tests compare them with the long way round.
type Item = {
  id: string
  name: string
  price_kobo: number
  photo: number | null
  distance_m: number | null
  delivery_kobo: number | null
  too_far: boolean
  sponsored?: string | null
}
const list = async (c: PoolClient, args: string, params: unknown[] = []) =>
  (await as(
    c,
    null,
    async () => (await c.query(`select public.browse_products(${args}) as r`, params)).rows[0].r,
  )) as { items: Item[]; more: boolean; close: boolean }
const names = (r: { items: Item[] }) => r.items.map((x) => x.name)

/** Many items at once, named "<word> 1" and so on; the higher the number, the better it sells. */
const mkMany = (c: PoolClient, vendor: string, word: string, n: number) =>
  c.query(
    `insert into public.products (vendor_id, name, price_kobo, sold_count, created_at)
     select $1, $2 || ' ' || i, 100000 + i * 100, i, now() - interval '60 days' - i * interval '1 minute' from generate_series(1, $3::int) i`,
    [vendor, word, n],
  )
const deal = (c: PoolClient, id: string, price: number) =>
  c.query(
    `update public.products set deal_price_kobo=$2, deal_starts_at=now() - interval '1 hour', deal_ends_at=now() + interval '1 day' where id=$1`,
    [id, price],
  )

describe('words', () => {
  it('two words that belong together are looked for side by side, also when Hausa was typed', async () => {
    await withTx(async (c) => {
      const [a, b, hausa] = [letters(6), letters(6), letters(6)]
      await c.query(`insert into public.search_synonyms (term, expands) values ($1, $2)`, [
        hausa,
        [`${a} ${b}`],
      ])
      const shop = await mkVendor(c)
      await mkProduct(c, shop.id, { name: `Big ${a} ${b}s` })
      await mkProduct(c, shop.id, { name: `${b} with ${a}` })
      await mkProduct(c, shop.id, { name: `${a} and a small ${b}` })
      expect(names(await list(c, 'p_q => $1', [hausa]))).toEqual([`Big ${a} ${b}s`])
      // typed one by one, they may stand anywhere
      expect((await list(c, 'p_q => $1', [`${b} ${a}`])).items).toHaveLength(3)
    })
  })

  it('finds the second half of a long word in a name ("phone" in "earphone"), not in a description, and no short halves', async () => {
    await withTx(async (c) => {
      const [long, short] = [letters(6), letters(4)]
      const shop = await mkVendor(c)
      await mkProduct(c, shop.id, { name: `Ear${long}s` })
      await mkProduct(c, shop.id, { name: `Ear${short}` })
      const other = await mkProduct(c, shop.id, { name: 'Something else' })
      await c.query(`update public.products set description=$2 where id=$1`, [
        other,
        `Works with every ear${long}`,
      ])
      expect(names(await list(c, 'p_q => $1', [long]))).toEqual([`Ear${long}s`])
      const r = await list(c, 'p_q => $1', [short])
      expect(r.items.length === 0 || r.close, 'a short half is no real hit').toBe(true)
    })
  })

  it('a name that starts with the word comes first, then one that has it, then a shop or a description with it', async () => {
    await withTx(async (c) => {
      const w = letters(7)
      const shop = await mkVendor(c)
      const inText = await mkProduct(c, shop.id, { name: 'Plain thing' })
      await c.query(`update public.products set description=$2 where id=$1`, [
        inText,
        `Goes with ${w}`,
      ])
      await mkProduct(c, shop.id, { name: `Blue ${w}` })
      await mkProduct(c, shop.id, { name: `${w} blue` })
      expect(names(await list(c, 'p_q => $1', [w]))).toEqual([
        `${w} blue`,
        `Blue ${w}`,
        'Plain thing',
      ])
    })
  })
})

describe('order', () => {
  it('what can be bought comes before what is sold out, and that before what is too far away', async () => {
    await withTx(async (c) => {
      const w = letters(7)
      const near = await mkVendor(c)
      const far = await mkVendor(c, { at: { lat: 10.9, lng: 7.9 } })
      await mkProduct(c, near.id, { name: `${w} here` })
      const out = await mkProduct(c, near.id, { name: `${w} sold out`, stock: 0 })
      const away = await mkProduct(c, far.id, { name: `${w} far away` })
      await c.query(`update public.products set sold_count = 900 where id = any($1)`, [[out, away]])
      const r = await list(c, 'p_q => $1, p_area => $2', [w, await areaId(c)])
      expect(names(r)).toEqual([`${w} here`, `${w} sold out`, `${w} far away`])
      expect(r.items.map((x) => x.too_far)).toEqual([false, false, true])
    })
  })

  it('without a place in town there is no distance and no delivery price, and nothing is too far', async () => {
    await withTx(async (c) => {
      const w = letters(7)
      await mkProduct(c, (await mkVendor(c)).id, { name: w })
      await mkProduct(c, (await mkVendor(c, { at: { lat: 10.9, lng: 7.9 } })).id, { name: `${w}s` })
      const r = await list(c, 'p_q => $1', [w])
      expect(r.items).toHaveLength(2)
      for (const x of r.items)
        expect(x).toMatchObject({ distance_m: null, delivery_kobo: null, too_far: false })
    })
  })

  it('the cheapest, dearest, newest and most sold are the right ones out of many, deals included, on every page', async () => {
    await withTx(async (c) => {
      const w = letters(7)
      const shop = await mkVendor(c)
      await mkMany(c, shop.id, w, 900)
      const id = async (n: number) =>
        (await c.query(`select id from public.products where name=$1`, [`${w} ${n}`])).rows[0].id
      await deal(c, await id(850), 5000) // the dearest but fifty costs next to nothing today
      await c.query(`update public.products set created_at = now() where name=$1`, [`${w} 3`])
      const price = `case when deal_price_kobo is not null then deal_price_kobo else price_kobo end`
      for (const [sort, order] of [
        ['price_asc', `${price}, name`],
        ['price_desc', `${price} desc, name`],
        ['newest', 'created_at desc, name'],
        ['popular', 'sold_count desc, name'],
      ] as const)
        for (const by of ['p_shop', 'p_q'] as const)
          for (const from of [0, 48, 600]) {
            const r = await list(c, `${by} => $1, p_sort => $2, p_offset => $3`, [
              by === 'p_shop' ? shop.slug : w,
              sort,
              from,
            ])
            const long = await c.query(
              `select name from public.products where vendor_id=$1 order by ${order} limit 24 offset $2`,
              [shop.id, from],
            )
            expect(names(r), `${sort} by ${by} from ${from}`).toEqual(long.rows.map((x) => x.name))
          }
    })
  })

  it('a paid place shows although its item is the worst of hundreds, once for each shop', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { category: 'books' })
      const w = letters(7)
      await mkMany(c, shop.id, w, 900)
      const worst = (
        await c.query(`select id from public.products where name = any($1)`, [
          [`${w} 1`, `${w} 2`, `${w} 3`],
        ])
      ).rows.map((x) => x.id as string)
      await c.query(`update public.boosts set status='stopped' where status='active'`)
      await c.query(
        `insert into public.boosts (vendor_id, product_id, days, price_kobo, status, starts_at, ends_at)
         select $1, x, 1, 50000, 'active', now() - interval '1 hour', now() + interval '1 day' from unnest($2::uuid[]) x`,
        [shop.id, worst],
      )
      await setSetting(c, 'boost_enabled', true)
      const r = await list(c, `p_category => 'books'`)
      expect(worst).toContain(r.items[0]!.id)
      expect(r.items[0]!.sponsored).toBeTruthy()
      expect(r.items.filter((x) => x.sponsored)).toHaveLength(1)
      await setSetting(c, 'boost_enabled', false)
      const off = await list(c, `p_category => 'books'`)
      expect(off.items.some((x) => x.sponsored || worst.includes(x.id))).toBe(false)
    })
  })
})

describe('what the lists stand on', () => {
  it('the picture and the rank of an item follow its photos and its sales', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c)
      const id = await mkProduct(c, shop.id)
      const now = async () =>
        (
          await c.query(
            `select extract(epoch from photo_at)::bigint as photo, standing from public.products where id=$1`,
            [id],
          )
        ).rows[0] as { photo: string | null; standing: number }
      const bare = await now()
      expect(bare.photo).toBeNull()
      await c.query(
        `insert into public.product_images (product_id, jpeg, updated_at) values ($1, decode(repeat('ff', 600), 'hex'), now())`,
        [id],
      )
      const seen = await now()
      expect(seen.photo).not.toBeNull()
      expect(seen.standing).toBeGreaterThan(bare.standing)
      await c.query(`update public.products set sold_count = 50 where id=$1`, [id])
      expect((await now()).standing).toBeGreaterThan(seen.standing)
      await c.query(`delete from public.product_images where product_id=$1`, [id])
      expect((await now()).photo).toBeNull()
    })
  })

  it('a shop asked for alone gives the same answer as in the list of all shops', async () => {
    await withTx(async (c) => {
      const near = await mkVendor(c)
      await mkVendor(c, { hours: false, at: { lat: 10.6, lng: 7.5 } })
      await mkVendor(c, { category: 'electronics' })
      await c.query(
        `update public.vendors set delivery_by='shop', delivery_fee_kobo=45000, max_delivery_km=4 where id=$1`,
        [near.id],
      )
      const area = await areaId(c)
      const r = await c.query(
        `select count(*)::int as shops, count(*) filter (where a is distinct from b)::int as other
           from unnest(app_private.shops_here($1)) a left join lateral (select b from unnest(app_private.shops_here($1, array[a.id])) b) one on true`,
        [area],
      )
      expect(r.rows[0].shops).toBeGreaterThanOrEqual(3)
      expect(r.rows[0].other).toBe(0)
    })
  })
})
