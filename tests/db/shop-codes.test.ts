import { afterAll, describe, expect, it } from 'vitest'
import { AAL2, PRIV_DENIED, as, createUser, failure, pool, svc, withTx } from './helpers'

afterAll(async () => {
  await pool.end()
})

describe('a code that brings shops', () => {
  it('is chosen once per person, is nobody else’s, and lists only the shops it brought', () =>
    withTx(async (c) => {
      const [ada, bola, newcomer] = [await createUser(c), await createUser(c), await createUser(c)]
      const choose = (who: string, code: string) =>
        as(c, AAL2(who), async () => failure(c, `select public.choose_shop_code($1)`, [code]))
      await as(c, AAL2(ada), () => c.query(`select public.choose_shop_code($1)`, ["Ada's Kitchen"]))
      expect((await choose(bola, 'adaskitchen'))?.message).toContain('shop_code_taken')
      expect((await choose(bola, '08031234567'))?.message).toContain('shop_code_not_usable')
      expect((await choose(bola, 'Creed Support'))?.message).toContain('shop_code_not_usable')
      // only the server says who came with a code
      await as(c, AAL2(newcomer), async () => {
        const no = await failure(c, `select public.shop_brought_by($1, 'ADASKITCHEN')`, [newcomer])
        expect(no?.code).toBe(PRIV_DENIED)
      })
      await svc(c, async () => {
        await c.query(`select public.shop_brought_by($1, 'ADASKITCHEN')`, [newcomer])
        await c.query(`select public.shop_brought_by($1, 'ADASKITCHEN')`, [ada])
      })
      const mine = async (who: string) =>
        as(c, AAL2(who), async () => (await c.query(`select public.my_shop_code() r`)).rows[0].r)
      expect(await mine(ada)).toMatchObject({ code: 'ADASKITCHEN', shops: [{ name: 'A shop' }] })
      expect((await mine(ada)).shops).toHaveLength(1)
      expect((await mine(bola)).shops).toHaveLength(0)
      expect((await choose(ada, 'NEWNAME'))?.message).toContain('shop_code_in_use')
    }))
})
