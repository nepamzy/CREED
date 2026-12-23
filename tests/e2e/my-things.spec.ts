import {
  draw,
  expect,
  mailedCode,
  one,
  order,
  PASSWORD,
  person,
  q,
  rider,
  shop,
  statusOf,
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
