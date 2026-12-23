import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { looksLikeBurglar } from './burglars'

/** Every address the app has, with an example where a part of it changes. */
function pages(dir = 'src/app', path = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory())
      return pages(full, /^\(.*\)$/.test(name) ? path : `${path}/${name.replace(/^\[.*\]$/, 'x1')}`)
    return /^(page|route)\.tsx?$/.test(name) ? [path || '/'] : []
  })
}

describe('addresses that only burglars ask for', () => {
  it.each([
    '/.env',
    '/.git/config',
    '/admin/.env.local',
    '/wp-login.php',
    '/wp-admin/setup-config.php',
    '/index.php',
    '/backup.zip',
    '/db.sql',
    '/phpmyadmin/',
    '/cgi-bin/test',
    '/actuator/health',
    '/xmlrpc.php',
    '/config.yml',
  ])('knows %s', (path) => expect(looksLikeBurglar(path)).toBe(true))
  it.each([
    '/.well-known/security.txt',
    '/owambe',
    '/vendor/keys',
    '/vendors/solar-shop',
    '/login',
  ])('leaves %s alone', (path) => expect(looksLikeBurglar(path)).toBe(false))
  it('stands in the way of none of our own pages', () => {
    const all = pages()
    expect(all.length).toBeGreaterThan(80)
    expect(all.filter(looksLikeBurglar)).toEqual([])
  })
})
