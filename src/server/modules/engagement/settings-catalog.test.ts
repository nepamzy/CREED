import { describe, expect, it } from 'vitest'
import {
  EDITABLE_SETTINGS,
  SETTING_GROUPS,
  SETTING_INFO,
  readSetting,
  showValue,
} from './settings-catalog'

describe('settings in plain words', () => {
  it('every setting has a title, and its group is on the page', () => {
    const groups = SETTING_GROUPS.map((g) => g.group)
    for (const key of EDITABLE_SETTINGS) {
      expect(SETTING_INFO[key]!.title.length, key).toBeGreaterThan(3)
      expect(groups, key).toContain(SETTING_INFO[key]!.group)
    }
  })
  it('reads naira, percent and plain numbers into what the database keeps', () => {
    expect(readSetting({ type: 'naira', min: 0, max: 10_000 }, '₦1,500')).toEqual({
      ok: true,
      value: 150_000,
    })
    expect(readSetting({ type: 'percent', min: 0, max: 30 }, '7.5')).toEqual({
      ok: true,
      value: 750,
    })
    expect(readSetting({ type: 'number', unit: 'km', min: 1, max: 100 }, '35')).toEqual({
      ok: true,
      value: 35,
    })
    expect(readSetting({ type: 'switch', on: 'On', off: 'Off' }, 'true')).toEqual({
      ok: true,
      value: true,
    })
  })
  it('refuses an empty box, words and numbers outside the limits', () => {
    const kind = { type: 'percent', min: 0, max: 30 } as const
    expect(readSetting(kind, '')).toMatchObject({ ok: false })
    expect(readSetting(kind, 'five')).toMatchObject({ ok: false })
    expect(readSetting(kind, '31')).toEqual({
      ok: false,
      error: 'Choose something from 0% to 30%.',
    })
  })
  it('writes a value the way a person says it', () => {
    expect(showValue({ type: 'naira', min: 0, max: 1 }, 5_000_000)).toBe('₦50,000')
    expect(showValue({ type: 'number', unit: 'hours', min: 1, max: 48 }, 1)).toBe('1 hour')
    expect(
      showValue(
        { type: 'returns' },
        { default: 'case_by_case', categories: { food: 'not_returnable' } },
      ),
    ).toBe('The shop and Creed decide each time, except in 1 category')
  })
})
