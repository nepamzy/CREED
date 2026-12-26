import type { Page } from '@playwright/test'
import {
  asPerson,
  expect,
  one,
  order,
  part,
  person,
  q,
  rider,
  said,
  shop,
  staff,
  statusOf,
  sure,
  tag,
  test,
  toTheDoor,
  type Person,
  type Shop,
} from './kit'

/** What Creed's own team does on an ordinary day, and what the others see of it. */

/** An order that has arrived and is signed for by code, so that the shop and the rider have earned their part. */
async function delivered(buyer: Person, s: Shop, carrier: Person) {
  const o = await order(buyer, s)
  await toTheDoor(o, s, carrier)
  const { token } = await asPerson(buyer.id, `select public.customer_qr_open($1) r`, [o.id])
  await asPerson(carrier.id, `select public.rider_qr_scan($1,$2) r`, [o.id, token])
  expect(await statusOf(o.id)).toBe('COMPLETED')
  return o
}
/** The line of a list that speaks of this. */
const card = (p: Page, text: string) => p.locator('main li').filter({ hasText: text }).first()
const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG')}`

test('the office pays a shop and a rider, puts a mistake right, and both see it', async ({
  open,
}) => {
  const [s, buyer, bike] = [
    await shop({ items: [['Lace', 10_000]] }),
    await person('Aisha Bello'),
    await rider(`Musa ${tag()}`),
  ]
  const o = await delivered(buyer, s, bike)
  const { pay } = await one(`select rider_pay_kobo::int pay from public.orders where id=$1`, [o.id])
  const p = await open(await staff('finance_admin'), {
    desk: true,
    start: `/admin/shop-pay?q=${encodeURIComponent(s.name)}`,
  })
  // the item without the 5 %
  const owed = p.locator('#owed li').filter({ hasText: s.name })
  await expect(owed).toContainText('₦9,500')
  await owed.locator('summary').filter({ hasText: 'I have sent it' }).click()
  await owed.getByLabel('How much did you send? (₦)').fill('9000')
  await owed.getByLabel('Note, if you like').fill('Transfer 4411')
  await owed.getByRole('button', { name: 'Write it down' }).click()
  await expect(said(p)).toContainText('₦9,000 is written down')
  await expect(owed).toContainText('₦500')

  await p.goto(`/admin/rider-pay?q=${encodeURIComponent(bike.name)}`)
  const his = p.locator('#owed li').filter({ hasText: bike.name })
  await expect(his).toContainText(naira(pay))
  await his.locator('summary').filter({ hasText: 'Add or take off money' }).click()
  await his.getByLabel('Amount (₦)').fill('250')
  await his.getByLabel('Why?').fill('Waited an hour at the shop')
  await his.getByRole('button', { name: 'Change the balance' }).click()
  await expect(said(p)).toContainText('₦250 added to the balance.')
  await expect(his).toContainText(naira(pay + 25_000))
  await his.locator('summary').filter({ hasText: 'I have sent it' }).click()
  await his.getByRole('button', { name: 'Write it down' }).click()
  await expect(said(p)).toContainText(`${naira(pay + 25_000)} is written down`)

  const seller = await open(s.owner, { start: '/vendor/earnings' })
  await expect(seller.locator('main')).toContainText('₦9,000')
  await expect(seller.locator('main')).toContainText('₦500')
  const road = await open(bike, { start: '/rider/payments' })
  await expect(road.locator('main')).toContainText('Waited an hour at the shop')
  await expect(road.locator('main')).toContainText(naira(pay + 25_000))
})

