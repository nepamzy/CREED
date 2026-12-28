import { createCipheriv, createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import {
  devices,
  expect,
  test as base,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test'
import { createClient } from '@supabase/supabase-js'
import * as OTPAuth from 'otpauth'
import pg from 'pg'
import { PNG } from 'pngjs'
import QRCode from 'qrcode'
import { letters } from '../random'

/** What every story needs: people, shops and riders in the LOCAL database, and phones that report every error. */

if (existsSync('.env.local'))
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1]! in process.env)) process.env[m[1]!] = m[2]!
  }
const DATABASE =
  process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'
if (!/@(127\.0\.0\.1|localhost):/.test(DATABASE)) throw new Error('only for the local database')

export { expect }
export const PASSWORD = 'zobo-Two-9-Nights'
export const tag = () => letters(6)

const pool = new pg.Pool({ connectionString: DATABASE, max: 3 })
export const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows
export const one = async (sql: string, args: unknown[] = []) => (await q(sql, args))[0]
/** Does something in the database as this person, the way the app would. */
export async function asPerson(id: string, sql: string, args: unknown[] = []) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({
        sub: id,
        role: 'authenticated',
        aal: 'aal2',
        amr: [{ method: 'totp', timestamp: Math.floor(Date.now() / 1000) }],
      }),
    ])
    await c.query('set local role authenticated')
    const r = await c.query(sql, args)
    await c.query('commit')
    return r.rows[0]?.r
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally {
    c.release()
  }
}

const api = (key: string) =>
  createClient(process.env.SUPABASE_URL!, key, {
    global: { headers: { 'x-creed-door': process.env.SUPABASE_DOOR_KEY ?? '' } },
    auth: { persistSession: false, autoRefreshToken: false },
  })

// ---- people -------------------------------------------------------------------------------------------------------

/** One signature for everybody: the saved picture and what `draw` puts on the screen are the same line. */
const LINE: [number, number][] = [
  [0.15, 0.6],
  [0.25, 0.2],
  [0.35, 0.7],
  [0.5, 0.3],
  [0.62, 0.75],
  [0.75, 0.25],
  [0.88, 0.6],
]
function signaturePng() {
  const [w, h] = [600, 440]
  const png = new PNG({ width: w, height: h })
  png.data.fill(255)
  for (let k = 1; k < LINE.length; k++) {
    const [[ax, ay], [bx, by]] = [LINE[k - 1]!, LINE[k]!]
    for (let t = 0; t <= 1; t += 0.002)
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const x = Math.round((ax + (bx - ax) * t) * w) + dx
          const y = Math.round((ay + (by - ay) * t) * h) + dy
          png.data.set([17, 17, 17], (y * w + x) * 4)
        }
  }
  return PNG.sync.write(png)
}

/** The app's own way to keep a phone number (AES-256-GCM); the module itself only opens inside the server. */
function sealed(text: string) {
  const id = process.env.BANK_DATA_KEY_ID!
  const key = process.env.BANK_DATA_KEYS!.split(',').find((k) => k.startsWith(`${id}:`))!
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', Buffer.from(key.slice(id.length + 1), 'base64'), iv)
  c.setAAD(Buffer.from('creed-market:bank-account-number:v1'))
  const out = Buffer.concat([c.update(text, 'utf8'), c.final(), c.getAuthTag()])
  return `v1.${id}.${iv.toString('base64url')}.${out.toString('base64url')}`
}

export type Person = { id: string; email: string; name: string; secret?: string }

