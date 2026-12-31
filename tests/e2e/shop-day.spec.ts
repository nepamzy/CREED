import type { Page } from '@playwright/test'
import {
  address,
  asPerson,
  expect,
  one,
  person,
  q,
  shop,
  staff,
  tag,
  test,
  type Person,
  type Shop,
  paysFirst,
} from './kit'

const intoCart = (who: Person, s: Shop) =>
  asPerson(who.id, `select public.cart_add_item($1, 1, '{}'::uuid[], false) r`, [s.items[0]!.id])

/** The sum on the button at the checkout, in naira. */
const total = async (p: Page) => {
  const pay = p.locator('button[form=checkout]')
  await expect(pay).toContainText('₦')
  return Number(/₦([\d,.]+)/.exec(await pay.innerText())![1]!.replaceAll(',', ''))
}

test('a lower price, then a deal: visitors see both, and the shop can end it', async ({ open }) => {
  const s = await shop({ items: [[`Kaftan ${tag()}`, 10_000]] })
  const item = s.items[0]!
  const p = await open(s.owner, { desk: true, start: `/vendor/catalogue/${item.id}` })
  await p.getByLabel('Price (₦)', { exact: true }).fill('9000')
  await p.getByRole('button', { name: 'Save changes' }).click()
  await expect
    .poll(async () =>
      Number(
        (await one(`select price_kobo from public.products where id=$1`, [item.id])).price_kobo,
      ),
    )
    .toBe(900_000)

  // almost the same price is no deal
  await p.getByLabel('Deal price (₦)').fill('8900')
  await p.getByRole('button', { name: 'Start the deal' }).click()
  await expect(p.getByLabel('Deal price (₦)')).toHaveAttribute('aria-invalid', 'true')
  await p.getByLabel('Deal price (₦)').fill('6750')
  await p.getByRole('button', { name: 'Start the deal' }).click()
  await expect(p.getByText(/^Runs until/)).toBeVisible()

  const v = await open(null, { start: `/products?q=${encodeURIComponent(item.name)}` })
  await v.getByRole('link', { name: item.name }).first().click()
  await expect(v).toHaveURL(new RegExp(`/products/${item.id}`))
  await expect(v.locator('main')).toContainText('₦6,750')
  await expect(v.locator('main')).toContainText('25%')

  await p.getByRole('button', { name: 'End the deal now' }).click()
  await expect(p.getByLabel('Deal price (₦)')).toBeVisible()
  await v.reload()
  await expect(v.locator('main')).toContainText('₦9,000')
  await expect(v.locator('main')).not.toContainText('₦6,750')
})

test('a shop makes its own code; it lowers the bill until the shop stops it', async ({ open }) => {
  const s = await shop({ items: [[`Shadda ${tag()}`, 20_000]] })
  const code = `SP${tag()}`.toUpperCase()
  const p = await open(s.owner, { start: '/vendor/promote#codes' })
  await p.getByLabel('The code').fill(code.toLowerCase())
  await p.getByRole('radio', { name: 'Money off' }).check()
  await p.getByLabel('How much off? (₦)').fill('1500')
  await p.getByLabel('Smallest order (₦)').fill('10000')
  await p.getByRole('button', { name: `Start ${code}` }).click()
  const row = p.locator('li').filter({ hasText: code })
  await expect(row).toContainText('Working')
  await expect(row).toContainText('₦1,500 off on orders from ₦10,000')

  const buyer = await person('Aisha Bello')
  await address(buyer)
  await intoCart(buyer, s)
  const c = await open(buyer, { start: '/checkout' })
  const full = await total(c)
  const type = async () => {
    const box = c.getByLabel('Promo code')
    if (!(await box.isVisible())) await c.getByText('Promo code').first().click()
    await box.fill(code)
    await c.getByRole('button', { name: /^(Use|Apply)(?! my location)/ }).click()
  }
  await type()
  await expect.poll(() => total(c)).toBeLessThan(full - 1400)

  await row.getByRole('button', { name: 'Stop' }).click()
  await expect(row).toContainText('Off')
  await c.reload()
  await expect.poll(() => total(c)).toBe(full)
  await type()
  await expect(
    c
      .getByText(/code/i)
      .filter({ hasText: /not|ended|stopped|work/i })
      .first(),
  ).toBeVisible()
  expect(await total(c)).toBe(full)
})

