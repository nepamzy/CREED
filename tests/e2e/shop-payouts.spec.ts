import { asPerson, expect, one, order, person, photos, q, shop, staff, sure, test } from './kit'

const held = async (vendor: string) =>
  Number(
    (
      await one(
        `select count(*) n from app_private.money_holds where vendor_id=$1 and lifted_at is null`,
        [vendor],
      )
    ).n,
  )

test('an order is found by its number and the shop is not paid until it is sorted out', async ({
  open,
}) => {
  const [s, buyer, boss] = [
    await shop(),
    await person('Halima Sule'),
    await staff('platform_admin'),
  ]
  const o = await order(buyer, s)
  await photos(o.id, 'handover')
  await q(`update public.orders set status='DELIVERED' where id=$1`, [o.id])
  await q(`update public.orders set status='COMPLETED' where id=$1`, [o.id])
  await asPerson(buyer.id, `select public.open_support_case($1, 'wrong_item', $2, null) r`, [
    o.id,
    'It came broken in two places.',
  ])
  const p = await open(boss, { desk: true, start: '/admin/orders' })
  await p.getByRole('searchbox').fill(o.number)
  await p.getByRole('searchbox').press('Enter')
  await p.getByRole('link', { name: o.number }).click()
  await sure(p, 'Turn off payouts for this shop', 'Turn them off')
  await expect.poll(() => held(s.id)).toBe(1)
  await expect(p.locator('main')).toContainText('Nothing is paid to this shop')
  await sure(p, 'Turn payouts back on', 'Turn them on')
  await expect.poll(() => held(s.id)).toBe(0)
})
