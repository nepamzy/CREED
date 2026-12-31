import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
const read = (f: string) => readFileSync(f, 'utf8')

/** The body of one function, without the ones around it. */
const body = (src: string, name: string) => {
  const from = src.search(new RegExp(`(async )?function ${name}\\b|const ${name} = async`))
  return from < 0 ? '' : src.slice(from, src.indexOf('\n}\n', from))
}

// Every HTTP address must check its caller in its own code: route handlers are outside the page layouts.
describe('every API route checks who is calling', () => {
  const routes = walk('src/app/api').filter((f) => f.endsWith('route.ts'))
  it('there are routes to check', () => expect(routes.length).toBeGreaterThanOrEqual(10))

  // Open to everybody on purpose. Each one is limited per address and says nothing private.
  const OPEN = [
    'src/app/api/health/route.ts', // says only ok or not ok
    'src/app/api/products/[id]/image/route.ts', // photos of items that are on sale
    'src/app/api/vendors/[slug]/banner/route.ts', // banners of open shops
    'src/app/api/track/route.ts', // counts a visit: a kind, a short source and a device type
    'src/app/api/search/route.ts', // suggestions while typing, the same for everybody
    'src/app/api/reviews/[id]/photo/route.ts', // the photo of a published review
  ]
  const jobs = read('src/server/jobs/auth.ts')
  const jobsChecked = /JOBS_SECRET/.test(jobs) && /timingSafeEqual/.test(jobs)
  // the signature of the session is checked in the app, whether it is still open in the database with every question
  const sessionChecked = /auth\.getClaims\(\)/.test(
    read('src/server/modules/identity-and-access/session.ts'),
  )
  const searchLimited = /allowSearch = async \(\) => crowdLimit\(/.test(
    read('src/server/modules/shop/queries.ts'),
  )

  for (const file of routes)
    it(file, () => {
      const src = read(file)
      if (OPEN.includes(file)) {
        expect(/crowdLimit\(/.test(src) || (searchLimited && /allowSearch\(/.test(src))).toBe(true)
        expect(src).not.toMatch(/process\.env|NODE_ENV|\.version/)
        return
      }
      expect(
        (/jobAuthorized\(/.test(src) && jobsChecked) || // timers: a secret, compared in constant time
          /fromPaystack\(/.test(src) || // Paystack: signed over the whole message
          /checkAccess\(/.test(src) || // people: the one place that decides who may do what
          (/await loadSession\(\)/.test(src) && sessionChecked),
        `${file} does not check who is calling`,
      ).toBe(true)
      // who only shows a session asks the database as that person, never with the master key
      if (/loadSession\(\)/.test(src)) expect(src).not.toMatch(/createSupabaseServiceClient/)
    })
})

// Whatever writes something others see, sends a message or costs money is limited per person (and refuses when the
// counter cannot be read). The numbers are floors: taking a limit away should be a decision made here as well.
describe('limits where people create things or cause costs', () => {
  const FLOORS: Record<string, number> = {
    'src/server/modules/identity-and-access/actions.ts': 5,
    'src/server/modules/riders/actions.ts': 6,
    'src/server/modules/riders/bank-actions.ts': 2,
    'src/server/modules/riders/handoff-actions.ts': 2,
    'src/server/modules/engagement/actions.ts': 5,
    'src/server/modules/vendors-and-catalogue/actions.ts': 1,
    'src/server/modules/vendors-and-catalogue/my-shop.ts': 1, // every change a shop makes goes through here
    'src/server/modules/vendors-and-catalogue/bank-actions.ts': 2,
    'src/server/modules/support/actions.ts': 3,
    'src/server/modules/cart-and-checkout/actions.ts': 3,
    'src/server/modules/customer/actions.ts': 2,
    'src/server/modules/payments/actions.ts': 1,
    'src/server/modules/payments/start.ts': 1, // every payment that is started, orders and sponsored places
    'src/server/modules/orders-and-state-machine/actions.ts': 1,
    'src/server/modules/orders-and-state-machine/qr-actions.ts': 1,
    'src/server/modules/shop/actions.ts': 1,
    'src/server/modules/payments/came-back.ts': 1, // the way back from Paystack, by the route and by "My orders"
    'src/app/api/orders/[id]/tracking/route.ts': 1,
  }
  for (const [file, floor] of Object.entries(FLOORS))
    it(`${file}: at least ${floor}`, () =>
      expect((read(file).match(/(rate|crowd)Limit\(/g) ?? []).length).toBeGreaterThanOrEqual(floor))
})

// MTN and Airtel put thousands of phones behind one address. A tight limit for an address shuts the door on a whole neighbourhood; the
// tight one belongs to the account, the e-mail or the code.
describe('a limit for an internet address leaves room for a crowd', () => {
  const files = walk('src').filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
  const limits = files.flatMap((f) =>
    [...read(f).matchAll(/crowdLimit\(\s*'([\w-]+)',\s*(\d+),\s*([\d_]+)/g)].map((m) => ({
      what: m[1]!,
      perHour: (Number(m[3]!.replaceAll('_', '')) * 3600) / Number(m[2]),
    })),
  )
  // the one for signing in lives in the database, where only a wrong password stays counted
  const door = read('supabase/migrations/20261223000200_doors.sql').match(
    /'door:place:' \|\| p_place, (\d+), (\d+)\)/,
  )
  if (door) limits.push({ what: 'login', perHour: (Number(door[2]) * 3600) / Number(door[1]) })
  it('there are limits to check', () => expect(limits.length).toBeGreaterThanOrEqual(14))
  for (const { what, perHour } of limits)
    it(`${what}: ${perHour} an hour`, () => expect(perHour).toBeGreaterThanOrEqual(50))
  for (const what of ['signup', 'login', 'confirm-code'])
    it(`${what}: enough for a launch day`, () =>
      expect(limits.find((l) => l.what === what)?.perHour).toBeGreaterThanOrEqual(500))
  it('the address is read in one place only', () =>
    expect(files.filter((f) => /x-forwarded-for|x-real-ip/.test(read(f)))).toEqual([
      'src/server/modules/identity-and-access/security.ts',
    ]))
})

// A server action is a public address too. Each one checks its caller itself, or through a helper that is checked below.
describe('every server action checks who is calling', () => {
  const OPEN = new Set([
    'signUpAction', // the three doors to a new account (limited by address and e-mail)
    'signUpShopAction',
    'signUpRiderAction',
    'signInAction',
    'resendConfirmationAction', // never says whether an account exists
    'confirmEmailCodeAction', // eight tries in 15 minutes
    'requestPasswordResetAction',
    'resetPasswordAction', // five tries for one code
    'choosePasswordAction', // needs the link from an email, which /auth/reset has checked and put into a locked cookie
    'signOutAction', // ends the caller's own session
    'verifySignInAction', // finishes the second step of the session that started it
    'submitContactAction', // the contact form
    'typedSignatureEnabled', // answers yes or no
    'chooseAreaAction', // remembers an area in a cookie
    'areaSpotsAction', // the public list of known places in an area
    'namePlaceForShopAction', // names a point in Kaduna for somebody signing up a shop, with limits
    'addToCartAction', // a visitor's cart lives in a cookie; signed in, the database checks
    'setQuantityAction',
    'codeOwnerAction', // the shop sign-up names the owner of an invite code, with a limit
  ])
  const HELPERS: Record<string, [string, string]> = {
    myShop: ['src/server/modules/vendors-and-catalogue/my-shop.ts', 'gate('],
    whose: ['src/server/modules/vendors-and-catalogue/promote-actions.ts', 'myShop('],
    asCustomer: ['src/server/modules/shop/actions.ts', 'checkAccess('],
    caseRpc: ['src/server/modules/support/actions.ts', 'gate('],
  }
  for (const [name, [file, check]] of Object.entries(HELPERS))
    it(`the helper ${name} checks`, () => expect(body(read(file), name)).toContain(check))

  const files = walk('src/server/modules').filter((f) => /actions\.ts$/.test(f))
  it('there are action files to check', () => expect(files.length).toBeGreaterThanOrEqual(18))
  const checks = new RegExp(
    `\\b(gate|gateOrRedirect|checkAccess|loadPrincipal|${Object.keys(HELPERS).join('|')})\\(`,
  )
  for (const file of files) {
    const src = read(file)
    for (const [, name] of src.matchAll(/\nexport async function (\w+)/g))
      if (!OPEN.has(name!))
        it(`${file.replace('src/server/modules/', '')} :: ${name}`, () =>
          expect(body(src, name!), `${name} does not check who is calling`).toMatch(checks))
  }
})

// The timers run alone and their logs are kept: names, counts, ids and error codes, never what somebody wrote or where they are.
describe('the logs of the timers hold nothing private', () => {
  for (const file of walk('src/app/api/jobs').filter((f) => f.endsWith('route.ts')))
    it(file, () => {
      for (const call of read(file).match(/logger\.(info|warn|error)\([^)]*\)/g) ?? [])
        expect(call).not.toMatch(
          /\b(body|link|token|signature|lat|lng|latitude|longitude|secret|authorization)\b/i,
        )
    })
})
