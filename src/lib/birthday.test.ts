import { describe, expect, it } from 'vitest'
import { ageOn, lagosToday, parseBirthday, showBirthday } from './birthday'

const today = '2026-12-22'
const box = (day: string, month: string, year: string) => parseBirthday({ day, month, year }, today)

describe('birthday', () => {
  it('turns three boxes into one date', () => {
    expect(box('4', '3', '1998')).toEqual({ ok: true, birthday: '1998-03-04' })
    expect(showBirthday('1998-03-04')).toBe('4 March 1998')
  })
  it('lets somebody in on the day they turn 18 and not a day earlier', () => {
    expect(box('22', '12', '2008').ok).toBe(true)
    expect(box('23', '12', '2008')).toMatchObject({
      ok: false,
      error: expect.stringContaining('18'),
    })
  })
  it('refuses days that do not exist, and years that cannot be right', () => {
    expect(box('31', '2', '1998')).toMatchObject({
      error: expect.stringContaining('does not exist'),
    })
    expect(box('29', '2', '2000').ok).toBe(true)
    expect(box('29', '2', '2001').ok).toBe(false)
    expect(box('1', '1', '98')).toMatchObject({ error: expect.stringContaining('year') })
    expect(box('1', '1', '2030').ok).toBe(false)
  })
  it('asks for all three', () => {
    expect(box('', '3', '1998').ok).toBe(false)
    expect(box('4', '', '1998').ok).toBe(false)
    expect(box('x', '3', '1998').ok).toBe(false)
  })
  it('counts age by the calendar', () => {
    expect(ageOn('2000-12-23', today)).toBe(25)
    expect(ageOn('2000-12-22', today)).toBe(26)
  })
  it('uses the date in Nigeria, one hour ahead of UTC', () => {
    expect(lagosToday(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
  })
})
