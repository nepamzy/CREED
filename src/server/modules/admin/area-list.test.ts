import { describe, expect, it } from 'vitest'
import { readAreaList, readSpotList } from './area-list'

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

describe('a pasted list of pickup spots', () => {
  it('reads a name, the place, and how to find it when that stands there', () => {
    const r = readSpotList(
      'Place, Lat, Lng\nMain gate, 10.608157, 7.439128\n800 ICT Hub\t10.6136\t7.4438\nHostel (a), (10.6074, 7.4444), ask the porter, second floor',
    )
    expect(r.bad).toEqual([])
    expect(r.rows).toEqual([
      { line: 2, name: 'Main gate', how: null, lat: 10.608157, lng: 7.439128 },
      { line: 3, name: '800 ICT Hub', how: null, lat: 10.6136, lng: 7.4438 },
      {
        line: 4,
        name: 'Hostel (a)',
        how: 'ask the porter, second floor',
        lat: 10.6074,
        lng: 7.4444,
      },
    ])
  })
  it('names the lines without a name or without exactly two numbers', () => {
    const r = readSpotList(
      'Main gate\n10.6, 7.4\nLibrary, 10.6\nMarket, 10.6, 7.4, 60\nMarket, 10.6, 7.4',
    )
    expect(r.bad.map((b) => b.line)).toEqual([1, 2, 3, 4])
    expect(r.rows.map((x) => x.line)).toEqual([5])
  })
})
