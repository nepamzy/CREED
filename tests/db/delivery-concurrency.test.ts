import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import type { PoolClient } from 'pg'
import { pool, purge } from './helpers'
import {
  customerCode,
  customerScans,
  journeyToArrival,
  mkShop,
  riderCode,
  riderScans,
  signAtDoor,
} from './rider-helpers'

/**
 * Concurrency proofs for the end of a delivery: however many times and however simultaneously "delivered" arrives, and
 * whichever way it comes, exactly ONE completion is written. The rider and the shop are paid by it, so it must never count twice.
 *
 * Layers:
 *   L1 order-row lock (app_private.lock_order_row)           - serialises the requests; later ones see COMPLETED
 *   L2 assignment-row lock + status re-check                  - the assignment is no longer active after the first commit
 *   L3 lock on the code + `used_at is null` re-check          - a code is consumed once (only the two ways with a code)
 *   L4 handover_evidence primary key (order_id)               - a second evidence row cannot exist
 *   L5 conditional status update in app_private.step_order    - the order can leave AWAITING_RECIPIENT_PROOF once
 * Control-removal tests REMOVE layers one at a time, holding every racer at a barrier (app_private.test_seam) so all of
 * them have passed their checks before any writes, and finish by removing ALL layers to show the test notices.
 */
afterAll(async () => {
  await pool.end()
})

const KEY = 4242002
const created = { users: [] as string[], vendors: [] as string[], points: [] as string[] }
const saved: (string | (() => Promise<void>))[] = []

async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect()
  try {
    await c.query('begin')
    const r = await fn(c)
    await c.query('commit')
    return r
  } catch (e) {
    await c.query('rollback').catch(() => undefined)
    throw e
  } finally {
    c.release()
  }
}

type AtDoor = { order: string; cust: string; rider: string }
/** The rider stands at the door of the customer. */
const atDoor = (): Promise<AtDoor> =>
  tx(async (c) => {
    const shop = await mkShop(c)
    const x = await journeyToArrival(c, { shop })
    created.users.push(shop.owner, x.cust, x.r.id)
    created.vendors.push(shop.vendor)
    created.points.push(shop.point)
    return { order: x.order, cust: x.cust, rider: x.r.id }
  })

const TRIP_LOCK = [
  "where order_id = p_order and status = 'en_route' and arrival_detected_at is not null for update;",
  "where order_id = p_order and status = 'en_route' and arrival_detected_at is not null;",
] as [string, string]
/** With its lock gone, a code could still be found used by somebody who comes a moment later. */
const CODE_ONCE = ['used_at is null and invalidated_at is null;', 'invalidated_at is null;'] as [
  string,
  string,
]
const CODE_LOCK = [
  'used_at is null and invalidated_at is null for update;',
  'used_at is null and invalidated_at is null;',
] as [string, string]
const WAYS = [
  {
    way: 'the customer signs on the rider’s phone',
    fn: 'public.rider_delivery_complete(uuid,uuid,text,bytea,bytea)',
    open: async () => '',
    finish: (c: PoolClient, f: AtDoor) => signAtDoor(c, f.rider, f.order),
    locks: [
      [
        "where order_id = p_order and status in ('accepted', 'picked_up', 'en_route') for update;",
        "where order_id = p_order and status in ('accepted', 'picked_up', 'en_route');",
      ] as [string, string],
    ],
  },
  {
    way: 'the rider scans the customer’s code',
    fn: 'public.rider_qr_scan(uuid,text)',
    open: async (f: AtDoor) => (await tx((c) => customerCode(c, f.cust, f.order))).token,
    finish: (c: PoolClient, f: AtDoor, code: string) => riderScans(c, f.rider, f.order, code),
    locks: [TRIP_LOCK, CODE_LOCK],
  },
  {
    way: 'the customer scans the rider’s code',
    fn: 'public.customer_qr_confirm(uuid,text)',
    open: async (f: AtDoor) => (await tx((c) => riderCode(c, f.rider, f.order))).token,
    finish: (c: PoolClient, f: AtDoor, code: string) => customerScans(c, f.cust, f.order, code),
    locks: [TRIP_LOCK, CODE_LOCK],
  },
]
type Way = (typeof WAYS)[number]

const attempt = (w: Way, f: AtDoor, code: string) =>
  tx((c) => w.finish(c, f, code)).then(
    (r) => ({ kind: r.ok ? ('ok' as const) : ('refused' as const), reason: r.reason }),
    (e: Error) => ({ kind: 'error' as const, reason: e.message }),
  )

