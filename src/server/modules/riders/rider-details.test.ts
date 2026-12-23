import { describe, expect, it } from 'vitest'
import { parseRiderDetails, parseShopCode } from './rider-details'

const areas = [{ id: 'a-kawo' }]
const form = (all: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries(all)) fd.append(k, v)
  return fd
}

describe('how a rider rides', () => {
  it('tidies the plate number', () => {
    expect(
      parseRiderDetails(
        form({ vehicle: 'motorcycle', plate: ' ktn  123 qa ', areaId: 'a-kawo' }),
        areas,
      ),
    ).toEqual({ ok: true, rider: { vehicle: 'motorcycle', plate: 'KTN 123 QA', areaId: 'a-kawo' } })
  })
  it('needs a plate only for something with an engine', () => {
    expect(parseRiderDetails(form({ vehicle: 'car', areaId: 'a-kawo' }), areas)).toMatchObject({
      field: 'plate',
    })
    expect(parseRiderDetails(form({ vehicle: 'bicycle', areaId: 'a-kawo' }), areas)).toEqual({
      ok: true,
      rider: { vehicle: 'bicycle', plate: null, areaId: 'a-kawo' },
    })
  })
  it('names the field that is wrong', () => {
    expect(parseRiderDetails(form({ vehicle: 'horse', areaId: 'a-kawo' }), areas)).toMatchObject({
      field: 'vehicle',
    })
    expect(parseRiderDetails(form({ vehicle: 'on_foot', areaId: 'x' }), areas)).toMatchObject({
      field: 'areaId',
    })
  })
})

describe('a shop’s rider code', () => {
  it('is optional, but must be six digits when it is typed', () => {
    expect(parseShopCode(null)).toBeNull()
    expect(parseShopCode('123 456')).toBe('123456')
    expect(parseShopCode('12345')).toBe(false)
  })
})
