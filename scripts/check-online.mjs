#!/usr/bin/env node
// Knocks on the finished app from outside, the way a stranger would, and says which door stands open. Changes nothing.
//
//   node scripts/check-online.mjs https://your-address
//
// With SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY it also knocks on the database directly, as somebody who found that key would.
const site = (process.argv[2] ?? '').replace(/\/+$/, '')
if (!/^https?:\/\/[^/\s]+$/.test(site)) {
  console.error('usage: node scripts/check-online.mjs https://your-address')
  process.exit(1)
}
const local = /^http:\/\/(127\.0\.0\.1|localhost):/.test(site)

let wrong = 0
async function look(text, test) {
  let said
  try {
    said = await test()
  } catch (e) {
    said = String(e.cause?.message ?? e.message)
  }
  if (said !== true) wrong++
  console.log(
    `${said === true ? 'ok   ' : 'WRONG'} ${text}${said === true ? '' : `: ${said || 'no'}`}`,
  )
}
const knock = (path, init) =>
  fetch(path.startsWith('http') ? path : site + path, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    ...init,
  })
/** Every path answers with one of these. */
async function answers(paths, codes, init) {
  const bad = []
  for (const path of paths) {
    const r = await knock(path, init)
    if (!codes.includes(r.status)) bad.push(`${path} says ${r.status}`)
  }
  return !bad.length || bad.join(', ')
}

