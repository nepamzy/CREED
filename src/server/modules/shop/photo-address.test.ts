import { describe, expect, it } from 'vitest'
import { photoUrl } from '@/components/shop/photo'
import { readPhotoAsk } from './photo-address'

const read = (query: string) => readPhotoAsk(new URLSearchParams(query), ['1', '2', '3', '4'])

describe('the address of a photo', () => {
  it('takes what the pages ask for', () => {
    expect(read(photoUrl('x', 1766448000, 400, 2).split('?')[1]!)).toEqual({
      width: 400,
      jpg: false,
      slot: 2,
      v: 1766448000,
    })
    expect(read('v=1766448000&w=1400&f=jpg')).toMatchObject({ width: 1400, jpg: true, slot: 0 })
    expect(read('')).toEqual({ width: 900, jpg: false, slot: 0, v: null })
  })
  it.each([
    'w=401',
    'w=0400',
    'w=400&w=600',
    'v=1',
    'v=01766448000',
    'v=1766448000.0',
    'f=png',
    'n=0',
    'n=5',
    'n=01',
    'x=1',
    'fresh',
    'w=400&utm_source=a',
    '__proto__=1',
    'constructor=1',
  ])('is no address: %s', (query) => expect(read(query)).toBeNull())
  it('knows no other pictures where there is only one', () => {
    expect(readPhotoAsk(new URLSearchParams('n=1'))).toBeNull()
  })
})
