import { createHash } from 'node:crypto'
import {
  askAccount,
  confirmWith,
  enter,
  expect,
  mailAbout,
  one,
  PASSWORD,
  person,
  q,
  shop,
  tag,
  test,
} from './kit'

/** Stories about people who want something that belongs to somebody else. */

const MINE = 'kubewa-7-Pots'

test('somebody opens an account with my address first: their password never opens mine', async ({
  open,
}) => {
  const thief = await open(null, { start: '/signup' })
  const email = await askAccount(thief, 'Amina Isa', 'Open my account')
  const first = await mailAbout(email, /./, '/auth/confirm')
  // days later the real Amina comes to Creed
  await q(`delete from app_private.rate_limits where key = $1`, [
    `signup:now:${createHash('sha256').update(email).digest('hex')}`,
  ])
  const mine = await open(null, { start: '/signup' })
  await askAccount(mine, 'Amina Isa', 'Open my account', { email, password: MINE })
  const { code } = await mailAbout(email, /./, '/auth/confirm', 2)
  // the code of the first try is worth nothing now
  await thief.locator('input[name=code]').first().fill(first.code)
  await thief.getByRole('button', { name: 'Confirm and continue' }).click()
  await expect(thief.locator('form [role=alert]:visible').first()).toContainText('not right')
  await confirmWith(mine, code)
  await mine.goto('/account')
  await expect(mine.locator('main')).toContainText('Amina')

  await thief.goto('/login')
  await enter(thief, email, PASSWORD)
  await expect(thief.getByText('Email or password is incorrect.')).toBeVisible()
  await thief.reload()
  await enter(thief, email, MINE)
  await expect(thief).not.toHaveURL(/login/)
})

test('a shop on a phone nobody knows: the password alone opens nothing', async ({ open }) => {
  const { owner } = await shop()
  const p = await open(null, { start: '/login' })
  await enter(p, owner.email, PASSWORD)
  const box = p.getByLabel('Code from the email')
  await expect(box).toBeVisible()
  const { code, text } = await mailAbout(owner.email, /sign-in code/)
  expect(text).toContain('Chrome on Android')
  // the right password is not enough: another page of the same browser is still outside
  const page = await p.context().newPage()
  await page.goto('/vendor')
  await expect(page).toHaveURL(/\/login/)
  await page.close()
  await box.fill(code === '111111' ? '222222' : '111111')
  await p.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(p.getByText('That code is not right')).toBeVisible()
  await box.fill(code)
  await p.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(p).toHaveURL(/\/vendor/)
  // from now on this phone is known, and the password is enough on it
  await p.context().clearCookies({ name: /session/ })
  await p.goto('/login')
  await enter(p, owner.email, PASSWORD)
  await expect(p).toHaveURL(/\/vendor/)
  const known = await one(
    `select count(*)::int n from app_private.known_devices where user_id=$1`,
    [owner.id],
  )
  expect(known.n).toBe(1)
})

test('a lost phone: sign out everywhere else, and it is outside at once', async ({ open }) => {
  const who = await person('Aisha Bello')
  const lost = await open(who, { start: '/account' })
  const mine = await open(who, { desk: true, start: '/account/security' })
  const list = mine.locator('main li').filter({ hasText: 'Last on' })
  await expect(list).toHaveCount(2)
  await mine.getByRole('button', { name: 'Sign out everywhere else' }).click()
  await mine.getByRole('button', { name: 'Sign them out' }).click()
  await expect(list).toHaveCount(1)
  await expect(list.first()).toContainText('This one')
  // a tap on the page that is still open there leads to the door, not to an error
  await lost.getByRole('link', { name: 'My addresses' }).click()
  await expect(lost).toHaveURL(/\/login/)
  await lost.goto('/account')
  await expect(lost).toHaveURL(/\/login/)
  await mine.goto('/account')
  await expect(mine.locator('main')).toContainText('Aisha')
})

