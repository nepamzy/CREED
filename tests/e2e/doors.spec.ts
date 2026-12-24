import {
  askAccount,
  enter,
  expect,
  mailAbout,
  one,
  PASSWORD,
  person,
  signUp,
  staff,
  tag,
  test,
} from './kit'

test('a new shop: apply, confirm, fill the shelves, get approved, be found', async ({ open }) => {
  const [name, item] = [`Zainab Fabrics ${tag()}`, `Lace ${tag()}`]
  const p = await open(null, { desk: true, start: '/sell' })
  await p.getByLabel('Name of your shop').fill(name)
  await p
    .getByRole('checkbox', { name: /Atamfa/ })
    .first()
    .check()
  await p
    .locator('textarea[name=description]')
    .fill('Ankara, lace and atamfa sold by the yard, for ten years.')
  await p.locator('select[name=areaId]').selectOption({ label: 'Barnawa' })
  await p.locator('[name=pickup]').fill('Shop 12, Barnawa Shopping Complex')
  await p.getByRole('radio', { name: /Creed riders/ }).check()
  await p.getByRole('button', { name: 'Continue' }).click()
  await signUp(p, 'Zainab Yusuf', 'Open my shop')
  await p.waitForURL(/\/(vendor|shop-applied|signature-setup)/)

  // the shelves can be filled while Creed looks at the application, but nobody sees them yet
  await p.goto('/vendor/catalogue/new')
  await p.getByLabel('Name', { exact: true }).fill(item)
  await p.getByLabel('Price (₦)').fill('8500')
  await p.locator('main form button[type=submit]').last().click()
  await expect
    .poll(
      async () =>
        (await one(`select count(*)::int n from public.products where name=$1`, [item])).n,
    )
    .toBe(1)
  const visitor = await open(null, { start: `/products?q=${encodeURIComponent(item)}` })
  await expect(visitor.getByRole('link', { name: item })).toHaveCount(0)

  const boss = await open(await staff('platform_admin'), {
    desk: true,
    start: '/admin/applications',
  })
  const card = boss.locator('article, li, section').filter({ hasText: name }).last()
  await card.getByRole('button', { name: 'Open this shop' }).click()
  await expect
    .poll(async () => (await one(`select status from public.vendors where name=$1`, [name])).status)
    .toBe('approved')
  await visitor.reload()
  await expect(visitor.getByRole('link', { name: item }).first()).toBeVisible()
})

test('a new rider: apply, wait, get approved, start work', async ({ open }) => {
  const p = await open(null, { start: '/ride', at: { lat: 10.52, lng: 7.44 } })
  await p.locator('input[name=vehicle][value=motorcycle]').check()
  await p.locator('input[name=plate]').fill('KAD 123 QX')
  await p.locator('select[name=areaId]').selectOption({ label: 'Kawo' })
  const email = await signUp(p, 'Musa Danjuma', 'Send my application')
  await p.goto('/rider')
  await expect(p.getByRole('button', { name: 'Start work' })).toHaveCount(0)
  await expect(p).toHaveURL(/\/rider-apply$/)
  await expect(p.locator('main')).toContainText('Creed is checking it now')

  const boss = await open(await staff('platform_admin'), {
    desk: true,
    start: '/admin/applications',
  })
  const { id } = await one(`select id from auth.users where email=$1`, [email])
  await expect(boss.locator('main')).toContainText('KAD 123 QX')
  const cards = boss.locator('article, li').filter({ hasText: 'Musa Danjuma' })
  await cards.last().getByRole('button', { name: 'Let this rider start' }).click()
  await expect
    .poll(
      async () =>
        (await one(`select status from public.rider_profiles where user_id=$1`, [id]))?.status,
    )
    .toBe('approved')
})

test('nobody under 18, nobody without a birthday, and nobody twice', async ({ open }) => {
  const known = await person('Amina Isa')
  const p = await open(null, { start: '/signup' })
  const box = (label: string) => p.getByLabel(label, { exact: true })
  const send = p.getByRole('button', { name: 'Open my account' })
  const alerts = p.locator('form [role=alert]:visible')
  await box('Your name').fill('Amina Isa')
  await box('Phone number').fill('0803 555 0199')
  await box('Email').fill(known.email)
  await p.locator('input[name=password]').fill('kuli-Kuli-88-Cups')
  await p.locator('input[name=agree]').check()
  await send.click()
  await expect(alerts.first()).toContainText(/born|birthday/i)
  await box('Day you were born').fill('14')
  await box('Month you were born').selectOption({ label: 'March' })
  await box('Year you were born').fill(String(new Date().getFullYear() - 14))
  await send.click()
  await expect(alerts.first()).toContainText('18')
  await box('Year you were born').fill('1998')
  await send.click()
  // the page says the same as for a new address, so nobody finds out here who is a customer; the owner of the address gets an e-mail
  await expect(p.getByTestId('email-code')).toBeVisible()
  const mail = await mailAbout(known.email, /already have/, '/login')
  expect(mail.code, 'no code for somebody else').toBe('')
  await p.goto(mail.link)
  await enter(p, known.email, 'kuli-Kuli-88-Cups')
  await expect(p.getByText('Email or password is incorrect.')).toBeVisible()
  await enter(p, known.email, PASSWORD)
  await expect(p).not.toHaveURL(/login/)
})

test('a password with their own name in it is warned about and still taken', async ({ open }) => {
  const p = await open(null, { start: '/signup' })
  const warning = p.getByRole('status').filter({ hasText: 'You can still use it' })
  await p.getByLabel('Your name', { exact: true }).fill('Talatu Bako')
  await p.locator('input[name=password]').fill('talatu1998')
  await expect(warning).toBeVisible()
  await p.locator('input[name=password]').fill('kuli-Kuli-88-Cups')
  await expect(warning).toHaveCount(0)
  await askAccount(p, 'Talatu Bako', 'Open my account', { password: 'talatu1998' })
})
