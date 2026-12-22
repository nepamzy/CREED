import { describe, expect, it } from 'vitest'
import { parseFriendCode, parsePerson, passwordProblem } from './signup-details'

const birthday = { day: '14', month: '3', year: '1998' }
const parse = (a: { fullName: string; phone: string }) => parsePerson({ ...a, birthday })

describe('who is opening an account', () => {
  it('tidies a name and turns the phone number into one form', () => {
    expect(parse({ fullName: '  Amina   Bello ', phone: '0803 123 4567' })).toEqual({
      ok: true,
      fullName: 'Amina Bello',
      phone: '+2348031234567',
      birthday: '1998-03-14',
    })
  })
  it('says which field is wrong', () => {
    expect(parse({ fullName: 'A', phone: '08031234567' })).toMatchObject({
      ok: false,
      field: 'fullName',
    })
    expect(parse({ fullName: '12345', phone: '08031234567' })).toMatchObject({
      ok: false,
      field: 'fullName',
    })
    expect(parse({ fullName: 'Amina Bello', phone: '12345' })).toMatchObject({
      ok: false,
      field: 'phone',
    })
    expect(
      parsePerson({
        fullName: 'Amina Bello',
        phone: '08031234567',
        birthday: { day: '', month: '', year: '' },
      }),
    ).toMatchObject({ ok: false, field: 'birthday' })
  })
})

describe('passwords', () => {
  it('needs eight characters with a letter and a number', () => {
    expect(passwordProblem('zobo2go')).toContain('8')
    expect(passwordProblem('zobozobo')).toContain('number')
    expect(passwordProblem('12345678')).toContain('letter')
    expect(passwordProblem('zobo2night')).toBeNull()
  })
  it('refuses the ones people guess first', () => {
    expect(passwordProblem('Password123')).not.toBeNull()
    expect(passwordProblem('kaduna2026')).not.toBeNull()
  })
})

describe('a friend’s code', () => {
  it('accepts what a link carries and refuses anything else', () => {
    expect(parseFriendCode(' ada7k2 ')).toBe('ADA7K2')
    expect(parseFriendCode('no')).toBeNull()
    expect(parseFriendCode('a b c d')).toBeNull()
    expect(parseFriendCode('')).toBeNull()
  })
})
