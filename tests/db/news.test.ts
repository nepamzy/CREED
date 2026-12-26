import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { createUser, mkProduct, mkVendor, pool, svc, withTx } from './helpers'
import { letters } from '../random'

afterAll(async () => {
  await pool.end()
})

/**
 * A big shop has thousands of followers. Its news must reach all of them, must not keep the shop waiting, and must never hold up a
 * message that somebody is standing at a door for.
 */
type Note = { user_id: string; title: string; body: string; kind: string }
const notes = async (c: PoolClient, key: string) =>
  (
    await c.query(
      `select user_id, title, body, kind from public.notifications where event_key like $1`,
      [`${key}%`],
    )
  ).rows as Note[]

/** So many people with an account, without the slow way of opening one. */
async function crowd(c: PoolClient, n: number) {
  await c.query(`set local session_replication_role = replica`)
  const r = await c.query(
    `insert into auth.users (id, email, aud, role, email_confirmed_at)
       select gen_random_uuid(), 'crowd-' || g || '-' || gen_random_uuid() || '@example.test', 'authenticated', 'authenticated', now()
         from generate_series(1, $1) g returning id`,
    [n],
  )
  await c.query(`set local session_replication_role = origin`)
  return r.rows.map((x) => x.id as string)
}
const follow = (c: PoolClient, vendor: string, who: string[]) =>
  c.query(`insert into public.shop_follows (user_id, vendor_id) select unnest($2::uuid[]), $1`, [
    vendor,
    who,
  ])
const save = (c: PoolClient, product: string, who: string[], price: number) =>
  c.query(
    `insert into public.wishlist_items (user_id, product_id, price_kobo) select unnest($2::uuid[]), $1, $3`,
    [product, who, price],
  )
const noOffers = (c: PoolClient, who: string) =>
  c.query(
    `insert into public.notification_preferences (user_id, offers_enabled) values ($1, false)`,
    [who],
  )

describe('news from a shop', () => {
  it('reaches every follower once a day, and nobody who switched offers off', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { owner: await createUser(c) })
      const people = await crowd(c, 1300)
      await follow(c, shop.id, people)
      await noOffers(c, people[0]!)
      await mkProduct(c, shop.id, { name: 'Lace', price: 850000 })
      const key = `shopnew:${shop.id}`
      const told = await notes(c, key)
      expect(told).toHaveLength(1299)
      expect(told.some((n) => n.user_id === people[0])).toBe(false)
      expect(told[0]).toMatchObject({ kind: 'offer', body: 'Lace, ₦8,500. See what else is new.' })
      await mkProduct(c, shop.id, { name: 'Ankara' })
      expect(await notes(c, key)).toHaveLength(1299)
    })
  })

  it('a closed shop has no news', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { owner: await createUser(c), status: 'suspended' })
      await follow(c, shop.id, await crowd(c, 2))
      await mkProduct(c, shop.id)
      expect(await notes(c, `shopnew:${shop.id}`)).toEqual([])
    })
  })

  it('a deal goes to the followers, a lower price to those who saved the item, with the price they saw', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { owner: await createUser(c) })
      const item = await mkProduct(c, shop.id, { name: 'Kettle', price: 1_000_000 })
      const [fan, early, late, barely] = (await crowd(c, 4)) as [string, string, string, string]
      await follow(c, shop.id, [fan])
      await save(c, item, [early], 1_200_000)
      await save(c, item, [late], 1_000_000)
      await save(c, item, [barely], 920_000)
      await c.query(`update public.products set price_kobo = 900000 where id = $1`, [item])
      const drop = Object.fromEntries(
        (await notes(c, `drop:${item}`)).map((n) => [n.user_id, n.body]),
      )
      expect(drop).toEqual({
        [early]: 'Now ₦9,000, it was ₦12,000.',
        [late]: 'Now ₦9,000, it was ₦10,000.',
      })
      expect(await notes(c, `shopdeal:${shop.id}`)).toEqual([])
      await c.query(
        `update public.products set deal_price_kobo = 700000, deal_starts_at = now() - interval '1 minute', deal_ends_at = now() + interval '1 day' where id = $1`,
        [item],
      )
      expect((await notes(c, `shopdeal:${shop.id}`)).map((n) => [n.user_id, n.body])).toEqual([
        [fan, 'Kettle is ₦7,000 instead of ₦9,000.'],
      ])
    })
  })

  it('an item that is back is told to everybody who saved it', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { owner: await createUser(c) })
      const item = await mkProduct(c, shop.id, { name: 'N'.repeat(80), price: 100000, stock: 0 })
      const people = await crowd(c, 3)
      await save(c, item, people, 100000)
      await c.query(`update public.products set stock_quantity = 5 where id = $1`, [item])
      const told = await notes(c, `back:${item}`)
      expect(told.map((n) => n.user_id).sort()).toEqual([...people].sort())
      // the name is cut, not the news
      expect(told[0]!.title).toBe(`${'N'.repeat(71)}… is back`)
    })
  })

  it('a very long name is cut off, and news that cannot be written never stops the shop', async () => {
    await withTx(async (c) => {
      const shop = await mkVendor(c, { owner: await createUser(c), name: 'S'.repeat(120) })
      const [fan] = (await crowd(c, 1)) as [string]
      await follow(c, shop.id, [fan])
      await mkProduct(c, shop.id)
      const [n] = await notes(c, `shopnew:${shop.id}`)
      expect(n!.title).toHaveLength(80)
      expect(n!.title.endsWith('…')).toBe(true)

      const other = await mkVendor(c, { owner: await createUser(c) })
      await follow(c, other.id, [fan])
      await c.query(
        `alter table public.notifications add constraint no_offers check (kind <> 'offer') not valid`,
      )
      const item = await mkProduct(c, other.id)
      expect((await c.query(`select 1 from public.products where id = $1`, [item])).rowCount).toBe(
        1,
      )
      expect(
        (
          await c.query(`select 1 from public.notification_errors where event_key like $1`, [
            `shopnew:${other.id}%`,
          ])
        ).rowCount,
      ).toBe(1)
    })
  })
})

