import {
  askAccount,
  draw,
  expect,
  mailed,
  mailedCode,
  one,
  order,
  PASSWORD,
  person,
  q,
  rider,
  shop,
  statusOf,
  tag,
  test,
} from './kit'

test('a rider saves the bank account they are paid into', async ({ open }) => {
  const bike = await rider('Musa Danjuma')
  const p = await open(bike, { start: '/rider/payments' })
  const box = p.locator('#bank')
  await box.getByLabel('Bank').selectOption({ index: 1 })
  // an account that does not exist, then the right one
  await box.getByLabel('Account number').fill('1234560000')
  await expect(box).toContainText(/not|could not|check/i)
  await expect(box.getByRole('button', { name: 'Pay me into this account' })).toHaveCount(0)
  await box.getByLabel('Account number').fill('0123456789')
  await expect(box.getByTestId('resolved-name')).toBeVisible()
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('Checked with the bank')
  await expect(box).toContainText('6789')
  await expect(box).not.toContainText('0123456789')
  const kept = await one(`select * from public.rider_bank_accounts where rider_id=$1`, [bike.id])
  expect(JSON.stringify(kept)).not.toContain('0123456789')
})

test('a shop saves its bank account', async ({ open }) => {
  const s = await shop()
  const p = await open(s.owner, { start: '/vendor/earnings' })
  const box = p.locator('#bank')
  await box.getByLabel('Bank').selectOption({ index: 1 })
  await box.getByLabel('Account number').fill('0123456789')
  await expect(box.getByTestId('resolved-name')).toBeVisible()
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('Checked with the bank')
  const kept = await one(`select * from public.vendor_bank_accounts where vendor_id=$1`, [s.id])
  expect(kept.account_last4).toBe('6789')
  expect(JSON.stringify(kept)).not.toContain('0123456789')
})

test('a forgotten password: a code by e-mail, a new password, signed in', async ({ open }) => {
  const who = await person('Maryam Lawal')
  const p = await open(null, { start: '/forgot-password' })
  await p.getByLabel('Email').fill(who.email)
  await p.locator('main button[type=submit]').click()
  await expect(p.getByLabel('Code from the email')).toBeVisible()
  await p.getByLabel('Code from the email').fill(await mailedCode(who.email))
  await p.getByLabel('New password').fill('kubewa-7-Pots')
  await p.locator('main button[type=submit]').click()
  await expect(p).not.toHaveURL(/password/)
  const again = await open(null, { start: '/login' })
  const enter = async (password: string) => {
    await again.getByLabel('Email').fill(who.email)
    await again.getByLabel('Password', { exact: true }).fill(password)
    await again.locator('main button[type=submit]').click()
  }
  await enter(PASSWORD)
  await expect(again.getByRole('alert').first()).toBeVisible()
  await enter('kubewa-7-Pots')
  await expect(again).not.toHaveURL(/login/)
})

test('a new address, a new signature, and an answer in the questions', async ({ open }) => {
  const who = await person('Halima Garba', { signature: false })
  const p = await open(who, { start: '/account/addresses' })
  await p
    .getByRole('button', { name: /add|new/i })
    .first()
    .click()
  const form = p.locator('form').filter({ has: p.getByLabel('Street, house number or building') })
  await form.getByLabel('Area').selectOption({ label: 'Kawo' })
  await form.getByLabel('Street, house number or building').fill('12 Lagos Street')
  await form.locator('button[type=submit]').click()
  await expect(p.locator('main')).toContainText('12 Lagos Street')
  expect(
    (await one(`select count(*)::int n from public.customer_addresses where user_id=$1`, [who.id]))
      .n,
  ).toBe(1)

  await p.goto('/signature-setup')
  await draw(p)
  await p.getByRole('button', { name: 'Save my signature' }).click()
  await expect
    .poll(
      async () =>
        (await q(`select 1 from public.user_signatures where user_id=$1`, [who.id])).length,
    )
    .toBe(1)

  await p.goto('/faq')
  await p.getByRole('searchbox').last().fill('refund')
  await expect(p.locator('main')).toContainText(/money/i)
  await p.getByRole('searchbox').last().fill('qqqq')
  await expect(p.locator('main')).toContainText(/nothing|no answer|ask us/i)
})

test('an order that is not paid yet can be cancelled by the customer', async ({ open }) => {
  const [s, who] = [await shop(), await person('Ibrahim Sani')]
  const o = await order(who, s, { unpaid: true })
  const p = await open(who, { start: `/orders/${o.id}` })
  await p.getByRole('button', { name: 'Cancel this order' }).click()
  const box = p.locator('dialog[open]')
  if (await box.count()) await box.getByRole('button').last().click()
  await expect.poll(() => statusOf(o.id)).toBe('CANCELLED')
  await expect(p.getByRole('heading', { level: 1 })).toContainText(/cancel/i)
})

