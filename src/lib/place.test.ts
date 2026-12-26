import { describe, expect, it } from 'vitest'
import { placeOf } from './place'

describe('placeOf', () => {
  it('keeps an IPv4 address', () => {
    expect(placeOf('105.112.4.7')).toBe('105.112.4.7')
    expect(placeOf(' 105.112.4.7 ')).toBe('105.112.4.7')
  })
  it('counts the whole block of a phone on IPv6 as one place', () => {
    const one = placeOf('2c0f:f5c0:42a:9d1:1:2:3:4')
    expect(one).toBe('2c0f:f5c0:42a:9d1::/64')
    expect(placeOf('2C0F:F5C0:042A:09D1:ffff::1')).toBe(one)
    expect(placeOf('[2c0f:f5c0:42a:9d1::]')).toBe(one)
    expect(placeOf('2c0f:f5c0:42a:9d2::1')).not.toBe(one)
  })
  it('knows the short ways to write an address', () => {
    expect(placeOf('2c0f::1')).toBe('2c0f:0:0:0::/64')
    expect(placeOf('::1')).toBe('0:0:0:0::/64')
    expect(placeOf('::ffff:105.112.4.7')).toBe('105.112.4.7')
    expect(placeOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })
  it('never breaks on nonsense', () => {
    expect(placeOf('')).toBe('unknown')
    expect(placeOf('x'.repeat(500))).toHaveLength(64)
    expect(placeOf('zz:::::')).toMatch(/::\/64$/)
  })
})