describe('the order in which messages leave', () => {
  const tell = (c: PoolClient, who: string, kind: string, key: string) =>
    c.query(`select app_private.notify($1, $2, 'Something moved', 'Have a look.', '/orders', $3)`, [
      who,
      kind,
      key,
    ])
  const claim = async (c: PoolClient, n: number) =>
    (await svc(
      c,
      async () => (await c.query(`select public.dispatch_claim($1) r`, [n])).rows[0].r,
    )) as { kind: string; user_id: string }[]

  it('somebody’s safety first, then orders and money, news about prices last', async () => {
    await withTx(async (c) => {
      await c.query(`update public.notifications set waiting = false where waiting`)
      const who = await createUser(c)
      for (const [i, kind] of ['offer', 'offer', 'order', 'refund', 'offer', 'safety'].entries())
        await tell(c, who, kind, `turn-${i}`)
      expect((await claim(c, 2)).map((n) => n.kind)).toEqual(['safety', 'order'])
      expect((await claim(c, 50)).map((n) => n.kind)).toEqual(['refund', 'offer', 'offer', 'offer'])
      expect(await claim(c, 50)).toEqual([])
    })
  })

  it('two senders at the same moment neither wait for each other nor share a message', async () => {
    const [a, b] = [await pool.connect(), await pool.connect()]
    try {
      await a.query('begin')
      await a.query(`update public.notifications set waiting = false where waiting`)
      const who = await createUser(a, 'two-senders')
      for (let i = 0; i < 6; i++) await tell(a, who, 'order', `two-${i}`)
      await a.query('commit')
      await a.query('begin')
      await b.query('begin')
      await b.query(`set local statement_timeout = '3s'`)
      const first = (await claim(a, 3)) as unknown as { id: string }[]
      const second = (await claim(b, 50)) as unknown as { id: string }[]
      expect(first).toHaveLength(3)
      const ids = [...first, ...second].map((n) => n.id)
      expect(second.length).toBeGreaterThanOrEqual(3)
      expect(new Set(ids).size).toBe(ids.length)
      await a.query('rollback')
      await b.query('rollback')
      await a.query(`delete from auth.users where id = $1`, [who])
    } finally {
      a.release()
      b.release()
    }
  })

  it('old messages cost nothing, however many there are', async () => {
    await withTx(async (c) => {
      await c.query(`update public.notifications set waiting = false where waiting`)
      const who = await createUser(c)
      await c.query(`set local session_replication_role = replica`)
      await c.query(
        `insert into public.notifications (user_id, kind, title, body, link, event_key, waiting, created_at)
           select $1, 'order', 'Your order moved', 'It is on its way.', '/orders', 'old:' || g, false, now() - g * interval '5 seconds'
             from generate_series(1, 30000) g`,
        [who],
      )
      await c.query(`set local session_replication_role = origin`)
      await c.query(`analyze public.notifications`)
      // Pages of the database that are looked at: the same on a slow and on a quick machine. The first call also reads the function itself.
      // Without the short list of waiting messages it is more than 90,000.
      const pages = async (sql: string) => {
        await c.query(sql)
        await tell(c, who, 'order', `new-${letters(6)}`)
        const r = await c.query(`explain (analyze, buffers, format json) ${sql}`)
        const p = r.rows[0]['QUERY PLAN'][0].Plan
        return p['Shared Hit Blocks'] + p['Shared Read Blocks']
      }
      expect(await pages(`select app_private.app_has_work()`)).toBeLessThan(3000)
      expect(await pages(`select public.dispatch_claim(50)`)).toBeLessThan(3000)
    })
  })

  it('every night what nobody needs any more goes', async () => {
    await withTx(async (c) => {
      const who = await createUser(c)
      const at = async (key: string, days: number) => {
        await tell(c, who, 'order', key)
        await c.query(
          `update public.notifications set created_at = now() - make_interval(days => $2) where user_id = $1 and event_key = $3`,
          [who, days, key],
        )
      }
      for (const [key, days] of [
        ['fresh', 0],
        ['missed', 4],
        ['months', 100],
        ['ancient', 181],
      ] as const)
        await at(key, days)
      await c.query(`select app_private.tidy_logs()`)
      const left = await c.query(
        `select event_key, waiting from public.notifications where user_id = $1 order by created_at desc`,
        [who],
      )
      expect(left.rows).toEqual([
        { event_key: 'fresh', waiting: true },
        { event_key: 'missed', waiting: false },
        { event_key: 'months', waiting: false },
      ])
    })
  })
})
