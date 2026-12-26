import { describe, expect, it } from 'vitest'
import {
  addToBag,
  BAG_MAX_LINES,
  bagCount,
  decodeBag,
  encodeBag,
  lineKey,
  setInBag,
  type BagLine,
} from './bag'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const line = (n: number, quantity = 1, option_ids: string[] = []): BagLine => ({
  product_id: id(n),
  quantity,
  option_ids,
})

describe('the cart of a visitor', () => {
  it('survives the trip through the cookie', () => {
    const lines = [line(1, 2), line(2, 1, [id(8), id(9)])]
    expect(decodeBag(encodeBag(lines))).toEqual(lines)
    expect(encodeBag(lines)).toMatch(/^[A-Za-z0-9_.~-]+$/)
  })
  it('counts a thing bought by the half as one', () => {
    const lines: BagLine[] = [{ ...line(1, 3), halves: true }, line(2, 2)]
    expect(decodeBag(encodeBag(lines))).toEqual(lines)
    expect(bagCount(lines)).toBe(3)
  })
  it('drops anything that is not a line', () => {
    expect(decodeBag(undefined)).toEqual([])
    expect(decodeBag('rubbish')).toEqual([])
    expect(decodeBag('x'.repeat(5000))).toEqual([])
    const good = encodeBag([line(1)])
    expect(decodeBag(`${good}~zzz.1.~${good.replace('.1.', '.0.')}`)).toEqual([line(1)])
    expect(decodeBag(good.replace('.1.', '.9999.'))).toEqual([])
  })
  it('adds the same thing to the same line, and keeps different choices apart', () => {
    const a = addToBag([line(1, 1, [id(8), id(9)])], line(1, 2, [id(9), id(8)]))
    expect(a.ok && a.lines).toHaveLength(1)
    expect(a.ok && a.lines[0]?.quantity).toBe(3)
    const b = addToBag([line(1, 1, [id(8)])], line(1, 1, [id(9)]))
    expect(b.ok && b.lines).toHaveLength(2)
  })
  it('stops at the largest size a cookie can hold', () => {
    const full = Array.from({ length: BAG_MAX_LINES }, (_, i) => line(i + 1))
    expect(addToBag(full, line(99)).ok).toBe(false)
    expect(addToBag(full, line(1)).ok).toBe(true)
    const heavy = Array.from({ length: 15 }, (_, i) =>
      line(
        i,
        1,
        Array.from({ length: 12 }, (_, k) => id(100 + k)),
      ),
    )
    expect(addToBag(heavy, line(99)).ok).toBe(false)
  })
  it('changes and removes a line by its key', () => {
    const lines = [line(1, 2), line(2, 5)]
    expect(bagCount(setInBag(lines, lineKey(line(2)), 1))).toBe(3)
    expect(setInBag(lines, lineKey(line(1)), 0)).toEqual([line(2, 5)])
    expect(setInBag(lines, 'unknown', 0)).toEqual(lines)
  })
})