export async function person(
  name: string,
  o: { role?: string; signature?: boolean } = {},
): Promise<Person> {
  const email = `${name.split(' ')[0]!.toLowerCase()}-${tag()}${tag()}@example.test`
  const { data, error } = await api(process.env.SUPABASE_SERVICE_ROLE_KEY!).auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  })
  if (error) throw error
  const id = data.user.id
  await q(`update public.profiles set display_name=$2 where id=$1`, [id, name])
  await q(
    `insert into public.profile_details (user_id, full_name, phone_cipher, birthday) values ($1,$2,$3,'1998-03-14')
     on conflict (user_id) do nothing`,
    [id, name, sealed(`+234803${randomInt(1_000_000, 9_999_999)}`)],
  )
  if (o.role && o.role !== 'customer') {
    await q(
      `update public.role_assignments set status='revoked', revoked_at=now() where user_id=$1 and role='customer'`,
      [id],
    )
    await q(`insert into public.role_assignments (user_id, role) values ($1,$2::public.app_role)`, [
      id,
      o.role,
    ])
  }
  if (o.signature !== false)
    await q(`insert into public.user_signatures (user_id, png) values ($1,$2)`, [
      id,
      signaturePng(),
    ])
  return { id, email, name }
}

const codeOf = (secret: string) =>
  new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret) }).generate()
/** The next code when this one is about to end. */
export async function authenticatorCode(secret: string) {
  const left = 30 - (Math.floor(Date.now() / 1000) % 30)
  if (left <= 2) await new Promise((r) => setTimeout(r, (left + 1) * 1000))
  return codeOf(secret)
}

/** Somebody of the team, who already has an authenticator on their phone. */
export async function staff(role: 'platform_admin' | 'support_agent' | 'finance_admin') {
  const p = await person(`Team ${role}`, { role })
  const c = api(process.env.SUPABASE_PUBLISHABLE_KEY!)
  const signIn = await c.auth.signInWithPassword({ email: p.email, password: PASSWORD })
  if (signIn.error) throw signIn.error
  const made = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Phone' })
  if (made.error) throw made.error
  const secret = made.data.totp.secret
  const done = await c.auth.mfa.challengeAndVerify({
    factorId: made.data.id,
    code: await authenticatorCode(secret),
  })
  if (done.error) throw done.error
  return { ...p, secret }
}

const areaId = async (slug: string) =>
  (await one(`select id from public.areas where slug=$1`, [slug])).id as string

export type Shop = {
  id: string
  slug: string
  name: string
  owner: Person
  items: { id: string; name: string; price: number }[]
}
/** An open shop with items on its shelves. Prices in naira. */
export async function shop(
  o: { category?: string; items?: [string, number][]; name?: string; area?: string } = {},
): Promise<Shop> {
  // Creed offers delivery once it has a rider
  if (
    !(await q(`select 1 from public.rider_profiles where status='approved' and in_pool limit 1`))
      .length
  )
    await rider()
  const owner = await person('Hauwa Garba', { role: 'vendor_owner' })
  const name = o.name ?? `Shop ${tag()}`
  const v = await one(
    `insert into public.vendors (name, slug, status, category_id, owner_id, pickup_location_text, prep_minutes, area_id, lat, lng, description, contact_phone)
     select $1, $2, 'approved', c.id, $3, 'Shop 12, Ahmadu Bello Way', 15, a.id, a.lat, a.lng, 'Good things at a fair price, every day.', '+2348031234567'
       from public.categories c, public.areas a where c.slug=$4 and a.slug=$5 returning id, slug`,
    [name, `s-${tag()}${tag()}`, owner.id, o.category ?? 'clothing', o.area ?? 'city-centre'],
  )
  await q(
    `insert into public.vendor_staff (vendor_id, user_id, staff_role) values ($1,$2,'owner')`,
    [v.id, owner.id],
  )
  await q(
    `insert into public.store_hours (vendor_id, weekday, opens, closes) select $1, d, '00:00', '23:59:59' from generate_series(0,6) d`,
    [v.id],
  )
  const items = []
  for (const [item, naira] of o.items ?? [[`Ankara ${tag()}`, 5000]]) {
    const r = await one(
      `insert into public.products (vendor_id, name, price_kobo, stock_quantity, status, is_available, category_id, description)
       select $1, $2, $3, 20, 'active', true, category_id, 'Six yards.' from public.vendors where id=$1 returning id`,
      [v.id, item, naira * 100],
    )
    items.push({ id: r.id as string, name: item, price: naira })
  }
  return { id: v.id, slug: v.slug, name, owner, items }
}

