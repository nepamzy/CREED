import { createHash } from 'node:crypto'
import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { letters } from '../random'
import {
  AAL1,
  AAL2,
  PRIV_DENIED,
  as,
  createUser,
  failure,
  giveRole,
  mkProduct,
  mkVendor,
  pool,
  withTx,
} from './helpers'
import { paidOrder } from './refund-helpers'
import { mkRider } from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const ask = async (
  c: PoolClient,
  who: Parameters<typeof as>[1],
  sql: string,
  args: unknown[] = [],
) => as(c, who, async () => (await c.query(`select ${sql} as r`, args)).rows[0].r)

describe('one question about the person', () => {
  it('knows the bell, the bag, the hearts and the shops somebody follows, and nobody else’s', async () => {
    await withTx(async (c) => {
      const me = await createUser(c, 'frame')
      const other = await createUser(c, 'frame-o')
      const shop = await mkVendor(c)
      const item = await mkProduct(c, shop.id)
      await ask(c, AAL2(me), `public.wishlist_toggle($1)`, [item])
      await ask(c, AAL2(me), `public.shop_follow_toggle($1)`, [shop.id])
      await c.query(
        `insert into public.notifications (user_id, kind, title, body, event_key) values ($1, 'order', 'One', 'First message', 'one'), ($1, 'order', 'Two', 'Second message', 'two')`,
        [me],
      )
      const mine = await ask(c, AAL2(me), 'public.who_am_i()')
      expect(mine).toMatchObject({
        factor: true,
        unread: 2,
        cart: 0,
        saved: [item],
        follows: [shop.id],
      })
      expect(await ask(c, AAL2(other), 'public.who_am_i()')).toMatchObject({
        unread: 0,
        saved: [],
        follows: [],
      })
    })
  })

  it('tells somebody who still owes the second step only that', async () => {
    await withTx(async (c) => {
      const me = await createUser(c, 'half')
      await giveRole(c, me, 'platform_admin')
      const v = await ask(c, AAL1(me), 'public.who_am_i()')
      expect(Object.keys(v).sort()).toEqual(['factor', 'roles'])
      expect(await ask(c, AAL1(me), 'public.pulse()')).toBeNull()
    })
  })
})

describe('is there something new', () => {
  const pulse = (c: PoolClient, who: string, page: string, id: string | null = null) =>
    ask(c, AAL2(who), 'public.pulse($1, $2)', [page, id])

  it('the stamp of an order changes with the order, and only for the person who placed it', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const stranger = await createUser(c, 'nosy')
      const before = (await pulse(c, o.cust, 'order', o.order)).page
      expect(before).toMatch(/^[0-9a-f]{32}$/)
      expect((await pulse(c, o.cust, 'order', o.order)).page).toBe(before)
      expect((await pulse(c, stranger, 'order', o.order)).page).toBeNull()
      await c.query(`update public.orders set status='REFUNDED' where id=$1`, [o.order])
      expect((await pulse(c, o.cust, 'order', o.order)).page).not.toBe(before)
    })
  })

  it('the stamp of a shop is for the people of that shop', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const before = (await pulse(c, o.owner, 'shop', o.vendor)).page
      expect(before).toMatch(/^[0-9a-f]{32}$/)
      expect((await pulse(c, o.cust, 'shop', o.vendor)).page).toBeNull()
      await c.query(`update public.orders set status='REFUNDED' where id=$1`, [o.order])
      expect((await pulse(c, o.owner, 'shop', o.vendor)).page).not.toBe(before)
    })
  })

  it('the rider and the shop notice money that comes in at the door, although the order itself does not change', async () => {
    await withTx(async (c) => {
      const o = await paidOrder(c)
      const { id: bike, shift } = await mkRider(c)
      await c.query(
        `update public.orders set status='ARRIVAL_DETECTED', fulfilment='delivery', payment_timing='on_delivery', delivery_point_label=coalesce(delivery_point_label, 'A gate'), assigned_rider_id=$2 where id=$1`,
        [o.order, bike],
      )
      await c.query(
        `insert into public.delivery_assignments (order_id, rider_id, shift_id, slot, status) values ($1, $2, $3, 1, 'en_route')`,
        [o.order, bike, shift],
      )
      await c.query(
        `update public.payment_transactions set status='initialized', succeeded_at=null where order_id=$1`,
        [o.order],
      )
      const before = [
        (await pulse(c, bike, 'rider')).page,
        (await pulse(c, o.owner, 'shop', o.vendor)).page,
      ]
      await c.query(
        `update public.payment_transactions set status='succeeded', succeeded_at=now() where order_id=$1`,
        [o.order],
      )
      expect((await pulse(c, bike, 'rider')).page).not.toBe(before[0])
      expect((await pulse(c, o.owner, 'shop', o.vendor)).page).not.toBe(before[1])
    })
  })

  it('the bell gives the newest unread message of the caller', async () => {
    await withTx(async (c) => {
      const me = await createUser(c, 'bell')
      const other = await createUser(c, 'bell-o')
      expect((await ask(c, AAL2(me), 'public.pulse()')).bell).toBeNull()
      const id = (
        await c.query(
          `insert into public.notifications (user_id, kind, title, body, event_key) values ($1, 'order', 'Hello', 'A message', 'hello') returning id`,
          [me],
        )
      ).rows[0].id
      expect((await ask(c, AAL2(me), 'public.pulse()')).bell).toBe(id)
      expect((await ask(c, AAL2(other), 'public.pulse()')).bell).toBeNull()
    })
  })
})

