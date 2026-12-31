import { execSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { ADMIN_NAV, RIDER_NAV, VENDOR_NAV } from '../../src/components/shells/nav-config'
import { expect, looksRight, q, test, town } from './kit'

type Town = Awaited<ReturnType<typeof town>>
type Stop = string | [string, number]

const WALKS: Record<
  string,
  { who: (t: Town) => Parameters<typeof start>[0]; stops: (t: Town) => Stop[] }
> = {
  visitor: {
    who: () => null,
    stops: (t) => [
      ...['/', '/products', '/products?q=lace', '/products?q=nothing-like-this', '/categories'],
      ...[
        `/products/${t.s.items[0]!.id}`,
        '/vendors',
        `/vendors/${t.s.slug}`,
        '/deals',
        '/delivery',
      ],
      ...['/sell', '/ride', '/about', '/faq', '/contact', '/payments', '/reports', '/privacy'],
      ...[
        '/terms',
        '/legal',
        '/login',
        '/join',
        '/signup',
        '/forgot-password',
        '/cart',
        '/offline',
      ],
      ['/no-such-page', 404],
    ],
  },
  customer: {
    who: (t) => t.buyer,
    stops: (t) => [
      ...['/account', '/account/profile', '/account/addresses', '/account/rewards'],
      ...['/account/wishlist', '/account/phone', '/account/security', '/account/data-requests'],
      ...['/orders', '/notifications', '/cases', `/cases/${t.caseId}`, '/cart', '/checkout'],
      ...[t.fresh, t.collect, t.way, t.done, t.stopped].map((o) => `/orders/${o.id}`),
      `/orders/${t.done.id}/help`,
      `/checkout/placed/${t.checkout}`,
    ],
  },
  shop: {
    who: (t) => t.s.owner,
    stops: (t) => [
      ...VENDOR_NAV.map((i) => i.href),
      ...['/vendor/menu', '/vendor/catalogue/new', '/vendor/catalogue/quick-add', '/account'],
      ...[`/vendor/catalogue/${t.s.items[0]!.id}`, `/poster/${t.s.slug}`],
    ],
  },
  rider: { who: (t) => t.bike, stops: () => [...RIDER_NAV.map((i) => i.href), '/rider/join-shop'] },
  administrator: {
    who: (t) => t.boss,
    stops: (t) => [
      ...ADMIN_NAV.map((i) => i.href),
      ...['/admin/menu', `/admin/orders/${t.done.id}`, `/admin/orders/${t.stopped.id}`],
      ...[`/admin/riders/${t.bike.id}`, `/admin/users/${t.buyer.id}`, `/admin/vendors/${t.s.id}`],
      `/admin/cases/${t.caseId}`,
    ],
  },
}
const start = (who: Town['buyer'] | null) => who

/** Opens page after page. On a phone each one is also checked with axe; a computer shows the same parts wider. */
async function walk(p: Page, stops: Stop[], thorough: boolean) {
  for (const stop of stops) {
    const [path, status] = typeof stop === 'string' ? [stop, 200] : stop
    const r = await p.goto(path, { waitUntil: 'load' })
    expect.soft(r!.status(), path).toBe(status)
    await expect
      .soft(p.getByRole('heading', { level: 1 }), `${path}: one main heading`)
      .toHaveCount(1)
    if (thorough) await looksRight(p, path)
    else
      expect
        .soft(
          await p.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${path}: scrolls sideways`,
        )
        .toBeLessThanOrEqual(0)
  }
}

for (const [name, { who, stops }] of Object.entries(WALKS))
  for (const desk of [false, true])
    test(`every page of the ${name} on a ${desk ? 'computer' : 'small phone'}`, async ({
      open,
    }) => {
      test.setTimeout(240_000)
      const t = await town()
      const p = await open(who(t), { desk, width: 360 })
      await walk(p, stops(t), !desk)
    })

test('a link to a part of a page finds that part', async ({ open }) => {
  const t = await town()
  const links = execSync(
    `grep -rhoE "/[a-z/-]+#[a-z_-]+" src --include=*.ts --include=*.tsx --exclude=*.test.ts | sort -u`,
  )
    .toString()
    .split('\n')
    .filter(Boolean)
  expect(links.length).toBeGreaterThan(15)
  // some parts are only there when there is something in them
  await q(
    `insert into app_private.money_holds (vendor_id, amount_kobo, reason) values ($1, 1000, 'Waiting for a call')`,
    [t.s.id],
  )
  const people = { admin: t.boss, vendor: t.s.owner, rider: t.bike, visitor: null }
  const whose = (link: string) => {
    const area = link.split('/')[1]!
    return area in people ? (area as keyof typeof people) : 'visitor'
  }
  await Promise.all(
    Object.entries(people).map(async ([name, who]) => {
      const p = await open(who)
      for (const link of links.filter((l) => whose(l) === name)) {
        await p.goto(link)
        const part = p.locator(`[id="${link.split('#')[1]}"]`)
        await expect.soft(part, link).toHaveCount(1)
        await expect.soft(part, `${link}: in sight`).toBeInViewport()
      }
    }),
  )
})
