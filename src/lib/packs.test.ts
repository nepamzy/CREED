import { describe, expect, it } from 'vitest'
import { packWords, readPacks } from './packs'

const form = (o: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(o)) fd.set(k, v)
  return fd
}

describe('how many come in one', () => {
  it('reads the item and each size, and leaves empty boxes out', () => {
    const fd = form({
      packItem: ' 12 ',
      'pack.3': '6',
      'packName.3': '1  litre',
      'pack.4': '',
      'packName.4': '50 cl',
    })
    expect(readPacks(fd)).toEqual({ item: 12, sizes: { '1 litre': 6 } })
    expect(readPacks(form({}))).toEqual({ item: null, sizes: {} })
  })
  it('refuses what is not a whole number from 1 to 10,000', () => {
    for (const bad of ['0', '2.5', '-1', 'six', '10001'])
      expect(readPacks(form({ packItem: bad }))).toHaveProperty('error')
  })
  it('uses the unit the shop sells by', () => {
    expect(packWords(6, 'box')).toBe('6 in one box')
    expect(packWords(6, null)).toBe('6 in one pack')
  })
})
