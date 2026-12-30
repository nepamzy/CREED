import {
  asPerson,
  address,
  draw,
  expect,
  one,
  order,
  person,
  rider,
  shop,
  signUp,
  statusOf,
  tag,
  test,
  paysFirst,
  q,
} from './kit'

test('a visitor fills a cart, opens an account at the checkout, pays, and the shop has the order', async ({
  open,
}) => {
  const item = `Atamfa ${tag()}`
  const s = await shop({ items: [[item, 62_000]] })
  await paysFirst(s.id)
  await rider()
  const p = await open(null, { start: `/products?q=${encodeURIComponent(item)}` })

  // the area first: every price is then shown with its delivery
  await p.getByRole('button', { name: 'Choose your area' }).first().click()
  await p.getByPlaceholder('Find your area').fill('barn')
  await p.getByRole('button', { name: 'Barnawa', exact: true }).click()
  await expect(p.getByRole('button', { name: /Your area: Barnawa/ }).first()).toBeVisible()

  await p.getByRole('link', { name: item }).first().click()
  await p.waitForURL(/\/products\/[0-9a-f-]{36}/)
  await expect(p.getByRole('heading', { name: item })).toBeVisible()
  await p.getByRole('button', { name: 'Add to cart' }).click()
  await expect(
    p.getByRole('link', { name: /cart/i }).filter({ hasText: '1' }).first(),
  ).toBeVisible()
  await p.goto('/cart')
  await expect(p.locator('main')).toContainText(item)
  await expect(p.locator('main')).toContainText('₦62,000')

  // a new account, and the cart is still there
  await p
    .getByRole('link', { name: /checkout|sign in/i })
    .last()
    .click()
  await p.waitForURL(/\/(login|signup)/)
  if (p.url().includes('/login'))
    await p
      .getByRole('link', { name: /account/i })
      .last()
      .click()
  await p.waitForURL(/\/signup/)
  const email = await signUp(p, 'Zainab Yusuf', 'Open my account')
  await p.waitForURL(/\/checkout/)
  await expect(p.locator('main')).toContainText(item)

  await p.getByLabel('Street, house number or building').fill('14 Sardauna Crescent')
  await p.getByLabel('Landmark (optional)').fill('Behind the filling station')
  await p.getByRole('button', { name: 'Use this address' }).click()
  await expect(p.getByText('14 Sardauna Crescent').first()).toBeVisible()
  // saved as Home, one tap from now on
  await expect(p.getByRole('button', { name: 'Home', exact: true })).toBeVisible()
  await draw(p)

  // the sum on the button is the sum Paystack asks for
  const pay = p.locator('button[form=checkout]')
  await expect(pay).toContainText('₦')
  const shown = /₦([\d,]+(\.\d\d)?)/.exec(await pay.innerText())![1]!.replaceAll(',', '')
  await pay.click()
  await p.waitForURL(/:3002\/checkout\//)
  await expect(p.getByText(`Amount NGN ${Number(shown).toFixed(2)}`)).toBeVisible()
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/(orders|checkout)/)

  const o = await one(
    `select o.id, o.order_number, o.vendor_id, o.commission_kobo from public.orders o join auth.users u on u.id=o.customer_id where u.email=$1`,
    [email],
  )
  await expect.poll(() => statusOf(o.id)).toBe('PAID')
  expect(o.vendor_id).toBe(s.id)
  expect(Number(o.commission_kobo)).toBeGreaterThan(0)

  const seller = await open(s.owner, { start: '/vendor/orders' })
  const card = seller.getByRole('article', { name: `Order ${o.order_number}` })
  await expect(card).toContainText('Zainab')
  await expect(card).toContainText(item)
  await expect(card).toContainText('Barnawa')
})

test('a promo code lowers the bill, and a wrong one says why it does not work', async ({
  open,
}) => {
  const s = await shop({ items: [[`Shadda ${tag()}`, 20_000]] })
  await rider()
  const code = `EID${tag().toUpperCase()}`
  await one(
    `insert into public.promo_codes (code, vendor_id, kind, amount_kobo, min_spend_kobo, is_active) values ($1,$2,'amount',200000,1000000,true) returning code`,
    [code, s.id],
  )
  const buyer = await person('Aisha Bello')
  await address(buyer)
  const p = await open(buyer, { start: `/products/${s.items[0]!.id}` })
  await p.getByRole('button', { name: 'Add to cart' }).click()
  await expect(
    p.getByRole('link', { name: /cart/i }).filter({ hasText: '1' }).first(),
  ).toBeVisible()
  await p.goto('/checkout')
  const pay = p.locator('button[form=checkout]')
  await expect(pay).toContainText('₦')
  const total = async () =>
    Number(/₦([\d,.]+)/.exec(await pay.innerText())![1]!.replaceAll(',', ''))
  const full = await total()
  const box = p.getByLabel('Promo code')
  const use = p.getByRole('button', { name: /^(Use|Apply)(?! my location)/ })
  if (!(await box.isVisible())) await p.getByText('Promo code').first().click()
  await box.fill('NOSUCHCODE')
  await use.click()
  await expect(p.locator('main')).toContainText(/code/i)
  expect(await total()).toBe(full)
  await box.fill(code.toLowerCase())
  await use.click()
  await expect.poll(total).toBeLessThan(full - 1900)
})

