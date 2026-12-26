import { describe, expect, it } from 'vitest'
import { parseKinds } from '@/server/modules/vendors-and-catalogue/kinds'
import {
  addFirst,
  addNames,
  cellOf,
  newGroup,
  NO_KINDS,
  priceIn,
  readKinds,
  sendKinds,
  setCell,
  setPrice,
  startSizes,
  takeOver,
  type KindsState,
} from './kinds-form'

const id = (n: number) => `0b9d4a5e-6f1c-4d51-9a35-0f6f6b2f8c${String(n).padStart(2, '0')}`
const yogurt = (): KindsState => {
  const [flavour, size] = [
    newGroup('Flavour', ['Full cream', 'Light']),
    newGroup('Size', ['1 litre', '35 cl']),
  ]
  return {
    ...NO_KINDS,
    groups: [flavour, size],
    column: { [size.options[0]!.key]: '2500', [size.options[1]!.key]: '800' },
  }
}
const read = (s: KindsState) => {
  const r = parseKinds(sendKinds(s))
  if ('error' in r) throw new Error(r.error)
  return r
}
const saved = (small = 10) => ({
  groups: [
    {
      id: id(1),
      kind: true,
      name: 'Flavour',
      options: [
        { id: id(2), name: 'Full cream', photo: { slot: 11, photo: 1_800_000_000 } },
        { id: id(3), name: 'Light', photo: null },
        { id: id(4), name: 'Sugar free', photo: null },
      ],
    },
    { id: id(5), kind: true, name: 'Size', options: [{ id: id(6), name: '35 cl', photo: null }] },
    { id: id(7), kind: false, name: 'Extras', options: [] },
  ],
  kinds: [
    { a: id(2), b: id(6), price_kobo: 80_000, stock: small, available: true },
    { a: id(3), b: id(6), price_kobo: 80_000, stock: null, available: false },
    { a: id(4), b: id(6), price_kobo: 90_000, stock: 0, available: true },
  ],
})
const photoAt = (slot: number, v: number) => `${slot}/${v}`

describe('the table of kinds', () => {
  it('gives a price to a whole size, and lets one kind differ', () => {
    let s = yogurt()
    const [a, b] = [s.groups[0]!.options[1]!, s.groups[1]!.options[0]!]
    s = setPrice(s, a, b, '2700')
    expect(read(s).rows.map((r) => r.price_kobo)).toEqual([250_000, 80_000, 270_000, 80_000])
    // emptied again, it follows its size
    expect(priceIn(setPrice(s, a, b, ''), a, b)).toBe('2500')
  })
  it('takes several names at once, without doubles', () => {
    const g = addNames(newGroup('Size', ['1 litre']), ' 50  cl, 35 cl,, 1 LITRE', 20)
    expect(g.options.map((o) => o.name)).toEqual(['1 litre', '50 cl', '35 cl'])
    expect(addNames(g, 'a,b,c', 4).options).toHaveLength(4)
  })
  it('opens a saved item with the usual price per size, and changes no count nobody touched', () => {
    const s = readKinds(saved(), photoAt)
    const small = s.groups[1]!.options[0]!
    expect(s.column[small.key]).toBe('800')
    expect(s.groups[0]!.options[0]!.photo.src).toBe('11/1800000000')
    const rows = read(s).rows
    expect(rows).toMatchObject([
      { price_kobo: 80_000, stock: 10, available: true, keep: true },
      { price_kobo: 80_000, stock: null, available: false, keep: true },
      { price_kobo: 90_000, stock: 0, available: true, keep: true },
    ])
    const more = setCell(s, s.groups[0]!.options[0]!, small, { stock: '25' })
    expect(read(more).rows[0]).toMatchObject({ stock: 25, keep: false })
  })
  it('follows what was sold meanwhile, but keeps what the shop is typing', () => {
    let s = readKinds(saved(10), photoAt)
    const [full, light] = s.groups[0]!.options
    const small = s.groups[1]!.options[0]!
    s = setCell(s, light!, small, { stock: '5' })
    s = takeOver(s, readKinds(saved(7), photoAt))
    expect(cellOf(s, full!, small)).toMatchObject({ stock: '7', was: '7' })
    expect(cellOf(s, light!, small)).toMatchObject({ stock: '5', was: '' })
  })
  it('learns the ids of what was just saved, so a new name later is still the same thing', () => {
    const s = yogurt()
    const after = takeOver(s, readKinds(saved(), photoAt))
    expect(after.groups[0]!.options.map((o) => o.id)).toEqual([id(2), id(3)])
    expect(after.groups[0]!.id).toBe(id(1))
  })
})

describe('what is refused', () => {
  const kinds = (groups: unknown, rows: unknown) => parseKinds(JSON.stringify({ groups, rows }))
  const size = (names: string[]) => ({ name: 'Size', options: names.map((name) => ({ name })) })
  it.each([
    ['no name', [{ name: ' ', options: [{ name: 'S' }] }], [], /what the customer chooses/],
    ['nothing in it', [size([])], [], /at least one size/],
    ['the same twice', [size(['S', 's '])], [], /there twice/],
    ['no price', [size(['S'])], [{ a: 0, price: '' }], /price of S/],
    [
      'a wrong count',
      [size(['S'])],
      [{ a: 0, price: '5', stock: '1.5' }],
      /how many you have of S/,
    ],
    ['a row too few', [size(['S', 'M'])], [{ a: 0, price: '5' }], /could not be read/],
    ['a row for nothing', [size(['S'])], [{ a: 4, price: '5' }], /could not be read/],
    [
      'too many',
      [
        size(Array.from({ length: 11 }, (_, i) => `a${i}`)),
        size(Array.from({ length: 10 }, (_, i) => `b${i}`)),
      ],
      [],
      /110 kinds/,
    ],
  ])('%s', (_what, groups, rows, words) => {
    expect((kinds(groups, rows) as { error: string }).error).toMatch(words)
  })
  it('nothing at all is an item with one kind', () => {
    expect(parseKinds('')).toEqual({ groups: [], rows: [] })
    expect(parseKinds('{')).toHaveProperty('error')
    expect(parseKinds('null')).toHaveProperty('error')
  })

  it('starts a list of sizes with what is typed already, and leaves empty rows out', () => {
    let s = startSizes('800', '20')
    const [one, two] = s.groups[0]!.options
    s = { ...s, groups: [{ ...s.groups[0]!, options: [{ ...one!, name: '35 cl' }, two!] }] }
    expect(JSON.parse(sendKinds(s))).toMatchObject({
      groups: [{ name: 'Size', options: [{ name: '35 cl' }] }],
      rows: [{ a: 0, b: null, price: '800', stock: '20', on: true }],
    })
    const both = addFirst(s, 'Flavour')
    expect(both.groups.map((g) => g.options.length)).toEqual([0, 1])
    const flavour = addNames(both.groups[0]!, 'Light', 20)
    expect(
      JSON.parse(sendKinds({ ...both, groups: [flavour, both.groups[1]!] })).rows,
    ).toMatchObject([{ a: 0, b: 0, price: '800' }])
  })
})