const count = async (sql: string, order: string) =>
  (await pool.query(`select count(*)::int n from ${sql}`, [order])).rows[0].n as number
const counts = async (order: string) => ({
  evidence: await count(`public.handover_evidence where order_id=$1`, order),
  completed: await count(
    `public.order_status_history where order_id=$1 and to_status='COMPLETED'`,
    order,
  ),
  trips: await count(`public.delivery_assignments where order_id=$1 and status='completed'`, order),
})
const ONCE = { evidence: 1, completed: 1, trips: 1 }

// ---- taking the layers away ---------------------------------------------------------------
const funcDef = async (sig: string) =>
  (await pool.query(`select pg_get_functiondef($1::regprocedure) d`, [sig])).rows[0].d as string
async function removeOrderLock() {
  saved.push(await funcDef('app_private.lock_order_row(uuid)'))
  await pool.query(
    `create or replace function app_private.lock_order_row(p_order uuid) returns void language sql security definer set search_path='' as $$ select 1 $$`,
  )
}
async function removeLocks(w: Way, n: number, more: [string, string][] = []) {
  const def = await funcDef(w.fn)
  saved.push(def)
  let m = def
  for (const [from, to] of [...w.locks.slice(0, n), ...more]) {
    if (!m.includes(from)) throw new Error(`mutation target not found: ${from}`)
    m = m.replace(from, to)
  }
  await pool.query(m)
}
async function dropEvidencePk() {
  // restore: first remove any duplicate rows the mutation let through (bypassing the append-only trigger), then re-add the key
  saved.push(async () => {
    const c = await pool.connect()
    try {
      await c.query(`set session_replication_role = replica`)
      await c.query(
        `delete from public.handover_evidence a using public.handover_evidence b where a.ctid > b.ctid and a.order_id = b.order_id`,
      )
      await c.query(`set session_replication_role = origin`)
      await c.query(`alter table public.handover_evidence add primary key (order_id)`)
    } finally {
      c.release()
    }
  })
  await pool.query(`alter table public.handover_evidence drop constraint handover_evidence_pkey`)
}
async function neuterStepOrder() {
  saved.push(await funcDef('app_private.step_order(uuid,text,text,uuid,text)'))
  await pool.query(
    `create or replace function app_private.step_order(p_order uuid, p_from text, p_to text, p_actor uuid, p_reason text) returns void language plpgsql security definer set search_path='' as $$ begin update public.orders set status = p_to where id = p_order; insert into public.order_status_history (order_id, from_status, to_status, actor_id, reason) values (p_order, p_from, p_to, p_actor, p_reason); end $$`,
  )
}
async function barrier() {
  saved.push(await funcDef('app_private.test_seam(text)'))
  await pool.query(
    `create or replace function app_private.test_seam(p_name text) returns void language plpgsql security definer set search_path='' as $$ begin if p_name = 'after_proof_checks' then perform pg_advisory_lock_shared(${KEY}); perform pg_advisory_unlock_shared(${KEY}); end if; end $$`,
  )
}
async function restoreAll() {
  while (saved.length) {
    const r = saved.pop()!
    if (typeof r === 'string') await pool.query(r)
    else await r()
  }
}

/** Hold every racer at the barrier until all are waiting (or stand behind a lock), then release them together. */
async function race<T>(n: number, run: () => Promise<T>[]) {
  const holder = await pool.connect()
  try {
    await holder.query(`select pg_advisory_lock(${KEY})`)
    const promises = run()
    for (let i = 0; i < 200; i++) {
      const w = await pool.query(
        `select count(distinct pid)::int n from pg_locks where not granted`,
      )
      if (w.rows[0].n >= n) break
      await new Promise((r) => setTimeout(r, 25))
    }
    await holder.query(`select pg_advisory_unlock(${KEY})`)
    return await Promise.all(promises)
  } finally {
    holder.release()
  }
}

afterEach(async () => {
  await restoreAll()
  if (created.users.length) {
    const c = await pool.connect()
    try {
      await purge(c, created)
    } finally {
      c.release()
    }
    created.users.length = created.vendors.length = created.points.length = 0
  }
})

const N = 8
const oks = (r: { kind: string }[]) => r.filter((x) => x.kind === 'ok').length
const eight = (w: Way, f: AtDoor, code: string) =>
  Array.from({ length: N }, () => attempt(w, f, code))

