import { afterAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  PRIV_DENIED,
  areaId,
  as,
  createUser,
  failure,
  mkOptionGroup,
  mkProduct,
  mkVendor,
  pool,
  withTx,
} from './helpers'
import type { PoolClient } from 'pg'
import { letters } from '../random'

afterAll(async () => {
  await pool.end()
})

type Row = Record<string, unknown> & { id: string; name: string }
type Page = { items: Row[]; more: boolean; close?: boolean }

/** Everything here is read as a visitor who is not signed in. */
const read = <T>(c: PoolClient, sql: string, params: unknown[] = []) =>
  as(c, null, async () => (await c.query(`select ${sql} as r`, params)).rows[0].r as T)
const shops = (c: PoolClient, q: string | null, extra = '') =>
  read<Page>(c, `public.browse_vendors(p_q => $1${extra})`, [q])
const items = (c: PoolClient, q: string | null, extra = '') =>
  read<Page>(c, `public.browse_products(p_q => $1${extra})`, [q])
const names = (p: Page) => p.items.map((x) => x.name)
const word = (start: string) => `${start}${letters(6)}`

const PRIVATE =
  /phone|owner|e-?mail|status|commission|stock_quantity|account|birthday|street|sum\b|due_kobo/i

describe('what a visitor sees', () => {
  it('only approved shops and active items: pending, suspended and archived ones are nowhere', async () => {
    await withTx(async (c) => {
      const tok = word('Tk')
      const ok = await mkVendor(c, { owner: await createUser(c), name: `${tok} Good` })
      const pend = await mkVendor(c, { name: `${tok} Pending`, status: 'pending' })
      const susp = await mkVendor(c, { name: `${tok} Suspended`, status: 'suspended' })
      const rice = await mkProduct(c, ok.id, { name: `${tok} Rice` })
      const gone = await mkProduct(c, ok.id, { name: `${tok} Gone`, status: 'archived' })
      const p1 = await mkProduct(c, pend.id, { name: `${tok} PendProduct` })
      const p2 = await mkProduct(c, susp.id, { name: `${tok} SuspProduct` })
      expect(names(await shops(c, tok))).toEqual([`${tok} Good`])
      expect(names(await items(c, tok))).toEqual([`${tok} Rice`])
      const shop = await read<{ products: Row[] }>(c, `public.get_shop($1)`, [ok.slug])
      expect(shop.products.map((p) => p.name)).toEqual([`${tok} Rice`])
      for (const v of [pend, susp])
        expect(await read(c, `public.get_shop($1)`, [v.slug])).toBeNull()
      for (const id of [gone, p1, p2, randomUUID()])
        expect(await read(c, `public.get_product($1)`, [id])).toBeNull()
      const cards = await read<Row[]>(c, `public.product_cards($1::uuid[])`, [[rice, gone, p1, p2]])
      expect(cards.map((x) => x.id)).toEqual([rice])
      const found = await read<{ products: Row[]; shops: Row[] }>(c, `public.search_suggest($1)`, [
        tok,
      ])
      expect(found.products.map((p) => p.name)).toEqual([`${tok} Rice`])
      expect(found.shops.map((p) => p.name)).toEqual([`${tok} Good`])
      const first = await read<{ parts: number }>(c, `public.sitemap_entries()`)
      const map = JSON.stringify([
        first,
        await read(c, `public.sitemap_entries($1)`, [first.parts]), // the newest items are in the last part
        await read(c, `public.sitemap_entries($1)`, [first.parts + 1]),
      ])
      expect(map).toContain(ok.slug)
      expect(map).toContain(rice)
      for (const id of [gone, p1, p2]) expect(map).not.toContain(id)
      expect(map).not.toContain(pend.slug)
      expect(map).not.toContain(susp.slug)
    })
  })

  it('no phone number, owner, status, commission or stock figure leaves the shop; the fields are pinned', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c, { owner: await createUser(c) })
      const p = await mkProduct(c, v.id, { stock: 700 })
      await c.query(
        `update public.vendors set contact_phone='08012345678', commission_bps=777 where id=$1`,
        [v.id],
      )
      const shop = await read<{ shop: Row; products: Row[] }>(c, `public.get_shop($1)`, [v.slug])
      const one = await read<{ product: Row }>(c, `public.get_product($1)`, [p])
      for (const part of [shop.shop, shop.products[0]!, one.product]) {
        for (const key of Object.keys(part)) expect(key, key).not.toMatch(PRIVATE)
        // a whole number, not three digits that happen to stand in an id
        expect(JSON.stringify(part)).not.toMatch(/08012345678|[:[,](777|700)(?!\d)/)
      }
      expect(Object.keys(shop.shop).sort()).toEqual([
        'address',
        'area',
        'away',
        'banner',
        'categories',
        'category',
        'category_name',
        'delivery_by',
        'delivery_kobo',
        'description',
        'distance_m',
        'door',
        'food',
        'free_over_kobo',
        'id',
        'max_delivery_km',
        'name',
        'open_now',
        'opens_at',
        'orders_done',
        'photos',
        'prep_minutes',
        'products',
        'rating_count',
        'rating_tenths',
        'since',
        'slug',
        'too_far',
      ])
      expect(Object.keys(shop.products[0]!).sort()).toEqual([
        'available',
        'bulk',
        'category',
        'condition',
        'deal_ends_at',
        'delivery_kobo',
        'distance_m',
        'food',
        'free_over_kobo',
        'id',
        'name',
        'needs_choice',
        'open_now',
        'photo',
        'price_kobo',
        'rating_count',
        'rating_tenths',
        'regular_kobo',
        'section',
        'shop',
        'shop_area',
        'shop_slug',
        'sold',
        'stock_left', // only a number when a handful are left, so a shop's stock is not on show
        'too_far',
        'unit',
      ])
      expect(shop.products[0]!.stock_left).toBeNull()
      await c.query(`update public.products set stock_quantity = 2 where id=$1`, [p])
      expect(
        (await read<{ product: Row }>(c, `public.get_product($1)`, [p])).product.stock_left,
      ).toBe(2)
    })
  })

  it('says what is sold out, for items and for choices', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c, { owner: await createUser(c) })
      const a = await mkProduct(c, v.id, { name: 'Alpha item' })
      await mkProduct(c, v.id, { name: 'Beta item', available: false })
      await mkProduct(c, v.id, { name: 'Delta item', stock: 0 })
      await mkOptionGroup(c, a, {
        name: 'Extras',
        options: [
          { name: 'Egg', delta: 20000 },
          { name: 'Fish', delta: 90000, available: false },
        ],
      })
      const shop = await read<{ products: Row[] }>(c, `public.get_shop($1)`, [v.slug])
      const by = Object.fromEntries(shop.products.map((p) => [p.name, p.available]))
      expect(by).toEqual({ 'Alpha item': true, 'Beta item': false, 'Delta item': false })
      const one = await read<{
        product: { options: { options: { name: string; available: boolean }[] }[] }
      }>(c, `public.get_product($1)`, [a])
      expect(one.product.options[0]!.options.map((x) => [x.name, x.available])).toEqual([
        ['Egg', true],
        ['Fish', false],
      ])
    })
  })
})

