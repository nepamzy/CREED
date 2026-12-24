import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ACTIONS } from '@/lib/staff-words'

/** Everything the database writes into the record of changes, read out of its own files. */
const written = new Set(
  readdirSync('supabase/migrations')
    .flatMap((f) => [
      ...readFileSync(`supabase/migrations/${f}`, 'utf8').matchAll(
        /audit_write\(\s*[a-z_.]+\s*,\s*'([a-z_]+\.[a-z_]+)'/g,
      ),
    ])
    .map((m) => m[1]!),
)

describe('the record of changes', () => {
  it('has words for everything that is written into it', () => {
    expect(written.size).toBeGreaterThan(80)
    expect(
      [...written].filter((a) => !(a in ACTIONS)),
      'actions that need a line in staff-words.ts',
    ).toEqual([])
  })
})
