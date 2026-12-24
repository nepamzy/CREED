import type { Page } from '@playwright/test'
import {
  PASSWORD,
  enter,
  expect,
  looksRight,
  one,
  order,
  person,
  q,
  shop,
  statusOf,
  test,
} from './kit'

/** Paystack never calls Creed in these stories: Creed has to find the money by asking. */
const askPaystackNow = async () => {
  const r = await fetch('http://127.0.0.1:3000/api/jobs/run-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.JOBS_SECRET}` },
  })
  expect(r.status).toBe(200)
}
const toPaystack = async (p: Page) => {
  await p.getByRole('button', { name: /^Pay ₦/ }).click()
  await p.waitForURL(/:3002\/checkout\//)
}
/** The bank has sent it now: the same page of Paystack, answered from somewhere else. */
const moneyLands = (at: string) =>
  fetch(at, { method: 'POST', body: new URLSearchParams({ outcome: 'quiet' }), redirect: 'manual' })
/** The order's half hour ended this many minutes ago. */
const timeIsUp = (id: string, minutes: number) =>
  q(`update public.orders set expires_at = now() - make_interval(mins => $2) where id = $1`, [
    id,
    minutes,
  ])

test('after paying, the buyer is back at the order and it is paid, though Paystack never called', async ({
  open,
}) => {
  const [s, buyer] = [await shop(), await person('Talatu Kuli')]
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await toPaystack(p)
  await p.getByRole('button', { name: 'Pay without a call to Creed' }).click()
  await p.waitForURL(new RegExp(`:3000/orders/${o.id}`))
  expect(await statusOf(o.id)).toBe('PAID')
  await expect(p.getByRole('button', { name: /^Pay ₦/ })).toHaveCount(0)
  await expect(p.getByText('We do not see your payment yet')).toHaveCount(0)
})

test('a slow bank transfer: the buyer is told to wait, asks again, and it works', async ({
  open,
}) => {
  const [s, buyer] = [await shop(), await person('Bello Kuli')]
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: `/orders/${o.id}` })
  const check = p.getByRole('button', { name: 'I have paid already' })
  await check.click()
  await expect(p.getByText('No payment was started for this order yet.')).toBeVisible()

  await toPaystack(p)
  const paystack = p.url()
  await p.getByRole('button', { name: 'Send a slow bank transfer' }).click()
  await p.waitForURL(new RegExp(`:3000/orders/${o.id}`))
  await expect(p.getByText('We do not see your payment yet')).toBeVisible()
  await looksRight(p, 'payment on its way')
  await check.click()
  await expect(p.getByText(/Paystack does not have your money yet/)).toBeVisible()

  await moneyLands(paystack)
  await check.click()
  await expect.poll(() => statusOf(o.id)).toBe('PAID')
  await expect(check).toHaveCount(0)
})

test('nobody presses anything: Creed finds the money, also when the half hour is just over', async ({
  open,
}) => {
  const [s, buyer] = [await shop(), await person('Ladi Kuli')]
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await toPaystack(p)
  await moneyLands(p.url())
  await timeIsUp(o.id, 1)
  await p.close()
  await askPaystackNow()
  expect(await statusOf(o.id)).toBe('PAID')
})

test('money that comes after the order ended is found, and the buyer hears that it goes back', async ({
  open,
}) => {
  const [s, buyer] = [await shop(), await person('Danjuma Kuli')]
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await toPaystack(p)
  const paystack = p.url()
  await timeIsUp(o.id, 11)
  await q(`select public.expire_unpaid_orders()`)
  expect(await statusOf(o.id)).toBe('CANCELLED')
  await moneyLands(paystack)
  await p.goto(`/orders/${o.id}`)
  await expect(p.getByRole('heading', { name: 'Did you pay for this order?' })).toBeVisible()
  await expect(p.locator('main')).not.toContainText('You were not charged')
  await looksRight(p, 'late payment')
  await p.getByRole('button', { name: 'I have paid already' }).click()
  await expect(p.getByText('Your money came after this order had ended.').first()).toBeVisible()
  const flag = await one(`select reason from public.reconciliation_flags where order_id = $1`, [
    o.id,
  ])
  expect(flag?.reason).toBe('late_payment')
})

test('back from Paystack in a browser that is not signed in: sign in, and the order is paid', async ({
  open,
}) => {
  const [s, buyer] = [await shop(), await person('Rakiya Kuli')]
  const o = await order(buyer, s, { how: 'pickup', unpaid: true })
  const p = await open(buyer, { start: `/orders/${o.id}` })
  await toPaystack(p)
  const paystack = p.url()
  await moneyLands(paystack)
  const other = await open(null, { start: '/' })
  const reference = decodeURIComponent(paystack.split('/checkout/')[1]!)
  await other.goto(`/api/payments/return?reference=${reference}`)
  await other.waitForURL(/\/login/)
  await enter(other, buyer.email, PASSWORD)
  await other.waitForURL(new RegExp(`/orders/${o.id}`))
  expect(await statusOf(o.id)).toBe('PAID')
})