/** A rider Creed has accepted. */
export async function rider(name = 'Musa Danjuma', o: { terms?: boolean } = {}) {
  const p = await person(name, { role: 'rider' })
  await q(
    `insert into public.rider_profiles (user_id, status, full_name, contact_phone, in_pool, vehicle_type, plate, area_id)
     values ($1,'approved',$2,'+2348031112233',true,'motorcycle','KAD 12 AB',$3)`,
    [p.id, name, await areaId('city-centre')],
  )
  if (o.terms !== false)
    await q(
      `insert into public.rider_terms_acknowledgements (user_id, version)
     select $1, value #>> '{}' from public.platform_settings where key='rider_terms_current_version'`,
      [p.id],
    )
  return p
}

export async function address(who: Person, area = 'barnawa') {
  const a = await one(
    `insert into public.customer_addresses (user_id, label, area_id, street, landmark, receiver_name, receiver_phone_cipher, lat, lng, is_default)
     select $1, 'Home', a.id, '14 Sardauna Crescent', 'Behind the filling station', $2, $3, a.lat, a.lng, true
       from public.areas a where a.slug=$4 returning id`,
    [who.id, who.name, sealed('+2348035550123'), area],
  )
  return a.id as string
}

/** An order that is already there: paid now, or to be paid at the door. */
export async function order(
  who: Person,
  s: Shop,
  o: { how?: 'delivery' | 'pickup'; door?: boolean; unpaid?: boolean; item?: number } = {},
) {
  const how = o.how ?? 'delivery'
  await asPerson(who.id, `select public.cart_add_item($1, 1, '{}'::uuid[], false) r`, [
    s.items[o.item ?? 0]!.id,
  ])
  const to =
    how === 'delivery'
      ? ((await one(`select id from public.customer_addresses where user_id=$1`, [who.id]))?.id ??
        (await address(who)))
      : null
  const made = await asPerson(who.id, `select public.create_orders($1::jsonb, $2, $3, $4) r`, [
    JSON.stringify({ [s.id]: how }),
    to,
    `e2e-${randomUUID()}`,
    Boolean(o.door),
  ])
  const { id, order_number: number } = made.orders[0]
  if (!o.door && !o.unpaid) {
    const pay = await asPerson(who.id, `select public.payment_prepare($1) r`, [id])
    await q(`select public.payment_apply_event($1,'charge.success',$2,$3,'NGN','{}'::jsonb)`, [
      `e2e-${randomUUID()}`,
      pay.reference,
      pay.amount_kobo,
    ])
  }
  return { id: id as string, number: number as string }
}
/** Takes a paid order from the shelf to the customer's door, the way the three of them would. */
/** Photos of a parcel put straight in, for stories where taking them is not what is looked at. */
export const photos = (order: string, ...stages: ('packed' | 'handover')[]) =>
  q(
    `insert into app_private.delivery_photos (order_id, stage, jpeg, taken_by)
     select $1, s, decode('ffd8ffe000104a464946' || repeat('00', 600), 'hex'), gen_random_uuid()
       from unnest($2::text[]) s on conflict do nothing`,
    [order, stages],
  )

/** A shop whose physical shop Creed has seen, and that takes its money before delivery. */
export const paysFirst = (shop: string) =>
  q(
    `insert into public.shop_premises (vendor_id, address, shop_number, upfront_percent, approved_at, upfront_only)
     values ($1, 'Ahmadu Bello Way', '4', 100, now(), true)`,
    [shop],
  )