const front = await knock('/').catch(() => null)
const page = front ? await front.text() : ''
await look('the front page opens', () => front?.status === 200 && page.includes('Creed'))
await look('customers can look around', () =>
  answers(
    ['/products', '/vendors', '/deals', '/login', '/signup', '/sell', '/ride', '/contact'],
    [200],
  ),
)
await look('the pages come with their styles and scripts', async () => {
  const files = new Set(page.match(/\/_next\/static\/[^"'\\\s?]+\.(?:css|js|woff2)/g))
  if (![...files].some((f) => f.endsWith('.css'))) return 'no stylesheet on the front page'
  for (const file of files) {
    const r = await knock(file)
    const type = r.headers.get('content-type') ?? ''
    if (r.status !== 200 || !/css|javascript|font/.test(type)) return `${file} says ${r.status}`
  }
  return true
})
await look('search engines find their way', () => answers(['/robots.txt', '/sitemap.xml'], [200]))

await look('the browser is told what it may not do', () => {
  const h = (name) => front?.headers.get(name) ?? ''
  const csp = h('content-security-policy')
  const missing = [
    !/script-src 'self' 'nonce-[^']+' 'strict-dynamic'(;|$)/.test(csp) && 'scripts only from here',
    !/style-src 'self' 'nonce-/.test(csp) && 'styles only from here',
    !csp.includes("frame-ancestors 'none'") && 'nobody shows Creed inside another page',
    !h('strict-transport-security').includes('max-age=') && 'https only',
    h('x-content-type-options') !== 'nosniff' && 'no guessing of file types',
    !h('referrer-policy') && 'no addresses passed on',
    h('x-powered-by') && 'the name of the software',
  ].filter(Boolean)
  return !missing.length || missing.join(', ')
})
if (!local)
  await look('http leads to https', async () => {
    const r = await knock(site.replace(/^https/, 'http') + '/')
    return [301, 307, 308].includes(r.status) && /^https:/.test(r.headers.get('location') ?? '')
  })

await look('private pages ask who you are', async () => {
  const bad = []
  for (const path of [
    '/account',
    '/orders',
    '/checkout',
    '/vendor',
    '/rider',
    '/admin',
    '/admin/security',
  ]) {
    const r = await knock(path)
    const to = r.headers.get('location') ?? ''
    if (![302, 303, 307].includes(r.status) || !/\/(login|staff-login|signup)(\?|$)/.test(to))
      bad.push(`${path} says ${r.status}`)
  }
  return !bad.length || bad.join(', ')
})
await look('the jobs run for nobody who has no key', async () => {
  const strangers = [
    {},
    { authorization: 'Bearer ' },
    { authorization: 'Bearer undefined' },
    { 'user-agent': 'vercel-cron/1.0', 'x-vercel-cron': '1' },
  ]
  for (const headers of strangers)
    for (const [method, path] of [
      ['GET', '/api/jobs/run-all'],
      ['POST', '/api/jobs/run-all'],
      ['GET', '/api/jobs/health'],
    ]) {
      const { status } = await knock(path, { method, headers })
      if (![401, 404, 405].includes(status)) return `${method} ${path} says ${status}`
    }
  return true
})
await look('a false message from Paystack is refused', async () => {
  const body = JSON.stringify({
    event: 'charge.success',
    data: { reference: 'CRG-000000000000', amount: 100, currency: 'NGN', status: 'success' },
  })
  for (const headers of [{}, { 'x-paystack-signature': '0'.repeat(128) }]) {
    const { status } = await knock('/api/webhooks/paystack', { method: 'POST', body, headers })
    if (![400, 401, 403].includes(status))
      return status === 503 ? 'no Paystack key is set yet' : `it says ${status}`
  }
  return true
})
await look('no private file lies open', () =>
  answers(
    ['/.env', '/.env.local', '/.git/config', '/.git/HEAD', '/package.json', '/backup.sql'],
    [404],
  ),
)
await look('a finder of holes knows where to write', async () =>
  (await (await knock('/.well-known/security.txt')).text()).startsWith('Contact: '),
)

/** What must never be in anything a browser gets. */
const SECRET =
  /[sr]k_(live|test)_\w{8}|sb_secret_\w{8}|sbp_[0-9a-f]{8}|whsec_\w{8}|xkeysib-\w{8}|service_role|SUPABASE_DOOR_KEY|x-creed-door|BEGIN (EC |RSA )?PRIVATE KEY|[a-z]{20}\.supabase\.co/
await look('no key and no address of the database in what the browser gets', async () => {
  const files = new Set()
  for (const path of ['/', '/products', '/login', '/signup', '/sell', '/ride']) {
    const html = await (await knock(path)).text()
    const hit = html.match(SECRET)
    if (hit) return `${path} holds “${hit[0].slice(0, 12)}…”`
    for (const [file] of html.matchAll(/\/_next\/static\/[^"'\\\s?]+\.js/g)) files.add(file)
  }
  if (!files.size) return 'no scripts found on the pages'
  for (const file of files) {
    const hit = (await (await knock(file)).text()).match(SECRET)
    if (hit) return `${file} holds “${hit[0].slice(0, 12)}…”`
  }
  const maps = await Promise.all([...files].slice(0, 5).map((f) => knock(`${f}.map`)))
  // Vercel refuses these files itself, with 403
  return maps.every((r) => [403, 404].includes(r.status)) || 'the source code can be read (.js.map)'
})

const db = process.env.SUPABASE_URL?.replace(/\/+$/, '')
const apikey = process.env.SUPABASE_PUBLISHABLE_KEY
if (db && apikey) {
  const direct = (path, body) =>
    knock(db + path, {
      method: body ? 'POST' : 'GET',
      headers: { apikey, ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    })
  await look('nobody opens an account past the app', async () => {
    const email = `stranger-${Date.now()}@example.com`
    for (const [path, body] of [
      ['/auth/v1/signup', { email, password: 'Knock-Knock-77', data: { adult_declared: true } }],
      ['/auth/v1/signup', {}],
      ['/auth/v1/otp', { email, create_user: true }],
    ]) {
      const { status } = await direct(path, body)
      if (status < 400 || status >= 500) return `${path} says ${status}`
    }
    return true
  })
  await look('the database answers nobody without the door key', async () => {
    for (const [path, body] of [
      ['/rest/v1/orders?select=id&limit=1'],
      ['/rest/v1/vendors?select=id&limit=1'],
      ['/rest/v1/platform_settings?select=key&limit=1'],
      ['/rest/v1/rpc/who_am_i', {}],
    ]) {
      const { status } = await direct(path, body)
      if (![401, 403].includes(status)) return `${path.split('?')[0]} says ${status}`
    }
    return true
  })
}

console.log(wrong ? `${wrong} to look at` : 'every door is as it should be')
process.exitCode = wrong ? 1 : 0
