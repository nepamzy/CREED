import { describe, expect, it } from 'vitest'
import { parseFriendCode, parsePerson, passwordProblem, passwordWarning } from './signup-details'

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
    for (const p of [
      'blessing123',
      'Jesus2020!',
      'JesusLovesMe1'.slice(0, 10) + '1',
      'arsenal@14',
      '1234567a',
      'a12345678',
      '11111111x',
      'x20202020',
      'manutd4ever'.replace('ever', 'love'),
      'Allah1Allah',
    ])
      expect(passwordProblem(p), p).not.toBeNull()
  })
  it('warns about what a stranger could know about the person, and still takes it', () => {
    const about = {
      name: 'Amina Isa Bello',
      email: 'amina.bello@example.test',
      phone: '+2348035550199',
      birthday: '1998-03-14',
    }
    for (const p of [
      'Amina1998',
      'aminabello7',
      'bello-14031998',
      'x5550199zobo',
      'zobo19980314',
    ]) {
      expect(passwordWarning(p, about), p).not.toBeNull()
    }
    // theirs alone is taken; a first name that half the town has is still a word that thieves try
    for (const p of ['bello-14031998', 'x5550199kuli', 'kuli19980314'])
      expect(passwordProblem(p), p).toBeNull()
    for (const p of ['zobo-Two-9-Nights', 'three goats 4 rice', 'isa keeps 2 cats'])
      expect(passwordWarning(p, about), p).toBeNull()
    // a very short name is part of too many words
    expect(passwordWarning('adapter7plug', { name: 'Ada Obi' })).toBeNull()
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
