import { expect, q, rider, shop, test } from './kit'

test('A shop sees its guide while it waits and after it is approved, and a rider sees theirs', async ({
  open,
}) => {
  const s = await shop()
  await q(`update public.vendors set status='pending' where id=$1`, [s.id])
  const p = await open(s.owner)
  await p.goto('/vendor')
  const guide = p.getByRole('region', { name: 'How to sell on Creed' })
  await expect(guide.locator('video')).toHaveAttribute('poster', '/videos/creed-for-shops.jpg')

  // the film itself is there to be played, piece by piece
  const piece = await p.request.get('/videos/creed-for-shops.mp4', {
    headers: { range: 'bytes=0-99' },
  })
  expect(piece.status()).toBe(206)
  expect(piece.headers()['content-type']).toBe('video/mp4')

  await q(`update public.vendors set status='approved' where id=$1`, [s.id])
  await p.reload()
  await expect(guide).toBeVisible()

  const r = await rider()
  const q2 = await open(r)
  await q2.goto('/rider')
  await expect(q2.getByRole('region', { name: 'How to ride with Creed' })).toBeVisible()
})
