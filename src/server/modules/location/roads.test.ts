import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askRoads } from './roads'

vi.mock('server-only', () => ({}))
const [a, b] = [
  { lat: 10.5, lng: 7.4 },
  { lat: 10.52, lng: 7.42 },
]
const feature = (distance: number, duration: number) => ({
  geometry: {
    coordinates: [
      [7.4, 10.5, 600],
      [7.4, 10.52],
      [7.42, 10.52],
    ],
  },
  properties: { summary: { distance, duration } },
})
const saved = { ...process.env }
const fetched = vi.fn()
beforeEach(() => {
  process.env.OPENROUTESERVICE_API_KEY = 'made-up-for-this-test-only'
  process.env.APP_ENV = 'production'
  process.env.ROADS_BASE_URL = 'http://127.0.0.1:1/other'
  vi.stubGlobal('fetch', fetched)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...saved }
  fetched.mockReset()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the map service', () => {
  it('gets two points and nothing about a person, and the fastest way comes first', async () => {
    fetched.mockResolvedValue(Response.json({ features: [feature(5000, 700), feature(5200, 600)] }))
    const ways = await askRoads('driving-car', a, b, { choices: true })
    expect(ways!.map((w) => w.metres)).toEqual([5200, 5000])
    expect(ways![0]!.line[0]).toEqual([10.5, 7.4])
    const [url, init] = fetched.mock.calls[0]!
    // the address of the stand-in counts on a developer's computer only
    expect(url).toBe('https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson')
    expect(Object.keys(JSON.parse(init.body)).sort()).toEqual([
      'alternative_routes',
      'coordinates',
      'instructions',
    ])
  })
  it('is never asked without a key', async () => {
    delete process.env.OPENROUTESERVICE_API_KEY
    expect(await askRoads('driving-car', a, b)).toBeNull()
    expect(fetched).not.toHaveBeenCalled()
  })
  it('that is down, refuses or talks nonsense gives no way, and the key is not written down', async () => {
    fetched.mockRejectedValueOnce(new Error('made-up-for-this-test-only'))
    expect(await askRoads('driving-car', a, b)).toBeNull()
    fetched.mockResolvedValueOnce(new Response('no', { status: 403 }))
    expect(await askRoads('driving-car', a, b)).toBeNull()
    fetched.mockResolvedValueOnce(Response.json({ features: [] }))
    expect(await askRoads('driving-car', a, b)).toBeNull()
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('made-up')
  })
})