describe('search', () => {
  it('survives anything typed into it and never treats signs as "show me everything"', async () => {
    await withTx(async (c) => {
      const tok = word('Pg')
      const v = await mkVendor(c, { owner: await createUser(c), name: `${tok} shop` })
      await mkProduct(c, v.id, { name: `${tok} 100% cotton` })
      for (const q of [
        '%',
        '_',
        '%%',
        '\\',
        '.*',
        '^',
        '(((',
        '[a-',
        "'; drop table public.products; --",
        '"',
        '🧺',
        'x'.repeat(5000),
      ]) {
        const a = await items(c, q)
        const b = await shops(c, q)
        expect(Array.isArray(a.items), q.slice(0, 20)).toBe(true)
        expect(Array.isArray(b.items), q.slice(0, 20)).toBe(true)
        if (/^[^a-z0-9]+$/i.test(q)) {
          expect(a.items, `items for ${q}`).toHaveLength(0)
          expect(b.items, `shops for ${q}`).toHaveLength(0)
        }
      }
      expect(names(await items(c, `${tok} 100% cotton`))).toEqual([`${tok} 100% cotton`])
      // nothing typed = the whole shop window
      expect((await items(c, '   ')).items.length).toBeGreaterThan(0)
      expect((await items(c, null)).items.length).toBeGreaterThan(0)
    })
  })

  it('“rice” finds rice and not everything sold “at a good price”; “phone” still finds an earphone', async () => {
    await withTx(async (c) => {
      const tok = word('Rc')
      const owner = await createUser(c)
      const bags = await mkVendor(c, { owner, name: `${tok} Bags` })
      await c.query(
        `update public.vendors set description='Handbags at market price' where id=$1`,
        [bags.id],
      )
      const bag = await mkProduct(c, bags.id, { name: `${tok} Handbag` })
      await c.query(`update public.products set description='The best price in town' where id=$1`, [
        bag,
      ])
      const grain = await mkVendor(c, { owner: await createUser(c), name: `${tok} Grains` })
      await mkProduct(c, grain.id, { name: `${tok} Foreign rice` })
      await mkProduct(c, grain.id, { name: `${tok} Earphone` })
      expect(names(await items(c, `${tok} rice`))).toEqual([`${tok} Foreign rice`])
      expect(names(await shops(c, `${tok} rice`))).toEqual([`${tok} Grains`])
      expect(names(await items(c, `${tok} phone`))).toEqual([`${tok} Earphone`])
      expect(names(await items(c, `${tok} bag`))).toEqual([`${tok} Handbag`])
    })
  })

  it('understands Hausa and the words of the market', async () => {
    await withTx(async (c) => {
      const tok = word('Hs')
      const v = await mkVendor(c, { owner: await createUser(c), name: `${tok} Store` })
      const pairs = [
        ['shinkafa', 'Parboiled rice, 50 kg'],
        ['manja', 'Palm oil, 5 litres'],
        ['man gyada', 'Groundnut oil, 5 litres'],
        ['yan kunne', 'Gold earrings'],
        ['wuka', 'Kitchen knife set'],
        ['kwamfuta', 'Used laptop, 8 GB'],
        ['darduma', 'Prayer mat'],
        ['tv', 'Television, 32 inches'],
        ['pampers', 'Baby diapers, size 4'],
        ['indomie', 'Chicken noodles, carton'],
      ] as const
      for (const [, name] of pairs) await mkProduct(c, v.id, { name: `${tok} ${name}` })
      for (const [typed, name] of pairs)
        expect(names(await items(c, `${tok} ${typed}`)), typed).toEqual([`${tok} ${name}`])
    })
  })

  it('finds a word with a small mistake in it, and says so', async () => {
    await withTx(async (c) => {
      const v = await mkVendor(c, { owner: await createUser(c) })
      await mkProduct(c, v.id, { name: 'Zimbabwean kettledrum' })
      const r = await items(c, 'ketledrum')
      expect(names(r)).toContain('Zimbabwean kettledrum')
      expect(r.close).toBe(true)
      expect((await items(c, 'kettledrum')).close).toBe(false)
    })
  })

  it('gives pages, with a limit the caller cannot lift', async () => {
    await withTx(async (c) => {
      const tok = word('Pp')
      const v = await mkVendor(c, { name: `${tok} 00` })
      for (let i = 0; i < 65; i++)
        await mkProduct(c, v.id, { name: `${tok} n${String(i).padStart(2, '0')}` })
      const first = await items(c, tok, `, p_limit => 1000`)
      expect(first.items).toHaveLength(60)
      expect(first.more).toBe(true)
      const second = await items(c, tok, `, p_limit => 1000, p_offset => 60`)
      expect(second.items).toHaveLength(5)
      expect(second.more).toBe(false)
      expect(new Set([...names(first), ...names(second)]).size).toBe(65)
      expect((await items(c, tok, `, p_limit => 0`)).items).toHaveLength(1)
      expect((await items(c, tok, `, p_limit => 5, p_offset => -10`)).items).toHaveLength(5)
      expect((await shops(c, tok, `, p_limit => 0`)).items).toHaveLength(1)
    })
  })

  it('filters by category, price, open now and deals; open shops come first', async () => {
    await withTx(async (c) => {
      const tok = word('Ft')
      const closed = await mkVendor(c, { name: `${tok} A closed`, hours: false, category: 'food' })
      const open = await mkVendor(c, { name: `${tok} B open`, category: 'food' })
      await mkVendor(c, { name: `${tok} C print`, category: 'printing' })
      await mkProduct(c, closed.id, { name: `${tok} cheap`, price: 50000 })
      const dear = await mkProduct(c, open.id, { name: `${tok} pricey`, price: 500000 })
      expect(names(await shops(c, tok, `, p_sort => 'name'`))).toEqual([
        `${tok} A closed`,
        `${tok} B open`,
        `${tok} C print`,
      ])
      expect(names(await shops(c, tok)).at(-1)).toBe(`${tok} A closed`)
      expect(names(await shops(c, tok, `, p_category => 'printing'`))).toEqual([`${tok} C print`])
      expect(names(await shops(c, tok, `, p_open_only => true`))).not.toContain(`${tok} A closed`)
      expect(names(await items(c, tok, `, p_max => 100000`))).toEqual([`${tok} cheap`])
      expect(names(await items(c, tok, `, p_min => 100000`))).toEqual([`${tok} pricey`])
      expect(names(await items(c, tok, `, p_open_only => true`))).toEqual([`${tok} pricey`])
      expect(names(await items(c, tok, `, p_sort => 'price_asc'`))).toEqual([
        `${tok} cheap`,
        `${tok} pricey`,
      ])
      expect(names(await items(c, tok, `, p_deals => true`))).toEqual([])
      await c.query(
        `update public.products set deal_price_kobo = 300000, deal_starts_at = now() - interval '1 hour', deal_ends_at = now() + interval '1 day' where id=$1`,
        [dear],
      )
      const deal = await items(c, tok, `, p_deals => true`)
      expect(deal.items[0]).toMatchObject({ price_kobo: 300000, regular_kobo: 500000 })
      // a deal price is what the price filter looks at
      expect(names(await items(c, tok, `, p_max => 300000, p_min => 200000`))).toEqual([
        `${tok} pricey`,
      ])
      expect((await items(c, tok, `, p_category => 'no-such-category'`)).items).toEqual([])
      expect((await items(c, tok, `, p_shop => 'no-such-shop'`)).items).toEqual([])
    })
  })

  it('shows the delivery price to the area that was picked, and marks what is too far', async () => {
    await withTx(async (c) => {
      const tok = word('Ar')
      const area = await areaId(c)
      const at = (await c.query(`select lat, lng from public.areas where id=$1`, [area])).rows[0]
      const near = await mkVendor(c, { name: `${tok} near`, at })
      const far = await mkVendor(c, { name: `${tok} far`, at: { lat: at.lat + 2, lng: at.lng } })
      await mkProduct(c, near.id, { name: `${tok} close by` })
      await mkProduct(c, far.id, { name: `${tok} long way` })
      const r = await items(c, tok, `, p_area => '${area}'`)
      const by = Object.fromEntries(r.items.map((x) => [x.name, x]))
      expect(by[`${tok} close by`]).toMatchObject({ too_far: false })
      expect(Number(by[`${tok} close by`]!.delivery_kobo)).toBeGreaterThan(0)
      expect(by[`${tok} long way`]).toMatchObject({ too_far: true })
      expect(names(r)[0]).toBe(`${tok} close by`)
      // without an area nothing is guessed
      expect((await items(c, tok)).items[0]!.distance_m).toBeNull()
    })
  })
})

describe('everything else stays shut', () => {
  it('a visitor cannot read a table or call a function that is not public', async () => {
    await withTx(async (c) => {
      for (const t of [
        'vendors',
        'products',
        'store_hours',
        'categories',
        'areas',
        'orders',
        'carts',
        'customer_addresses',
        'approved_delivery_points',
        'platform_settings',
      ])
        expect((await as(c, null, () => failure(c, `select * from public.${t}`))).code, t).toBe(
          PRIV_DENIED,
        )
      for (const fn of [
        'public.my_vendor()',
        'public.address_list()',
        `public.checkout_preview('{}'::jsonb)`,
        `public.create_orders('{}'::jsonb, null, 'long-enough-key')`,
        `public.list_area_spots(gen_random_uuid())`,
        'public.who_am_i()',
        `public.pulse('order', gen_random_uuid())`,
        `public.count_visit('visit', 'direct', 'ios')`,
        `public.search_note('zobo', 1)`,
        'public.admin_today()',
      ])
        expect((await as(c, null, () => failure(c, `select ${fn}`))).code, fn).toBe(PRIV_DENIED)
    })
  })
})
