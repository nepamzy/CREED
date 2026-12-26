import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// The keys are put together here, so that this file does not look like it holds any.
const hex = (n: number) => 'c0ffee1234567890abcdef'.repeat(5).slice(0, n)
const mixed = 'Zq7Rk2Wm9Xc4Vb1Np8Lt3Hy6Gd5Fs0Jw'
const KEYS: Record<string, string> = {
  'Supabase secret key': `sb_${'secret'}_${mixed}`,
  'Supabase access token': `sb${'p'}_${hex(40)}`,
  'JWT-shaped token': `ey${'J'}${mixed}.ey${'J'}${mixed}.${mixed}`,
  'private key': `-----BEGIN ${'PRIVATE'} KEY-----`,
  'Paystack secret key': `sk_${'live'}_${hex(40)}`,
  'webhook secret': `wh${'sec'}_${mixed}`,
  'Brevo key': `xkey${'sib'}-${hex(64)}-aBcDeFgH12345678`,
  'Vercel token': `vc${'p'}_${mixed}`,
  'GitHub token': `gh${'p'}_${mixed}abcd`,
  'database address with its password': `postgresql${'://'}postgres.abc:${mixed}@db.example.supabase.co:5432/postgres`,
  'setting of the server with its value': `JOBS_${'SECRET'}=${mixed}`,
}

describe('the scan for secrets', () => {
  let dir = ''
  const run = (...args: string[]) => {
    const r = spawnSync('node', [resolve('scripts/check-secrets.mjs'), ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, NODE_ENV: 'test' },
    })
    return { ok: r.status === 0, said: r.stdout + r.stderr }
  }
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
    })
  const commit = (file: string, text: string) => {
    writeFileSync(join(dir, file), text)
    git('add', '-A', '-f')
    git('commit', '-q', '-m', 'x', '--no-verify')
  }
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'secrets-'))
    git('init', '-q')
    commit('page.ts', 'export const hello = 1\n')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it.each(Object.entries(KEYS))('finds a %s, and does not repeat it', (name, key) => {
    commit('notes.md', `Remember: ${key}\n`)
    const r = run()
    expect(r.ok).toBe(false)
    expect(r.said).toContain(`notes.md: ${name}`)
    expect(r.said).not.toContain(key)
  })

  it('finds one that was taken out again', () => {
    commit('notes.md', `${KEYS['Paystack secret key']}\n`)
    commit('notes.md', 'nothing\n')
    expect(run().ok).toBe(true)
    const r = run('--history')
    expect(r.ok).toBe(false)
    expect(r.said).toMatch(/[0-9a-f]{7} notes\.md: Paystack secret key/)
  })

  it('stops a commit before it is made', () => {
    writeFileSync(join(dir, 'new.ts'), `const k = '${KEYS['Brevo key']}'\n`)
    expect(run('--staged').ok).toBe(true)
    git('add', '-A')
    expect(run('--staged')).toMatchObject({
      ok: false,
      said: expect.stringContaining('new.ts: Brevo key'),
    })
  })

  it('knows the values of this computer, whatever they look like', () => {
    writeFileSync(
      join(dir, '.env.local'),
      'DOOR=just some words here\nSITE_URL=http://my.example\n',
    )
    writeFileSync(join(dir, '.gitignore'), '.env.local\n')
    git('add', '-A')
    git('commit', '-q', '-m', 'x')
    expect(run().ok).toBe(true)
    commit('page.ts', "const a = 'just some words here'\n")
    expect(run().said).toContain('a value from .env.local')
  })

  it('does not let files in that only hold secrets', () => {
    for (const f of ['.env.production', 'server.pem', '.demo-login.json']) {
      commit(f, 'x\n')
      expect(run().said).toContain(`${f}: a file that holds secrets`)
      git('rm', '-q', '--cached', f)
      rmSync(join(dir, f))
    }
    commit('.env.example', 'A=b\n')
    expect(run().ok).toBe(true)
  })

  it('looks at what browsers get', () => {
    mkdirSync(join(dir, '.next/static'), { recursive: true })
    writeFileSync(join(dir, '.next/static/a.js'), 'var x="hello"')
    expect(run().ok).toBe(true)
    writeFileSync(join(dir, '.next/static/a.js'), 'process.env.SUPABASE_SERVICE_ROLE_KEY')
    expect(run().said).toContain('names a secret setting of the server')
    writeFileSync(join(dir, '.next/static/a.js'), 'ok')
    writeFileSync(join(dir, '.next/static/a.js.map'), '{}')
    expect(run().said).toContain('the source code for everybody')
  })
})