test('a shop gets a rate of its own, is closed with a reason, and opened again', async ({
  open,
}) => {
  const s = await shop({ items: [['Head tie', 2_000]] })
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/vendors/${s.id}`,
  })
  const rate = await part(p, 'commission')
  await rate.getByRole('radio', { name: /A rate of its own/ }).check()
  await rate.getByLabel('Percent').fill('3')
  await rate.getByRole('button', { name: 'Save' }).click()
  await expect(said(p)).toContainText('Creed keeps 3% here now.')
  const buyer = await person('Fatima Sani')
  const o = await order(buyer, s, { how: 'pickup' })
  expect(await one(`select commission_kobo::int n from public.orders where id=$1`, [o.id])).toEqual(
    { n: 6_000 },
  )

  const v = await open(null, { start: `/vendors/${s.slug}` })
  await expect(v.locator('main')).toContainText('Head tie')
  await sure(await part(p, 'status'), 'Close this shop', 'Close it', 'It sold copies twice')
  expect((await v.goto(`/vendors/${s.slug}`))!.status()).toBe(404)
  expect((await v.goto(`/products/${s.items[0]!.id}`))!.status()).toBe(404)
  await sure(p.locator('details#status'), 'Open the shop again', 'Open it', 'It is settled')
  expect((await v.goto(`/vendors/${s.slug}`))!.status()).toBe(200)

  // one item only
  await p.goto(`/admin/products?q=${encodeURIComponent(s.name)}`)
  await sure(p, 'Hide', 'Hide it', 'Not allowed on Creed')
  await expect(said(p)).toContainText('Nobody sees this item any more.')
  expect((await v.goto(`/products/${s.items[0]!.id}`))!.status()).toBe(404)
  await sure(p, 'Show again', 'Show it', 'It was the wrong item')
  await expect(said(p)).toContainText('The item is back in the shop.')
  expect((await v.goto(`/products/${s.items[0]!.id}`))!.status()).toBe(200)
})

test('credit as a gift, an account closed at once and opened again', async ({ open }) => {
  const buyer = await person('Ngozi Eze')
  const hers = await open(buyer, { start: '/account' })
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/users/${buyer.id}`,
  })
  const credit = await part(p, 'credit')
  await credit.getByLabel('Amount (₦)').fill('1500')
  await credit.getByLabel('Why?').fill('Sorry for the long wait')
  await credit.getByRole('button', { name: 'Save' }).click()
  await expect(said(p)).toContainText('₦1,500 added to their credit.')
  await hers.goto('/account/rewards')
  await expect(hers.locator('main')).toContainText('₦1,500')

  await sure(await part(p, 'account'), 'Close this account', 'Close it', 'A stolen card')
  await expect(said(p)).toContainText('The account is closed and signed out.')
  // the phone that is still signed in is outside with its next tap
  await hers.goto('/account')
  await expect(hers).toHaveURL(/\/login/)
  await sure(p.locator('details#account'), 'Open the account again', 'Open it', 'It was a mistake')
  await expect(said(p)).toContainText('The account is open again.')
  const back = await open(buyer, { start: '/account' })
  await expect(back.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(back).toHaveURL(/\/account$/)
})

