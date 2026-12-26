import { afterAll, describe, expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import { PRIV_DENIED, createUser, pool, withTx } from './helpers'
import { callFails, callJson } from './rider-helpers'
import { staff } from './refund-helpers'
import { AAL2 } from './helpers'
import { asService } from './notif-helpers'

afterAll(async () => {
  await pool.end()
})

type Problem = { job: string; kind: string }
const problems = async (c: PoolClient) =>
  ((await asService<{ ok: boolean; problems: Problem[] }>(c, `select public.job_health_check() r`))
    .problems ?? []) as Problem[]
const kinds = (ps: Problem[], job: string) =>
  ps
    .filter((p) => p.job === job)
    .map((p) => p.kind)
    .sort()
/** Isolate from whatever earlier suites left in the job log and the messages. */
async function clean(c: PoolClient) {
  await c.query(`set local session_replication_role = replica`)
  await c.query(`delete from public.job_runs`)
  await c.query(`delete from public.notification_dispatch`)
  await c.query(`delete from public.notifications`)
  await c.query(`delete from public.notification_errors`)
  await c.query(`set local session_replication_role = origin`)
}
const JOBS = [
  'expire-orders',
  'check-payments',
  'dispatch-notifications',
  'settle-refunds',
  'birthdays',
  'cart-reminders',
  'purge-location',
  'guard',
]
const run = (c: PoolClient, job: string, ok: boolean, ageMin = 0) =>
  c.query(
    `insert into public.job_runs (job, ok, finished_at) values ($1, $2, now() - make_interval(mins => $3))`,
    [job, ok, ageMin],
  )

describe('job health check: a job that stopped, keeps failing or piles up work is detected', () => {
  it('a job that never ran is reported; nothing is reported for a healthy set', async () => {
    await withTx(async (c) => {
      await clean(c)
      expect((await problems(c)).map((p) => `${p.job}:${p.kind}`).sort()).toEqual(
        JOBS.map((j) => `${j}:never_run`).sort(),
      )
      for (const j of JOBS) await run(c, j, true)
      expect(await problems(c)).toEqual([])
      expect((await asService<{ ok: boolean }>(c, `select public.job_health_check() r`)).ok).toBe(
        true,
      )
    })
  })

  it('a job whose last success is older than its window is stale, even though its row exists', async () => {
    await withTx(async (c) => {
      await clean(c)
      await run(c, 'expire-orders', true, 1561) // window 1560 minutes (the scheduler runs once a day)
      for (const j of JOBS.slice(1)) await run(c, j, true, 1559)
      const found = await problems(c)
      expect(found).toHaveLength(1)
      expect(found[0]).toMatchObject({ job: 'expire-orders', kind: 'stale' })
    })
  })

  it('failures are reported: last run failed, and repeated failures; success afterwards clears the first', async () => {
    await withTx(async (c) => {
      await clean(c)
      for (const j of JOBS) await run(c, j, true, 20)
      await run(c, 'purge-location', true, 1)
      await run(c, 'dispatch-notifications', false, 3)
      await run(c, 'dispatch-notifications', false, 2)
      await run(c, 'dispatch-notifications', false, 1)
      await run(c, 'dispatch-notifications', true, 4)
      expect(kinds(await problems(c), 'dispatch-notifications')).toEqual([
        'last_run_failed',
        'repeated_failures',
      ])
      await run(c, 'dispatch-notifications', true, 0)
      expect(kinds(await problems(c), 'dispatch-notifications')).toEqual(['repeated_failures'])
    })
  })

  it('messages that failed or wait too long, and messages that could not be written, are reported', async () => {
    await withTx(async (c) => {
      await clean(c)
      for (const j of JOBS) await run(c, j, true)
      const u = await createUser(c, 'n')
      const message = async (age: string) =>
        (
          await c.query(
            `insert into public.notifications (user_id, kind, title, body, event_key, created_at)
               values ($1, 'order', 'Your order is ready', 'Open your order.', $2, now() - $3::interval) returning id`,
            [u, `k-${Math.random().toString(36).slice(2)}`, age],
          )
        ).rows[0].id as string
      await message('10 minutes') // still on its way: no problem
      expect(await problems(c)).toEqual([])
      await message('30 hours') // nobody picked it up
      const failed = await message('5 minutes')
      await c.query(
        `insert into public.notification_dispatch (notification_id, attempts, email_status, push_status, last_error, done_at)
           values ($1, 3, 'failed', 'skipped', 'the mail service said no', now())`,
        [failed],
      )
      await c.query(
        `insert into public.notification_errors (user_id, event_key, error) values ($1, 'k', 'boom')`,
        [u],
      )
      expect(kinds(await problems(c), 'dispatch-notifications')).toEqual([
        'messages_failed',
        'messages_waiting',
        'write_errors',
      ])
    })
  })

  it('only the service role can run the check; administrators see the same verdict', async () => {
    await withTx(async (c) => {
      await clean(c)
      const admin = await staff(c, 'platform_admin')
      const cust = await createUser(c, 'c')
      for (const who of [null, AAL2(cust), AAL2(admin)])
        expect((await callFails(c, who, `select public.job_health_check() r`)).code).toBe(
          PRIV_DENIED,
        )
      const h = (await callJson(c, AAL2(admin), `select public.admin_job_health() r`)) as {
        problems: Problem[]
        jobs: { job: string }[]
      }
      expect(h.problems.map((p) => p.kind)).toContain('never_run')
      expect(h.jobs.map((j) => j.job)).toEqual(JOBS)
    })
  })
})