test('a shop moves its money to another account: the password, a wait, and a message', async ({
  open,
}) => {
  const s = await shop()
  const p = await open(s.owner, { start: '/vendor/earnings' })
  const box = p.locator('#bank')
  const choose = async (number: string) => {
    await box.getByLabel('Bank').selectOption({ index: 1 })
    await box.getByLabel('Account number').fill(number)
    await expect(box.getByTestId('resolved-name')).toBeVisible()
  }
  await choose('0123456789')
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('Checked with the bank')

  await box.getByText('Use another account').click()
  await choose('0987654321')
  await box.getByLabel('Your Creed password').fill('I found this phone')
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('That password is not right.')
  const last4 = async () =>
    (await one(`select account_last4 from public.vendor_bank_accounts where vendor_id=$1`, [s.id]))
      .account_last4
  expect(await last4()).toBe('6789')
  await box.getByLabel('Your Creed password').fill(PASSWORD)
  await box.getByRole('button', { name: 'Pay me into this account' }).click()
  await expect(box).toContainText('We pay into this account from')
  expect(await last4()).toBe('4321')
  await mailAbout(s.owner.email, /account/i)
})

test('a shop asks two people for help: one says yes, one says no', async ({ open }) => {
  const s = await shop()
  const [yes, no] = [await person('Bilkisu Sani'), await person('Tunde Ojo')]
  const seller = await open(s.owner, { desk: true, start: '/vendor/profile' })
  await seller.evaluate(() =>
    document.querySelectorAll('main details').forEach((d) => d.setAttribute('open', '')),
  )
  for (const who of [yes, no]) {
    await seller.getByLabel('Their email address').fill(who.email)
    await seller.getByRole('button', { name: 'Ask them' }).click()
    await expect
      .poll(async () => {
        const asked = `select count(*)::int n from app_private.team_invites where vendor_id=$1 and user_id=$2`
        return (await one(asked, [s.id, who.id])).n
      })
      .toBe(1)
    // the box is empty again once the answer is there
    await expect(seller.getByLabel('Their email address')).toHaveValue('')
  }
  const roleOf = async (id: string) =>
    (
      await q(
        `select role::text from public.role_assignments where user_id=$1 and status='active'`,
        [id],
      )
    ).map((r) => r.role)
  // asking changes nothing: nobody is put into a shop without a yes
  expect(await roleOf(yes.id)).toEqual(['customer'])
  const refuses = await open(no, { start: '/account' })
  await expect(refuses.locator('main')).toContainText(`${s.name} asks you to help`)
  await refuses.getByRole('button', { name: 'No, thanks' }).click()
  await expect(refuses.locator('main')).not.toContainText('asks you to help')
  expect(await roleOf(no.id)).toEqual(['customer'])
  const joins = await open(yes, { start: '/account' })
  await joins.getByRole('button', { name: 'Yes, join' }).click()
  await expect(joins).toHaveURL(/\/vendor/)
  expect(await roleOf(yes.id)).toContain('vendor_staff')
  await joins.goto('/vendor/orders')
  await expect(joins.getByRole('heading', { level: 1 })).toBeVisible()
})

test('a shop cannot write its phone number into an item, so nobody is led away from Creed', async ({
  open,
}) => {
  const s = await shop()
  const name = `Atamfa ${tag()}`
  const p = await open(s.owner, { start: '/vendor/catalogue/new' })
  await p.getByLabel('Name', { exact: true }).fill(name)
  await p.getByLabel('Price (₦)').fill('8500')
  const story = p.locator('textarea[name=description]')
  await story.fill('Six yards. Cheaper if you call me on O8O3 555 O199')
  const save = p.locator('main form button[type=submit]').last()
  await save.click()
  await expect(p.locator('main [role=alert]:visible').first()).toContainText(/phone number/i)
  const there = async () =>
    (await one(`select count(*)::int n from public.products where name=$1`, [name])).n
  expect(await there()).toBe(0)
  await expect(p.getByLabel('Name', { exact: true })).toHaveValue(name)
  await story.fill('Six yards, soft and strong.')
  await save.click()
  await expect.poll(there).toBe(1)
})