test('somebody joins the team, and is out again when the role is taken away', async ({ open }) => {
  const friend = await person('Halima Yusuf')
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/users/${friend.id}`,
  })
  const roles = await part(p, 'role')
  await roles.getByRole('radio', { name: /Support/ }).check()
  await roles.getByRole('button', { name: 'Give this role' }).click()
  await expect
    .poll(async () =>
      (
        await q(
          `select role::text from public.role_assignments where user_id=$1 and status='active' order by 1`,
          [friend.id],
        )
      ).map((r) => r.role),
    )
    .toContain('support_agent')
  // the office opens only with an authenticator
  const hers = await open(friend)
  await hers.goto('/admin')
  await expect(hers).toHaveURL(/\/mfa\/enroll/)

  await p.goto('/admin/roles')
  await expect(p.locator('main')).toContainText('Halima Yusuf')
  await p.goto(`/admin/users/${friend.id}`)
  await sure(await part(p, 'role'), 'Take “Support” away', 'Take it away')
  await expect(said(p)).toContainText('The role is gone.')
  expect((await hers.goto('/admin'))!.status()).toBe(403)
})

test('a report from the first word to the last, with a note nobody else reads', async ({
  open,
}) => {
  const [s, buyer, bike] = [await shop(), await person('Zainab Umar'), await rider()]
  const o = await delivered(buyer, s, bike)
  const hers = await open(buyer, { start: `/orders/${o.id}/help` })
  await hers.getByLabel('What is the problem?').selectOption({ label: 'Something is damaged' })
  await hers.getByLabel('In your own words').fill('The cloth has a hole as big as a coin.')
  await hers.getByRole('button', { name: 'Send my report' }).click()
  await expect
    .poll(
      async () => (await one(`select id from public.support_cases where order_id=$1`, [o.id]))?.id,
    )
    .toBeTruthy()
  const { id } = await one(`select id from public.support_cases where order_id=$1`, [o.id])

  const p = await open(await staff('support_agent'), { desk: true, start: `/admin/cases/${id}` })
  await expect(p.locator('main')).toContainText('The cloth has a hole as big as a coin.')
  await p.getByRole('button', { name: 'I am looking at it' }).click()
  await expect(p.getByRole('button', { name: 'I am looking at it' })).toHaveCount(0)
  const write = await part(p, 'write')
  await write.getByLabel('Write something').fill('The shop had this twice already.')
  await write.getByLabel('Only a note for staff, nobody else reads it').check()
  await write.getByRole('button', { name: 'Send' }).click()
  await expect(p.locator('main')).toContainText('Note for staff')
  await write.getByLabel('Write something').fill('Can you tell us which end the hole is at?')
  await write.getByRole('button', { name: 'Send' }).click()
  await expect(p.getByText('Can you tell us which end the hole is at?')).toBeVisible()

  await hers.goto(`/cases/${id}`)
  const talk = hers.getByRole('list', { name: 'What was said' })
  await expect(talk).toContainText('Can you tell us which end the hole is at?')
  await expect(hers.locator('body')).not.toContainText('The shop had this twice already.')
  await hers.getByLabel('Write something').fill('At the end with the gold line.')
  await hers.getByRole('button', { name: 'Send' }).click()
  await expect(talk).toContainText('At the end with the gold line.')

  await p.reload()
  await expect(p.locator('main')).toContainText('At the end with the gold line.')
  const answer = await part(p, 'decide')
  await answer.getByRole('radio', { name: /The shop replaces it/ }).check()
  await answer.getByLabel('Your answer').fill('The shop cuts you a new piece today.')
  await answer.getByRole('button', { name: 'Send this answer' }).click()
  await expect
    .poll(
      async () => (await one(`select status from public.support_cases where id=$1`, [id])).status,
    )
    .toBe('decided')
  await hers.reload()
  await expect(hers.locator('main')).toContainText('The shop cuts you a new piece today.')
  await (await part(p, 'close')).getByRole('button', { name: 'Close this report' }).click()
  await expect
    .poll(
      async () => (await one(`select status from public.support_cases where id=$1`, [id])).status,
    )
    .toBe('closed')
})

test('a return: asked, allowed, back in the shop, and the money goes back', async ({ open }) => {
  const [s, buyer, bike] = [
    await shop({ items: [['Kampala', 4_000]] }),
    await person('Maryam Isa'),
    await rider(),
  ]
  const o = await delivered(buyer, s, bike)
  const hers = await open(buyer, { start: `/orders/${o.id}/help` })
  await hers.getByRole('checkbox', { name: /^Kampala, ₦4,000/ }).check()
  await hers.getByLabel('Why do you want to return it?').fill('It is much shorter than it said.')
  await hers.getByRole('button', { name: 'Ask to return it' }).click()
  const step = async () =>
    (await one(`select status from public.return_requests where order_id=$1`, [o.id]))?.status
  await expect.poll(step).toBe('requested')

  const help = await open(await staff('support_agent'), { desk: true, start: '/admin/returns' })
  await sure(card(help, o.number), 'Yes, it can go back', 'Yes', 'Bring it back in its bag, please')
  await expect.poll(step).toBe('approved')

  const seller = await open(s.owner, { start: '/vendor/returns' })
  const mine = seller.getByRole('group', { name: `Return for ${o.number}` })
  await mine.getByLabel('How does it look?').fill('Clean and in its bag')
  await mine.getByRole('button', { name: 'I have it back' }).click()
  await expect.poll(step).toBe('received_by_vendor')

  // one person says yes, another one sends the money
  const p = await open(await staff('finance_admin'), {
    desk: true,
    start: `/admin/orders/${o.id}`,
  })
  const money = await part(p, 'money')
  await money.getByRole('radio', { name: /Some items/ }).check()
  await money.getByRole('button', { name: 'One more' }).click()
  await money.getByLabel('Why?').fill('The customer brought it back')
  await money.getByRole('button', { name: 'Send ₦4,000 back' }).click()
  await expect
    .poll(
      async () =>
        (await one(`select sum(amount_kobo)::int n from public.refunds where order_id=$1`, [o.id]))
          .n,
    )
    .toBe(400_000)
  await hers.goto(`/orders/${o.id}`)
  await expect(hers.locator('main')).toContainText('₦4,000')
})

test('a review that should not be there: reported, hidden, and shown again', async ({ open }) => {
  const [s, buyer, bike] = [await shop(), await person('Aisha Bello'), await rider()]
  const o = await delivered(buyer, s, bike)
  const words = `Nothing but trouble with this shop ${tag()}`
  const hers = await open(buyer, { start: `/orders/${o.id}` })
  await hers.getByRole('radio', { name: /1/ }).first().check()
  await hers.getByLabel(/^Tell others about/).fill(words)
  await hers.getByRole('button', { name: 'Publish my review' }).click()
  await expect
    .poll(async () => (await q(`select 1 from public.reviews where order_id=$1`, [o.id])).length)
    .toBe(1)

  const other = await open(await person('Ngozi Eze'), { start: `/vendors/${s.slug}` })
  await expect(other.locator('main')).toContainText(words)
  await other.getByText('Report this review').click()
  await other.getByLabel('Why?').selectOption({ label: 'Not about this shop' })
  await other.getByRole('button', { name: 'Send report' }).click()
  await expect(other.getByText('Our team will look at it.')).toBeVisible()

  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/reviews' })
  await sure(card(p, words), 'Hide the review', 'Hide it', 'It is about another shop')
  await other.reload()
  await expect(other.locator('main')).not.toContainText(words)
  await p.goto('/admin/reviews?show=upheld')
  await sure(card(p, words), 'Show it again', 'Show it', 'It was right after all')
  await other.reload()
  await expect(other.locator('main')).toContainText(words)
})

test('a rider tells of a problem on the road, and the office settles it', async ({ open }) => {
  const [s, buyer, bike] = [await shop(), await person('Fatima Sani'), await rider('Bala Yaro')]
  const o = await order(buyer, s)
  await toTheDoor(o, s, bike)
  const road = await open(bike, { start: '/rider' })
  const job = road.locator(`#order-${o.id}`)
  await job.getByText('Something is wrong').click()
  await job.getByRole('radio', { name: 'Nobody receives it' }).check()
  await job.getByLabel('Tell us more (optional)').fill('The gate is locked')
  await job.getByRole('button', { name: 'Tell Creed' }).click()
  await expect(said(road)).toContainText('We have it and will call you')

  const p = await open(await staff('support_agent'), { desk: true, start: '/admin/rider-issues' })
  const issue = card(p, o.number)
  await expect(issue).toContainText('The gate is locked')
  await issue.getByRole('button', { name: 'It is solved' }).click()
  await expect(p.locator('main li').filter({ hasText: o.number })).toHaveCount(0)
})

