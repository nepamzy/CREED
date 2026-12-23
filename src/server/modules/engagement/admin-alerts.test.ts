import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/server', () => ({ after: (fn: () => unknown) => void fn() }))
vi.mock('@/server/modules/identity-and-access/security', () => ({
  rateLimit: vi.fn(async () => true),
}))

import {
  adminAlertConfig,
  alertablePaymentOutcome,
  buildAdminAlert,
  clean,
  maskEmail,
  sendAdminAlert,
  type AdminAlertEvent,
} from './admin-alerts'

const KEY = 'xkeysib-unit-test-key-0000000000'
const config = {
  apiKey: KEY,
  to: 'owner@example.com',
  from: 'market@example.com',
  fromName: 'Creed',
}
const ok = () => vi.fn(async () => new Response('{}', { status: 201 }))

describe('configuration', () => {
  it('is off unless the key and both addresses are present and well formed', () => {
    expect(adminAlertConfig({})).toBeNull()
    expect(adminAlertConfig({ BREVO_API_KEY: KEY, ADMIN_ALERT_TO: 'owner@example.com' })).toBeNull()
    expect(
      adminAlertConfig({
        BREVO_API_KEY: 'short',
        ADMIN_ALERT_TO: 'a@b.co',
        ADMIN_ALERT_FROM: 'c@d.co',
      }),
    ).toBeNull()
    expect(
      adminAlertConfig({
        BREVO_API_KEY: KEY,
        ADMIN_ALERT_TO: 'not an email',
        ADMIN_ALERT_FROM: 'c@d.co',
      }),
    ).toBeNull()
    expect(
      adminAlertConfig({
        BREVO_API_KEY: KEY,
        ADMIN_ALERT_TO: 'a@b.co',
        ADMIN_ALERT_FROM: 'c@d.co',
      }),
    ).toEqual({ apiKey: KEY, to: 'a@b.co', from: 'c@d.co', fromName: 'Creed' })
  })
})

describe('message content', () => {
  it('masks e-mail addresses and keeps subjects free of user text', () => {
    expect(maskEmail('jane.doe@gmail.com')).toBe('j***@gmail.com')
    expect(maskEmail('nonsense')).toBe('***')
    const m = buildAdminAlert({ type: 'signup', email: 'jane.doe@gmail.com' }, 'https://x.test/')
    expect(m.text).toContain('j***@gmail.com')
    expect(m.text).not.toContain('jane.doe')
    expect(m.text).toContain('Open: https://x.test/admin/users')
    const v = buildAdminAlert(
      { type: 'vendor_application', businessName: 'Evil\r\nBcc: x@y.z' },
      'https://x.test',
    )
    expect(v.subject).toBe('[Creed] A new shop wants to open')
    expect(v.text).not.toMatch(/\r|Evil\nBcc/)
  })

  it('formats payments and strips odd characters from identifiers', () => {
    const m = buildAdminAlert(
      {
        type: 'payment',
        outcome: 'paid',
        amountKobo: 378000,
        currency: 'NGN',
        reference: 'CRG-001<script>',
      },
      'https://x.test',
    )
    expect(m.text).toContain('₦3,780')
    expect(m.text).toContain('Reference: CRG-001script')
    expect(clean('a\u0000b\n\nc', 10)).toBe('a b c')
  })

  it('alerts only for meaningful payment outcomes', () => {
    for (const o of ['paid', 'late_payment', 'amount_mismatch', 'duplicate_payment', 'failed'])
      expect(alertablePaymentOutcome(o)).toBe(true)
    for (const o of [
      'duplicate_event',
      'ignored_event_type',
      'unknown_reference',
      'already_succeeded',
    ])
      expect(alertablePaymentOutcome(o)).toBe(false)
  })
})