/** Takes a photo of a parcel on the screen in front of the person, and waits until it shows. */
export async function takePhoto(where: Locator, ask: RegExp, shows: RegExp) {
  await where.getByLabel(ask).setInputFiles({
    name: 'parcel.png',
    mimeType: 'image/png',
    buffer: PNG.sync.write(new PNG({ width: 640, height: 480 })),
  })
  await expect(where.getByRole('img', { name: shows })).toBeVisible()
}

export async function toTheDoor(
  o: { id: string },
  s: Shop,
  carrier: Person,
  { arrived = true, collected = false } = {},
) {
  const as = (who: Person, call: string, ...args: unknown[]) =>
    asPerson(who.id, `select public.${call} r`, args)
  await q(`update public.orders set status='AWAITING_RIDER' where id=$1`, [o.id])
  await as(carrier, 'rider_go_active()')
  const a = await as(carrier, 'rider_accept_order($1)', o.id)
  // the call before going, and the photos of the parcel
  await as(carrier, 'delivery_call_yes($1)', o.id)
  await photos(o.id, 'packed')
  const { token } = await as(s.owner, 'vendor_issue_pickup_token($1)', o.id)
  await as(carrier, 'rider_confirm_pickup($1)', token)
  if (collected) return
  await photos(o.id, 'handover')
  await as(carrier, 'rider_start_route($1)', a.assignment_id)
  if (arrived) await as(carrier, 'rider_tap_arrived($1)', a.assignment_id)
}
export const statusOf = async (id: string) =>
  (await one(`select status from public.orders where id=$1`, [id])).status as string

// ---- phones and computers -----------------------------------------------------------------------------------------

type Look = {
  desk?: boolean
  width?: number
  at?: { lat: number; lng: number }
  start?: string
  /** the text of a QR code that the camera of this phone looks at */
  camera?: string
  /** a phone this person has never signed in on */
  strange?: boolean
}
/** Gives the phone its number and lets the account know it, as if the person had signed in on it before. */
async function theirOwn(context: BrowserContext, baseURL: string, who: Person) {
  const value = randomBytes(32).toString('base64url')
  await context.addCookies([
    {
      name: '__Host-creed-device',
      value,
      domain: new URL(baseURL).hostname,
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'Lax',
    },
  ])
  await q(
    `insert into app_private.known_devices (user_id, device, name) values ($1,$2,'Chrome on Android')`,
    [who.id, createHash('sha256').update(value).digest('hex')],
  )
}
/** A film of a QR code. Chromium plays it in place of a real camera, and only when its path is plain letters. */
function film(text: string, folder: string) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const side = 480
  const cell = Math.floor((side - 80) / modules.size)
  const edge = Math.floor((side - cell * modules.size) / 2)
  const light = Buffer.alloc(side * side, 235)
  for (let y = 0; y < cell * modules.size; y++)
    for (let x = 0; x < cell * modules.size; x++)
      if (modules.get(Math.floor(y / cell), Math.floor(x / cell)))
        light[(y + edge) * side + x + edge] = 16
  const frame = Buffer.concat([Buffer.from('FRAME\n'), light, Buffer.alloc((side * side) / 2, 128)])
  const path = join(folder, 'film.y4m')
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from(`YUV4MPEG2 W${side} H${side} F5:1 Ip A1:1 C420jpeg\n`),
      ...Array<Buffer>(5).fill(frame),
    ]),
  )
  return path
}
/** Things a browser complains about that are not the app's fault: map tiles and the hosting's counter are not reachable here. */
const FOREIGN = /ERR_TUNNEL|ERR_NAME|ERR_CONNECTION|ERR_BLOCKED|tile|arcgis|_vercel|insights/i

