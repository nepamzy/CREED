import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { STARTER_ITEMS, sectionsOf, startersFor } from '@/lib/starter-catalogue'

const start = readFileSync('supabase/migrations/20261222000000_creed_start.sql', 'utf8')

describe('ready-made items', () => {
  it('has unique names in the address and sensible text', () => {
    const slugs = STARTER_ITEMS.map((i) => i.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const i of STARTER_ITEMS) {
      expect(i.slug).toMatch(/^[a-z0-9-]{2,60}$/)
      expect(i.name.length).toBeGreaterThanOrEqual(2)
      expect(i.name.length).toBeLessThanOrEqual(80)
      expect(i.description.length).toBeLessThanOrEqual(300)
      expect(i.section.length).toBeLessThanOrEqual(40)
    }
  })

  it('files every item under a category Creed really has', () => {
    for (const c of new Set(STARTER_ITEMS.map((i) => i.category)))
      expect(start.includes(`'${c}'`), c).toBe(true)
  })

  it('has something for nearly every kind of shop', () => {
    for (const c of ['food', 'foodstuff', 'fabrics', 'phones', 'building', 'farm', 'laundry'])
      expect(startersFor(c).length, c).toBeGreaterThan(2)
  })

  it('shows drinks to a food shop, and only its own list to a shop for clothes', () => {
    expect(new Set(startersFor('food').map((i) => i.category))).toEqual(
      new Set(['food', 'drinks', 'bakery']),
    )
    expect(startersFor('clothing').every((i) => i.category === 'clothing')).toBe(true)
  })

  it('gives a shop with several categories all of their lists, once', () => {
    expect(startersFor(['clothing', 'phones']).length).toBe(
      startersFor('clothing').length + startersFor('phones').length,
    )
    expect(startersFor(['clothing', 'clothing'])).toEqual(startersFor('clothing'))
    expect(startersFor('farm-animals')).toEqual([])
    expect(startersFor(null)).toEqual([])
  })

  it('lists headings in the order they first appear', () => {
    expect(sectionsOf(startersFor('clothing')).slice(0, 2)).toEqual(['Tops', 'Trousers and skirts'])
  })

  it('says it has a photo exactly when the file is there', () => {
    for (const i of STARTER_ITEMS)
      expect(i.photo, i.slug).toBe(existsSync(`public/catalogue/${i.slug}.jpg`))
    for (const f of readdirSync('public/catalogue'))
      expect(
        STARTER_ITEMS.some((i) => `${i.slug}.jpg` === f),
        `${f} has no item`,
      ).toBe(true)
  })
})
