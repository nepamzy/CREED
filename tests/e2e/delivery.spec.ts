import {
  asPerson,
  draw,
  expect,
  looksRight,
  one,
  order,
  person,
  q,
  rider,
  shop,
  statusOf,
  takePhoto,
  test,
  toTheDoor,
} from './kit'

const KADUNA = { lat: 10.5231, lng: 7.4403 }

test('from the counter to the door: three phones, a call, two photos, one payment, two signatures', async ({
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
  await takePhoto(card, /Photograph the packed order/, /^As packed/)
  await card.getByRole('button', { name: 'It is packed' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('AWAITING_RIDER')

  // the rider starts work, sees what it pays, and takes it
  await bike.getByRole('button', { name: 'Start work' }).click()
  const offer = bike.getByRole('article', { name: `Delivery ${o.number}` })
  await expect(offer).toContainText('₦')
  await offer.getByRole('button', { name: 'Take it' }).click()
  await expect.poll(() => statusOf(o.id)).toMatch(/RIDER_ASSIGNED|PICKUP_AWAITING_HANDOVER/)

  // and calls the customer before anything else
  const job = bike.locator(`#order-${o.id}`)
  await expect(job).toContainText('is expecting it at')
  await expect(job.getByTestId('pickup-scan')).toHaveCount(0)
  await job.getByRole('button', { name: 'Yes, they can receive it' }).click()
  await expect(job.getByTestId('pickup-scan')).toBeVisible()
  await expect(job.getByRole('img', { name: /^As packed/ })).toBeVisible()

  // the rider signs for the parcel on the shop's phone
  await seller.goto('/vendor/handover')
  const counter = seller.locator(`#order-${o.id}`)
  await expect(counter).toContainText('is on the way to you')
  await draw(seller, counter)
  await counter.getByRole('button', { name: 'Hand it over' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('PICKED_UP_BY_RIDER')

  await job.getByRole('button', { name: 'Start the trip' }).click({ timeout: 30_000 })
  await expect.poll(() => statusOf(o.id)).toBe('EN_ROUTE')
  // the customer knows who to expect, but not the whole name
  await p.reload()
  const who = p.locator('#tracking')
  await expect(who).toContainText('Musa on a motorcycle')
  await expect(who).toContainText('KAD 12 AB')
  await expect(who).not.toContainText('Danjuma')
  await job.getByRole('button', { name: 'I am there' }).click()

  // the parcel is photographed, and nothing changes hands before it is paid
  await takePhoto(job, /Photograph the handover/, /^At handover/)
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
  // ordered with "Use my location": only then may their moving place be offered to the rider
  await q(`update public.order_destinations set follow = true where order_id = $1`, [o.id])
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

test('the road on the map: times on foot, by bike and by car, and a line that gets shorter as the rider comes closer', async ({
  open,
}) => {
  const [s, buyer, carrier] = [await shop(), await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s)
  await toTheDoor(o, s, carrier, { arrived: false })
  await q(
    `update public.order_destinations set lat=10.52, lng=7.44, kind='pin' where order_id=$1`,
    [o.id],
  )
  const moveTo = async (lat: number, lng: number) => {
    await q(
      `update public.rider_location_current set received_at = now() - interval '1 minute' where rider_id=$1`,
      [carrier.id],
    )
    await asPerson(carrier.id, `select public.rider_post_location($1,$2,10,now())`, [lat, lng])
  }
  await moveTo(10.48, 7.42)

  const p = await open(buyer, { start: `/orders/${o.id}` })
  const map = p.getByRole('region', { name: /^Live map/ })
  const line = map.locator('path.creed-way-way.creed-way-core')
  await expect(line).toBeVisible()
  await expect(map.locator('path.creed-way-other.creed-way-core')).toBeVisible()
  await expect(p.getByText('6.4 km to go')).toBeVisible()
  for (const how of ['On foot', 'By bike', 'By car'])
    await expect(p.getByRole('listitem').filter({ hasText: how })).toContainText(/\d+ (min|h)/)
  await expect(p.getByText(/^Another way, the white line/)).toBeVisible()
  await looksRight(p, 'the road to the customer')

  const long = () => line.evaluate((e) => (e as SVGPathElement).getTotalLength())
  const before = await long()
  // nobody touches the page: the rider drives on, past the corner where the other way would have turned off
  await moveTo(10.51, 7.42)
  await expect(p.getByText('6.4 km to go')).toBeHidden({ timeout: 25_000 })
  await expect(map.locator('path.creed-way-other')).toHaveCount(0)
  expect(await long()).toBeLessThan(before * 0.7)
  const asked = `select asks from app_private.trip_ways where order_id=$1`
  expect(await one(asked, [o.id])).toEqual({ asks: 1 })

  // the rider sees the same road
  const bike = await open(carrier, { start: '/rider' })
  await expect(bike.locator('path.creed-way-way.creed-way-core')).toBeVisible()
  await expect(bike.getByText(/ to go, about /)).toBeVisible()
  await looksRight(bike, 'the road for the rider')
})

test('a shop’s own rider: nothing on the way, everything in one payment at the door', async ({
  open,
}) => {
  const s = await shop({ items: [['Wall clock', 9_000]] })
  await q(`update public.vendors set delivery_by='shop', delivery_fee_kobo=70000 where id=$1`, [
    s.id,
  ])
  const [buyer, carrier] = [await person('Hauwa Musa'), await rider()]
  await q(
    `insert into public.vendor_riders (vendor_id, name, phone, email, rider_user_id, claimed_at)
     values ($1,'Musa Danjuma','08031234567',$2,$3, now())`,
    [s.id, carrier.email, carrier.id],
  )
  // nothing is paid when the order is placed
  const o = await order(buyer, s, { door: true })
  // the rider has called, has the parcel and has not set off
  await toTheDoor(o, s, carrier, { collected: true })

  const [bike, p] = await Promise.all([
    open(carrier, { start: '/rider', at: KADUNA }),
    open(buyer, { start: `/orders/${o.id}` }),
  ])
  const job = bike.locator(`#order-${o.id}`)
  await expect(p.locator('#pay')).toHaveCount(0)
  await job.getByRole('button', { name: 'Start the trip' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('EN_ROUTE')
  await job.getByRole('button', { name: 'I am there' }).click()
  await takePhoto(job, /Photograph the handover/, /^At handover/)
  await expect(job).toContainText('The customer pays ₦9,700')
  await expect(job.locator('canvas:visible')).toHaveCount(0)
  await p.reload()
  await expect(p.locator('#pay')).toContainText('₦9,700')
  await p.getByRole('button', { name: /^Pay/ }).first().click()
  await p.waitForURL(/:3002\//)
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/orders/)
  await expect(job.locator('canvas:visible').first()).toBeVisible({ timeout: 30_000 })
})

test('a shop that brings it itself calls first, and is paid at the door', async ({ open }) => {
  const s = await shop({ items: [['Wall clock', 9_000]] })
  await q(`update public.vendors set delivery_by='shop', delivery_fee_kobo=70000 where id=$1`, [
    s.id,
  ])
  const buyer = await person('Hauwa Musa')
  const o = await order(buyer, s, { door: true })
  const [seller, p] = await Promise.all([
    open(s.owner, { start: '/vendor/orders' }),
    open(buyer, { start: `/orders/${o.id}` }),
  ])
  const card = seller.getByRole('article', { name: `Order ${o.number}` })
  // the price and the place are there before the shop says yes, the number is not
  await expect(card).toContainText('Delivery price ₦700')
  await expect(card).toContainText('14 Sardauna Crescent')
  await expect(card.getByRole('link', { name: /^Call / })).toHaveCount(0)
  await card.getByRole('button', { name: 'Accept' }).click()
  await card.getByRole('button', { name: 'It is packed' }).click()
  await card.getByRole('button', { name: /deliver/i }).click()
  await expect.poll(() => statusOf(o.id)).toBe('PICKUP_AWAITING_HANDOVER')

  await seller.goto('/vendor/handover')
  const job = seller.locator(`#order-${o.id}`)
  // the place and the number to call come first; the way there comes after a yes
  await expect(job).toContainText('Hauwa Musa is expecting it here')
  await expect(job.getByRole('link', { name: /^Call Hauwa/ })).toBeVisible()
  await expect(job.getByRole('region', { name: /way to the customer/ })).toHaveCount(0)
  await job.getByRole('button', { name: 'Yes, they can receive it' }).click()
  await expect(job).toContainText('Take it to Hauwa')
  await expect(job.getByRole('region', { name: /way to the customer/ })).toBeAttached()
  await expect(job).toContainText('to go, about')
  await expect(job.getByRole('link', { name: 'Show me the way' })).toBeVisible()
  await takePhoto(job, /Photograph the packed order/, /^As packed/)
  await takePhoto(job, /Photograph the handover/, /^At handover/)
  // and the customer has the shop on their own map
  await p.goto(`/orders/${o.id}`)
  await expect(p.locator('#tracking')).toContainText('The shop is bringing it')
  await expect(p.getByRole('img', { name: /^At handover/ })).toBeVisible()
  // but never the shop’s number
  await expect(p.locator('#tracking').getByRole('link', { name: /^Call / })).toHaveCount(0)
  await p.reload()
  await p.getByRole('button', { name: /^Pay/ }).first().click()
  await p.waitForURL(/:3002\//)
  await p.getByRole('button', { name: 'Simulate successful payment' }).click()
  await p.waitForURL(/:3000\/orders/)
  await expect(job).toContainText('We have the customer’s ₦9,700', { timeout: 30_000 })
})

test('the customer cannot receive it: the rider says so, and the order stops at the shop', async ({
  open,
}) => {
  const s = await shop({ items: [['Wall clock', 9_000]] })
  const [buyer, carrier] = [await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s, { door: true })
  await q(`update public.orders set status='AWAITING_RIDER' where id=$1`, [o.id])
  await asPerson(carrier.id, `select public.rider_go_active() r`)
  await asPerson(carrier.id, `select public.rider_accept_order($1) r`, [o.id])
  const bike = await open(carrier, { start: '/rider', at: KADUNA })
  const job = bike.locator(`#order-${o.id}`)
  await job.getByText('They cannot, or nobody picks').click()
  await job.getByRole('button', { name: 'Cancel this delivery' }).click()
  await expect(job).toHaveCount(0)
  await expect.poll(() => statusOf(o.id)).toBe('CANCELLED')
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await expect(p.getByTestId('declined')).toContainText('you could not receive it')
})
