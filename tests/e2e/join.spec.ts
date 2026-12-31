import { expect, test } from './kit'

test('create account asks first whether it is a customer, a shop or a rider', async ({ open }) => {
  const p = await open(null, { desk: true, start: '/' })
  await p.getByRole('link', { name: 'Create account' }).first().click()
  await p.waitForURL(/\/join$/)
  const main = p.locator('main')
  for (const [name, to] of [
    ['Customer', /\/signup$/],
    ['Shop', /\/sell$/],
    ['Rider', /\/ride$/],
  ] as const) {
    await main.getByRole('link', { name: new RegExp(`^${name}`) }).click()
    await p.waitForURL(to)
    await p.goBack()
    await p.waitForURL(/\/join$/)
  }
})
