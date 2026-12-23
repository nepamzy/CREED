import { createHmac } from 'node:crypto'
import type { Page } from '@playwright/test'
import {
  address,
  asPerson,
  expect,
  mailed,
  one,
  order,
  person,
  q,
  rider,
  said,
  shop,
  staff,
  statusOf,
  tag,
  test,
  type Person,
} from './kit'

/** Press, say why in the window that opens, and press the button there. */
async function sure(p: Page, open: string, yes: string, why?: string) {
  await p.getByRole('button', { name: open, exact: true }).first().click()
  const box = p.locator('dialog[open]')
  if (why) await box.getByRole('textbox').fill(why)
  await box.getByRole('button', { name: yes, exact: true }).click()
  await expect(box).toHaveCount(0)
}
/** The actions on a staff page wait behind a line that says what they are for. */
const unfold = (p: Page, title: string) =>
  p.locator('summary').filter({ hasText: title }).first().click()
const riding = async (status: string) => {
  const [s, buyer, bike] = [await shop(), await person('Aisha Bello'), await rider('Sani Audu')]
  await address(buyer)
  await q(`insert into public.rider_shifts (rider_id) values ($1)`, [bike.id])
  const o = await order(buyer, s)
  await q(`update public.orders set status='AWAITING_RIDER' where id=$1`, [o.id])
  await asPerson(bike.id, `select public.rider_accept_order($1) r`, [o.id])
  if (status !== 'RIDER_ASSIGNED') {
    await q(`update public.orders set status=$2 where id=$1`, [o.id, status])
    await q(`update public.delivery_assignments set status='en_route' where order_id=$1`, [o.id])
  }
  return { o, bike, buyer, s }
}

test('a delivery is taken from a rider and offered again', async ({ open }) => {
  const { o, bike } = await riding('RIDER_ASSIGNED')
  const p = await open(await staff('support_agent'), { desk: true, start: `/admin/orders/${o.id}` })
  await unfold(p, 'Give it to another rider')
  await sure(p, 'Take it from this rider', 'Take it back', 'The bike broke down on the way')
  await expect.poll(() => statusOf(o.id)).toBe('AWAITING_RIDER')
  const his = await open(bike, { start: '/rider' })
  await expect(his.locator(`#order-${o.id}`)).toHaveCount(0)
})

