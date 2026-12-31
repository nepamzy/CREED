import type { Page } from '@playwright/test'
import jsQR from 'jsqr'
import { PNG } from 'pngjs'
import {
  draw,
  expect,
  looksRight,
  one,
  order,
  part,
  person,
  q,
  rider,
  said,
  shop,
  statusOf,
  sure,
  tag,
  test,
  type Shop,
  takePhoto,
} from './kit'

/** What an owner does on the first day: fill in the shop, put an item on the shelf, pick a rider, hand things over. */

/** A corner in Sabon Tasha, and the middle of town, which is too far away from it. */
const SHOP = { lat: 10.4521, lng: 7.4583 }
const TOWN = { lat: 10.5231, lng: 7.4403 }

/** A photo as a phone takes it. The colour tells two of them apart. */
function photo(name: string, colour: [number, number, number], width = 900, height = 700) {
  const png = new PNG({ width, height })
  for (let i = 0; i < width * height; i++)
    png.data.set([...colour.map((c) => (i % width < 60 ? 255 - c : c)), 255], i * 4)
  return { name: `${name}.png`, mimeType: 'image/png', buffer: PNG.sync.write(png) }
}
/** What a camera reads in this picture of a code. */
function readCode(picture: string) {
  const { data, width, height } = PNG.sync.read(Buffer.from(picture.split(',')[1]!, 'base64'))
  return jsQR(new Uint8ClampedArray(data), width, height)!.data
}
/** Somebody who rides for this shop only. */
async function rides(s: Shop, name: string) {
  const r = await rider(name)
  await q(`update public.rider_profiles set in_pool=false where user_id=$1`, [r.id])
  await q(
    `insert into public.vendor_riders (vendor_id, name, rider_user_id, claimed_at) values ($1,$2,$3,now())`,
    [s.id, name, r.id],
  )
  return r
}

