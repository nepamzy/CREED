import { expect, one, shop, staff, test } from './kit'

const featured = async (vendor: string) =>
  Number((await one(`select count(*) n from public.featured_shops where vendor_id=$1`, [vendor])).n)

test('an administrator features a shop and takes it off again', async ({ open }) => {
  const [s, boss] = [await shop(), await staff('platform_admin')]
  const name = (await one(`select name from public.vendors where id=$1`, [s.id])).name as string
  const p = await open(boss, { desk: true, start: '/admin/vendors' })
  await p.getByRole('searchbox').fill(name)
  await p.getByRole('searchbox').press('Enter')
  const row = p.getByRole('row').filter({ hasText: name })
  await row.getByRole('button', { name: 'Feature', exact: true }).click()
  await expect.poll(() => featured(s.id)).toBe(1)
  await row.getByRole('button', { name: 'Stop featuring' }).click()
  await expect.poll(() => featured(s.id)).toBe(0)
})
