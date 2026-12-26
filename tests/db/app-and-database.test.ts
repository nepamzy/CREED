import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { pool } from './helpers'

/** What the app asks and what the database offers must fit: TypeScript cannot see the other side. */

afterAll(async () => {
  await pool.end()
})

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.tsx?$/.test(e.name) && !/\.test\./.test(e.name)
        ? [join(dir, e.name)]
        : [],
  )

type Call = { name: string; where: string; boxes: string[]; open: boolean; direct: boolean }
/** Names that stand anywhere in the app, also as the second word of a helper: `pay(form, 'admin_pay_shop', …)`. */
const named = new Set<string>()
/** Every call whose first word is a name in small letters with underscores, and the boxes it fills. */
function callsIn(file: string): Call[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const found: Call[] = []
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node)) named.add(node.text)
    if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      const name = node.arguments[0].text
      const args = node.arguments[1]
      const direct =
        ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'rpc'
      if (/^[a-z]+(_[a-z0-9]+)*$/.test(name)) {
        const literal = args && ts.isObjectLiteralExpression(args) ? args : undefined
        found.push({
          name,
          direct,
          where: `${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`,
          boxes: (literal?.properties ?? []).flatMap((p) =>
            p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? [p.name.text] : [],
          ),
          // boxes that come from somewhere else cannot be counted here
          open:
            Boolean(args && !literal) || Boolean(literal?.properties.some(ts.isSpreadAssignment)),
        })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

describe('the app and the database speak of the same functions', async () => {
  const calls = files('src').flatMap(callsIn)
  const offered = new Map<
    string,
    { all: string[]; must: string[]; server: boolean; person: boolean }
  >()
  const r = await pool.query(`
    select p.proname as name, coalesce(p.proargnames[1:p.pronargs], '{}') as boxes, p.pronargdefaults as free,
           has_function_privilege('service_role', p.oid, 'execute') as server,
           has_function_privilege('authenticated', p.oid, 'execute') as person
    from pg_proc p where p.pronamespace = 'public'::regnamespace`)
  for (const f of r.rows)
    offered.set(f.name, {
      all: f.boxes,
      must: f.boxes.slice(0, f.boxes.length - f.free),
      server: f.server,
      person: f.person,
    })

  it('every function has one meaning only', () => {
    expect(r.rowCount).toBe(offered.size)
  })
  it('every function the app asks for is there, with these boxes and no others', () => {
    const wrong: string[] = []
    for (const c of calls) {
      const f = offered.get(c.name)
      if (!f) {
        if (c.direct) wrong.push(`${c.where}: ${c.name} is not there`)
        continue
      }
      for (const b of c.boxes)
        if (/^p_/.test(b) && !f.all.includes(b)) wrong.push(`${c.where}: ${c.name} has no ${b}`)
      if (!c.open)
        for (const b of f.must)
          if (!c.boxes.includes(b)) wrong.push(`${c.where}: ${c.name} needs ${b}`)
    }
    expect(wrong).toEqual([])
    expect(calls.filter((c) => offered.has(c.name)).length).toBeGreaterThan(150)
  })
  it('no function is open for people that the app never asks for', () => {
    const idle = [...offered].filter(([name, f]) => f.person && !named.has(name)).map(([n]) => n)
    expect(idle.sort()).toEqual([])
  })
})
