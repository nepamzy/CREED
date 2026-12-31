import { PNG } from 'pngjs'
import { address, expect, looksRight, one, person, shop, tag, test } from './kit'

/** One item in many sizes and flavours, from the shop's form to the customer's order. */

/** Half one colour and half another, so a cut-off side would show. */
function photo(
  name: string,
  a: [number, number, number],
  b: [number, number, number],
  width: number,
  height: number,
) {
  const png = new PNG({ width, height })
  for (let i = 0; i < width * height; i++) {
    const first = width > height ? i % width < width / 2 : Math.floor(i / width) < height / 2
    png.data.set([...(first ? a : b), 255], i * 4)
  }
  return { name: `${name}.png`, mimeType: 'image/png', buffer: PNG.sync.write(png) }
}
const CREAM = photo('cream', [240, 214, 160], [150, 96, 50], 1600, 900)
const LIGHT = photo('light', [150, 200, 235], [40, 90, 150], 900, 1600)

test('other sizes: the shop lists them, and the card in the market shows them all with their prices', async ({
  open,
}) => {
  const s = await shop({ items: [] })
  const name = `Kunu ${tag()}`
  const p = await open(s.owner, { start: '/vendor/catalogue/new' })
  await p.getByLabel('Choose photos of the item').setInputFiles([CREAM])
  const main = p.getByRole('button', { name: 'Change the main photo' }).locator('img')
  await expect(main).toBeVisible()
  // the wide picture is square now, with both of its ends in it
  expect(
    await main.evaluate(async (i: HTMLImageElement) => {
      await i.decode()
      const c = document.createElement('canvas')
      c.width = i.naturalWidth
      c.height = i.naturalHeight
      const g = c.getContext('2d')!
      g.drawImage(i, 0, 0)
      const at = (x: number) =>
        [...g.getImageData(x, c.height / 2, 1, 1).data.slice(0, 3)].map((n) => Math.round(n / 20))
      return { square: c.width === c.height, left: at(5), right: at(c.width - 6) }
    }),
  ).toEqual({ square: true, left: [12, 11, 8], right: [8, 5, 3] })

  await p.getByLabel('Name', { exact: true }).fill(name)
  await p.getByLabel('Price (₦)').fill('300')
  await p.getByLabel('How many do you have? (optional)').fill('20')
  await p.getByRole('button', { name: 'Add other sizes' }).click()
  const row = (n: number) => p.locator('[data-field="kinds"] li').nth(n)
  // what was typed first is a size already: only its name is asked, so nothing can be typed over its price
  await expect(row(0)).toContainText('Your ₦300 one is saved as a size.')
  await expect(row(0).getByLabel('Price (₦)')).toHaveCount(0)
  await row(0).getByRole('button', { name: 'Change its price or count' }).click()
  await expect(row(0).getByLabel('Price (₦)')).toHaveValue('300')
  await expect(row(0).getByLabel('How many', { exact: true })).toHaveValue('20')
  await row(0).getByRole('textbox', { name: 'Size' }).fill('35 cl')
  await row(1).getByRole('textbox', { name: 'Size' }).fill('50 cl')
  await row(1).getByLabel('Price (₦)').fill('450')
  await row(1).getByLabel('How many', { exact: true }).fill('4')
  await p.getByRole('button', { name: 'Add another size' }).click()
  await row(2).getByRole('textbox', { name: 'Size' }).fill('1 litre')
  await row(2).getByLabel('Price (₦)').fill('800')
  await row(2).getByLabel('How many', { exact: true }).fill('0')
  await row(0).getByLabel('How many in one 35 cl').fill('12')
  await p.getByLabel('How many in one (optional)').fill('10')
  await p.getByRole('switch', { name: /People can buy half/ }).click()
  await looksRight(p, 'the list of sizes')
  await p.getByRole('button', { name: 'Put it on sale' }).click()
  await p.waitForURL(/\?new=1/)
  await expect(row(1).getByLabel('How many', { exact: true })).toHaveValue('4')
  await expect(row(0).getByLabel('How many in one 35 cl')).toHaveValue('12')
  await expect(p.getByLabel('How many in one (optional)')).toHaveValue('10')
  const { id } = await one(`select id from public.products where vendor_id=$1`, [s.id])

  // a visitor buys from the card, without opening the item
  const v = await open(null, { start: `/vendors/${s.slug}` })
  await v.getByRole('link', { name: `Choose options for ${name}` }).click()
  const panel = v.getByRole('dialog', { name })
  await expect(panel.getByRole('button', { name: /35 cl/ })).toContainText('₦300')
  await expect(panel.getByRole('button', { name: /1 litre/ })).toBeDisabled()
  await panel.getByRole('button', { name: /50 cl/ }).click()
  await expect(panel.getByRole('button', { name: /50 cl/ })).toContainText('₦450')
  await looksRight(v, 'the sizes on a card')
  await panel.getByRole('button', { name: 'Half more' }).click()
  await expect(panel.getByRole('button', { name: /Add to cart/ })).toContainText('₦675')
  await panel.getByRole('button', { name: /Add to cart/ }).click()
  await expect(panel).toBeHidden()
  await v.goto('/cart')
  await expect(v.locator('main')).toContainText('50 cl')
  await expect(v.locator('main')).toContainText('1½')
  await expect(v.locator('main')).toContainText('₦675')
  await looksRight(v, 'halves in the cart')
  expect(
    (await one(`select count(*)::int n from public.product_variants where product_id=$1`, [id])).n,
  ).toBe(3)
})

