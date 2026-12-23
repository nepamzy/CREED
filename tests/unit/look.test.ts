import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ADMIN_NAV, RIDER_NAV, VENDOR_NAV } from '@/components/shells/nav-config'

const read = (f: string) => readFileSync(f, 'utf8')
const css = read('src/app/globals.css')
const token = (n: string) => {
  const hex = css.match(new RegExp(`--color-${n}:\\s*(#[0-9a-fA-F]{6})`))
  if (!hex) throw new Error(`no colour called ${n}`)
  return hex[1]!
}
const light = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [
    number,
    number,
    number,
  ]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const colour = (n: string) => (n === 'white' ? '#ffffff' : token(n))
const contrast = (a: string, b: string) => {
  const [hi, lo] = [light(colour(a)), light(colour(b))].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

describe('everybody can read it (WCAG AA)', () => {
  it.each([
    ['ink', 'white'],
    ['ink', 'surface'],
    ['ink', 'field'],
    ['ink', 'cuke-400'], // prices on tickets, the main button of a shop
    ['ink', 'cuke-200'],
    ['muted', 'white'],
    ['muted', 'surface'],
    ['muted', 'field'],
    ['muted', 'brand-50'],
    ['white', 'brand-700'], // the main button
    ['white', 'brand-800'],
    ['white', 'brand-900'],
    ['brand-700', 'white'],
    ['brand-700', 'brand-50'],
    ['cuke-700', 'cuke-100'],
    ['cuke-400', 'brand-900'],
    ['cuke-400', 'plum-900'],
    ['white', 'plum-900'],
    ['plum-text', 'plum-900'],
    ['plum-text', 'plum-800'],
    ['white', 'vendor-900'],
    ['vendor-text', 'vendor-900'],
    ['white', 'rider-900'],
    ['rider-text', 'rider-900'],
    ['white', 'rider-700'],
    ['rider-700', 'rider-50'],
    ['leaf-700', 'leaf-50'],
    ['accent-700', 'white'],
    ['accent-600', 'accent-50'],
    ['warning-700', 'warning-50'],
    ['danger-700', 'danger-50'],
    ['white', 'danger-700'],
    ['success-700', 'success-50'],
    ['info-700', 'info-50'],
  ])('%s on %s', (text, behind) => expect(contrast(text, behind)).toBeGreaterThanOrEqual(4.5))

  it.each([
    ['line-strong', 'white'], // the edge of a box you type in
    ['line-strong', 'surface'],
    ['line-strong', 'brand-50'],
    ['brand-600', 'white'], // the ring around what the keyboard is on
    ['brand-600', 'surface'],
  ])('the line %s on %s', (line, behind) =>
    expect(contrast(line, behind)).toBeGreaterThanOrEqual(3),
  )
})

it('colours come from the style sheet; only what cannot read it writes them out', () => {
  const files = execSync(
    "grep -rlE '#[0-9a-fA-F]{6}' src --include=*.tsx --include=*.ts --include=*.css",
    { encoding: 'utf8' },
  )
  expect(files.split('\n').filter(Boolean).sort()).toEqual([
    'src/app/globals.css',
    'src/app/layout.tsx', // the colour of the browser's bar
    'src/app/manifest.ts',
    'src/components/domain/signature-pad.tsx', // drawn on a canvas
    'src/lib/status-picture.ts', // drawn on a canvas
    'src/server/modules/engagement/email-templates.ts', // e-mail programs know no style sheets
    'src/server/modules/shop/photo-response.ts', // the picture shown while there is no photo
  ])
})

it('a long name cannot make a phone page wider: a grid says how wide its first column may get', () => {
  const files = execSync('git ls-files "src/**/*.tsx"', { encoding: 'utf8' }).trim().split('\n')
  const open = files.flatMap((f) =>
    [...read(f).matchAll(/(["'`])([^"'`\n{}]*\bgrid\b[^"'`\n{}]*)\1/g)]
      .map((m) => m[2]!.split(/\s+/))
      .filter(
        (w) =>
          w.includes('grid') &&
          w.some((x) => /^(sm|md|lg|xl|2xl):grid-cols-/.test(x)) &&
          !w.some((x) => x.startsWith('grid-cols-')),
      )
      .map((w) => `${f}: ${w.join(' ')}`),
  )
  expect(open).toEqual([])
})

it('a page wakes up in one piece', () => {
  // a part inside a Suspense wakes up after the rest; whoever taps a link in between gets React's "text does not match" error
  const files = execSync('git ls-files "src/**/*.tsx"', { encoding: 'utf8' }).trim().split('\n')
  expect(files.filter((f) => read(f).includes('<Suspense'))).toEqual([])
})

it('the letters asked for first are the ones the pages use, and each has a stand-in of its own width', () => {
  const css = read('src/app/globals.css')
  const layout = read('src/app/layout.tsx')
  const first = layout.match(/of \[([^\]]+)\]\)\s+preload\(`\/fonts\//)![1]!.match(/[\w-]+/g)!
  expect(first).toHaveLength(2)
  for (const name of first) {
    expect(css).toContain(`url('/fonts/${name}.woff2')`)
    expect(existsSync(`public/fonts/${name}.woff2`)).toBe(true)
  }
  for (const family of ['Unbounded', 'Archivo'])
    expect(css).toContain(`'${family}', '${family} wait', '${family} wait too'`)
})

describe('every page can be reached from a phone', () => {
  const pages = (href: string) =>
    ['src/app', 'src/app/(public)', 'src/app/(auth)'].some((d) =>
      existsSync(`${d}${href}/page.tsx`),
    )

  it.each([
    ['admin', ADMIN_NAV],
    ['shop', VENDOR_NAV],
    ['rider', RIDER_NAV],
  ] as const)('the menu of the %s: no link twice, no dead link', (_who, items) => {
    const links = items.map((i) => i.href)
    expect(new Set(links).size).toBe(links.length)
    for (const l of links) expect(pages(l), l).toBe(true)
  })

  it('every page of the back office is in its menu, or opened from a page that is', () => {
    const found = execSync('find src/app/admin src/app/vendor src/app/rider -name page.tsx', {
      encoding: 'utf8',
    })
      .split('\n')
      .filter(Boolean)
      .map((f) => f.replace('src/app', '').replace('/page.tsx', ''))
    const linked = [...ADMIN_NAV, ...VENDOR_NAV, ...RIDER_NAV].map((i) => i.href)
    expect(found.filter((p) => !linked.includes(p)).sort()).toEqual([
      '/admin/cases/[id]',
      '/admin/menu', // the menu itself
      '/admin/orders/[id]',
      '/admin/riders/[id]',
      '/admin/users/[id]',
      '/admin/vendors/[id]',
      '/rider/join-shop',
      '/vendor/catalogue/[id]',
      '/vendor/catalogue/new',
      '/vendor/catalogue/quick-add',
      '/vendor/menu',
    ])
  })
})

it('Creed is for all of Kaduna: nothing of a campus is left in it', () => {
  const left = execSync(
    `grep -rniE "\\b(matric|student|cadet|lecturer|faculty|id card|afit market)" src public/sw.js docs supabase/migrations README.md || true`,
    { encoding: 'utf8' },
  )
  expect(left).toBe('')
})
