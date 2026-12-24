import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))

import { answer, orElse } from './answer'

describe('what a page may make of a reply from the database', () => {
  it('gives the rows, and nothing as nothing', () => {
    expect(answer<number[]>({ data: [1, 2], error: null }, 'x')).toEqual([1, 2])
    expect(answer({ data: null, error: null }, 'x')).toBeNull()
  })
  it('takes "not allowed" and "not there" as an answer', () => {
    for (const code of ['42501', '28000', 'P0002', '22023'])
      expect(answer({ data: null, error: { code } }, 'x')).toBeNull()
  })
  it('never lets a database that did not answer look like an empty list', () => {
    expect(() => answer({ data: null, error: { code: '57014' } }, 'orders')).toThrow('orders')
    expect(() => answer({ data: null, error: { message: 'fetch failed' } }, 'orders')).toThrow()
  })
  it('leads whoever was signed out or locked in the meantime to the door', () => {
    for (const code of ['session_gone', 'account_locked', 'PGRST303'])
      expect(() => answer({ data: null, error: { code } }, 'orders')).toThrow('NEXT_REDIRECT')
  })
  it('keeps the page when only a small number on it is missing', async () => {
    expect(await orElse(Promise.reject(new Error('no')), 0)).toBe(0)
    expect(await orElse(Promise.resolve(3), 0)).toBe(3)
  })
})
