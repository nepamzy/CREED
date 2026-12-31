import type { PoolClient } from 'pg'
import { describe, expect, it } from 'vitest'
import { AAL2, as, createUser, failure, giveRole, mkProduct, mkVendor, withTx } from './helpers'

/** Shops that have been on Creed for a month, each with `items` things to sell. */
async function town(c: PoolClient, shops: number, items: number) {
  const ids: string[] = []
  for (let i = 0; i < shops; i++) {
    const v = await mkVendor(c, { name: `Turn shop ${i}` })
    const id = typeof v === 'string' ? v : (v as { id: string }).id
    await c.query(
      `update public.vendors set created_at = now() - interval '30 days' where id = $1`,
      [id],
    )
    for (let n = 0; n < items; n++) await mkProduct(c, id)
    ids.push(id)
  }
  return ids
}
/** The shops of the items on the first page, in order, as a visitor gets them. */
const page = async (c: PoolClient) =>
  (
    await c.query(
      `select p.vendor_id from jsonb_array_elements(public.browse_products(p_limit => 60) -> 'items') with ordinality x(item, i)
         join public.products p on p.id = (x.item ->> 'id')::uuid order by x.i`,
    )
  ).rows.map((r) => r.vendor_id as string)
const queue = async (c: PoolClient, ids: string[], later: string) =>
  (
    await c.query(`select id from app_private.shop_turns($1, now() + $2::interval) order by turn`, [
      ids,
      later,
    ])
  ).rows.map((r) => r.id as string)

describe('every shop gets its turn', () => {
  it('shows two of a shop, then the next shop', () =>
    withTx(async (c) => {
      const ids = await town(c, 3, 5)
      const mine = (await page(c)).filter((v) => ids.includes(v))
      expect(mine).toHaveLength(15)
      const first = mine.slice(0, 6)
      for (const id of ids) expect(first.filter((v) => v === id)).toHaveLength(2)
    }))

  it('changes who is first as the hours pass, and keeps a new shop near the top', () =>
    withTx(async (c) => {
      const ids = await town(c, 4, 1)
      const firsts = new Set<string>()
      for (let h = 0; h < 120; h += 3) firsts.add((await queue(c, ids, `${h} hours`))[0]!)
      expect(firsts.size).toBe(4)
      const [fresh] = await town(c, 1, 1)
      await c.query(`update public.vendors set created_at = now() where id = $1`, [fresh])
      expect((await queue(c, [...ids, fresh!], '1 hour'))[0]).toBe(fresh)
      expect(await queue(c, [...ids, fresh!], '40 days')).toHaveLength(5)
    }))

  it('puts featured shops first; only an administrator picks them, six at most', () =>
    withTx(async (c) => {
      const ids = await town(c, 7, 1)
      const admin = await createUser(c)
      await giveRole(c, admin, 'platform_admin')
      const someone = await createUser(c)
      const feature = 'select public.admin_feature_shop($1, $2)'
      await as(c, AAL2(someone), async () => {
        expect((await failure(c, feature, [ids[0], true])).code).toBe('42501')
      })
      await as(c, AAL2(admin), async () => {
        for (const id of ids.slice(0, 6)) await c.query(feature, [id, true])
        expect((await failure(c, feature, [ids[6], true])).message).toContain('featured_full')
        for (const id of ids.slice(1, 6)) await c.query(feature, [id, false])
      })
      expect((await queue(c, ids, '0 hours'))[0]).toBe(ids[0])
      expect((await page(c))[0]).toBe(ids[0])
    }))
})