describe.each(WAYS)('delivered exactly once, also eight times at the same moment: $way', (w) => {
  it('with all controls: one succeeds, the others hear that it is done', async () => {
    const f = await atDoor()
    const results = await Promise.all(eight(w, f, await w.open(f)))
    expect(oks(results)).toBe(1)
    expect(results.filter((r) => r.kind !== 'ok')).toEqual(
      Array.from({ length: N - 1 }, () => ({ kind: 'refused', reason: 'already_completed' })),
    )
    expect(await counts(f.order)).toEqual(ONCE)
  })

  it.each(
    ['', ...w.locks.map((_, i) => ` and ${i + 1} more`)].map((name, gone) => ({ name, gone })),
  )('CONTROL REMOVAL: without the order lock$name, what is left still holds', async ({ gone }) => {
    const f = await atDoor()
    const code = await w.open(f)
    await removeOrderLock()
    await removeLocks(w, gone)
    await barrier()
    const results = await race(N, () => eight(w, f, code))
    expect(oks(results)).toBe(1)
    expect(await counts(f.order)).toEqual(ONCE)
  })

  it('CONTROL REMOVAL: without any lock AND without the primary key, the conditional update in step_order is the last backstop', async () => {
    const f = await atDoor()
    const code = await w.open(f)
    await removeOrderLock()
    await removeLocks(w, w.locks.length)
    await dropEvidencePk()
    await barrier()
    const results = await race(N, () => eight(w, f, code))
    expect(oks(results)).toBe(1)
    expect(await counts(f.order)).toEqual(ONCE) // the losers' evidence rolled back
  })

  it('CONTROL REMOVAL: with EVERY layer removed, duplicate completions DO happen (so the test can detect it)', async () => {
    const f = await atDoor()
    const code = await w.open(f)
    await removeOrderLock()
    await removeLocks(w, w.locks.length, w.locks.includes(CODE_LOCK) ? [CODE_ONCE] : [])
    await dropEvidencePk()
    await neuterStepOrder()
    await barrier()
    const results = await race(N, () => eight(w, f, code))
    expect(oks(results)).toBe(N)
    expect((await counts(f.order)).evidence).toBe(N)
  })

  it('everything is restored after the mutations: a fresh order completes exactly once again', async () => {
    await restoreAll()
    const f = await atDoor()
    const results = await Promise.all(eight(w, f, await w.open(f)))
    expect(oks(results)).toBe(1)
    expect(await counts(f.order)).toEqual(ONCE)
    const pk = await pool.query(
      `select 1 from pg_constraint where conname='handover_evidence_pkey'`,
    )
    expect(pk.rowCount).toBe(1)
  })
})

describe('different ways at the same moment', () => {
  it.each(WAYS.slice(1))('the customer signs while $way: still delivered once', async (w) => {
    const f = await atDoor()
    const code = await w.open(f)
    const results = await Promise.all(
      Array.from({ length: N }, (_, i) => (i % 2 ? attempt(w, f, code) : attempt(WAYS[0]!, f, ''))),
    )
    expect(oks(results)).toBe(1)
    expect(await counts(f.order)).toEqual(ONCE)
  })
})

describe('opening a code in parallel (double taps, or both phones at once)', () => {
  it('leaves exactly one live code; only that one works', async () => {
    const f = await atDoor()
    const opened = (
      await Promise.all(
        Array.from({ length: 6 }, (_, i) => {
          const w = WAYS[1 + (i % 2)]!
          return w.open(f).then(
            (token) => [{ w, token }],
            () => [],
          )
        }),
      )
    ).flat()
    expect(opened.length).toBeGreaterThanOrEqual(1)
    const live = await pool.query(
      `select token_hash from public.delivery_qr_codes where order_id=$1 and used_at is null and invalidated_at is null`,
      [f.order],
    )
    expect(live.rowCount).toBe(1)
    const works = ({ token }: { token: string }) =>
      createHash('sha256').update(token).digest('hex') === live.rows[0].token_hash
    expect(opened.filter(works)).toHaveLength(1)
    for (const o of opened.filter((x) => !works(x)))
      expect((await attempt(o.w, f, o.token)).kind).toBe('refused')
    const good = opened.find(works)!
    expect(await attempt(good.w, f, good.token)).toEqual({ kind: 'ok', reason: undefined })
    expect(await counts(f.order)).toEqual(ONCE)
  })
})
