import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The rule that a sign-up needs a birthday tells people who signed up from accounts made by the team by
// "unconfirmed at commit". That only holds while email confirmation is required and anonymous sign-ins are off.
describe('the sign-in settings the birthday rule depends on', () => {
  const toml = readFileSync('supabase/config.toml', 'utf8')
  it('requires email confirmation', () => {
    const email = toml.slice(toml.indexOf('[auth.email]'))
    expect(email).toMatch(/enable_confirmations\s*=\s*true/)
  })
  it('keeps anonymous sign-ins disabled', () => {
    expect(toml).toMatch(/enable_anonymous_sign_ins\s*=\s*false/)
  })
})
