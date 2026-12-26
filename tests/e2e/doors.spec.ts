import {
  shop,
  askAccount,
  enter,
  expect,
  mailAbout,
  one,
  q,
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
  await p.getByLabel(/I have a physical shop in Kaduna/).check()
  await p.getByLabel('Full address of your shop').fill('Shop 12, Barnawa Shopping Complex')
  await p.getByLabel('Shop number').fill('12')
  await p.getByLabel('Least you need before delivery, in percent').fill('80')
  await p.getByRole('button', { name: 'Continue' }).click()
  await signUp(p, 'Zainab Yusuf', 'Open my shop')
  await p.waitForURL(/\/(vendor|shop-applied|signature-setup)/)

  // what the shop said about its door waits for somebody to go and look
  await expect
    .poll(async () => {
      const [row] = await q(
        `select p.upfront_percent, p.approved_at from public.shop_premises p join public.vendors v on v.id = p.vendor_id where v.name=$1`,
        [name],
      )
      return row
    })
    .toEqual({ upfront_percent: 80, approved_at: null })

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

test('a new rider joins a shop with its code while opening the account', async ({ open }) => {
  const s = await shop()
  const seller = await open(s.owner, { start: '/vendor/riders' })
  await seller.getByRole('button', { name: 'Make a code for a rider' }).click()
  const code = await seller.locator('[aria-label^="Rider code"]').innerText()

  const p = await open(null, { start: '/ride', at: { lat: 10.52, lng: 7.44 } })
  await p.locator('input[name=vehicle][value=motorcycle]').check()
  await p.locator('input[name=plate]').fill('KAD 123 QX')
  await p.locator('select[name=areaId]').selectOption({ label: 'Kawo' })
  await p.locator('input[name=shopCode]').fill(code.replace(/\D/g, ''))
  await signUp(p, 'Musa Danjuma', 'Join the shop')
  await p.goto('/rider')
  await expect(p).toHaveURL(/\/rider$/)
  await seller.reload()
  await expect(seller.locator('#team')).toContainText('Musa Danjuma')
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
