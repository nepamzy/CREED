import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { actionWords } from './staff-words'

const dir = 'supabase/migrations'
const sql = readdirSync(dir)
  .map((f) => readFileSync(`${dir}/${f}`, 'utf8'))
  .join('\n')

describe('the record of changes', () => {
  it('has plain words for everything the database writes down', () => {
    const names = new Set<string>()
    for (const [, inside = ''] of sql.matchAll(/audit_write\(([^;]*?)\);/g))
      for (const [, name = ''] of inside.matchAll(/'([a-z_]+\.[a-z_]+)'/g)) names.add(name)
    expect(names.size).toBeGreaterThan(80)
    const raw = [...names].filter((n) => /[:_.]/.test(actionWords(n)) || actionWords(n) === n)
    expect(raw).toEqual([])
  })
})