test('a rider agrees to the rules, saves their details, starts and stops', async ({ open }) => {
  const bike = await rider('Sani Audu', { terms: false })
  const p = await open(bike, { start: '/rider' })
  await expect(p.getByRole('button', { name: 'Start work' })).toHaveCount(0)
  await p.getByLabel('I have read the rules and I will keep to them.').check()
  await p.getByRole('button', { name: 'Agree and go on' }).click()
  await p.goto('/rider/profile')
  await p.getByLabel('Plate number').fill('KAD 777 XY')
  await p.getByLabel('Phone number', { exact: true }).fill('0803 111 2244')
  await p.getByRole('button', { name: 'Save', exact: true }).first().click()
  await expect
    .poll(
      async () =>
        (await one(`select plate from public.rider_profiles where user_id=$1`, [bike.id])).plate,
    )
    .toBe('KAD 777 XY')
  await p.goto('/rider')
  await p.getByRole('button', { name: 'Start work' }).click()
  await p.getByRole('button', { name: 'Stop work' }).click()
  const box = p.locator('dialog[open]')
  if (await box.count()) await box.getByRole('button', { name: /stop/i }).click()
  await expect(p.getByRole('button', { name: 'Start work' })).toBeVisible()
})

test('a message from outside is read and closed', async ({ open }) => {
  const about = `Can I sell shoes ${tag()}`
  const v = await open(null, { start: '/contact' })
  await v.getByLabel('Your name').fill('Bola Ade')
  await v.getByLabel('Email').fill(`bola-${tag()}@example.test`)
  await v.getByLabel('What is it about?').fill(about)
  await v.getByLabel('Your message').fill('I have a small shop in Kakuri and want to join.')
  await v.getByRole('button', { name: 'Send message' }).click()
  await expect
    .poll(
      async () =>
        (await q(`select 1 from public.contact_messages where subject=$1`, [about])).length,
    )
    .toBe(1)
  const p = await open(await staff('support_agent'), { desk: true, start: '/admin/messages' })
  await card(p, about).getByRole('button', { name: 'Mark as read' }).click()
  const step = async () =>
    (await one(`select status from public.contact_messages where subject=$1`, [about])).status
  await expect.poll(step).toBe('read')
  await p.goto('/admin/messages?show=read')
  await card(p, about).getByRole('button', { name: 'Done, close it' }).click()
  await expect.poll(step).toBe('closed')
})

