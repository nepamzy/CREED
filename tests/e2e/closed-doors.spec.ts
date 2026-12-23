import { createHash } from 'node:crypto'
import { expect, one, order, PASSWORD, person, rider, shop, signIn, test } from './kit'

const PRIVATE = [
  '/account',
  '/account/addresses',
  '/account/rewards',
  '/orders',
  '/checkout',
  '/notifications',
  '/cases',
]

test('a visitor is sent to the sign-in page and comes back afterwards', async ({ open }) => {
  const p = await open(null)
  for (const path of [
    ...PRIVATE,
    '/vendor',
    '/vendor/orders',
    '/rider',
    '/admin',
    '/admin/users',
  ]) {
    await p.goto(path)
    const at = new URL(p.url())
    expect(at.pathname, path).toMatch(/^\/(login|staff-login|signup)$/)
    expect(await p.locator('body').innerText(), path).not.toMatch(/CRD-\d/)
  }
  const buyer = await person('Aisha Bello')
  await p.goto('/account/addresses')
  await p.getByLabel('Email').fill(buyer.email)
  await p.getByLabel('Password').fill('zobo-Two-9-Nights')
  await p.getByRole('button', { name: 'Sign in' }).click()
  await p.waitForURL(/\/account\/addresses$/)
})

test('ten wrong passwords close an account for a while; right ones never count', async ({
  open,
}) => {
  const who = await person('Aisha Bello')
  const key = `login:email:${createHash('sha256').update(who.email).digest('hex')}`
  const counted = async () =>
    (await one('select hits from app_private.rate_limits where key = $1', [key]))?.hits
  await open(who)
  await expect.poll(counted).toBe(0)

  const p = await open(null, { start: '/login' })
  const guess = async (password: string) => {
    await p.getByLabel('Email').fill(who.email)
    await p.getByLabel('Password').fill(password)
    await p.getByRole('button', { name: 'Sign in' }).click()
  }
  for (let n = 1; n <= 10; n++) {
    await guess(`Wrong-${n}-Guess`)
    await expect.poll(counted).toBe(n)
    await expect(p.getByText('Email or password is incorrect.')).toBeVisible()
  }
  await guess(PASSWORD)
  await expect(p.getByText('Too many attempts.')).toBeVisible()
  // the neighbour behind the same address is not locked out with them
  const neighbour = await person('Musa Ibrahim')
  await signIn(p, neighbour)
})

test('after signing in nobody is sent to another website', async ({ open }) => {
  const buyer = await person('Aisha Bello')
  for (const evil of [
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/%2f%2fevil.example',
  ]) {
    const p = await open(null, { start: `/login?next=${encodeURIComponent(evil)}` })
    await p.getByLabel('Email').fill(buyer.email)
    await p.getByLabel('Password').fill('zobo-Two-9-Nights')
    await p.getByRole('button', { name: 'Sign in' }).click()
    await p.waitForURL((u) => !u.pathname.startsWith('/login'))
    expect(new URL(p.url()).host, evil).toBe('127.0.0.1:3000')
  }
})

test('customers, shops and riders stay on their own side, and nobody reads a stranger’s order', async ({
  open,
}) => {
  const [mine, other] = [await shop(), await shop()]
  const [buyer, nosy] = [await person('Ada Obi'), await person('Nosy Parker')]
  const o = await order(buyer, mine)
  const [asNosy, asShop, asRider] = await Promise.all([
    open(nosy),
    open(other.owner),
    open(await rider()),
  ])
  const outcome = async (p: typeof asNosy, path: string) => {
    const r = await p.goto(path)
    return { status: r!.status(), path: new URL(p.url()).pathname }
  }
  for (const path of ['/vendor', '/rider', '/admin', '/admin/orders']) {
    const r = await outcome(asNosy, path)
    expect(r.status === 403 || r.path !== path, `customer on ${path}`).toBe(true)
  }
  for (const path of ['/rider', '/admin', '/checkout', '/account/rewards']) {
    const r = await outcome(asShop, path)
    expect(r.status === 403 || r.path !== path, `shop on ${path}`).toBe(true)
  }
  for (const path of ['/vendor', '/admin', '/checkout']) {
    const r = await outcome(asRider, path)
    expect(r.status === 403 || r.path !== path, `rider on ${path}`).toBe(true)
  }
  for (const [who, p] of Object.entries({ nosy: asNosy, shop: asShop, rider: asRider })) {
    await p.goto(`/orders/${o.id}`)
    await expect(p.locator('body'), who).not.toContainText(o.number)
    for (const path of [
      `/api/orders/${o.id}/tracking`,
      `/api/orders/${o.id}/pickup-map`,
      `/api/vendor/orders/${o.id}/rider-map`,
      `/orders/${o.id}/receipt`,
    ]) {
      const r = await p.request.get(path, { maxRedirects: 0 })
      const text = r.status() < 300 ? await r.text() : ''
      expect(text, `${who} on ${path}`).not.toMatch(/"lat"|%PDF|CRD-/)
    }
  }
})

test('the timers and the payment messages refuse strangers', async ({ request }) => {
  for (const path of ['/api/jobs/run-all', '/api/jobs/health'])
    for (const headers of [undefined, { authorization: 'Bearer wrong' }])
      expect((await request.get(path, { headers })).status(), path).toBe(401)
  const fake = await request.post('/api/webhooks/paystack', {
    headers: { 'x-paystack-signature': 'f'.repeat(128) },
    data: { event: 'charge.success', data: { reference: 'CRG-1', amount: 100 } },
  })
  expect(fake.status()).toBe(401)
})

test('the page itself is locked down: headers, cookies, and no keys in the code', async ({
  open,
}) => {
  const p = await open(await person('Aisha Bello'))
  const r = (await p.goto('/'))!
  const h = r.headers()
  expect(h['content-security-policy']).toMatch(/script-src[^;]*'nonce-/)
  expect(h['content-security-policy']).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/)
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(h['x-content-type-options']).toBe('nosniff')
  expect(h['referrer-policy']).toBeTruthy()
  const session = (await p.context().cookies()).filter((c) => /auth|session|sb-/i.test(c.name))
  expect(session.length).toBeGreaterThan(0)
  for (const c of session) expect(c, c.name).toMatchObject({ httpOnly: true, sameSite: 'Lax' })
  const html = await r.text()
  expect(html).not.toMatch(/eyJhbGciOi|sb_secret|sk_(test|live)_|SERVICE_ROLE|127\.0\.0\.1:54321/)
})
