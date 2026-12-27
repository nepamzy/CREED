import {
  address,
  asPerson,
  askAccount,
  confirmWith,
  draw,
  enter,
  expect,
  mailAbout,
  mailed,
  mailedCode,
  one,
  order,
  PASSWORD,
  person,
  q,
  rider,
  said,
  shop,
  statusOf,
  sure,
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
  await enter(again, who.email, PASSWORD)
  await expect(again.getByRole('alert').first()).toBeVisible()
  await enter(again, who.email, 'kubewa-7-Pots')
  await expect(again).not.toHaveURL(/login/)
})

test('a forgotten password: the button in the e-mail works once, and everybody else is out', async ({
  open,
}) => {
  const who = await person('Maryam Lawal')
  const lost = await open(who, { start: '/account' })
  const p = await open(null, { start: '/forgot-password' })
  await p.getByLabel('Email').fill(who.email)
  await p.getByRole('button', { name: 'Send me the email' }).click()
  const { link } = await mailAbout(who.email, /reset code/, '/auth/reset')
  // the key is not in the address of the page, and a password everybody knows is not taken
  await p.goto(link)
  await expect(p).toHaveURL(/\/reset-password$/)
  await expect(p.locator('main')).toContainText(who.email)
  await p.getByLabel('New password').fill('password1')
  await p.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(p.locator('form [role=alert]:visible').first()).toBeVisible()
  await p.getByLabel('New password').fill('kubewa-7-Pots')
  await p.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(p).not.toHaveURL(/password/)
  await lost.goto('/account')
  await expect(lost).toHaveURL(/\/login/)
  // whoever finds the e-mail later cannot use it
  const late = await open(null, { start: link })
  await expect(late.getByLabel('Code from the email')).toBeVisible()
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
  // one tap writes the street of where they stand
  await form.getByRole('button', { name: 'I am at home now, use this location' }).click()
  await expect(form.getByLabel('Street, house number or building')).toHaveValue('7 Stand-in Close')
  await form.getByLabel('Street, house number or building').fill('Behind the big mosque')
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

const linkFor = async (email: string) => (await mailAbout(email, /./, '/auth/confirm')).link

test('the link in the e-mail opens the account here, and asks for the password once more on another phone', async ({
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
  await expect(other).toHaveURL(/\/reset-password$/)
  await expect(other.locator('main')).toContainText('Your email is confirmed')
  // whoever opened the account may not be who reads the e-mail, so nobody is in yet
  const page = await other.context().newPage()
  await page.goto('/account')
  await expect(page).toHaveURL(/\/login/)
  await other.getByLabel('Password', { exact: true }).fill('kubewa-7-Pots')
  await other.getByRole('button', { name: 'Save and sign in' }).click()
  await expect(other).not.toHaveURL(/password|login/)
  await other.goto('/account')
  await expect(other.locator('main')).toContainText('Safiya')
  // the password from before opens nothing any more
  await mine.goto('/login')
  await enter(mine, email, PASSWORD)
  await expect(mine.getByText('Email or password is incorrect.')).toBeVisible()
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
  const before = await mailed(email)
  await enter(p, email, PASSWORD)
  await expect(p.getByTestId('email-code')).toBeVisible()
  await expect.poll(() => mailed(email)).not.toBe(before)
  await confirmWith(p, await mailedCode(email))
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

test('a customer saves an item, follows the shop, changes the cart and chooses what Creed may send', async ({
  open,
}) => {
  const s = await shop({ items: [['Head tie', 1_500]] })
  const who = await person('Aisha Bello')
  await address(who)
  const p = await open(who, { start: `/products/${s.items[0]!.id}` })
  const count = async (table: string, column = 'user_id') =>
    (await one(`select count(*)::int n from public.${table} where ${column}=$1`, [who.id])).n
  await p.getByRole('button', { name: 'Save Head tie' }).first().click()
  await expect.poll(() => count('wishlist_items')).toBe(1)
  await p.goto('/account/wishlist')
  await expect(p.locator('main')).toContainText('Head tie')
  await p.goto(`/vendors/${s.slug}`)
  await p.getByRole('button', { name: /^Follow/ }).click()
  await expect(p.getByRole('button', { name: /Following/ })).toBeVisible()
  await expect.poll(() => count('shop_follows')).toBe(1)

  await asPerson(who.id, `select public.cart_add_item($1, 1, '{}'::uuid[], false) r`, [
    s.items[0]!.id,
  ])
  await p.goto('/cart')
  const many = p.getByRole('group', { name: 'How many: Head tie' })
  await many.getByRole('button', { name: 'One more' }).click()
  await expect(p.locator('main')).toContainText('₦3,000')
  await many.getByRole('button', { name: 'One less' }).click()
  await expect(p.locator('main')).not.toContainText('₦3,000')
  await many.getByRole('button', { name: 'Remove' }).click()
  await expect(p.getByText('Nothing in here yet')).toBeVisible()
  await expect(many).toHaveCount(0)

  await p.goto('/account/addresses')
  await sure(p, 'Remove', 'Remove')
  await expect(said(p)).toContainText('Address removed.')
  await expect(p.locator('main')).not.toContainText('Sardauna Crescent')

  await p.goto('/notifications')
  await p.getByLabel('Email me when something happens with my orders').uncheck()
  const form = p.locator('form').filter({ hasText: 'Email me when something happens' })
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByRole('status')).toBeVisible()
  await p.reload()
  await expect(p.getByLabel('Email me when something happens with my orders')).not.toBeChecked()
})

test('whoever has an account can ask for a shop, or join one as its rider, without opening another one', async ({
  open,
}) => {
  const [seller, bike] = [await person('Zainab Umar'), await person('Sani Audu')]
  const name = `Umar Fabrics ${tag()}`
  const p = await open(seller, { start: '/apply' })
  await p.getByLabel('Name of your shop').fill(name)
  await p
    .getByRole('checkbox', { name: /Atamfa/ })
    .first()
    .check()
  await p.locator('textarea[name=description]').fill('Ankara and lace by the yard, for ten years.')
  await p.locator('select[name=areaId]').selectOption({ label: 'Barnawa' })
  await p.locator('[name=pickup]').fill('Shop 12, Barnawa Shopping Complex')
  await p.locator('input[name=accept]').check()
  await p.locator('main form button[type=submit]').last().click()
  await expect
    .poll(
      async () =>
        (await one(`select status from public.vendor_applications where business_name=$1`, [name]))
          ?.status,
    )
    .toBe('pending')

  const r = await open(bike, { start: '/rider-apply' })
  await expect(r.getByRole('heading', { name: 'Ride for a shop' })).toBeVisible()
  await expect(r.locator('input[name=shopCode]')).toBeVisible()
})

test('home is asked for once, and "Use my location" needs no typing', async ({ open }) => {
  const [who, at] = [await person('Halima Sani'), { lat: 10.5571, lng: 7.4512 }]
  const s = await shop()
  const p = await open(who, { start: '/account/welcome?next=/cart', at })
  await p.getByLabel('Area', { exact: true }).selectOption({ label: 'Kawo' })
  await p.getByRole('button', { name: 'I am at home now, use this location' }).click()
  await expect(p.getByRole('button', { name: 'Remove the pin' })).toBeVisible()
  await p.getByLabel('Street, house number or building').fill('3 Lagos Road')
  await p.getByRole('button', { name: 'Save my home' }).click()
  await p.waitForURL(/\/cart/)

  await asPerson(who.id, `select public.cart_add_item($1, 1, '{}'::uuid[], false) r`, [
    s.items[0]!.id,
  ])
  await p.goto('/checkout')
  await expect(p.getByRole('button', { name: 'Home', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const here = p.getByRole('button', { name: 'Use my location' })
  await here.click()
  await expect(here).toHaveAttribute('aria-pressed', 'true')
  const kept = await one(
    `select lat from public.customer_addresses where user_id=$1 and label='Where I am now'`,
    [who.id],
  )
  expect(Math.abs(Number(kept.lat) - at.lat)).toBeLessThan(0.0005)
})
