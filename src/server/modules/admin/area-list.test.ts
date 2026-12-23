import { describe, expect, it } from 'vitest'
import { readAreaList } from './area-list'

describe('a pasted list of areas', () => {
  it('reads a name, a zone and the place on the map, with commas, tabs or brackets', () => {
    const r = readAreaList(
      'Name, Zone, Lat, Lng\nKawo, Kaduna North, 10.5689, 7.4432\n\nRigasa\tIgabi\t10.5300\t7.3700\nMando, Igabi, (10.6000, 7.4000)',
    )
    expect(r.bad).toEqual([])
    expect(r.rows).toEqual([
      { line: 2, name: 'Kawo', zone: 'Kaduna North', lat: 10.5689, lng: 7.4432 },
      { line: 4, name: 'Rigasa', zone: 'Igabi', lat: 10.53, lng: 7.37 },
      { line: 5, name: 'Mando', zone: 'Igabi', lat: 10.6, lng: 7.4 },
    ])
  })
  it('takes the zone of the whole list when a line has none', () => {
    expect(readAreaList('Kawo, 10.5689, 7.4432', 'Kaduna North').rows[0]!.zone).toBe('Kaduna North')
    expect(readAreaList('Kawo, 10.5689, 7.4432').bad).toEqual([
      { line: 1, text: 'Kawo, 10.5689, 7.4432' },
    ])
  })
  it('names the lines it could not read', () => {
    expect(
      readAreaList('Kawo, Kaduna North\nMando, Igabi, north, 7.4').bad.map((b) => b.line),
    ).toEqual([1, 2])
  })
})
