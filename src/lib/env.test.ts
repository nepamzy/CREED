import { afterEach, describe, expect, it } from 'vitest'
import {
  appEnv,
  mockPaymentsAllowed,
  paystackConfig,
  pickupCodeSecret,
  serverEnv,
  serviceEnv,
} from './env'

const keep = { ...process.env }
afterEach(() => {
  process.env = { ...keep }
})

describe('env validation', () => {
  it('fails fast naming variables but never printing values', () => {
    process.env.SUPABASE_URL = 'not-a-url-SECRETVALUE'
    process.env.SITE_URL = 'http://127.0.0.1:3000'
    process.env.SUPABASE_PUBLISHABLE_KEY = 'short'
    let msg = ''
    try {
      serverEnv()
    } catch (e) {
      msg = (e as Error).message
    }
    expect(msg).toMatch(/SUPABASE_URL/)
    expect(msg).toMatch(/SUPABASE_PUBLISHABLE_KEY/)
    expect(msg).not.toMatch(/SECRETVALUE/)
  })
  it('requires the service key separately', () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    expect(() => serviceEnv()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/)
  })
  it('APP_ENV fails closed: unset or unknown values mean production (no mock payments)', () => {
    delete process.env.APP_ENV
    expect(appEnv()).toBe('production')
    expect(mockPaymentsAllowed()).toBe(false)
    process.env.APP_ENV = 'LOCAL'
    expect(mockPaymentsAllowed()).toBe(false)
    process.env.APP_ENV = 'banana'
    expect(appEnv()).toBe('production')
    process.env.APP_ENV = 'staging'
    expect(mockPaymentsAllowed()).toBe(false)
    process.env.APP_ENV = 'production'
    expect(mockPaymentsAllowed()).toBe(false)
    process.env.APP_ENV = 'local'
    expect(mockPaymentsAllowed()).toBe(true)
  })

  it('Paystack: malformed keys disable payments; a live key works only in production', () => {
    process.env.APP_ENV = 'production'
    delete process.env.PAYSTACK_BASE_URL
    for (const bad of [
      undefined,
      '',
      'pk_live_abc_defg_hijkl',
      'pk_test_abc_defg_hijkl',
      'sk_test_',
      'sk_test_short',
    ]) {
      if (bad === undefined) delete process.env.PAYSTACK_SECRET_KEY
      else process.env.PAYSTACK_SECRET_KEY = bad
      expect(paystackConfig()).toBeNull()
    }
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_abc_defg_hijkl'
    expect(paystackConfig()).toEqual({
      secretKey: 'sk_test_abc_defg_hijkl',
      webhookSecret: null,
      hears: true,
      baseUrl: 'https://api.paystack.co',
      mode: 'test',
    })
    process.env.PAYSTACK_SECRET_KEY = 'sk_live_abc_defg_hijkl'
    expect(paystackConfig()?.mode).toBe('live')
    for (const env of ['staging', 'local']) {
      process.env.APP_ENV = env
      expect(paystackConfig()).toBeNull() // a live key is refused outside production
    }
  })
  it('Paystack: a restricted key works like the full one, but it takes the webhook secret to hear from Paystack', () => {
    process.env.APP_ENV = 'production'
    delete process.env.PAYSTACK_WEBHOOK_SECRET
    process.env.PAYSTACK_SECRET_KEY = 'rk_live_abc_defg_hijkl'
    expect(paystackConfig()).toMatchObject({ mode: 'live', hears: false, webhookSecret: null })
    process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_too_short'
    expect(paystackConfig()?.hears).toBe(false)
    process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_unit_test_secret_000'
    expect(paystackConfig()).toMatchObject({
      hears: true,
      webhookSecret: 'whsec_unit_test_secret_000',
    })
    process.env.PAYSTACK_SECRET_KEY = 'rk_test_abc_defg_hijkl'
    expect(paystackConfig()?.mode).toBe('test')
    process.env.APP_ENV = 'staging'
    expect(paystackConfig()?.mode).toBe('test')
    process.env.PAYSTACK_SECRET_KEY = 'rk_live_abc_defg_hijkl'
    expect(paystackConfig()).toBeNull()
  })
  it('Paystack: a custom base URL is honoured only when APP_ENV=local', () => {
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_abc_defg_hijkl'
    process.env.PAYSTACK_BASE_URL = 'http://127.0.0.1:3002/'
    process.env.APP_ENV = 'local'
    expect(paystackConfig()?.baseUrl).toBe('http://127.0.0.1:3002')
    process.env.APP_ENV = 'production'
    expect(paystackConfig()?.baseUrl).toBe('https://api.paystack.co')
  })

  it('pickup code secret: missing, short or placeholder values fail closed with no fallback', () => {
    for (const bad of [
      undefined,
      '',
      'short',
      'x'.repeat(31),
      'replace-with-a-long-random-value-0000000',
      'has spaces in it xxxxxxxxxxxxxxxxxxxxxxxx',
    ]) {
      if (bad === undefined) delete process.env.PICKUP_CODE_SECRET
      else process.env.PICKUP_CODE_SECRET = bad
      expect(() => pickupCodeSecret()).toThrow(/PICKUP_CODE_SECRET/)
    }
    process.env.PICKUP_CODE_SECRET = 'a'.repeat(16) + 'B'.repeat(16)
    expect(pickupCodeSecret()).toHaveLength(32)
  })
})
