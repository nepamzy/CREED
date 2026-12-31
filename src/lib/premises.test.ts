import { describe, expect, it } from 'vitest'
import { NO_NUMBER, readPremises } from './upfront'

const form = (more: Record<string, string>) => {
  const fd = new FormData()
  for (const [k, v] of Object.entries({
    hasShop: 'on',
    shopAddress: '14 Sardauna Crescent',
    upfront: '50',
    ...more,
  }))
    fd.set(k, v)
  return fd
}

describe('the shop number', () => {
  it('is asked for when the address was typed by hand', () => {
    expect(readPremises(form({}))).toMatchObject({ field: 'shopNumber' })
  })
  it('may be left out when the address came from the phone’s location', () => {
    expect(readPremises(form({ located: '1' }))).toMatchObject({
      premises: { number: NO_NUMBER },
    })
  })
})
