import { describe, expect, it } from 'vitest'
import { normalizePhone, showPhone } from './phone'

describe('phone numbers', () => {
  it('accepts the ways people write a Nigerian mobile number', () => {
    for (const v of ['08031234567', '0803 123 4567', '+234 803 123 4567', '234-803-123-4567'])
      expect(normalizePhone(v)).toBe('+2348031234567')
  })
  it('refuses anything else', () => {
    for (const v of ['', '12345', '06031234567', '+44 7700 900123', '080312345678'])
      expect(normalizePhone(v)).toBeNull()
  })
  it('shows a stored number the local way', () => {
    expect(showPhone('+2348031234567')).toBe('0803 123 4567')
    expect(showPhone('112')).toBe('112')
  })
})
