import { expect, order, person, rider, shop, statusOf, test, toTheDoor } from './kit'

const KADUNA = { lat: 10.5231, lng: 7.4403 }

test('the camera of the rider reads the code on the customer’s phone, and only of this order', async ({
  open,
}) => {
  const [s, buyer, carrier] = [await shop(), await person('Hauwa Musa'), await rider()]
  const o = await order(buyer, s)
  await toTheDoor(o, s, carrier)
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await p.getByRole('tab', { name: 'Scan a code' }).click()
  await p.getByRole('button', { name: 'Show my code' }).click()
  const code = await p.getByTestId('delivery-code').innerText()
  const scan = async (text: string) => {
    const bike = await open(carrier, { start: '/rider', at: KADUNA, camera: text })
    const job = bike.locator(`#order-${o.id}`)
    await job.getByRole('tab', { name: 'Scan a code' }).click()
    await job.getByRole('button', { name: 'Scan the customer’s code' }).click()
    return job
  }
  const wrong = await scan(`creed-delivery:00000000-0000-4000-8000-000000000000.${code}`)
  await expect(wrong.getByText('This code belongs to another order')).toBeVisible()
  expect(await statusOf(o.id)).not.toBe('COMPLETED')
  await scan(`creed-delivery:${o.id}.${code}`)
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')
  await expect(p.locator('main')).toContainText(/delivered/i, { timeout: 20_000 })
})

test('the camera of the customer reads the rider’s code, one tick, and it is done', async ({
  open,
}) => {
  const [s, buyer, carrier] = [await shop(), await person('Ada Obi'), await rider('Sani Audu')]
  const o = await order(buyer, s)
  await toTheDoor(o, s, carrier)
  const bike = await open(carrier, { start: '/rider', at: KADUNA })
  const job = bike.locator(`#order-${o.id}`)
  await job.getByRole('tab', { name: 'Scan a code' }).click()
  await job.getByRole('button', { name: 'Show my code' }).click()
  const link = await job.locator('[data-confirm-url]').getAttribute('data-confirm-url')
  const p = await open(buyer, { start: `/orders/${o.id}`, camera: link! })
  await p.getByRole('tab', { name: 'Scan a code' }).click()
  await p.getByRole('button', { name: 'Scan the rider’s code' }).click()
  await expect(p.getByRole('heading', { name: 'Do you have everything?' })).toBeVisible()
  await p.getByRole('checkbox').check()
  await p.getByRole('button', { name: 'Yes, I have my order' }).click()
  await expect.poll(() => statusOf(o.id)).toBe('COMPLETED')
  await expect(job).toHaveCount(0, { timeout: 20_000 })
})
