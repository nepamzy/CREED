import { enter, expect, order, PASSWORD, person, rider, shop, signIn, test } from './kit'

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

test('five wrong passwords and the guessing is over; the owner still gets in on their own phone', async ({
  open,
}) => {
  const who = await person('Aisha Bello')
  const own = await open(who)
  const p = await open(null, { start: '/login' })
  const say = (text: string) => p.locator('form').getByText(text)
  for (let n = 1; n <= 5; n++) {
    await enter(p, who.email, `Wrong-${n}-Guess`)
    await expect(say('Email or password is incorrect.')).toBeVisible()
    await p.reload() // so that the next answer is a new one
  }
  await enter(p, who.email, PASSWORD)
  await expect(say('Too many attempts.')).toBeVisible()
  // the neighbour behind the same address is not locked out with them
  await signIn(p, await person('Musa Ibrahim'))
  // and the owner of the account comes in as always
  await own.context().clearCookies({ name: /session/ })
  await signIn(own, who)
  await own.goto('/account')
  await expect(own.locator('main')).toContainText('Aisha')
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
    for (const headers of [
      {},
      { authorization: 'Bearer wrong' },
      { 'user-agent': 'vercel-cron/1.0', 'x-vercel-cron': '1' },
    ] as Record<string, string>[])
      expect((await request.get(path, { headers })).status(), path).toBe(401)
  const fake = await request.post('/api/webhooks/paystack', {
    headers: { 'x-paystack-signature': 'f'.repeat(128) },
    data: { event: 'charge.success', data: { reference: 'CRG-1', amount: 100 } },
  })
  expect(fake.status()).toBe(401)
})

test('programs that try the doors of other software find nothing', async ({ request }) => {
  for (const path of [
    '/.env',
    '/.git/config',
    '/wp-login.php',
    '/phpmyadmin/index.php',
    '/api/.env.local',
    // a photo has one address; a made-up one costs no work
    '/_next/image?url=%2Fbrand%2Fcroc.png&w=640&q=75',
    '/api/products/00000000-0000-4000-8000-000000000000/image?w=9999',
  ]) {
    const r = await request.get(path, { maxRedirects: 0 })
    expect(r.status(), path).toBe(404)
    expect(await r.text(), path).not.toMatch(/SUPABASE|PAYSTACK|node_modules|at .*\.js:/)
  }
})

test('who knows the address of the database gets no further there', async ({ request }) => {
  const at = process.env.SUPABASE_URL!
  // this key opens nothing by itself, but a thief might find it
  const headers = { apikey: process.env.SUPABASE_PUBLISHABLE_KEY! }
  const email = `past-the-app-${Date.now()}@creed.test`
  for (const [path, data] of [
    ['signup', { email, password: PASSWORD, data: { adult_declared: true } }],
    ['signup', { data: {} }],
    ['otp', { email, create_user: true, data: { adult_declared: true } }],
  ] as const) {
    const r = await request.post(`${at}/auth/v1/${path}`, { headers, data })
    expect(r.status(), path).toBeGreaterThanOrEqual(400)
    expect(await r.text(), path).toMatch(/disabled|not allowed/i)
  }
  for (const path of ['orders?select=*', 'profiles?select=*', 'rpc/who_am_i', '']) {
    const r = await request.get(`${at}/rest/v1/${path}`, { headers })
    expect([401, 403], path).toContain(r.status())
  }
})

test('somebody who finds a hole knows where to tell us', async ({ request }) => {
  const r = await request.get('/.well-known/security.txt')
  expect(r.headers()['content-type']).toContain('text/plain')
  const text = await r.text()
  expect(text).toMatch(/^Contact: https?:\/\/\S+\/contact$/m)
  const until = new Date(/^Expires: (.+)$/m.exec(text)![1]!).getTime() - Date.now()
  expect(until / 86_400_000).toBeGreaterThan(170)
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
  expect(html).not.toMatch(
    /eyJhbGciOi|sb_secret|[sr]k_(test|live)_|SERVICE_ROLE|127\.0\.0\.1:54321/,
  )
})
