import { describe, expect, it } from 'vitest'
import { parseShopDetails } from './shop-details'

const known = {
  categories: [
    { id: 'c-food', slug: 'food' },
    { id: 'c-phones', slug: 'phones' },
    { id: 'c-other', slug: 'other' },
  ],
  areas: [{ id: 'a-barnawa' }],
}
const form = (over: Record<string, string | string[] | undefined> = {}) => {
  const fd = new FormData()
  const all: Record<string, string | string[] | undefined> = {
    businessName: '  Mama   Halima Kitchen ',
    category: ['c-food'],
    description: 'Hot tuwo and miyan kuka every day.',
    areaId: 'a-barnawa',
    pickup: 'Shop 4, Barnawa shopping complex',
    deliveryBy: 'creed',
    ...over,
  }
  for (const [k, v] of Object.entries(all))
    for (const one of v === undefined ? [] : [v].flat()) fd.append(k, one)
  return fd
}
const wrongField = (over: Record<string, string | string[] | undefined>) => {
  const r = parseShopDetails(form(over), known)
  return r.ok ? null : r.field
}

describe('what a shop says about itself', () => {
  it('accepts a normal shop and tidies the name', () => {
    expect(parseShopDetails(form({ category: ['c-phones', 'c-food', 'c-food'] }), known)).toEqual({
      ok: true,
      shop: {
        businessName: 'Mama Halima Kitchen',
        description: 'Hot tuwo and miyan kuka every day.',
        pickup: 'Shop 4, Barnawa shopping complex',
        areaId: 'a-barnawa',
        deliveryBy: 'creed',
        main: 'c-phones',
        extras: ['c-food'],
        other: null,
      },
    })
  })
  it('asks what "other" means', () => {
    expect(wrongField({ category: ['c-other'] })).toBe('otherCategory')
    const r = parseShopDetails(form({ category: ['c-other'], otherCategory: 'Bead work' }), known)
    expect(r.ok && r.shop.other).toBe('Bead work')
  })
  it('names the field that is wrong', () => {
    expect(wrongField({ businessName: ' ' })).toBe('businessName')
    expect(wrongField({ category: undefined })).toBe('category')
    expect(wrongField({ category: ['made-up'] })).toBe('category')
    expect(wrongField({ description: 'Food' })).toBe('description')
    expect(wrongField({ areaId: 'a-lagos' })).toBe('areaId')
    expect(wrongField({ pickup: '' })).toBe('pickup')
    expect(wrongField({ deliveryBy: 'drone' })).toBe('deliveryBy')
  })
})
