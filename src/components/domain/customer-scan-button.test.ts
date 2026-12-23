import { describe, expect, it, vi } from 'vitest'
vi.mock('jsqr', () => ({ default: () => null }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
import { confirmPathFromQr } from './customer-scan-button'

const id = '3b6c1d62-8a53-4f10-9d0e-0a1b2c3d4e5f'
const origin = 'https://creed.example'

describe('confirmPathFromQr', () => {
  it('reads the path of a delivery or pickup confirm link', () => {
    for (const path of [
      `/confirm/${id}.AB12CD34EF56AB12CD34`,
      `/confirm/pickup/${id}.AB12CD34EF56AB12CD34`,
    ])
      expect(confirmPathFromQr(origin + path)).toBe(path)
  })
  it('never leaves the site: only the path counts, and only this one kind', () => {
    expect(confirmPathFromQr(`https://other.example/confirm/${id}.AB12CD34EF?next=//evil`)).toBe(
      `/confirm/${id}.AB12CD34EF`,
    )
    for (const t of [
      `${origin}/admin`,
      `${origin}/confirm/notanid.AB12CD34`,
      `${origin}/confirm/${id}.AB12CD34/../../admin`,
      `javascript:/confirm/${id}.AB12CD34`,
      `creed-pickup:AB12CD34`,
      'hello',
    ])
      expect(confirmPathFromQr(t)).toBeNull()
  })
})
