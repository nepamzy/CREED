import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The rule that a sign-up needs a birthday tells people who signed up from accounts made by the team by
// "unconfirmed at commit". That only holds while email confirmation is required and anonymous sign-ins are off.
const toml = readFileSync('supabase/config.toml', 'utf8')
describe('the sign-in settings the birthday rule depends on', () => {
  it('requires email confirmation', () => {
    const email = toml.slice(toml.indexOf('[auth.email]'))
    expect(email).toMatch(/enable_confirmations\s*=\s*true/)
  })
  it('keeps anonymous sign-ins disabled', () => {
    expect(toml).toMatch(/enable_anonymous_sign_ins\s*=\s*false/)
  })
})

describe('no way past the app', () => {
  const auth = toml.slice(toml.indexOf('\n[auth]'), toml.indexOf('\n[auth.rate_limit]'))
  it('nobody opens an account at the sign-in service itself', () => {
    expect(auth).toMatch(/\nenable_signup = false/)
  })
  it('a stolen session alone does not change a password', () => {
    expect(toml).toMatch(/\nsecure_password_change = true/)
  })
})
