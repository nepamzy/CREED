import { afterAll, describe, expect, it } from 'vitest'
import { AAL2, createUser, mkVendor, pool, withTx } from './helpers'
import { callFails, callJson } from './rider-helpers'

afterAll(async () => {
  await pool.end()
})

const SAVE = `select public.product_upsert($1,null,'Yogurt','',$2,null,true,null,$3::jsonb,null,'new',null,$4::jsonb) r`
const OPTIONS = [
  { kind: true, name: 'Size', min: 1, max: 1, options: [{ name: '1 litre' }, { name: '35 cl' }] },
]
const KINDS = [
  { a: 0, b: null, price_kobo: 80_000 },
  { a: 1, b: null, price_kobo: 30_000 },
]
const SET = `select public.product_packs_set($1,$2,$3::jsonb) r`
const READ = `select public.product_packs($1) r`

describe('how many come in one', () => {
  it('is kept for the item and each size, by the shop only', async () => {
    await withTx(async (c) => {
      const owner = await createUser(c)
      const { id: vendor } = await mkVendor(c, { owner })
      const me = AAL2(owner)
      const item = (await callJson(c, me, SAVE, [
        vendor,
        30_000,
        JSON.stringify(OPTIONS),
        JSON.stringify(KINDS),
      ])) as unknown as string
      await callJson(c, me, SET, [item, 10, JSON.stringify({ '35 CL': 12 })])
      const read = (await callJson(c, me, READ, [item])) as { item: number; sizes: object }
      expect(read.item).toBe(10)
      expect(Object.values(read.sizes)).toEqual([12])
      const refused = async (who: typeof me, params: unknown[]) =>
        (await callFails(c, who, SET, params))?.message
      for (const bad of [0, 10_001])
        expect(await refused(me, [item, bad, '{}'])).toContain('invalid_pack')
      expect(await refused(me, [item, 1, JSON.stringify({ '35 cl': '1.5' })])).toContain(
        'invalid_pack',
      )
      const other = await createUser(c)
      await mkVendor(c, { owner: other })
      expect(await refused(AAL2(other), [item, 99, '{}'])).toBeTruthy()
      // said again with nothing: emptied
      await callJson(c, me, SET, [item, null, '{}'])
      expect(await callJson(c, me, READ, [item])).toEqual({ item: null, sizes: {} })
    })
  })
})