test('a trip that went wrong is ended and becomes a report', async ({ open }) => {
  const { o, buyer } = await riding('EN_ROUTE')
  const p = await open(await staff('support_agent'), { desk: true, start: `/admin/orders/${o.id}` })
  const form = p.locator('form').filter({ hasText: 'End this trip' })
  await unfold(p, 'A problem on the road')
  await form.getByRole('textbox').fill('The parcel fell into the water at the bridge.')
  await form.getByRole('button', { name: 'End this trip' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('DISPUTED')
  const hers = await open(buyer, { start: '/cases' })
  await expect(hers.locator('main')).toContainText(/CASE-|delivery/i)
})

test('an order that arrived without a signature is finished by hand', async ({ open }) => {
  const { o } = await riding('DELIVERED')
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/orders/${o.id}`,
  })
  await unfold(p, 'Finish it without a signature')
  await sure(p, 'It has arrived, finish it', 'Finish it', 'The customer confirmed on the phone')
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')
})

test('no to a return, with the reason for the customer', async ({ open }) => {
  const [s, buyer, boss] = [await shop(), await person('Ngozi Eze'), await staff('support_agent')]
  const o = await order(buyer, s)
  await q(`update public.orders set status='DELIVERED' where id=$1`, [o.id])
  const item = (await one(`select id from public.order_items where order_id=$1`, [o.id])).id
  await asPerson(buyer.id, `select public.customer_request_return($1,$2,$3,$4) r`, [
    o.id,
    JSON.stringify([{ order_item_id: item, quantity: 1 }]),
    'I do not like the colour after all.',
    `key-${o.id}`,
  ])
  const p = await open(boss, { desk: true, start: '/admin/returns' })
  const card = p.locator('li').filter({ hasText: o.number }).last()
  await card.getByRole('button', { name: 'No', exact: true }).click()
  await p.locator('dialog[open]').getByRole('textbox').fill('It was opened and worn already.')
  await p.locator('dialog[open]').getByRole('button', { name: 'Say no' }).click()
  await expect
    .poll(
      async () =>
        (await one(`select status from public.return_requests where order_id=$1`, [o.id])).status,
    )
    .toBe('rejected')
  const hers = await open(buyer, { start: '/notifications' })
  await hers.getByRole('button', { name: /You cannot return it/ }).click()
  await expect(hers.getByRole('list', { name: 'What you asked to return' })).toContainText(
    'It was opened and worn already.',
  )
})

test('a rider is stopped, cannot work, and is let back in', async ({ open }) => {
  const [bike, boss] = [await rider('Bala Yaro'), await staff('platform_admin')]
  const p = await open(boss, { desk: true, start: `/admin/riders/${bike.id}` })
  await unfold(p, 'Stop this rider')
  await sure(p, 'Stop this rider', 'Stop them', 'Two customers complained this week')
  const state = async () =>
    (await one(`select status from public.rider_profiles where user_id=$1`, [bike.id])).status
  await expect.poll(state).toBe('suspended')
  const his = await open(bike, { start: '/rider' })
  await expect(his.getByRole('button', { name: 'Start work' })).toHaveCount(0)
  await sure(p, 'Let them ride again', 'Yes, let them ride', 'It is settled')
  await expect.poll(state).toBe('approved')
})

test('a question about data is answered, and an account is erased for good', async ({ open }) => {
  const [asks, leaves] = [await person('Amina Isa'), await person('Yusuf Sule')]
  const mine = await open(asks, { start: '/account/data-requests' })
  await mine.locator('select').selectOption({ label: 'A copy of my personal data' })
  await mine.getByRole('textbox').first().fill('Please send me what you keep about me.')
  await mine.locator('main button[type=submit]').click()
  await expect(mine.locator('main')).toContainText('What you asked for')
  await asPerson(
    leaves.id,
    `select public.submit_data_request('closure','I do not use it any more.') r`,
    [],
  )

  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/data-requests' })
  const card = p
    .locator('li')
    .filter({ hasText: asks.email })
    .filter({ has: p.locator('form') })
  await card.first().locator('summary').filter({ hasText: 'Answer' }).click()
  await card.first().getByLabel('Where is it?').selectOption('completed')
  await card.first().getByLabel('Your answer').fill('We sent it to your email address today.')
  await card.first().getByRole('button', { name: 'Send this answer' }).click()
  await expect(async () => {
    await mine.goto('/account/data-requests')
    await expect(mine.locator('main')).toContainText('We sent it to your email address today.', {
      timeout: 1000,
    })
  }).toPass({ timeout: 20_000 })

  const other = p.locator('li').filter({ hasText: leaves.email }).first()
  const erase = other.getByRole('button', { name: 'Erase the account' })
  await other.locator('summary').filter({ hasText: 'Erase the account' }).click()
  await other.getByLabel('Why?').fill('They asked for it in the app.')
  await other.getByLabel('I understand that this cannot be undone').check()
  await erase.click()
  await expect
    .poll(
      async () =>
        (await q(`select 1 from public.profile_details where user_id=$1`, [leaves.id])).length,
    )
    .toBe(0)
})

test('messages: a failed one is sent again, and the test e-mail arrives', async ({ open }) => {
  const [who, boss] = [await person('Zainab Umar'), await staff('platform_admin')]
  const { id } = await one(
    `insert into public.notifications (user_id, kind, title, body, link, event_key, by_email)
     values ($1,'order','Try me again','A message that got stuck.','/orders',$2, true) returning id`,
    [who.id, `stuck:${who.id}`],
  )
  await q(
    `insert into public.notification_dispatch (notification_id, claimed_at, attempts, email_status, push_status, last_error, done_at)
     values ($1, now() - interval '1 hour', 3, 'failed', 'skipped', 'mailbox full', now())
     on conflict (notification_id) do update set attempts=3, email_status='failed', push_status='skipped', done_at=now()`,
    [id],
  )
  const p = await open(boss, { desk: true, start: '/admin/jobs' })
  const row = p.locator('li').filter({ hasText: 'Try me again' }).filter({ hasText: who.name })
  await row.getByRole('button', { name: 'Try again' }).click()
  await expect(row).toHaveCount(0)
  await expect(async () => {
    expect(await mailed(who.email)).toContain('Try me again')
  }).toPass({ timeout: 20_000 })
  await p.goto('/admin/settings')
  await unfold(p, 'Emails from Creed')
  await p.getByRole('button', { name: 'Send me a test' }).click()
  await expect(async () => {
    expect(await mailed(boss.email)).toMatch(/test/i)
  }).toPass({ timeout: 20_000 })
})

test('an invitation link opens a shop, and a stopped link does not', async ({ open }) => {
  const boss = await staff('platform_admin')
  const p = await open(boss, { desk: true, start: '/admin/invites' })
  await p.getByLabel('Name of the shop, if you know it').fill('Kawo Tailors')
  await p.getByRole('button', { name: 'Make the links' }).click()
  const link = async () =>
    /https?:\/\/[^\s"']+\/join\/[\w-]+/.exec(await p.locator('main').innerHTML())?.[0]
  await expect.poll(link).toBeTruthy()
  const path = new URL((await link())!).pathname
  const v = await open(null, { start: path })
  await expect(v.locator('main')).toContainText(/shop/i)
  await expect(v.locator('main')).toContainText('Kawo Tailors')
  await p.reload()
  await sure(p, 'Stop it', 'Stop it')
  await v.goto(path)
  await expect(v.locator('main')).toContainText(/not|no longer|expired|stopped/i)
})

test('places are pasted as a list, and a customer can choose them', async ({ open }) => {
  const admin = await staff('platform_admin')
  const n = tag()
  const p = await open(admin, { desk: true, start: '/admin/areas' })
  await unfold(p, 'Paste a list')
  const areas = p.locator('#list')
  await areas
    .getByLabel('One area on each line')
    .fill(`Ungwan ${n}, Chikun, 10.4510, 7.4210\nno numbers here\nSabo ${n}, 10.4620, 7.4330`)
  await areas.getByLabel(/Part of Kaduna for lines/).selectOption('Chikun')
  await areas.getByRole('button', { name: 'Add these areas' }).click()
  await expect(said(p)).toContainText('2 new areas. We could not read line 2.')
  await expect(p.getByText(`Sabo ${n}`)).toBeVisible()

  await p.goto('/admin/delivery-points')
  await unfold(p, 'Paste a list')
  const spots = p.locator('#list')
  await spots.getByLabel('Area they are in').selectOption({ label: `Ungwan ${n}` })
  await spots
    .getByLabel('One spot on each line')
    .fill(
      `Main gate, 10.4512, 7.4212\nHostel ${n} (a), (10.4513, 7.4213), ask the porter\nMain gate, 10.4600, 7.4300\nToo far, 10.9000, 7.4000`,
    )
  await spots.getByRole('button', { name: 'Add these spots' }).click()
  await expect(said(p)).toContainText(
    '2 new spots. Line 3 has a name that is on the list twice. Line 4 is more than 8 km',
  )
  await expect(p.getByText(`Hostel ${n} (a)`)).toBeVisible()

  const c = await open(await person('Aisha Bello'), { start: '/account/addresses' })
  await c.getByRole('button', { name: /add/i }).first().click()
  const form = c.locator('dialog[open]')
  await form.getByLabel('Area').selectOption({ label: `Ungwan ${n}` })
  await form.getByLabel('Is it one of these places?').selectOption({ label: `Hostel ${n} (a)` })
  await expect(form.getByText('ask the porter')).toBeVisible()
  await expect(form.getByText('Pin on the map')).toHaveCount(0) // the riders know this place already
  await form.getByRole('button', { name: /save/i }).click()
  await expect(c.getByText(`Hostel ${n} (a), Ungwan ${n}`)).toBeVisible()
})

test('no to a shop and no to a rider: each is told why, and may ask again', async ({ open }) => {
  const [sells, rides] = [await person('Hauwa Sani'), await person('Umar Bello')]
  const name = `Hauwa Fabrics ${tag()}`
  const { fabrics, kawo } = await one(
    `select (select id from public.categories where slug='fabrics') fabrics, (select id from public.areas where slug='kawo') kawo`,
  )
  await asPerson(
    sells.id,
    `select public.submit_vendor_application($1,'+2348031234567',$2,'Ankara and lace, sold by the yard.','Shop 4, Kawo Market',true,'{}'::uuid[],null,$3,'creed') r`,
    [name, fabrics, kawo],
  )
  await asPerson(
    rides.id,
    `select public.submit_rider_application($1,'+2348031112233',null,true,'motorcycle','KAD 77 ZA',$2) r`,
    [`Umar ${tag()}`, kawo],
  )
  const rider = (
    await one(`select full_name from public.rider_applications where applicant_id=$1`, [rides.id])
  ).full_name as string
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: '/admin/applications',
  })
  const no = async (who: string, why: string) => {
    const card = p.getByRole('article').filter({ hasText: who }).first()
    await card.getByRole('button', { name: 'Decline', exact: true }).click()
    const box = p.locator('dialog[open]')
    await box.getByRole('textbox').fill(why)
    await box.getByRole('button', { name: 'Decline', exact: true }).click()
    await expect(box).toHaveCount(0)
  }
  await no(name, 'We could not find the shop at this address.')
  await no(rider, 'The plate belongs to another person.')
  await expect(async () => {
    expect(await mailed(sells.email)).toContain('We could not find the shop at this address.')
    expect(await mailed(rides.email)).toContain('The plate belongs to another person.')
  }).toPass({ timeout: 20_000 })

  const hers = await open(sells, { start: '/apply' })
  await expect(hers.locator('main')).toContainText('Not approved')
  await expect(hers.locator('main')).toContainText('We could not find the shop at this address.')
  await expect(hers.getByLabel('Name of your shop')).toBeVisible()
  const his = await open(rides, { start: '/rider-apply' })
  await expect(his.locator('main')).toContainText('Your last application was not approved.')
  await expect(his.locator('main')).toContainText('The plate belongs to another person.')
})

/** Paid, and then the shop had run out. The amount decides what the make-believe Paystack answers to the refund. */
async function runOut(open: (who: Person, look: object) => Promise<Page>, naira: number) {
  const s = await shop({ items: [[`Cap ${tag()}`, naira]] })
  const buyer = await person('Ngozi Eze')
  const o = await order(buyer, s, { how: 'pickup' })
  const seller = await open(s.owner, { desk: true, start: '/vendor/orders' })
  await seller
    .getByRole('article', { name: `Order ${o.number}` })
    .getByRole('button', { name: /cannot|decline|no/i })
    .first()
    .click()
  const why = seller.locator('dialog[open]')
  await why.getByRole('radio').first().check()
  await why.locator('button[type=submit], button').last().click()
  await expect.poll(() => statusOf(o.id)).toBe('CANCELLED')
  return { ...o, buyer }
}
const lastRefund = async (order: string) =>
  (
    await one(
      `select status from public.refunds where order_id=$1 order by created_at desc limit 1`,
      [order],
    )
  )?.status

test('money that Paystack could not send back is seen, sent again, and off the list', async ({
  open,
}) => {
  const o = await runOut(open, 5_666)
  await expect.poll(() => lastRefund(o.id)).toBe('failed')
  const p = await open(await staff('finance_admin'), { desk: true, start: '/admin/payments' })
  const flag = p.locator('#look li').filter({ hasText: o.number })
  await expect(flag).toContainText('Money did not go back')
  await flag.getByRole('link', { name: o.number }).click()
  await unfold(p, 'Send money back')
  const back = p.locator('form').filter({ hasText: 'Who pays for it?' })
  await back.getByLabel('Why?').fill('The shop had run out')
  await p.getByRole('button', { name: 'Send ₦5,666 back' }).click()
  await expect(said(p)).toContainText('₦5,666 went back to the customer.')
  expect(await lastRefund(o.id)).toBe('succeeded')
  await p.goto('/admin/payments')
  await expect(p.locator('#refunds')).toContainText(o.number)
  await expect(p.locator('#look').getByText(o.number)).toHaveCount(0)
})

test('Paystack asks for an account number: it is on the list until the money has gone', async ({
  open,
  request,
}) => {
  const o = await runOut(open, 5_777)
  const p = await open(await staff('finance_admin'), { desk: true, start: '/admin/payments' })
  const flag = p.locator('#look li').filter({ hasText: o.number })
  await expect(async () => {
    await p.reload()
    await expect(flag).toContainText('Paystack does not know where to send the money', {
      timeout: 1000,
    })
  }).toPass({ timeout: 20_000 })
  // somebody typed the account in Paystack, and Paystack tells us that the money has gone
  const r = await one(
    `select r.id, r.amount_kobo, t.reference from public.refunds r join public.payment_transactions t on t.id=r.transaction_id where r.order_id=$1`,
    [o.id],
  )
  const data = JSON.stringify({
    event: 'refund.processed',
    data: {
      status: 'processed',
      transaction_reference: r.reference,
      refund_reference: r.id,
      amount: String(r.amount_kobo),
      currency: 'NGN',
    },
  })
  const sign = (key: string) => createHmac('sha512', key).update(data).digest('hex')
  const tell = (signature: string) =>
    request.post('/api/webhooks/paystack', {
      data,
      headers: { 'content-type': 'application/json', 'x-paystack-signature': signature },
    })
  expect((await tell(sign('somebody else'))).ok()).toBe(false)
  expect(await lastRefund(o.id)).toBe('processing')
  expect((await tell(sign(process.env.PAYSTACK_SECRET_KEY!))).ok()).toBe(true)
  expect(await lastRefund(o.id)).toBe('succeeded')
  await p.reload()
  await expect(p.locator('#look').getByText(o.number)).toHaveCount(0)
  const hers = await open(o.buyer, { start: `/orders/${o.id}` })
  await expect(hers.locator('main')).toContainText('₦5,777')
})

test('when Paystack gives no answer, a person looks there and writes down what it says', async ({
  open,
}) => {
  const s = await shop({ items: [[`Cap ${tag()}`, 5_888]] })
  const o = await order(await person('Ngozi Eze'), s, { how: 'pickup' })
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/orders/${o.id}`,
  })
  await unfold(p, 'Send money back')
  const back = p.locator('form').filter({ hasText: 'Who pays for it?' })
  await back.getByLabel('Why?').fill('It was the wrong size')
  await p.getByRole('button', { name: 'Send ₦5,888 back' }).click()
  await expect(p.locator('main')).toContainText('Paystack did not answer', { timeout: 30_000 })
  await expect.poll(() => lastRefund(o.id)).toBe('reconciliation_required')
  await p.goto('/admin/payments')
  await expect(p.locator('#look').getByText(o.number)).toHaveCount(1)
  const row = p.locator('#refunds li').filter({ hasText: o.number })
  await row.getByText('The refund is there').click()
  await row.getByLabel('Its number in Paystack, if it is there').fill(`RF-${tag()}`)
  await row.getByLabel('Note').fill('It is in the list of refunds')
  await row.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => lastRefund(o.id)).toBe('succeeded')
  await expect(p.locator('#look').getByText(o.number)).toHaveCount(0)
})

test('an account is not erased while Creed still owes the person money', async ({ open }) => {
  const bike = await rider('Yakubu Audu')
  await q(
    `insert into public.rider_earnings (rider_id, kind, amount_kobo, note) values ($1,'bonus',50000,'For the long day')`,
    [bike.id],
  )
  await asPerson(
    bike.id,
    `select public.submit_data_request('closure','I am moving to Kano.') r`,
    [],
  )
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: '/admin/data-requests',
  })
  const card = p
    .locator('li')
    .filter({ hasText: 'I am moving to Kano.' })
    .filter({ hasText: bike.email })
  await expect(card).toContainText('Creed still owes them money')
  await expect(card.getByRole('button', { name: 'Erase the account' })).toHaveCount(0)
})
