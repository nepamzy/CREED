import { expect, one, person, shop, staff, tag, test } from './kit'

test('somebody chooses a code, and it is theirs', async ({ open }) => {
  const ada = await person('Ada Obi')
  const code = `ADA${tag().toUpperCase()}`
  const p = await open(ada, { start: '/account/code' })
  await p.getByRole('textbox', { name: /Choose your code/ }).fill(code)
  await p.getByRole('button', { name: 'Save my code' }).click()
  await expect(p.getByRole('main')).toContainText(`/sell?code=${code}`)
  const kept = await one(`select code from public.shop_codes where user_id=$1`, [ada.id])
  expect(kept.code).toBe(code)

  // a shop that follows the link brings the code along
  const q = await open(null, { start: `/sell?code=${code}` })
  await expect(q.locator('input[name="referral"]')).toHaveValue(code)
})

test('a shop signing up is told whose invite code it typed', async ({ open }) => {
  const ada = await person('Ada Obi')
  const code = `INV${tag().toUpperCase()}`
  await one(`insert into public.shop_codes (user_id, code) values ($1, $2) returning code`, [
    ada.id,
    code,
  ])
  const p = await open(null, { start: '/sell' })
  const box = p.getByRole('textbox', { name: /Invite code/ })
  await box.fill(code)
  await box.blur()
  await expect(p.getByRole('main')).toContainText('Successful. You are linked with Ada.')
  await box.fill('NOBODYHASTHIS')
  await box.blur()
  await expect(p.getByRole('main')).toContainText('Nobody has that code.')
})

test('the team makes a creator link and sees who brought whom', async ({ open }) => {
  const boss = await staff('platform_admin')
  const name = `Creator ${tag()}`
  const p = await open(boss, { desk: true, start: '/admin/invites' })
  await p.getByRole('textbox', { name: /Creator’s name/ }).fill(name)
  await p.getByRole('button', { name: 'Make a creator link' }).click()
  await expect(p.getByRole('main')).toContainText('Creator link, with the offer')
  await p.goto('/admin/creators')
  await expect(p.getByRole('heading', { name: 'Creators' })).toBeVisible()
})

test('a shop that comes by a creator’s link has nothing to type', async ({ open }) => {
  const ada = await person('Ada Obi')
  const code = `LNK${tag().toUpperCase()}`
  await one(`insert into public.shop_codes (user_id, code) values ($1, $2) returning code`, [
    ada.id,
    code,
  ])
  const p = await open(null, { start: `/sell?code=${code}` })
  await expect(p.getByRole('main')).toContainText('Invited by Ada')
  await expect(p.locator('input[name="referral"]')).toHaveValue(code)
})

test('a shop sees that WhatsApp alerts are coming soon', async ({ open }) => {
  const s = await shop()
  const p = await open(s.owner, { start: '/vendor' })
  await expect(p.getByRole('main')).toContainText('Order alerts on your WhatsApp')
  await expect(p.getByRole('main')).toContainText('Coming soon')
})