test('a shop fills in its page, and customers see every part of it', async ({ open }) => {
  const s = await shop({ area: 'barnawa' })
  const p = await open(s.owner, { start: '/vendor/profile', at: TOWN })

  const banner = await part(p, 'banner')
  await banner
    .getByLabel('Choose a picture for your shop')
    .setInputFiles(photo('front', [181, 18, 78], 1400, 500))
  await expect(banner.locator('summary')).toContainText('Your own picture')

  const about = await part(p, 'about')
  await about
    .getByLabel('About your shop')
    .fill('Fabrics from Kano and Kaduna, cut while you wait.')
  await about.getByLabel('Phone number for customers and riders').fill('0809 555 1234')
  await about.getByLabel('Minutes you need to get an order ready').fill('25')
  await about.getByRole('button', { name: 'Save' }).click()
  await expect(about.getByText('Saved.')).toBeVisible()

  const place = await part(p, 'place')
  await place.getByLabel('Area', { exact: true }).selectOption({ label: 'Sabon Tasha' })
  await place.getByLabel('Address where orders are collected').fill('Shop 4, beside the big mosque')
  await place.getByRole('button', { name: 'I am there now' }).click()
  await expect(place.getByRole('button', { name: 'Remove the pin' })).toBeVisible()
  await place.getByRole('button', { name: 'Save', exact: true }).click()
  // whoever fills this in at home gets told, instead of sending every rider to the wrong place
  await expect(place.getByRole('alert')).toContainText('The pin is far from the area you chose')
  await p.context().setGeolocation({ latitude: SHOP.lat, longitude: SHOP.lng })
  await place.getByRole('button', { name: 'I am there now' }).click()
  await place.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(place.getByText('Saved, with your pin on the map.')).toBeVisible()

  const delivery = await part(p, 'delivery')
  await delivery.getByLabel('Your delivery fee (₦)').fill('700')
  await delivery.getByLabel('Free delivery on orders from (₦, optional)').fill('20000')
  await delivery.getByLabel('How far do you deliver? (km, optional)').fill('30')
  await delivery.getByRole('button', { name: 'Save' }).click()
  await expect(delivery.getByText('Saved. New orders use it.')).toBeVisible()
  await expect(delivery.locator('summary')).toContainText(
    '₦700 delivery, free from ₦20,000, up to 30 km',
  )

  const ready = await part(p, 'ready')
  await ready.getByRole('switch', { name: 'Mark my orders ready by themselves' }).click()
  await ready.getByRole('button', { name: 'Save' }).click()
  await expect(ready.getByText('On. Orders become ready by themselves.')).toBeVisible()

  expect(
    await one(
      `select round(lat::numeric,4)::text lat, round(lng::numeric,4)::text lng, auto_ready_enabled auto from public.vendors where id=$1`,
      [s.id],
    ),
  ).toEqual({ lat: '10.4521', lng: '7.4583', auto: true })

  // a customer who has never seen this shop
  const v = await open(null, { start: `/vendors/${s.slug}` })
  const page = v.locator('main')
  await expect(page).toContainText('Fabrics from Kano and Kaduna, cut while you wait.')
  await expect(page).toContainText('Free delivery over ₦20,000')
  await expect(page).toContainText('Ready in about 25 minutes')
  await expect(page).toContainText('Shop 4, beside the big mosque')
  await expect(page).toContainText('Sabon Tasha')
  const picture = page.locator(`img[src^="/api/vendors/${s.slug}/banner"]`)
  await expect
    .poll(() => picture.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(300)
  // the number is for people with an order, not for everybody who looks
  await expect(page).not.toContainText('555 1234')

  // opening hours of its own, with a break on Monday
  const hours = await part(p, 'hours')
  await hours.getByRole('button', { name: 'Monday to Saturday, 8 to 6' }).click()
  await hours
    .getByRole('listitem')
    .filter({ hasText: 'Monday' })
    .getByRole('button', { name: 'Add a break' })
    .click()
  await hours.getByRole('button', { name: 'Save the hours' }).click()
  await expect(hours.getByText('Opening hours saved.')).toBeVisible()

  await v.reload()
  await expect(page).toContainText(/Sunday\s*Closed\s*Monday\s*08:00 to 13:00, 14:30 to 18:00/)

  // and away with the picture again
  await p.goto('/vendor/profile#banner')
  const again = p.locator('details#banner')
  await again.getByRole('button', { name: 'Remove it' }).click()
  await expect(again.locator('summary')).toContainText('None yet')
  await v.reload()
  await expect(picture).toHaveCount(0)
})

test('an item with two photos goes on the shelf, sells out, and comes off again', async ({
  open,
}) => {
  const s = await shop({ items: [] })
  const name = `Kaftan ${tag()}`
  const p = await open(s.owner, { start: '/vendor/catalogue/new' })
  await p
    .getByLabel('Choose photos of the item')
    .setInputFiles([photo('one', [29, 122, 58]), photo('two', [110, 11, 51])])
  await expect(p.getByRole('button', { name: 'Remove photo 2' })).toBeVisible()
  await p.getByLabel('Name', { exact: true }).fill(name)
  await p.getByLabel('Price (₦)').fill('10000')
  await expect(p.getByText('You get ₦9,500 for each one sold. Creed keeps 5%.')).toBeVisible()
  await p.getByLabel('About it (optional)').fill('Soft cotton, sewn in Kaduna.')
  await looksRight(p, 'an item before it is on sale')
  await p.getByRole('button', { name: 'Put it on sale' }).click()
  await p.waitForURL(/\/vendor\/catalogue\/[0-9a-f-]{36}\?new=/)
  await expect(p.getByText('It is on sale', { exact: true })).toBeVisible()
  const { id } = await one(`select id from public.products where vendor_id=$1`, [s.id])

  const v = await open(null, { desk: true, start: `/products/${id}` })
  await expect(v.getByRole('heading', { level: 1 })).toContainText(name)
  await expect(v.locator('main')).toContainText('₦10,000')
  await expect(v.locator('main')).toContainText('Soft cotton, sewn in Kaduna.')
  const first = v.getByAltText(`${name}, photo 1 of 2`)
  await expect
    .poll(() => first.evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBeGreaterThan(300)
  await v.getByRole('button', { name: 'Show photo 2' }).click()
  await expect(v.getByAltText(`${name}, photo 2 of 2`)).toBeInViewport()

  // one photo less and nothing left
  await p.getByRole('button', { name: 'Remove photo 2' }).click()
  await p.getByLabel('How many do you have? (optional)').fill('0')
  await p.getByRole('button', { name: 'Save changes' }).click()
  await expect(p.getByText('Saved. Customers see it now.')).toBeVisible()
  await v.reload()
  await expect(v.getByAltText(`${name}, photo 2 of 2`)).toHaveCount(0)
  await expect(v.locator('main')).toContainText(/sold out/i)

  // five more came in; the switch in the list says "sold out" at once, and takes it back
  await p.getByLabel('How many do you have? (optional)').fill('5')
  await p.getByRole('button', { name: 'Save changes' }).click()
  await expect
    .poll(
      async () => (await one(`select stock_quantity n from public.products where id=$1`, [id])).n,
    )
    .toBe(5)
  await p.goto('/vendor/catalogue')
  const on = p.getByRole('switch', { name: `${name} is on sale` })
  const onSale = async () =>
    (await one(`select is_available from public.products where id=$1`, [id])).is_available
  await on.click()
  await expect.poll(onSale).toBe(false)
  await v.reload()
  await expect(v.locator('main')).toContainText(/sold out/i)
  await on.click()
  await expect.poll(onSale).toBe(true)
  await v.reload()
  await expect(v.locator('main')).not.toContainText(/sold out/i)

  // gone for good: nobody finds it any more
  await p.goto(`/vendor/catalogue/${id}`)
  await sure(p, 'Remove this item', 'Remove it')
  await p.waitForURL(/\/vendor\/catalogue(\?|$)/)
  expect((await v.goto(`/products/${id}`))!.status()).toBe(404)
})

test('a shop picks one of its own riders, and hands the parcel over with a code', async ({
  open,
}) => {
  const s = await shop({ items: [[`Lace ${tag()}`, 10_000]] })
  await q(`update public.vendors set delivery_by='shop', delivery_fee_kobo=70000 where id=$1`, [
    s.id,
  ])
  const [chosen, other, buyer] = [
    await rides(s, 'Bala Yaro'),
    await rides(s, 'Sani Audu'),
    await person('Aisha Bello'),
  ]
  const o = await order(buyer, s)
  const [seller, bike, second] = await Promise.all([
    open(s.owner, { start: '/vendor/orders' }),
    open(chosen, { start: '/rider', at: TOWN }),
    open(other, { start: '/rider', at: TOWN }),
  ])
  for (const phone of [bike, second])
    await phone.getByRole('button', { name: 'Start work' }).click()

  const card = seller.getByRole('article', { name: `Order ${o.number}` })
  await card.getByRole('button', { name: 'Accept' }).click()
  await card.getByRole('button', { name: 'It is packed' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('AWAITING_RIDER')
  await seller.reload()
  await card.getByLabel('Who takes it?').selectOption({ label: 'Bala Yaro (working now)' })
  await expect(card.getByText('We have told your rider.')).toBeVisible()

  // only the one who was picked sees it
  const offer = (phone: Page) => phone.getByRole('article', { name: `Delivery ${o.number}` })
  await bike.reload()
  await second.reload()
  await expect(offer(second)).toHaveCount(0)
  await offer(bike).getByRole('button', { name: 'Take it' }).click()
  await expect.poll(() => statusOf(o.id)).toMatch(/RIDER_ASSIGNED|PICKUP_AWAITING_HANDOVER/)

  // the code on the shop's phone: a wrong one opens nothing, the right one works by camera
  await seller.goto(`/vendor/handover?order=${o.id}`)
  const counter = seller.locator(`#order-${o.id}`)
  await expect(counter).toContainText('Bala Yaro')
  await counter.getByRole('tab', { name: 'Scan a code' }).click()
  await counter.getByRole('button', { name: 'Show the code' }).click()
  const code = await counter.getByTestId('pickup-code').innerText()
  const job = bike.locator(`#order-${o.id}`)
  await job.getByRole('button', { name: 'Yes, they can receive it' }).click()
  await takePhoto(counter, /Photograph the packed order/, /^As packed/)
  // the rider's screen shows the shop's photo by itself, and with it the way to collect
  await expect(job.getByTestId('pickup-scan')).toBeVisible({ timeout: 40_000 })
  await job.getByText('Type the code instead').click()
  await job.getByLabel('Code on the shop’s phone').fill('0123456789')
  await job.getByRole('button', { name: 'I have the parcel' }).click()
  await expect(
    job
      .getByText(/code/i)
      .filter({ hasText: /not|wrong|new/i })
      .first(),
  ).toBeVisible()
  expect(await statusOf(o.id)).not.toBe('PICKED_UP_BY_RIDER')
  const camera = await open(chosen, { start: '/rider', at: TOWN, camera: `creed-pickup:${code}` })
  await camera
    .locator(`#order-${o.id}`)
    .getByRole('button', { name: 'Scan the shop’s code' })
    .click()
  await expect.poll(() => statusOf(o.id)).toBe('PICKED_UP_BY_RIDER')
  await expect(seller.locator(`#order-${o.id}`)).toHaveCount(0, { timeout: 20_000 })

  await camera.getByRole('button', { name: 'Start the trip' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('EN_ROUTE')
  await camera.getByRole('button', { name: 'I am there' }).click()
  await takePhoto(camera.locator(`#order-${o.id}`), /Photograph the handover/, /^At handover/)
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await p.getByRole('tab', { name: 'Scan a code' }).click()
  await p.getByRole('button', { name: 'Show my code' }).click()
  const door = await p.getByTestId('delivery-code').innerText()
  const end = await open(chosen, {
    start: '/rider',
    at: TOWN,
    camera: `creed-delivery:${o.id}.${door}`,
  })
  await end.locator(`#order-${o.id}`).getByRole('tab', { name: 'Scan a code' }).click()
  await end
    .locator(`#order-${o.id}`)
    .getByRole('button', { name: 'Scan the customer’s code' })
    .click()
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')

  // the shop gets the item without the 5 %, and all of its own delivery fee; Creed owes this rider nothing
  expect(await one(`select app_private.shop_balance($1)::int n`, [s.id])).toEqual({ n: 1_020_000 })
  expect(await one(`select rider_pay_kobo::int n from public.orders where id=$1`, [o.id])).toEqual({
    n: 0,
  })
  await seller.goto('/vendor/earnings')
  await expect(seller.locator('main')).toContainText('₦10,200')
})

test('two customers collect: one signs on the shop’s phone, one scans the shop’s code', async ({
  open,
}) => {
  const s = await shop()
  const [signs, scans] = [await person('Fatima Sani'), await person('Ngozi Eze')]
  const [a, b] = [
    await order(signs, s, { how: 'pickup' }),
    await order(scans, s, { how: 'pickup' }),
  ]
  const seller = await open(s.owner, { start: '/vendor/orders' })
  for (const o of [a, b]) {
    const card = seller.getByRole('article', { name: `Order ${o.number}` })
    await card.getByRole('button', { name: 'Accept' }).click()
    await card.getByRole('button', { name: 'It is packed' }).click()
    await expect.poll(() => statusOf(o.id)).toBe('PICKUP_AWAITING_HANDOVER')
  }
  await seller.goto('/vendor/handover')
  const hers = await open(signs, { start: `/orders/${a.id}` })
  const code = (await hers.getByLabel(/^Pickup code/).innerText()).replace(/\s/g, '')

  // with two of them waiting, the code says whose parcel it is
  await seller.getByLabel('Find an order by the customer’s code').fill(code)
  await seller.getByRole('button', { name: 'Find' }).click()
  await seller.getByRole('link', { name: a.number }).click()
  await seller.waitForURL(new RegExp(`order=${a.id}`))
  const first = seller.locator(`#order-${a.id}`)
  await first.getByLabel('Code the customer shows you').fill(code)
  await first.getByLabel('Who is collecting?').fill('Fatima Sani')
  await draw(seller, first)
  await first.getByRole('button', { name: 'Hand it over' }).click()
  await expect.poll(() => statusOf(a.id)).toBe('COMPLETED')
  await expect(seller.getByText('The customer has it. The money is yours now.')).toBeVisible()

  const next = seller.locator(`#order-${b.id}`)
  await next.getByRole('tab', { name: 'Scan a code' }).click()
  await next.getByRole('button', { name: 'Show my code' }).click()
  const shown = await next.getByAltText('Code for the customer to scan').getAttribute('src')
  const p = await open(scans, { start: `/orders/${b.id}`, camera: readCode(shown!) })
  await p.getByRole('tab', { name: 'Scan a code' }).click()
  await p.getByRole('button', { name: 'Scan the shop’s code' }).click()
  await expect(p.getByRole('heading', { name: 'Do you have everything?' })).toBeVisible()
  await p.getByRole('checkbox').check()
  await p.getByRole('button', { name: 'Yes, I have my order' }).click()
  await expect.poll(() => statusOf(b.id)).toBe('COMPLETED')
  await expect(said(p)).toContainText('Your pickup is confirmed')
})