describe('the door to the database', () => {
  /** What PostgREST does before every question from outside. */
  const knock = async (
    c: PoolClient,
    role: 'anon' | 'authenticated' | 'service_role',
    o: { key?: string; user?: string; session?: string } = {},
  ) => {
    await c.query(
      `select set_config('request.headers', $1, true), set_config('request.jwt.claims', $2, true)`,
      [
        JSON.stringify(o.key ? { 'x-creed-door': o.key } : {}),
        JSON.stringify({ role, sub: o.user, session_id: o.session }),
      ],
    )
    await c.query('savepoint door')
    await c.query(`set local role ${role}`)
    try {
      await c.query('select creed_door.check_request()')
      return 'open'
    } catch (e) {
      return (JSON.parse((e as Error).message) as { code: string }).code
    } finally {
      await c.query('rollback to savepoint door')
    }
  }
  const key = 'a-key-that-only-the-server-knows'
  const lockTheDoor = (c: PoolClient) =>
    c.query(`insert into app_private.door_keys (hash) values ($1)`, [
      createHash('sha256').update(key).digest('hex'),
    ])
  const openSession = async (c: PoolClient, user: string) =>
    (
      await c.query(
        `insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), $1, now(), now()) returning id`,
        [user],
      )
    ).rows[0].id as string

  it('opens only with Creed’s own key, for visitors, people and the master key alike', async () => {
    await withTx(async (c) => {
      await c.query('delete from app_private.door_keys')
      expect(await knock(c, 'anon'), 'no key stored yet').toBe('open')
      await lockTheDoor(c)
      const user = await createUser(c, 'door')
      const session = await openSession(c, user)
      for (const role of ['anon', 'service_role'] as const) {
        expect(await knock(c, role), role).toBe('door_shut')
        expect(await knock(c, role, { key: 'guess' }), role).toBe('door_shut')
        expect(await knock(c, role, { key }), role).toBe('open')
      }
      expect(await knock(c, 'authenticated', { user, session })).toBe('door_shut')
      expect(await knock(c, 'authenticated', { key, user, session })).toBe('open')
    })
  })

  it('shuts at once when somebody signs out, is signed out everywhere, or is locked', async () => {
    await withTx(async (c) => {
      await c.query('delete from app_private.door_keys')
      const user = await createUser(c, 'gone')
      const other = await createUser(c, 'gone-o')
      const session = await openSession(c, user)
      expect(await knock(c, 'authenticated', { user, session })).toBe('open')
      expect(await knock(c, 'authenticated', { user: other, session }), 'a borrowed session').toBe(
        'session_gone',
      )
      expect(await knock(c, 'authenticated', { user }), 'no session at all').toBe('session_gone')
      await c.query(
        `insert into app_private.account_locks (user_id, reason) values ($1, 'a test')`,
        [user],
      )
      expect(await knock(c, 'authenticated', { user, session })).toBe('account_locked')
      await c.query(
        `update app_private.account_locks set until = now() - interval '1 minute' where user_id=$1`,
        [user],
      )
      expect(await knock(c, 'authenticated', { user, session }), 'the time is over').toBe('open')
      await c.query(`delete from auth.sessions where id=$1`, [session])
      expect(await knock(c, 'authenticated', { user, session })).toBe('session_gone')
    })
  })
  it('is asked for by the API on every question', async () => {
    const r = await pool.query(
      `select array_to_string(setconfig, ' ') as s from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'authenticator'`,
    )
    expect(r.rows.map((x) => x.s).join(' ')).toContain(
      'pgrst.db_pre_request=creed_door.check_request',
    )
  })
})

describe('visits and searches are counted, not written down', () => {
  it('a visit adds one to a number; made-up sources end up under "other"', async () => {
    await withTx(async (c) => {
      await c.query('delete from app_private.visit_counts')
      const visit = (source: string) =>
        c.query(`select public.count_visit('visit', $1, 'android')`, [source])
      for (let i = 0; i < 30; i++) await visit('whatsapp')
      const sum = async (source: string) =>
        Number(
          (
            await c.query(
              `select coalesce(sum(n), 0) as n from app_private.visit_counts where source=$1`,
              [source],
            )
          ).rows[0].n,
        )
      expect(await sum('whatsapp')).toBe(30)
      for (let i = 0; i < 60; i++) await visit(`made-up-${i}`)
      expect(await sum('other')).toBe(21) // 39 of them found a place next to whatsapp
      expect(
        Number(
          (await c.query(`select count(distinct source) as n from app_private.visit_counts`))
            .rows[0].n,
        ),
      ).toBe(41)
    })
  })
  it('nonsense typed by a machine cannot fill the list of searches', async () => {
    await withTx(async (c) => {
      await c.query('delete from app_private.search_counts')
      await c.query(
        `insert into app_private.search_counts (day, words, found)
         select (now() at time zone 'Africa/Lagos')::date, 'word ' || i, 0 from generate_series(1, 2000) i`,
      )
      await c.query(`select public.search_note($1, 0)`, [`new ${letters(8)}`])
      await c.query(`select public.search_note('word 7', 3)`)
      const r = await c.query(
        `select count(*)::int as n, max(times)::int as times, max(found)::int as found from app_private.search_counts`,
      )
      expect(r.rows[0]).toEqual({ n: 2000, times: 2, found: 3 })
    })
  })
  it('only the server counts', async () => {
    await withTx(async (c) => {
      const u = await createUser(c, 'counter')
      for (const fn of [`count_visit('visit', 'x', 'ios')`, `search_note('zobo', 1)`])
        expect((await as(c, AAL2(u), () => failure(c, `select public.${fn}`))).code).toBe(
          PRIV_DENIED,
        )
    })
  })
})