test('flavours and sizes: a price for each size, a photo for each flavour, and the order takes from the right one', async ({
  open,
}) => {
  const s = await shop({ items: [] })
  const name = `Yogurt ${tag()}`
  const p = await open(s.owner, { start: '/vendor/catalogue/new' })
  await p.getByLabel('Name', { exact: true }).fill(name)
  await p.getByRole('button', { name: 'Flavour and size' }).click()
  await p.getByLabel('Add a flavour').fill('Full cream, Light, Sugar free')
  await p.getByLabel('Add a size').fill('1 litre, 50 cl, 35 cl')
  await p.getByLabel('Add a size').press('Enter')
  for (const [size, price] of [
    ['1 litre', '2500'],
    ['50 cl', '1200'],
    ['35 cl', '800'],
  ] as const)
    await p.getByLabel(`Price of every ${size}, in naira`).fill(price)
  await p.getByLabel('Price of Sugar free, 1 litre, in naira').fill('2700')
  await p.getByLabel('How many of Light, 50 cl').fill('3')
  await p.getByLabel('How many in one 50 cl').fill('6')
  await p.getByRole('switch', { name: 'Light, 35 cl is on sale' }).click()
  await p.getByLabel('Choose a photo of Full cream').setInputFiles(CREAM)
  await p.getByLabel('Choose a photo of Light').setInputFiles(LIGHT)
  await expect(p.getByRole('button', { name: 'Change the photo of Light' })).toBeVisible()
  await expect(p.getByText('Customers see “from ₦800”')).toBeVisible()
  await looksRight(p, 'the table of flavours and sizes')
  await p.getByRole('button', { name: 'Put it on sale' }).click()
  await p.waitForURL(/\?new=1/)
  const { id } = await one(`select id from public.products where vendor_id=$1`, [s.id])

  const buyer = await person('customer')
  await address(buyer)
  const v = await open(buyer, { start: `/products/${id}` })
  await expect(v.locator('main')).toContainText('from ₦800')
  await v.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(v.getByRole('button', { name: /35 cl/ })).toBeDisabled()
  await v.getByRole('button', { name: /50 cl/ }).click()
  await expect(v.getByText('Only 3 left').first()).toBeVisible()
  await expect(v.getByText('6 in one pack', { exact: true })).toBeVisible()
  // the photo of this flavour has come forward
  await v.evaluate(() => window.scrollTo(0, 0))
  await expect(v.getByAltText(new RegExp(`${name}, Light`))).toBeInViewport()
  await looksRight(v, 'a yogurt that is chosen')
  await v.getByRole('button', { name: /Add to cart/ }).click()
  await expect(v.getByText('Added to your cart')).toBeVisible()
  await v.goto('/cart')
  await expect(v.locator('main')).toContainText('Light, 50 cl')
  await expect(v.locator('main')).toContainText('₦1,200')
  await v.goto('/checkout')
  await v.locator('button[form=checkout]').click()
  await expect
    .poll(
      async () =>
        (
          await one(
            `select min(stock_quantity) n from public.product_variants where product_id=$1`,
            [id],
          )
        ).n,
    )
    .toBe(2)
})