test('no street name: the address gets a pin where the person stands', async ({ open }) => {
  const [who, at] = [await person('Rakiya Musa'), { lat: 10.5571, lng: 7.4512 }]
  const p = await open(who, { start: '/account/addresses', at })
  await p
    .getByRole('button', { name: /add|new/i })
    .first()
    .click()
  const form = p.locator('form').filter({ has: p.getByLabel('Street, house number or building') })
  await form.getByLabel('Area').selectOption({ label: 'Kawo' })
  await form.getByLabel('Street, house number or building').fill('Behind the big mosque')
  await form.getByRole('button', { name: 'I am there now' }).click()
  await expect(form.getByRole('button', { name: 'Remove the pin' })).toBeVisible()
  await form.getByRole('button', { name: 'Save address' }).click()
  await expect(p.locator('main')).toContainText('Pinned on the map')
  // the address knows the area, here and after signing in on another phone, so nobody has to choose it as well
  await expect(p.locator('header')).toContainText('Kawo')
  const other = await open(who, { start: '/' })
  await expect(other.locator('header')).toContainText('Kawo')
  const kept = await one(`select lat, lng from public.customer_addresses where user_id=$1`, [
    who.id,
  ])
  expect(Math.abs(Number(kept.lat) - at.lat)).toBeLessThan(0.0005)
  expect(Math.abs(Number(kept.lng) - at.lng)).toBeLessThan(0.0005)
})

const linkFor = async (email: string) => {
  let link = ''
  await expect(async () => {
    link =
      /https?:\/\/[^\s"'<>\\]+\/auth\/confirm[^\s"'<>\\]*/
        .exec(await mailed(email))?.[0]
        ?.replaceAll('&amp;', '&') ?? ''
    expect(link).not.toBe('')
  }).toPass({ timeout: 20_000 })
  return link
}

test('the link in the e-mail opens the account here, and only confirms it on another phone', async ({
  open,
}) => {
  const p = await open(null, { start: '/signup' })
  await p.goto(await linkFor(await askAccount(p, 'Zainab Yusuf', 'Open my account')))
  await expect(p).not.toHaveURL(/login|confirm|error/)
  await p.goto('/account')
  await expect(p.locator('main')).toContainText('Zainab')

  const mine = await open(null, { start: '/signup' })
  const email = await askAccount(mine, 'Safiya Ali', 'Open my account')
  const link = await linkFor(email)
  const other = await open(null, { start: link })
  await expect(other).toHaveURL(/\/login\?confirmed=1/)
  await expect(other.locator('main')).toContainText(/confirmed/i)
  await other.goto('/account')
  await expect(other).toHaveURL(/\/login/)
  await other.getByLabel('Email').fill(email)
  await other.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await other.locator('main button[type=submit]').click()
  await expect(other).not.toHaveURL(/login/)
  // the link works once
  const third = await open(null, { start: link })
  await expect(third).toHaveURL(/\/login\?error=1/)
})

test('signing in before the e-mail was confirmed asks for the code', async ({ open }) => {
  const first = await open(null, { start: '/signup' })
  const email = await askAccount(first, 'Khadija Umar', 'Open my account')
  await mailedCode(email)
  await new Promise((r) => setTimeout(r, 1500)) // the mail service sends one e-mail a second to an address
  const p = await open(null, { start: '/login' })
  await p.getByLabel('Email').fill(email)
  await p.getByLabel('Password', { exact: true }).fill(PASSWORD)
  const before = await mailed(email)
  await p.locator('main button[type=submit]').click()
  await expect(p.getByTestId('email-code')).toBeVisible()
  await expect.poll(() => mailed(email)).not.toBe(before)
  await p
    .locator('input[name=code]')
    .first()
    .fill(await mailedCode(email))
  const go = p.getByRole('button', { name: 'Confirm and continue' })
  if (await go.isEnabled().catch(() => false)) await go.click().catch(() => {})
  await expect(p).not.toHaveURL(/login/)
  await p.goto('/account')
  await expect(p.locator('main')).toContainText('Khadija')
})

test('an order keeps its item after the shop has taken it off the shelf', async ({ open }) => {
  const name = `Old style ${tag()}`
  const [s, who] = [await shop({ items: [[name, 4_000]] }), await person('Hadiza Bala')]
  const o = await order(who, s, { how: 'pickup' })
  await q(`update public.orders set status='COMPLETED' where id=$1`, [o.id])
  const seller = await open(s.owner, {
    desk: true,
    start: `/vendor/catalogue/${s.items[0]!.id}`,
  })
  await seller.getByRole('button', { name: 'Remove this item' }).click()
  await seller.locator('dialog[open]').getByRole('button', { name: 'Remove it' }).click()
  await expect(seller).toHaveURL(/\/vendor\/catalogue\?removed=1$/)
  await expect(seller.locator('main')).not.toContainText(name)

  const p = await open(who, { start: '/orders' })
  await expect(p.locator('main')).toContainText(name)
  await p.goto(`/orders/${o.id}`)
  await expect(p.locator('main')).toContainText(name)
  await p.getByRole('button', { name: 'Order it again' }).click()
  await expect(p.getByText('Nothing from this order can be bought right now.')).toBeVisible()
  const v = await open(null, { start: `/products/${s.items[0]!.id}` })
  await expect(v.getByRole('button', { name: 'Add to cart' })).toHaveCount(0)
})
