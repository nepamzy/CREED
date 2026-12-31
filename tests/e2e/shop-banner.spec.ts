import sharp from 'sharp'
import { expect, q, shop, test } from './kit'

test('A shop’s banner is shown whole on its card, in the shape the shop gave it', async ({
  open,
}) => {
  const s = await shop()
  const jpeg = await sharp({
    create: { width: 1280, height: 560, channels: 3, background: '#0b1b4a' },
  })
    .jpeg()
    .toBuffer()
  await q(`insert into public.vendor_banners (vendor_id, jpeg) values ($1,$2)`, [s.id, jpeg])

  const p = await open(null)
  await p.goto(`/vendors?q=${encodeURIComponent(s.name)}`)
  const card = p.getByRole('article').filter({ hasText: s.name })
  const banner = card.locator('img[src*="/banner?"]')
  await expect(banner).toBeVisible()
  await expect
    .poll(() =>
      banner.evaluate((i: HTMLImageElement) => {
        const box = i.getBoundingClientRect()
        return i.naturalWidth ? Math.abs(box.width / box.height - 1280 / 560) : 1
      }),
    )
    .toBeLessThan(0.05)
})
