import { createHmac } from 'node:crypto'
import type { Page } from '@playwright/test'
import { authenticatorCode, expect, one, order, person, q, said, shop, staff, test } from './kit'

/** Makes the authenticator code of this browser so many minutes old, the way it gets old by itself. */
async function codeFromBefore(p: Page, who: { id: string }, minutes: number) {
  await q(
    `update auth.mfa_amr_claims c set updated_at = now() - make_interval(mins => $2)
       from auth.sessions s where s.id = c.session_id and s.user_id = $1 and c.authentication_method = 'totp'`,
    [who.id, minutes],
  )
  // the browser gets a new pass, which says when the code was typed
  const all = (await p.context().cookies()).filter((c) => /session/.test(c.name))
  const name = all[0]!.name.replace(/\.\d+$/, '')
  const text = all
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => c.value)
    .join('')
  const kept = JSON.parse(Buffer.from(text.replace('base64-', ''), 'base64url').toString())
  kept.expires_at = Math.floor(Date.now() / 1000) - 10
  const value = `base64-${Buffer.from(JSON.stringify(kept)).toString('base64url')}`
  await p.context().clearCookies({ name: /session/ })
  await p.context().addCookies(
    (value.match(/.{1,3180}/g) ?? []).map((part, i, parts) => ({
      ...all[0]!,
      name: parts.length > 1 ? `${name}.${i}` : name,
      value: part,
    })),
  )
}

test('money of a shop is held back on its page, and set free with a fresh code', async ({
  open,
}) => {
  const [s, boss] = [await shop(), await staff('platform_admin')]
  const p = await open(boss, { desk: true, start: `/admin/vendors/${s.id}` })
  await p.evaluate(() =>
    document.querySelectorAll('main details').forEach((d) => d.setAttribute('open', '')),
  )
  await p.getByRole('button', { name: 'Hold back their money' }).click()
  const ask = p.locator('dialog[open]')
  await ask.getByRole('textbox').fill('Two customers say that nothing came')
  await ask.getByRole('button', { name: 'Hold it back' }).click()
  const held = async () =>
    (
      await one(
        `select count(*)::int n from app_private.money_holds where vendor_id=$1 and lifted_at is null`,
        [s.id],
      )
    ).n
  await expect.poll(held).toBe(1)

  // an open computer in the office is not enough to set money free
  await codeFromBefore(p, boss, 45)
  await p.goto('/admin/security')
  const row = p.locator('#money li').filter({ hasText: s.name })
  await expect(row).toContainText('Two customers say that nothing came')
  await row.getByRole('button', { name: 'Set it free' }).click()
  await p.locator('dialog[open]').getByRole('button', { name: 'Set it free' }).click()
  const again = p.locator('dialog[open]').filter({ hasText: 'Is it still you?' })
  await expect(again).toBeVisible()
  expect(await held()).toBe(1)
  await again
    .getByLabel('Code from your authenticator app')
    .fill(await authenticatorCode(boss.secret))
  // it goes on by itself where it stopped
  await expect.poll(held).toBe(0)
  await expect(row).toHaveCount(0)
})

test('the guard looks when it is asked, and shows its twelve answers', async ({ open }) => {
  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/security' })
  await p.getByRole('button', { name: 'Look now' }).click()
  await expect(said(p)).toContainText('The guard has looked at everything.')
  await expect(p.getByText('No table is open to strangers.')).toBeVisible()
  const fresh = `select count(*)::int n from app_private.guard_checks where at > now() - interval '1 minute'`
  expect((await one(fresh)).n).toBe(12)
})

test('a code from the morning does not open the office any more', async ({ open }) => {
  const boss = await staff('support_agent')
  const p = await open(boss, { desk: true, start: '/admin/orders' })
  await expect(p.getByRole('heading', { level: 1 })).toBeVisible()
  await codeFromBefore(p, boss, 13 * 60)
  await p.goto('/admin/orders')
  await expect(p).toHaveURL(/\/mfa\/challenge/)
  await p.getByLabel('6-digit code').fill(await authenticatorCode(boss.secret))
  const verify = p.getByRole('button', { name: 'Verify' })
  if (await verify.isVisible().catch(() => false)) await verify.click().catch(() => {})
  await expect(p).toHaveURL(/\/admin\/orders/)
})

test('a bank asks for a customer’s money back: Creed holds the shop’s part until it is over', async ({
  open,
  request,
}) => {
  const s = await shop()
  const o = await order(await person('Ada Obi'), s)
  const { reference, amount_kobo } = await one(
    `select reference, amount_kobo::int from public.payment_transactions where order_id=$1`,
    [o.id],
  )
  const id = Math.floor(Math.random() * 1e9)
  const tell = async (event: string, more: Record<string, unknown>) => {
    const data = JSON.stringify({
      event,
      data: {
        id,
        refund_amount: amount_kobo,
        status: 'awaiting-merchant-feedback',
        resolution: null,
        transaction: { reference, amount: amount_kobo },
        ...more,
      },
    })
    const signature = createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(data)
    return request.post('/api/webhooks/paystack', {
      data,
      headers: {
        'content-type': 'application/json',
        'x-paystack-signature': signature.digest('hex'),
      },
    })
  }
  expect((await tell('charge.dispute.create', {})).status()).toBe(200)
  const p = await open(await staff('platform_admin'), { desk: true, start: '/admin/security' })
  const warning = p.locator('#now li').filter({ hasText: o.number })
  await expect(warning).toContainText('A bank asks for a customer’s money back'.replace('’', "'"))
  await expect(warning).toContainText('within 16 hours')
  const money = p.locator('#money li').filter({ hasText: s.name })
  await expect(money).toHaveCount(1)

  expect(
    (await tell('charge.dispute.resolve', { status: 'resolved', resolution: 'declined' })).status(),
  ).toBe(200)
  await p.reload()
  await expect(money).toHaveCount(0)
  await expect(warning).toContainText('You won the dispute')
  await warning.getByText('It is settled').click()
  await warning.getByLabel('What you did, if you like').fill('Sent the signature')
  await warning.getByRole('button', { name: 'Settle it' }).click()
  await expect(warning).toHaveCount(0)
  await expect(p.locator('#settled')).toContainText('Sent the signature')
})
