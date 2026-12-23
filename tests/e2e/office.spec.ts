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
      `Main gate, 10.4512, 7.4212\nHostel (a), (10.4513, 7.4213), ask the porter\nMain gate, 10.4600, 7.4300\nToo far, 10.9000, 7.4000`,
    )
  await spots.getByRole('button', { name: 'Add these spots' }).click()
  await expect(said(p)).toContainText(
    '2 new spots. Line 3 has a name that is on the list twice. Line 4 is more than 8 km',
  )
  await expect(p.getByText('Hostel (a)')).toBeVisible()

  const c = await open(await person('Aisha Bello'), { start: '/account/addresses' })
  await c.getByRole('button', { name: /add/i }).first().click()
  const form = c.locator('dialog[open]')
  await form.getByLabel('Area').selectOption({ label: `Ungwan ${n}` })
  await form.getByLabel('Is it one of these places?').selectOption({ label: 'Hostel (a)' })
  await expect(form.getByText('ask the porter')).toBeVisible()
  await expect(form.getByText('Pin on the map')).toHaveCount(0) // the riders know this place already
  await form.getByRole('button', { name: /save/i }).click()
  await expect(c.getByText(`Hostel (a), Ungwan ${n}`)).toBeVisible()
})
