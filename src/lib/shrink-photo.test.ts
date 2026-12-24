import { describe, expect, it } from 'vitest'
import { fitIn } from './shrink-photo'

describe('a picture in the square frame', () => {
  it('shows all of a wide, a tall and a square one, in the middle', () => {
    expect(fitIn(4000, 3000, 1000)).toEqual({ x: 0, y: 125, width: 1000, height: 750 })
    expect(fitIn(900, 1600, 1000)).toEqual({ x: 219, y: 0, width: 563, height: 1000 })
    expect(fitIn(2000, 2000, 1000)).toEqual({ x: 0, y: 0, width: 1000, height: 1000 })
  })
  it('keeps something of the thinnest one', () => {
    expect(fitIn(5000, 2, 1000)).toMatchObject({ width: 1000, height: 1 })
  })
})
