/** Shrinks a chosen picture in the browser, so it is quick to send on mobile data. Gives a JPEG as a data address. */
export async function shrinkPhoto(
  file: Blob,
  {
    maxWidth,
    maxHeight = maxWidth,
    maxChars,
  }: { maxWidth: number; maxHeight?: number; maxChars: number },
): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxWidth / bmp.width, maxHeight / bmp.height)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * scale))
  c.height = Math.max(1, Math.round(bmp.height * scale))
  const g = c.getContext('2d')
  if (!g) throw new Error('no canvas')
  g.fillStyle = 'white'
  g.fillRect(0, 0, c.width, c.height)
  g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  for (const q of [0.84, 0.74, 0.62, 0.5, 0.38]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length <= maxChars) return url
  }
  return c.toDataURL('image/jpeg', 0.3)
}

export const ITEM_PHOTO = { maxWidth: 1000, maxChars: 330_000 }
export const BANNER_PHOTO = { maxWidth: 1280, maxHeight: 1280, maxChars: 420_000 }
