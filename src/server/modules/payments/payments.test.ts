import { describe, expect, it } from 'vitest'
import { webhookToCall, verifyToCall } from './events'
import { fromPaystack, signBody, verifySignature, verifyStamped } from './signature'

const KEY = 'sk_test_unit_test_key_000'
const body = JSON.stringify({
  event: 'charge.success',
  data: {
    id: 99,
    reference: 'CRG-001000-abc',
    amount: 378000,
    currency: 'NGN',
    status: 'success',
    customer: { email: 'x@y.z' },
  },
})

describe('webhook signature (HMAC-SHA512 over the raw body)', () => {
  it('accepts the exact signature and nothing else', () => {
    const sig = signBody(body, KEY)
    expect(sig).toMatch(/^[0-9a-f]{128}$/)
    expect(verifySignature(body, sig, KEY)).toBe(true)
    expect(verifySignature(body, sig.toUpperCase(), KEY)).toBe(true)
  })
  it('rejects a changed body, a different key, and missing or malformed headers', () => {
    const sig = signBody(body, KEY)
    expect(verifySignature(body + ' ', sig, KEY)).toBe(false)
    expect(verifySignature(body, sig, 'sk_test_other_key_00000')).toBe(false)
    for (const bad of [null, '', 'abc', sig.slice(1), sig + '0', 'z'.repeat(128)]) {
      expect(verifySignature(body, bad, KEY)).toBe(false)
    }
  })
  it('is sensitive to whitespace differences in the raw body (so we must hash the raw bytes)', () => {
    const pretty = JSON.stringify(JSON.parse(body), null, 2)
    expect(verifySignature(pretty, signBody(body, KEY), KEY)).toBe(false)
  })
})

describe('the newer signature, with the time in it', () => {
  const SECRET = 'whsec_unit_test_secret_000'
  const now = 1_766_448_000
  const stamp = (t: number, text = body, secret = SECRET) =>
    `t=${t},v1=whk_1:${signBody(`${t}.${text}`, secret)}`
  it('accepts a message that was sent now', () => {
    expect(verifyStamped(body, stamp(now), SECRET, now)).toBe(true)
    expect(verifyStamped(body, stamp(now - 299), SECRET, now)).toBe(true)
  })
  it('accepts either signature while the secret is being changed', () => {
    const two = `t=${now},v1=whk_old:${'a'.repeat(128)},v1=whk_new:${signBody(`${now}.${body}`, SECRET)}`
    expect(verifyStamped(body, two, SECRET, now)).toBe(true)
  })
  it('refuses a kept copy, a changed body, another secret and nonsense', () => {
    expect(verifyStamped(body, stamp(now - 301), SECRET, now)).toBe(false)
    expect(verifyStamped(body, stamp(now + 301), SECRET, now)).toBe(false)
    expect(verifyStamped(body + ' ', stamp(now), SECRET, now)).toBe(false)
    expect(verifyStamped(body, stamp(now, body, 'whsec_somebody_else_000'), SECRET, now)).toBe(
      false,
    )
    const good = signBody(`${now}.${body}`, SECRET)
    for (const bad of [
      '',
      `v1=whk_1:${good}`,
      `t=${now}`,
      `t=${now},t=${now},v1=whk_1:${good}`,
      `t=${now}.0,v1=whk_1:${good}`,
      `t=${now},v0=whk_1:${good}`,
      `t=${now},v1=`,
    ])
      expect(verifyStamped(body, bad, SECRET, now)).toBe(false)
  })
  it('has the last word once its secret is on file; without it the older one counts', () => {
    const t = Math.floor(Date.now() / 1000)
    const old = signBody(body, KEY)
    const both = (stamped: string) =>
      new Headers({ 'x-paystack-signature': old, 'paystack-signature': stamped })
    const keys = { secretKey: KEY, webhookSecret: SECRET }
    expect(fromPaystack(body, both(stamp(t)), keys)).toBe(true)
    expect(fromPaystack(body, both(stamp(t - 4000)), keys)).toBe(false)
    expect(fromPaystack(body, new Headers({ 'x-paystack-signature': old }), keys)).toBe(true)
    expect(fromPaystack(body, both('t=1,v1=x:y'), { secretKey: KEY, webhookSecret: null })).toBe(
      true,
    )
    expect(fromPaystack(body, new Headers(), keys)).toBe(false)
  })
  it('is the only one that counts with a restricted key: Paystack never signs with that', () => {
    const rk = 'rk_test_unit_test_key_000'
    const signedWithIt = new Headers({ 'x-paystack-signature': signBody(body, rk) })
    expect(fromPaystack(body, signedWithIt, { secretKey: rk, webhookSecret: null })).toBe(false)
    expect(fromPaystack(body, signedWithIt, { secretKey: rk, webhookSecret: SECRET })).toBe(false)
    const stamped = new Headers({ 'paystack-signature': stamp(Math.floor(Date.now() / 1000)) })
    expect(fromPaystack(body, stamped, { secretKey: rk, webhookSecret: SECRET })).toBe(true)
  })
})

describe('webhookToCall', () => {
  it('maps charge.success to a stable event id and keeps only whitelisted fields', () => {
    const c = webhookToCall(JSON.parse(body))
    expect(c).not.toBeNull()
    expect(c).not.toBe('invalid')
    if (c && c !== 'invalid') {
      expect(c.eventId).toBe('ps:charge.success:99')
      expect(c.amountKobo).toBe(378000)
      expect(JSON.stringify(c.payload)).not.toMatch(/email/)
    }
  })
  it('ignores other events and rejects malformed payloads', () => {
    expect(
      webhookToCall({
        event: 'transfer.success',
        data: { reference: 'r1234567', amount: 1, currency: 'NGN' },
      }),
    ).toBeNull()
    expect(
      webhookToCall({
        event: 'charge.success',
        data: { reference: '', amount: 1, currency: 'NGN' },
      }),
    ).toBe('invalid')
    expect(
      webhookToCall({
        event: 'charge.success',
        data: { reference: 'r1234567', amount: '5', currency: 'NGN' },
      }),
    ).toBe('invalid')
    expect(webhookToCall('nope')).toBe('invalid')
    expect(
      webhookToCall({ event: 'customeridentification.failed', data: { customer_code: 'x' } }),
    ).toBeNull()
  })
})

describe('verifyToCall', () => {
  it('only success and failed are acted on', () => {
    expect(
      verifyToCall('ref-12345', { status: 'abandoned', amount: 1, currency: 'NGN' }),
    ).toBeNull()
    expect(verifyToCall('ref-12345', { status: 'success', amount: 5, currency: 'NGN' })?.type).toBe(
      'charge.success',
    )
    expect(verifyToCall('ref-12345', { status: 'failed', amount: 5, currency: 'NGN' })?.type).toBe(
      'charge.failed',
    )
  })
})