test('collecting it yourself: the shop types the code on the customer’s phone and hands it over', async ({
  open,
}) => {
  const s = await shop()
  const buyer = await person('Fatima Sani')
  const o = await order(buyer, s, { how: 'pickup' })
  const [seller, p] = await Promise.all([
    open(s.owner, { start: '/vendor/orders' }),
    open(buyer, { start: `/orders/${o.id}` }),
  ])
  const card = seller.getByRole('article', { name: `Order ${o.number}` })
  await card.getByRole('button', { name: 'Accept' }).click()
  await card.getByRole('button', { name: 'It is packed' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('PICKUP_AWAITING_HANDOVER')

  await p.reload()
  // the shop on a map, and directions to it
  await expect(p.getByRole('region', { name: /^Map showing/ })).toBeAttached()
  await expect(p.getByRole('link', { name: 'Show me the way' })).toBeVisible()
  const code = (await p.getByLabel(/^Pickup code/).innerText()).replace(/\s/g, '')
  await seller.goto('/vendor/handover')
  const hand = seller.locator(`#order-${o.id}`)
  await hand.getByRole('tab', { name: 'Scan a code' }).click()
  await hand.getByLabel('Or type their code').fill(code)
  await hand.getByRole('button', { name: 'Hand it over' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')

  // now they can say how it was, and everybody can read it
  await p.reload()
  await p.getByRole('radio', { name: /^5 out of 5/ }).check()
  await p
    .locator('form')
    .filter({ has: p.getByRole('radio', { name: /^5 out of 5/ }) })
    .getByRole('textbox')
    .first()
    .fill('Beautiful colours, thank you.')
  await p
    .locator('form')
    .filter({ has: p.getByRole('radio', { name: /^5 out of 5/ }) })
    .locator('button[type=submit]')
    .click()
  await expect
    .poll(
      async () =>
        (await one(`select count(*)::int n from public.reviews where vendor_id=$1`, [s.id])).n,
    )
    .toBe(1)
  const visitor = await open(null, { start: `/vendors/${s.slug}` })
  await expect(visitor.locator('main')).toContainText('Beautiful colours, thank you.')
})

test('at the checkout on a computer the bill stays on the screen, however many items', async ({
  open,
}) => {
  const items = [1, 2, 3, 4, 5].map((n): [string, number] => [
    `Yoghurt with a long name, number ${n} ${tag()}`,
    200 * n,
  ])
  const s = await shop({ items })
  const buyer = await person('Ngozi Eze')
  await address(buyer)
  for (const item of s.items)
    await asPerson(buyer.id, `select public.cart_add_item($1, 1, '{}'::uuid[], false) r`, [item.id])
  const p = await open(buyer, { desk: true, start: '/checkout' })
  await p.setViewportSize({ width: 1250, height: 700 })
  const bill = p.getByRole('complementary', { name: 'Your bill' })
  await expect(bill).toBeVisible()
  const box = (await bill.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(1250)
  await p.screenshot({ path: test.info().outputPath('checkout-desk.png') })
})

test('a payment that was not finished leaves the things where they can be had again', async ({
  open,
}) => {
  const s = await shop()
  const buyer = await person('Binta Lawal')
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: '/cart' })
  const waiting = p.getByRole('region', { name: 'Waiting for payment' })
  await expect(waiting.getByRole('link', { name: 'Pay now' })).toBeVisible()
  await waiting.getByRole('button', { name: 'Put back in cart' }).click()
  await p.getByRole('dialog').getByRole('button', { name: 'Put back' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('CANCELLED')
  await expect(waiting).toHaveCount(0)
  await expect(p.locator('main')).toContainText(s.items[0]!.name)
})

test('a shop’s account buys from another shop', async ({ open }) => {
  const [mine, other] = [await shop(), await shop()]
  const owner = mine.owner
  // a shop made by the kit holds only the shop's role; a real one keeps the customer's too
  await q(
    `update public.role_assignments set status='active', revoked_at=null where user_id=$1 and role='customer'`,
    [owner.id],
  )
  const p = await open(owner, { start: `/products/${other.items[0]!.id}` })
  await p.getByRole('button', { name: /^Add to cart/ }).click()
  await p.goto('/cart')
  await expect(p.getByRole('main')).toContainText(other.items[0]!.name)
  await p.goto('/checkout')
  await expect(p).toHaveURL(/\/checkout/)
  await p.goto('/orders')
  await expect(p).toHaveURL(/\/orders/)
})
