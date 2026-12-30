import { expect, one, person, tag, test } from './kit'

test('somebody chooses a code, and it is theirs', async ({ open }) => {
  const ada = await person('Ada Obi')
  const code = `ADA${tag().toUpperCase()}`
  const p = await open(ada, { start: '/account/code' })
  await p.getByRole('textbox', { name: /Choose your code/ }).fill(code)
  await p.getByRole('button', { name: 'Save my code' }).click()
  await expect(p.getByRole('main')).toContainText(`/sell?code=${code}`)
  const kept = await one(`select code from public.shop_codes where user_id=$1`, [ada.id])
  expect(kept.code).toBe(code)

  // a shop that follows the link has the code filled in
  const q = await open(null, { start: `/sell?code=${code}` })
  await expect(q.locator('input[name="referral"]')).toHaveValue(code)
})