test('a shop that takes a break does not hold up the rest of the cart', async ({ open }) => {
  const [here, away, buyer] = [await shop(), await shop(), await person('Aisha Bello')]
  await address(buyer)
  await intoCart(buyer, here)
  await intoCart(buyer, away)
  const seller = await open(away.owner, { start: '/vendor' })
  const taking = seller.getByRole('switch', { name: 'Taking orders' })
  await taking.click()
  await expect(taking).toHaveAttribute('aria-checked', 'false')
  await expect
    .poll(
      async () =>
        (await one(`select temporarily_closed t from public.vendors where id=$1`, [away.id])).t,
    )
    .toBe(true)

  const p = await open(buyer, { start: '/checkout' })
  await expect(
    p
      .getByRole('alert')
      .filter({ hasText: /closed|orders|break/i })
      .first(),
  ).toBeVisible()
  await p.getByRole('button', { name: 'Order the rest, keep this for later' }).click()
  await expect(p.locator('main')).toContainText(`${away.name} stays in your cart`)
  await expect(p.locator('main')).toContainText('Nothing to pay now.')
  await p.locator('button[form=checkout]').click()
  await p.waitForURL(/\/(checkout\/placed|orders)\//)
  const got = await q(`select vendor_id from public.orders where customer_id=$1`, [buyer.id])
  expect(got).toEqual([{ vendor_id: here.id }])
  await p.goto('/cart')
  await expect(p.locator('main')).toContainText(away.items[0]!.name)
  await expect(p.locator('main')).not.toContainText(here.items[0]!.name)
})

test('a rider for one shop: a code, the team, Creed’s deliveries too, and goodbye', async ({
  open,
}) => {
  const s = await shop()
  await q(`update public.vendors set delivery_by='shop', delivery_fee_kobo=50000 where id=$1`, [
    s.id,
  ])
  const seller = await open(s.owner, { start: '/vendor/riders' })
  await seller.getByRole('button', { name: 'Make a code for a rider' }).click()
  const code = await seller.locator('[aria-label^="Rider code"]').innerText()
  const bike = await person('Bala Yaro')
  const p = await open(bike, { start: '/rider-apply' })
  const join = p.getByRole('button', { name: 'Join this shop' })
  await p.locator('input[name=shopCode]').fill(code === '000000' ? '111111' : '000000')
  await join.click()
  await expect(
    p
      .getByText(/code/i)
      .filter({ hasText: /not|wrong|expired|again/i })
      .first(),
  ).toBeVisible()
  await p.locator('input[name=shopCode]').fill(code)
  await join.click()
  await expect(p.getByText(`You ride for ${s.name}.`)).toBeVisible()

  await seller.reload()
  await expect(seller.locator('#team')).toContainText('Bala Yaro')
  const pool = async () =>
    (await one(`select in_pool from public.rider_profiles where user_id=$1`, [bike.id])).in_pool
  expect(await pool()).toBe(false)

  // Creed may give the same rider the other deliveries as well
  const boss = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/riders/${bike.id}`,
  })
  const row = boss.locator('#pool')
  await row.locator('summary').click()
  await expect(row).toContainText(`Only ${s.name}`)
  await row.getByRole('button', { name: 'Give them Creed deliveries too' }).click()
  await expect.poll(pool).toBe(true)
  await expect(row).toContainText(`Creed and ${s.name}`)
  await row.getByRole('button', { name: 'Only for the shop from now on' }).click()
  await expect.poll(pool).toBe(false)

  await seller.getByRole('button', { name: 'Remove' }).click()
  await seller.locator('dialog[open]').getByRole('button', { name: 'Remove them' }).click()
  await expect(seller.locator('#team')).toContainText('No riders yet')
  await p.goto('/rider')
  await expect(p.getByRole('button', { name: 'Start work' })).toHaveCount(0)
  await expect(p.locator('main')).not.toContainText(`You ride for ${s.name}`)
})

test('a place at the top is paid for and starts by itself', async ({ open }) => {
  await q(`update public.platform_settings set value='true' where key='boost_enabled'`)
  const s = await shop({ items: [[`Damask ${tag()}`, 12_000]] })
  const item = s.items[0]!
  const p = await open(s.owner, { desk: true, start: '/vendor/promote' })
  await p.getByLabel('Which item?').selectOption({ label: item.name })
  await p.getByRole('radio', { name: /With card or bank transfer/ }).check()
  await p.getByRole('button', { name: /^Put it at the top for/ }).click()
  await p.waitForURL(/:3002\/checkout\//)
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/vendor/)
  await expect
    .poll(
      async () =>
        (await one(`select status from public.boosts where product_id=$1`, [item.id]))?.status,
    )
    .toBe('active')
  await expect(p.locator('main')).toContainText(item.name)
  await expect(p.locator('main')).toContainText(/at the top/i)
  const v = await open(null, { start: `/products?q=${encodeURIComponent(item.name)}` })
  await expect(v.getByRole('article').filter({ hasText: item.name }).first()).toContainText(
    'Sponsored',
  )
})

test('when Paystack turns Creed’s key away, the buyer can try again and the owner hears of it', async ({
  open,
}) => {
  const s = await shop({ items: [['Generator', 90_000]] })
  await paysFirst(s.id)
  const buyer = await person('Stranded Bello')
  await address(buyer)
  await intoCart(buyer, s)
  const p = await open(buyer, { start: '/checkout' })
  await p.locator('button[form=checkout]').click()
  // the order is safe, and the button to pay is there
  await p.waitForURL(/\/checkout\/placed\//)
  await p.getByRole('button', { name: /^Pay ₦/ }).click()
  await expect(p.locator('main')).toContainText('We could not reach the payment company')
  const boss = await open(await staff('platform_admin'), { desk: true, start: '/admin/security' })
  const line = boss.locator('main li').filter({ hasText: "Paystack turns Creed's key away" })
  await expect(line.first()).toContainText('take a payment, and Paystack answered: "Invalid key"')
})
