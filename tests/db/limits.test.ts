import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { pool, withTx } from './helpers'

const KEY = 'test:limit'
/** Tries `n` times, at most four a minute, and says how often it was allowed. */
const tries = async (c: PoolClient, n: number, key = KEY) => {
  let allowed = 0
  for (let i = 0; i < n; i++)
    if ((await c.query('select public.rate_limit_hit($1, 60, 4) as ok', [key])).rows[0].ok)
      allowed++
  return allowed
}
/** Makes the last tries older than they are. */
const later = (c: PoolClient, seconds: number) =>
  c.query(
    `update app_private.rate_limits set opened_at = opened_at - make_interval(secs => $1), over_at = over_at - make_interval(secs => $1)`,
    [seconds],
  )

describe('limits', () => {
  it('stop at the number and open again bit by bit', () =>
    withTx(async (c) => {
      expect(await tries(c, 9)).toBe(4)
      // not yet a quarter into the next window: three of the four old tries still count
      await later(c, 70)
      expect(await tries(c, 9)).toBe(1)
      await later(c, 120)
      expect(await tries(c, 9)).toBe(4)
    }))

  it('do not count refused tries, so hammering at the door does not keep it shut for others', () =>
    withTx(async (c) => {
      await tries(c, 500)
      await later(c, 119)
      expect(await tries(c, 9)).toBe(4)
    }))

  it('a try can be taken back, never more than there were, and one key does not touch another', () =>
    withTx(async (c) => {
      const undo = (key: string) => c.query('select public.rate_limit_undo($1)', [key])
      await tries(c, 4)
      await tries(c, 4, 'test:other')
      await undo(KEY)
      expect(await tries(c, 9)).toBe(1)
      expect(await tries(c, 9, 'test:other')).toBe(0)
      for (let i = 0; i < 9; i++) await undo(KEY)
      expect(await tries(c, 9)).toBe(4)
      await undo('test:nobody')
    }))

  it('are cleared away at night once they say nothing any more', () =>
    withTx(async (c) => {
      await tries(c, 1, 'test:old')
      await later(c, 121)
      await tries(c, 1, 'test:new')
      await c.query('select app_private.tidy_logs()')
      const left = await c.query(`select key from app_private.rate_limits where key like 'test:%'`)
      expect(left.rows).toEqual([{ key: 'test:new' }])
    }))

  it('hold when many ask at the same moment', async () => {
    const key = `test:rush:${randomUUID()}`
    const answers = await Promise.all(
      Array.from({ length: 40 }, () =>
        pool.query('select public.rate_limit_hit($1, 60, 7) as ok', [key]),
      ),
    )
    await pool.query('delete from app_private.rate_limits where key = $1', [key])
    expect(answers.filter((a) => a.rows[0].ok)).toHaveLength(7)
  })
})