test('a new category and a new part of town, and both are taken away again', async ({ open }) => {
  const [kind, place] = [`Hats ${tag()}`, `Angwan ${tag()}`]
  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: '/admin/categories',
    at: { lat: 10.5111, lng: 7.4222 },
  })
  const add = await part(p, 'add')
  await add.getByLabel('Name', { exact: true }).fill(kind)
  await add.getByRole('button', { name: 'Add this category' }).click()
  await expect(said(p)).toContainText(`${kind} is a category now.`)
  const v = await open(null, { start: '/categories' })
  await expect(v.locator('main')).toContainText(kind)
  const { slug } = await one(`select slug from public.categories where name=$1`, [kind])
  const row = await part(p, slug)
  await row.getByRole('switch', { name: 'Shown in the shop' }).click()
  await row.getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(
      async () =>
        (await one(`select is_active from public.categories where slug=$1`, [slug])).is_active,
    )
    .toBe(false)
  await v.reload()
  await expect(v.locator('main')).not.toContainText(kind)

  await p.goto('/admin/areas')
  const town = await part(p, 'add')
  await town.getByLabel('Name of the area').fill(place)
  await town.getByLabel('Part of Kaduna').selectOption({ index: 1 })
  await town.getByRole('button', { name: 'I am there now' }).click()
  await town.getByRole('button', { name: 'Add this area' }).click()
  await expect(said(p)).toContainText(`${place} is on the list now.`)
  await v.goto('/')
  await v
    .getByRole('button', { name: /Choose your area|Your area/ })
    .first()
    .click()
  await expect(v.locator('dialog[open]')).toContainText(place)
  await q(`update public.areas set is_active=false where name=$1`, [place])
})

test('the goal of the month is set, and put back', async ({ open }) => {
  const key = 'monthly_goal_kobo'
  const now = async () =>
    (await one(`select value::text v from public.platform_settings where key=$1`, [key])).v
  const before = await now()
  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/settings' })
  const goal = await part(p, key)
  const box = goal.getByRole('textbox').first()
  const old = await box.inputValue()
  await box.fill('2500000')
  await goal.getByRole('button', { name: 'Save' }).click()
  await expect(goal.getByRole('status')).toContainText('₦2,500,000')
  expect(await now()).toBe('250000000')
  await box.fill(old)
  await goal.getByRole('button', { name: 'Save' }).click()
  await expect.poll(now).toBe(before)
})

test('the office clears a bank account that cannot be right, and the shop enters a new one', async ({
  open,
}) => {
  const s = await shop()
  const seller = await open(s.owner, { start: '/vendor/earnings' })
  const box = seller.locator('#bank')
  await box.getByLabel('Bank').selectOption({ index: 1 })
  await box.getByLabel('Account number').fill('0123456789')
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('Checked with the bank')

  const p = await open(await staff('platform_admin'), {
    desk: true,
    start: `/admin/vendors/${s.id}`,
  })
  const row = await part(p, 'bank')
  // the office sees the end of the number, never all of it
  await expect(row).toContainText('6789')
  await expect(p.locator('body')).not.toContainText('0123456789')
  await row.getByLabel('Why?').fill('The owner lost this account')
  await row.getByRole('button', { name: 'Clear the bank account' }).click()
  await expect(said(p)).toContainText('The shop owner can now enter the account again.')
  await seller.reload()
  await expect(box.getByLabel('Account number')).toBeVisible()
  await expect(box).not.toContainText('Checked with the bank')
})