describe('sub-account verification alert', () => {
  it('names the shop, says how to verify it and links to the Paystack sub-accounts page', () => {
    const m = buildAdminAlert(
      { type: 'subaccount_created', shopName: 'Nick\n\"s Kitchen' },
      'https://x.test/',
    )
    expect(m.subject).toBe('[Creed] Verify a new shop sub-account in Paystack')
    expect(m.text).toContain('Nick \"s Kitchen')
    expect(m.text).toMatch(/Verify Subaccounts/)
    expect(m.text).toContain('Open: https://dashboard.paystack.com/v2/subaccounts')
    expect(m.html).toContain('Open Paystack Subaccounts')
    expect(m.html).toContain('/brand/creed-email.png')
  })
  it('keeps the admin-area button for every other alert', () => {
    const m = buildAdminAlert({ type: 'payout_failed', count: 1 }, 'https://x.test/')
    expect(m.text).toContain('Open: https://x.test/admin/shop-pay')
  })
})

describe('split alerts', () => {
  it('says a shop split failed, in words about splits', () => {
    const m = buildAdminAlert({ type: 'payout_failed', count: 2 }, 'https://x.test/')
    expect(m.subject).toBe('[Creed] A shop split did not go through')
    expect(m.text).toContain('2 split(s) failed')
  })
  it('warns when Paystack refuses a split, with its reason and what to do', () => {
    const m = buildAdminAlert(
      { type: 'split_refused', reason: 'Error: Subaccount not verified\nnew line' },
      'https://x.test/',
    )
    expect(m.subject).toBe('[Creed] Paystack refused a shop split')
    expect(m.text).toContain('Reason from Paystack: Error: Subaccount not verified new line')
    expect(m.text).toContain('pay the shop by hand')
  })
})

describe('money that is stuck on its way back', () => {
  const orderId = 'c1a4b0f2-0000-4000-8000-000000000001'
  it('says what happened and what to do next', () => {
    const failed = buildAdminAlert({ type: 'refund_failed', orderId }, 'https://x.test/')
    expect(failed.text).toContain('send the money once more')
    expect(failed.text).toContain('Open: https://x.test/admin/payments')
    const waits = buildAdminAlert({ type: 'refund_needs_account', orderId }, 'https://x.test/')
    expect(waits.text).toContain('Ask the customer for their account number')
    expect(waits.text).toContain('Open: https://dashboard.paystack.com')
  })
})

describe('sending', () => {
  const ev: AdminAlertEvent = { type: 'rider_application' }
  beforeEach(() => vi.clearAllMocks())

  it('does nothing when alerts are not configured', async () => {
    const f = ok()
    expect(await sendAdminAlert(ev, { config: null, fetchImpl: f })).toBe('disabled')
    expect(f).not.toHaveBeenCalled()
  })

  it('posts to Brevo with the key in a header and nowhere in the body', async () => {
    const f = ok()
    expect(await sendAdminAlert(ev, { config, fetchImpl: f, underCap: async () => true })).toBe(
      'sent',
    )
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.brevo.com/v3/smtp/email')
    expect((init.headers as Record<string, string>)['api-key']).toBe(KEY)
    expect(String(init.body)).not.toContain(KEY)
    const body = JSON.parse(String(init.body))
    expect(body.to).toEqual([{ email: 'owner@example.com' }])
    expect(body.sender).toEqual({ name: 'Creed', email: 'market@example.com' })
  })

  it('respects the daily cap', async () => {
    const f = ok()
    expect(await sendAdminAlert(ev, { config, fetchImpl: f, underCap: async () => false })).toBe(
      'capped',
    )
    expect(f).not.toHaveBeenCalled()
  })

  it('never throws when the provider fails, errors or times out', async () => {
    const bad = vi.fn(async () => new Response('no', { status: 401 }))
    expect(await sendAdminAlert(ev, { config, fetchImpl: bad, underCap: async () => true })).toBe(
      'failed',
    )
    const boom = vi.fn(async () => {
      throw new Error(`down ${KEY}`)
    })
    expect(await sendAdminAlert(ev, { config, fetchImpl: boom, underCap: async () => true })).toBe(
      'failed',
    )
  })
})