export const test = base.extend<{
  /** A phone (or `desk`) of somebody, already signed in. The test fails when a page on it reports an error. */
  open: (who?: Person | null, look?: Look) => Promise<Page>
}>({
  open: async ({ browser, playwright }, run, info) => {
    const contexts: BrowserContext[] = []
    const own: Browser[] = []
    const films: string[] = []
    const pages: [string, Page][] = []
    const errors: string[] = []
    await run(async (who = null, look = {}) => {
      if (look.camera) {
        films.push(mkdtempSync(join(tmpdir(), 'creed-film-')))
        own.push(
          await playwright.chromium.launch({
            ...info.project.use.launchOptions,
            args: [
              '--use-fake-ui-for-media-stream',
              '--use-fake-device-for-media-stream',
              `--use-file-for-fake-video-capture=${film(look.camera, films.at(-1)!)}`,
            ],
          }),
        )
      }
      const context = await (look.camera ? own.at(-1)! : browser).newContext({
        baseURL: info.project.use.baseURL,
        ...(look.desk
          ? { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } }
          : { ...devices['Pixel 5'], viewport: { width: look.width ?? 390, height: 800 } }),
        serviceWorkers: 'block',
        reducedMotion: 'reduce',
        // every phone has its own address, so the limits per address do not add up over the tests
        extraHTTPHeaders: {
          'x-forwarded-for': `10.${randomInt(250)}.${randomInt(250)}.${randomInt(250)}`,
        },
        ...(look.at && {
          permissions: ['geolocation'],
          geolocation: { latitude: look.at.lat, longitude: look.at.lng, accuracy: 10 },
        }),
      })
      contexts.push(context)
      const page = await context.newPage()
      const label = who?.name ?? 'visitor'
      pages.push([label, page])
      page.on('pageerror', (e) => errors.push(`${label} on ${page.url()}: ${e.message}`))
      page.on('console', (m) => {
        const from = `${m.text()} ${m.location().url}`
        if (m.type() === 'error' && !FOREIGN.test(from) && !/status of 4\d\d/.test(from))
          errors.push(`${label} on ${page.url()}: ${m.text()}`)
      })
      if (who) {
        if (!look.strange) await theirOwn(context, info.project.use.baseURL!, who)
        await signIn(page, who)
      }
      if (look.start) await page.goto(look.start)
      return page
    })
    // when a story stops, every phone in it is photographed
    if (info.status !== info.expectedStatus)
      for (const [i, [name, p]] of pages.entries()) {
        const path = info.outputPath(`${i + 1}-${name.replace(/\W+/g, '-')}.png`)
        await p.screenshot({ path, fullPage: true, timeout: 5000 }).catch(() => {})
      }
    await Promise.all(contexts.map((c) => c.close()))
    await Promise.all(own.map((b) => b.close()))
    for (const f of films) rmSync(f, { recursive: true, force: true })
    expect(errors, 'errors in the browser').toEqual([])
  },
})

