import { expect, q, test } from './kit'

test('Somebody opening a shop from where they stand gets the area and address filled in', async ({
  open,
}) => {
  const [kawo] = await q(`select id, lat, lng from public.areas where slug='kawo'`)
  const p = await open(null, { at: { lat: kawo.lat, lng: kawo.lng } })
  await p.goto('/sell')
  await p.getByRole('button', { name: 'I am there now, use this location' }).click()
  await expect(p.getByLabel('Area your shop is in')).toHaveValue(kawo.id)
  await expect(p.getByLabel('Address where orders are collected')).toHaveValue(/Stand-in Close/)

  // the shop's own number may be left out now
  await p.getByLabel(/I have a physical shop/).check()
  await expect(p.getByLabel('Full address of your shop')).not.toHaveValue('')
  await expect(p.getByLabel('Shop number (optional)')).toHaveValue('7')
})
