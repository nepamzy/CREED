import {
  address,
  expect,
  looksRight,
  one,
  part,
  person,
  shop,
  staff,
  statusOf,
  sure,
  tag,
  test,
} from './kit'

test('a shop with a door asks for part first, Creed sees it, and the customer chooses', async ({
  open,
}) => {
  const item = `Cake ${tag()}`
  const s = await shop({ items: [[item, 20_000]] })
  const offered = 'Pay part before delivery'

  const seller = await open(s.owner, { start: '/vendor/profile' })
  const box = await part(seller, 'premises')
  await box.getByLabel(/I have a physical shop in Kaduna/).check()
  await box.getByLabel('Full address of your shop').fill('12 Kachia Road, Barnawa')
  await box.getByLabel('Shop number').fill('B4')
  await box.getByLabel('Least you need before delivery, in percent').fill('70')
  await looksRight(seller, 'the shop saying where its door is')
  await box.getByRole('button', { name: 'Save' }).click()
  await expect(seller.locator('details#premises')).toContainText('Waiting for Creed')

  const buyer = await person('Aisha Bello')
  await address(buyer)
  const p = await open(buyer, { start: `/products/${s.items[0]!.id}` })
  await p.getByRole('button', { name: 'Add to cart' }).click()
  await expect(
    p.getByRole('link', { name: /cart/i }).filter({ hasText: '1' }).first(),
  ).toBeVisible()
  await p.goto('/checkout')
  await expect(p.locator('button[form=checkout]')).toContainText('₦')
  // not offered before somebody has been there
  await expect(p.getByText(offered)).toHaveCount(0)

  const boss = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/vendors/${s.id}`,
  })
  await expect(boss.locator('main')).toContainText('12 Kachia Road, Barnawa')
  await sure(boss, 'We saw the shop: turn it on', 'Turn it on')
  await expect(boss.locator('main')).toContainText('On since')

  await p.reload()
  await p.getByRole('radio', { name: new RegExp(offered) }).check()
  await looksRight(p, 'checkout with part first')
  const pay = p.locator('button[form=checkout]')
  // 70 in a hundred of the cake (₦14,000) and Paystack's charge
  await expect(pay).toContainText(/Order and pay ₦14,[\d,.]+ now/)
  const shown = /₦([\d,]+(\.\d\d)?)/.exec(await pay.innerText())![1]!.replaceAll(',', '')
  await pay.click()
  await p.waitForURL(/:3002\/checkout\//)
  await expect(p.getByText(`Amount NGN ${Number(shown).toFixed(2)}`)).toBeVisible()
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/(orders|checkout)/)

  const o = await one(`select id from public.orders where customer_id=$1`, [buyer.id])
  await expect.poll(() => statusOf(o.id)).toBe('PAID')
  await p.goto(`/orders/${o.id}`)
  await expect(p.locator('main')).toContainText('You paid ₦14,000 first.')
  await looksRight(p, 'an order paid in part')

  // the owner makes it payment first only: nothing else is offered
  await boss.reload()
  await sure(boss, 'Payment first only', 'Payment first only')
  await expect(boss.locator('main')).toContainText('Not offered')
  await p.goto(`/products/${s.items[0]!.id}`)
  await expect(p.locator('main')).toContainText('70% is paid before delivery')
  await p.getByRole('button', { name: 'Add to cart' }).click()
  await expect(
    p.getByRole('link', { name: /cart/i }).filter({ hasText: '1' }).first(),
  ).toBeVisible()
  await p.goto('/checkout')
  await expect(p.locator('main')).toContainText('Payment before delivery is required')
  await expect(p.getByRole('radio', { name: /Pay on delivery/ })).toHaveCount(0)
  await expect(p.locator('button[form=checkout]')).toContainText(/Order and pay ₦14,[\d,.]+ now/)
  await looksRight(p, 'checkout at a shop that takes payment first only')
})
