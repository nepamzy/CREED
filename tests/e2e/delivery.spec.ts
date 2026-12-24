import { draw, expect, one, order, person, rider, shop, statusOf, test, toTheDoor } from './kit'

const KADUNA = { lat: 10.5231, lng: 7.4403 }

test('from the counter to the door: three phones, pay at the door, two signatures', async ({
  open,
}) => {
  const s = await shop({ items: [['Wall clock', 9_000]] })
  const [buyer, carrier] = [await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s, { door: true })
  const [seller, bike, p] = await Promise.all([
    open(s.owner, { start: '/vendor/orders' }),
    open(carrier, { start: '/rider', at: KADUNA }),
    open(buyer, { start: `/orders/${o.id}` }),
  ])

  // the shop says yes and packs it
  const card = seller.getByRole('article', { name: `Order ${o.number}` })
  await expect(card).toContainText('at the door')
  await card.getByRole('button', { name: 'Accept' }).click()
  await card.getByRole('button', { name: 'It is packed' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('AWAITING_RIDER')

  // the rider starts work, sees what it pays, and takes it
  await bike.getByRole('button', { name: 'Start work' }).click()
  const offer = bike.getByRole('article', { name: `Delivery ${o.number}` })
  await expect(offer).toContainText('₦')
  await offer.getByRole('button', { name: 'Take it' }).click()
  await expect.poll(() => statusOf(o.id)).toMatch(/RIDER_ASSIGNED|PICKUP_AWAITING_HANDOVER/)

  // the rider signs for the parcel on the shop's phone
  await seller.goto('/vendor/handover')
  const counter = seller.locator(`#order-${o.id}`)
  await expect(counter).toContainText('is on the way to you')
  await draw(seller, counter)
  await counter.getByRole('button', { name: 'Hand it over' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('PICKED_UP_BY_RIDER')

  const job = bike.locator(`#order-${o.id}`)
  await job.getByRole('button', { name: 'Start the trip' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('EN_ROUTE')
  // the customer knows who to expect, but not the whole name
  await p.reload()
  const who = p.locator('#tracking')
  await expect(who).toContainText('Musa on a motorcycle')
  await expect(who).toContainText('KAD 12 AB')
  await expect(who).not.toContainText('Danjuma')
  await job.getByRole('button', { name: 'I am there' }).click()

  // nothing changes hands before it is paid
  await expect(job.locator('canvas:visible')).toHaveCount(0)
  await p.reload()
  await p.getByRole('button', { name: /^Pay/ }).first().click()
  await p.waitForURL(/:3002\//)
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/orders/)

  // the customer signs, then the rider
  await expect(job.locator('canvas:visible').first()).toBeVisible({ timeout: 30_000 })
  await expect(job.getByRole('tab', { name: 'Sign' })).toBeInViewport() // it came by itself, nothing to look for
  const taker = job.getByLabel('Who takes it?')
  if (!(await taker.inputValue())) await taker.fill('Hauwa Musa')
  await draw(bike, job)
  await draw(bike, job)
  await job.getByRole('button', { name: 'Handed over' }).first().click()
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')

  // everybody sees their part of it: the paid bill, the rider's pay, the shop's money
  await p.goto(`/orders/${o.id}`)
  await expect(p.locator('main')).toContainText(/delivered/i)
  const [{ rider_pay_kobo: pay }, due] = [
    await one(`select rider_pay_kobo from public.orders where id=$1`, [o.id]),
    await one(`select app_private.shop_balance($1) n`, [s.id]),
  ]
  const naira = (kobo: number) => `₦${Math.floor(Number(kobo) / 100).toLocaleString('en-NG')}`
  await bike.goto('/rider/payments')
  await expect(bike.locator('main')).toContainText(naira(pay))
  await seller.goto('/vendor/earnings')
  await expect(seller.locator('main')).toContainText(naira(due.n))
})

test('on the map: the customer sees the rider, and shows the rider where they stand', async ({
  open,
}) => {
  const [s, buyer, carrier] = [await shop(), await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s)
  await toTheDoor(o, s, carrier)
  const bike = await open(carrier, { start: '/rider', at: KADUNA })
  await expect(bike.getByText('You are on the map')).toBeVisible()
  await bike.reload() // opened again a moment later, the phone is still on the map
  await expect(bike.getByText('You are on the map')).toBeVisible()

  const p = await open(buyer, { start: `/orders/${o.id}`, at: { lat: 10.5261, lng: 7.4413 } })
  const map = p.getByRole('region', { name: /^Live map/ })
  await expect(map.locator('[title="Your rider"]')).toBeVisible()
  const place = () =>
    one(`select lat, lng from public.customer_location_current where order_id=$1`, [o.id])
  await p.getByRole('button', { name: 'Show my rider where I am' }).click()
  const shared = p.getByText('Your rider can see where you are.')
  await expect(shared).toBeVisible()
  expect(await place()).toEqual({ lat: 10.5261, lng: 7.4413 })

  // the phone loses its position for a moment: the rider still has the place, and the screen says so
  await p.context().setGeolocation(null)
  await p.waitForTimeout(500)
  await expect(shared).toBeVisible()
  await p.getByRole('button', { name: 'Stop sharing' }).click()
  await expect.poll(place).toBeUndefined()
})

test('while Paystack opens, the order page does not read itself again', async ({ open }) => {
  const s = await shop({ items: [['Wall clock', 9_000]] })
  const [buyer, carrier] = [await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s, { door: true })
  await toTheDoor(o, s, carrier)
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await p.clock.install()
  await p.reload()
  // Paystack needs a moment to answer. In that moment the five seconds are over after which the page would look for news
  await p.route(`**/orders/${o.id}`, async (r) => {
    if (r.request().method() === 'POST') await p.clock.fastForward(6_000)
    await r.continue()
  })
  await p.getByRole('button', { name: /^Pay/ }).first().click()
  await p.waitForURL(/:3002\//) // and `open` looks for errors in the browser at the end
})

test('a rider who cannot go gives the delivery back, and the next one takes it', async ({
  open,
}) => {
  const s = await shop()
  const o = await order(await person('Ada Obi'), s)
  const [first, second] = [await rider('Bala Yaro'), await rider('Sani Audu')]
  await one(`update public.orders set status='AWAITING_RIDER' where id=$1 returning id`, [o.id])
  const [a, b] = await Promise.all([
    open(first, { start: '/rider', at: KADUNA }),
    open(second, { start: '/rider', at: KADUNA }),
  ])
  for (const p of [a, b]) await p.getByRole('button', { name: 'Start work' }).click()
  await a
    .getByRole('article', { name: `Delivery ${o.number}` })
    .getByRole('button', { name: 'Take it' })
    .click()
  const job = a.locator(`#order-${o.id}`)
  await expect(job).toBeVisible()
  await job.getByText('Something is wrong').click()
  const back = job.locator('form').filter({ hasText: 'Give the delivery back' })
  await back.getByRole('radio').first().check()
  await back.getByRole('button', { name: 'Give the delivery back' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('AWAITING_RIDER')
  await b.reload()
  await b
    .getByRole('article', { name: `Delivery ${o.number}` })
    .getByRole('button', { name: 'Take it' })
    .click()
  await expect(b.locator(`#order-${o.id}`)).toBeVisible()
})

test('a shop that has run out says no: the customer is told and the money goes back', async ({
  open,
}) => {
  const s = await shop()
  const buyer = await person('Ngozi Eze')
  const o = await order(buyer, s)
  const seller = await open(s.owner, { start: '/vendor/orders', desk: true })
  const card = seller.getByRole('article', { name: `Order ${o.number}` })
  await card
    .getByRole('button', { name: /cannot|decline|no/i })
    .first()
    .click()
  const why = seller.locator('dialog[open]')
  await why.getByRole('radio').first().check()
  await why.locator('button[type=submit], button').last().click()
  await expect.poll(() => statusOf(o.id)).toMatch(/REFUND_PENDING|REFUNDED|CANCELLED/)
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await expect(p.locator('main')).toContainText(/money|refund/i)
  await expect
    .poll(
      async () =>
        (await one(`select count(*)::int n from public.refunds where order_id=$1`, [o.id])).n,
    )
    .toBe(1)
})
