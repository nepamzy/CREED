import { expect, one, order, person, shop, staff, test } from './kit'

const held = async (id: string) =>
  Number((await one(`select count(*) n from app_private.order_holds where order_id=$1`, [id])).n)

test('an administrator finds an order by its shop and holds the payment for it', async ({
  open,
}) => {
  const [s, buyer, boss] = [await shop(), await person('Ada Obi'), await staff('platform_admin')]
  const o = await order(buyer, s)
  const name = (await one(`select name from public.vendors where id=$1`, [s.id])).name as string
  const p = await open(boss, { desk: true, start: '/admin/orders' })
  await p.getByRole('searchbox').fill(name)
  await p.getByRole('searchbox').press('Enter')
  await p.getByRole('row').filter({ hasText: name }).getByRole('link').first().click()
  await p.getByRole('textbox', { name: 'Why' }).fill('The customer called about this one')
  await p.getByRole('button', { name: 'Hold payment' }).click()
  await expect.poll(() => held(o.id)).toBe(1)
  await p.getByRole('button', { name: 'Let it be paid' }).click()
  await expect.poll(() => held(o.id)).toBe(0)
})
