import { expect, test } from './kit'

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
