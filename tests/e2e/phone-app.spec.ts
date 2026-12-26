import { expect, order, rider, test, toTheDoor, town, type Person } from './kit'

test('without a network the app says so instead of showing a dead page', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 800 } })
  const p = await context.newPage()
  await p.goto('/')
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await p.reload()
  await context.setOffline(true)
  await p.goto('/products').catch(() => {})
  await expect(p.getByRole('heading', { level: 1 })).toContainText(/offline|internet|network/i)
  await context.setOffline(false)
  await context.close()
})

test('a tap that comes before the page is awake is not lost, and counts once', async ({ open }) => {
  const p = await open()
  // on a slow line people see the page a second or two before its code is there
  let arrive = () => {}
  const code = new Promise<void>((ok) => (arrive = ok))
  await p.route('**/_next/static/chunks/*.js', async (r) => {
    await code
    await r.continue()
  })
  await p.goto('/login', { waitUntil: 'commit' })
  const password = p.locator('input[name=password]')
  await p.getByRole('button', { name: 'Show', exact: true }).click()
  await expect(password).toHaveAttribute('type', 'password')
  await p.evaluate(() => (window.creedEarly!.at -= 20_000)) // the line is so slow that it was 20 seconds ago
  arrive()
  await expect(password).toHaveAttribute('type', 'text')
  await p.getByRole('button', { name: 'Hide', exact: true }).click()
  await expect(password).toHaveAttribute('type', 'password')
})

test('a page asks the server for itself only, and a tap shows at once that the next one is coming', async ({
  open,
}) => {
  const t = await town()
  const p = await open()
  const asked: string[] = []
  p.on('request', (r) => {
    if (r.headers()['rsc'] || r.headers()['next-router-prefetch']) asked.push(r.url())
  })
  for (const path of ['/', '/products', `/vendors/${t.s.slug}`]) {
    await p.goto(path)
    await p.waitForLoadState('networkidle')
    await p.mouse.wheel(0, 3000)
    await p.waitForTimeout(500)
    expect(asked, `${path} asked for pages nobody opened`).toEqual([])
  }
  // a slow line: the next page takes a while
  let arrive = () => {}
  const answer = new Promise<void>((ok) => (arrive = ok))
  await p.route(/_rsc=/, async (r) => {
    await answer
    await r.continue()
  })
  const line = p.locator('html[data-going]')
  await p.goto('/')
  await expect(line).toHaveCount(0)
  await p.getByRole('link', { name: 'Shops', exact: true }).first().click()
  await expect(line).toHaveCount(1)
  arrive()
  await p.waitForURL('**/vendors')
  await expect(line).toHaveCount(0)
  expect(asked).toHaveLength(1)
})

test('nothing moves under a finger while a page wakes up', async ({ open }) => {
  const t = await town()
  const [atTheDoor, carrier] = [await order(t.buyer, t.s), await rider()]
  await toTheDoor(atTheDoor, t.s, carrier)
  const pages: [Person | null, string[]][] = [
    [null, ['/', '/products', `/products/${t.s.items[0]!.id}`, `/vendors/${t.s.slug}`]],
    [t.buyer, [`/orders/${t.way.id}`, `/checkout/placed/${t.checkout}`, '/checkout']],
    [t.buyer, [`/orders/${atTheDoor.id}`, `/orders/${t.collect.id}`, '/orders']],
    [carrier, ['/rider']],
    [t.s.owner, ['/vendor', '/vendor/orders']],
    [t.bike, ['/rider']],
    [t.boss, ['/admin']],
  ]
  await Promise.all(
    pages.map(async ([who, paths]) => {
      const p = await open(who, { at: { lat: 10.5231, lng: 7.4403 } })
      // the code comes later than the page, as on a slow line
      await p.route('**/_next/static/chunks/*.js', async (r) => {
        await new Promise((ok) => setTimeout(ok, 500))
        await r.continue()
      })
      for (const path of paths) {
        await p.goto(path)
        await p.waitForFunction(() =>
          Object.keys(document.querySelector('header button, header a')!).some((k) =>
            k.startsWith('__reactProps'),
          ),
        )
        const moved = await p.evaluate(async () => {
          await new Promise((ok) => setTimeout(ok, 700))
          const seen = new PerformanceObserver(() => {})
          seen.observe({ type: 'layout-shift', buffered: true })
          await new Promise((ok) => setTimeout(ok))
          return seen
            .takeRecords()
            .map((e) => e as PerformanceEntry & { value: number })
            .reduce((sum, e) => sum + e.value, 0)
        })
        expect.soft(moved, `${path} moves`).toBeLessThan(0.01)
        expect.soft(await p.evaluate(() => scrollY), `${path} scrolls by itself`).toBe(0)
      }
    }),
  )
})

test('it can be put on the home screen: name, colours and every icon are there', async ({
  request,
}) => {
  const m = await (await request.get('/manifest.webmanifest')).json()
  expect(m).toMatchObject({ short_name: 'Creed', display: 'standalone' })
  expect(m.icons.some((i: { purpose?: string }) => i.purpose?.includes('maskable'))).toBe(true)
  for (const { src } of [...m.icons, ...(m.screenshots ?? [])])
    expect((await request.get(src)).status(), src).toBe(200)
})

test('the whole way with a keyboard: skip the menu, choose an area, close it again', async ({
  open,
}) => {
  const p = await open(null, { desk: true, start: '/' })
  await p.keyboard.press('Tab')
  await expect(p.locator(':focus')).toContainText(/skip/i)
  const area = p.getByRole('button', { name: 'Choose your area' }).first()
  await area.focus()
  await p.keyboard.press('Enter')
  const list = p.locator('dialog[open]')
  await expect(list).toBeVisible()
  await p.keyboard.type('kawo')
  await expect(list.getByRole('button', { name: 'Kawo', exact: true })).toBeVisible()
  expect(await list.evaluate((d) => d.contains(document.activeElement))).toBe(true)
  await p.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(area).toBeFocused()
})

test('search engines find the way: every list opens, and so does what stands in it', async ({
  request,
  baseURL,
}) => {
  const read = async (path: string) => {
    const r = await request.get(path)
    expect(r.status(), path).toBe(200)
    // the lists carry the address of the real site; the test looks at the same pages here
    return [...(await r.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => {
      const url = new URL(m[1]!.replaceAll('&amp;', '&'))
      return `${baseURL}${url.pathname}${url.search}`
    })
  }
  expect(await (await request.get('/robots.txt')).text()).toMatch(/Sitemap: \S+\/sitemap\.xml/)
  const lists = await read('/sitemap.xml')
  expect(lists[0]).toMatch(/\/sitemap\/0\.xml$/)
  for (const list of lists) {
    const pages = await read(list)
    expect(pages.length, list).toBeGreaterThan(0)
    for (const page of [pages[0]!, pages.at(-1)!])
      expect((await request.get(page)).status(), page).toBe(200)
  }
  for (const no of ['/sitemap/998.xml', '/sitemap/abc', '/sitemap/01.xml'])
    expect((await request.get(no)).status(), no).toBe(404)
})
