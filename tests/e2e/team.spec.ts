import {
  PASSWORD,
  authenticatorCode,
  expect,
  one,
  order,
  person,
  shop,
  staff,
  statusOf,
  tag,
  test,
} from './kit'

test('an administrator cannot go anywhere before setting up an authenticator', async ({ open }) => {
  const boss = await person('Creed Admin', { role: 'platform_admin' })
  const p = await open(null, { desk: true, start: '/login' })
  await p.getByLabel('Email').fill(boss.email)
  await p.getByLabel('Password').fill(PASSWORD)
  await p.getByRole('button', { name: 'Sign in' }).click()
  await p.waitForURL(/\/mfa\/enroll/)
  await p.goto('/admin/orders')
  await expect(p).toHaveURL(/\/mfa\/enroll/)
  await p.getByRole('button', { name: 'Start setup' }).click()
  const secret = (await p.locator('code').innerText()).trim()
  await p.getByLabel(/6-digit code/).fill(await authenticatorCode(secret))
  const go = p.locator('main form button[type=submit]').last()
  if (await go.isEnabled().catch(() => false)) await go.click().catch(() => {})
  await p.waitForURL((u) => !u.pathname.startsWith('/mfa'))
  await p.goto('/admin')
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible()
})

test('stopping an order gives the money back and is on the record', async ({ open }) => {
  const s = await shop()
  const o = await order(await person('Ada Obi'), s)
  const helper = await staff('support_agent')
  const p = await open(helper, { desk: true, start: `/admin/orders/${o.id}` })
  await p.evaluate(() =>
    document.querySelectorAll('main details').forEach((d) => d.setAttribute('open', '')),
  )
  await p.getByRole('button', { name: 'Stop this order' }).first().click()
  const sure = p.locator('dialog[open]')
  await sure.getByRole('textbox').fill('The shop has closed for good')
  await sure.getByRole('button', { name: 'Stop it', exact: true }).click()
  await expect.poll(() => statusOf(o.id)).toMatch(/CANCELLED|REFUND/)
  await expect
    .poll(
      async () =>
        (await one(`select count(*)::int n from public.refunds where order_id=$1`, [o.id])).n,
    )
    .toBe(1)
  const log = await one(
    `select details->>'reason' why from public.audit_events where entity_id=$1 and actor_id=$2 and action='order.cancelled_by_staff'`,
    [o.id, helper.id],
  )
  expect(log).toEqual({ why: 'The shop has closed for good' })
})

test('a promo code of Creed: made on the offers page, works at once', async ({ open }) => {
  const code = `SALLAH${tag().toUpperCase()}`
  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/offers' })
  await p.evaluate(() =>
    document.querySelectorAll('main details').forEach((d) => d.setAttribute('open', '')),
  )
  const f = p
    .locator('form')
    .filter({ has: p.getByLabel('The code') })
    .first()
  await f.getByLabel('The code').fill(code)
  await f
    .locator('label', { hasText: /money off|naira|amount/i })
    .first()
    .click()
  await f.getByLabel('How much off? (₦)').fill('500')
  await f.getByLabel(/Smallest order/).fill('5000')
  await f.locator('button[type=submit]').click()
  await expect
    .poll(async () =>
      one(
        `select amount_kobo::int, min_spend_kobo::int from public.promo_codes where code=$1 and is_active`,
        [code],
      ),
    )
    .toEqual({ amount_kobo: 50000, min_spend_kobo: 500000 })
})

test('everybody of the team sees only their own part', async ({ open }) => {
  const [support, finance] = await Promise.all([
    open(await staff('support_agent'), { desk: true }),
    open(await staff('finance_admin'), { desk: true }),
  ])
  const code = async (p: typeof support, path: string) => (await p.goto(path))!.status()
  for (const path of [
    '/admin/shop-pay',
    '/admin/rider-pay',
    '/admin/settings',
    '/admin/roles',
    '/admin/offers',
  ])
    expect(await code(support, path), `support on ${path}`).toBe(403)
  for (const path of ['/admin/cases', '/admin/orders', '/admin/messages'])
    expect(await code(support, path), `support on ${path}`).toBe(200)
  for (const path of ['/admin/cases', '/admin/roles', '/admin/applications', '/admin/users'])
    expect(await code(finance, path), `finance on ${path}`).toBe(403)
  for (const path of ['/admin/shop-pay', '/admin/rider-pay', '/admin/payments'])
    expect(await code(finance, path), `finance on ${path}`).toBe(200)
})