/** Types the two boxes of the sign-in page and sends them. */
export async function enter(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

export async function signIn(page: Page, who: Person) {
  await page.goto('/login')
  await enter(page, who.email, PASSWORD)
  await page.waitForURL((u) => !u.pathname.startsWith('/login'))
  if (who.secret) {
    await page.waitForURL(/\/mfa\/challenge/)
    await page.getByLabel('6-digit code').fill(await authenticatorCode(who.secret))
    const verify = page.getByRole('button', { name: 'Verify' })
    if (await verify.isVisible().catch(() => false)) await verify.click().catch(() => {})
    await page.waitForURL((u) => !u.pathname.startsWith('/mfa'))
  }
}

/** Signs with a finger in the first empty box inside `where`, and waits until the app has kept it. */
export async function draw(page: Page, where: Page | Locator = page) {
  const box = where.locator('canvas:visible').first()
  const kept = where.getByText('We have your signature.')
  const before = await kept.count()
  await box.scrollIntoViewIfNeeded()
  const b = (await box.boundingBox())!
  const at = ([x, y]: [number, number]) => [b.x + b.width * x, b.y + b.height * y] as const
  await page.mouse.move(...at(LINE[0]!))
  await page.mouse.down()
  for (const point of LINE.slice(1)) await page.mouse.move(...at(point), { steps: 12 })
  await page.mouse.up()
  await expect(kept).toHaveCount(before + 1)
}

type Mail = { subject: string; html: string; text: string; at: string }
const mails = async (to: string): Promise<Mail[]> => {
  const sink = process.env.MAIL_SINK_URL ?? 'http://127.0.0.1:54326'
  return (await fetch(`${sink}/messages?to=${encodeURIComponent(to)}`)).json()
}
/** The newest e-mail to this address, as text (the local mail catcher keeps everything). */
export const mailed = async (to: string) => JSON.stringify((await mails(to)).at(-1) ?? '')
const codeIn = (mail: string) =>
  /\b(\d{6,8})\b/.exec(mail.replace(/https?:[^\s"']+|#[0-9a-f]{6}|\d+px/gi, ''))?.[1] ?? ''
/** The code in it. */
export async function mailedCode(to: string) {
  let code = ''
  await expect(async () => {
    code = codeIn(await mailed(to))
    expect(code).not.toBe('')
  }).toPass({ timeout: 20_000 })
  return code
}
/** Waits until so many e-mails with this subject have come, and gives the newest: its text, its code, and its link to `path`. */
export async function mailAbout(to: string, subject: RegExp, path = '/', count = 1) {
  let mail: Mail | undefined
  await expect(async () => {
    const right = (await mails(to)).filter((m) => subject.test(m.subject))
    expect(right.length, `e-mails about ${subject}`).toBeGreaterThanOrEqual(count)
    mail = right.at(-1)
  }).toPass({ timeout: 20_000 })
  const { html, text } = mail!
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replaceAll('&amp;', '&'))
  return {
    text,
    code: codeIn(JSON.stringify({ html, text })),
    link: links.find((l) => new URL(l).pathname.startsWith(path)) ?? '',
  }
}

/** The part all three doors share: who you are, your birthday and a password. It ends where the code from the mail is asked. */
export async function askAccount(
  page: Page,
  name: string,
  button: string,
  o: { email?: string; password?: string } = {},
) {
  const email = o.email ?? `${name.split(' ')[0]!.toLowerCase()}-${tag()}${tag()}@example.test`
  const box = (label: string) => page.getByLabel(label, { exact: true })
  await box('Your name').fill(name)
  await box('Phone number').fill(`0803 ${randomInt(100, 999)} ${randomInt(1000, 9999)}`)
  await box('Email').fill(email)
  await page.locator('input[name=password]').fill(o.password ?? PASSWORD)
  await box('Day you were born').fill('14')
  await box('Month you were born').selectOption({ label: 'March' })
  await box('Year you were born').fill('1998')
  await page.locator('input[name=agree]').check()
  await page.getByRole('button', { name: button }).click()
  await page.getByTestId('email-code').waitFor()
  return email
}

/** The whole door, with the code from the mail. */
export async function signUp(page: Page, name: string, button: string) {
  const email = await askAccount(page, name, button)
  await confirmWith(page, await mailedCode(email))
  return email
}
/** Types the code of a new account and waits until the page moves on. */
export async function confirmWith(page: Page, code: string) {
  const from = page.url()
  await page.locator('input[name=code]').first().fill(code)
  const go = page.getByRole('button', { name: 'Confirm and continue' })
  if (await go.isEnabled().catch(() => false)) await go.click().catch(() => {})
  await page.waitForURL((u) => u.href !== from)
}

/** Presses a button, says why in the window that opens, and presses the button there. */
export async function sure(p: Page | Locator, open: string, yes: string, why?: string) {
  await p.getByRole('button', { name: open, exact: true }).first().click()
  const box = ('page' in p ? p.page() : p).locator('dialog[open]')
  if (why) await box.getByRole('textbox').fill(why)
  await box.getByRole('button', { name: yes, exact: true }).click()
  await expect(box).toHaveCount(0)
}
/** Opens one line of a settings page (`<details id>`) and gives it back. */
export async function part(p: Page, id: string) {
  const row = p.locator(`details#${id}`)
  await row.locator('summary').first().click()
  await expect(row).toHaveAttribute('open')
  return row
}

/** What the little note at the bottom of the screen says. */
export const said = (page: Page) => page.locator('div[role=status] div.on-dark p')

/** Readable for everybody (WCAG AA), and nothing sticks out of the side of the screen. */
export async function looksRight(page: Page, label: string) {
  // the lines that stay at the top and the bottom cover half of whatever lies under them just now; what counts is the page without them
  const bar = (position: string) =>
    page.evaluate((to) => {
      for (const e of document.querySelectorAll<HTMLElement>('.buy-bar, header.sticky'))
        e.style.position = to
    }, position)
  await bar('static')
  const found = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .exclude('.leaflet-container') // the map is somebody else's code and has a list beside it
    .analyze()
  await bar('')
  expect
    .soft(
      found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
      `${label}: easy to use for everybody`,
    )
    .toEqual([])
  const twice = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id)
    return ids.filter((id, i) => ids.indexOf(id) !== i)
  })
  expect.soft(twice, `${label}: a name used twice on the page`).toEqual([])
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect.soft(wide, `${label}: scrolls sideways`).toBeLessThanOrEqual(0)
}

/** A small town for the tests that look at every page: orders at every stage, a report, a review, a code, saved things. */
export async function town() {
  const s = await shop({
    items: [
      [`Atamfa with a long name that needs two lines on a small phone ${tag()}`, 12_500],
      [`Lace ${tag()}`, 30_000],
      [`Head tie ${tag()}`, 1_500],
    ],
  })
  const [buyer, bike, boss] = [
    await person('Aisha Bello'),
    await rider(),
    await staff('platform_admin'),
  ]
  await address(buyer)
  await q(`insert into public.rider_shifts (rider_id) values ($1)`, [bike.id])
  const fresh = await order(buyer, s)
  const collect = await order(buyer, s, { how: 'pickup', item: 1 })
  await q(`update public.orders set status='PICKUP_AWAITING_HANDOVER' where id=$1`, [collect.id])
  const way = await order(buyer, s, { item: 1 })
  await q(`update public.orders set status='AWAITING_RIDER' where id=$1`, [way.id])
  await asPerson(bike.id, `select public.rider_accept_order($1) r`, [way.id])
  await q(`update public.orders set status='EN_ROUTE' where id=$1`, [way.id])
  const done = await order(buyer, s, { item: 2 })
  await photos(done.id, 'handover')
  await q(`update public.orders set status='DELIVERED' where id=$1`, [done.id])
  await asPerson(boss.id, `select public.staff_finish_order($1,'The customer has it') r`, [done.id])
  const stopped = await order(buyer, s)
  await asPerson(boss.id, `select public.staff_cancel_order($1,'The shop has closed') r`, [
    stopped.id,
  ])
  const report = await asPerson(
    buyer.id,
    `select public.open_support_case($1,'quality','One of the pieces has a stain on it.',$2) r`,
    [done.id, randomUUID()],
  )
  await asPerson(buyer.id, `select public.wishlist_toggle($1) r`, [s.items[1]!.id])
  await asPerson(buyer.id, `select public.cart_add_item($1, 2, '{}'::uuid[], false) r`, [
    s.items[2]!.id,
  ])
  const checkout = (await one(`select checkout_id from public.orders where id=$1`, [fresh.id]))
    .checkout_id as string
  const caseId = (await one(`select id from public.support_cases where order_id=$1`, [done.id]))
    .id as string
  return { s, buyer, bike, boss, fresh, collect, way, done, stopped, checkout, caseId, report }
}
