/** Where a picture of `w` by `h` goes in a square of `side`, so that all of it shows. Small ones grow, but not until they are a blur. */
export function fitIn(w: number, h: number, side: number) {
  const scale = Math.min(side / w, side / h)
  const [width, height] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
  return {
    x: Math.round((side - width) / 2),
    y: Math.round((side - height) / 2),
    width,
    height,
  }
}

/**
 * Makes a chosen picture ready in the browser, small enough to send on mobile data. With `square` it always fits the frame items are shown
 * in: a wide or tall picture stays whole, and soft colours from the picture itself fill the space beside it. Gives a JPEG as a data address.
 */
export async function shrinkPhoto(
  file: Blob,
  {
    maxWidth,
    maxHeight = maxWidth,
    maxChars,
    square,
  }: { maxWidth: number; maxHeight?: number; maxChars: number; square?: boolean },
): Promise<string> {
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, maxWidth / bmp.width, maxHeight / bmp.height)
  const c = document.createElement('canvas')
  const side = Math.min(maxWidth, Math.max(bmp.width, bmp.height, 400))
  c.width = square ? side : Math.max(1, Math.round(bmp.width * scale))
  c.height = square ? side : Math.max(1, Math.round(bmp.height * scale))
  const g = c.getContext('2d')
  if (!g) throw new Error('no canvas')
  g.fillStyle = 'white'
  g.fillRect(0, 0, c.width, c.height)
  g.imageSmoothingQuality = 'high'
  if (square) {
    const at = fitIn(bmp.width, bmp.height, side)
    if (at.width < side || at.height < side) softly(g, bmp, side)
    g.drawImage(bmp, at.x, at.y, at.width, at.height)
  } else g.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close()
  for (const q of [0.84, 0.74, 0.62, 0.5, 0.38]) {
    const url = c.toDataURL('image/jpeg', q)
    if (url.length <= maxChars) return url
  }
  return c.toDataURL('image/jpeg', 0.3)
}

/** Fills the square with the picture out of focus: drawn tiny and stretched again, because not every phone can blur. */
function softly(g: CanvasRenderingContext2D, bmp: ImageBitmap, side: number) {
  const tiny = document.createElement('canvas')
  tiny.width = tiny.height = 12
  const t = tiny.getContext('2d')
  if (!t) return
  t.fillStyle = 'white'
  t.fillRect(0, 0, 12, 12)
  t.imageSmoothingQuality = 'high'
  const cut = Math.min(bmp.width, bmp.height)
  t.drawImage(bmp, (bmp.width - cut) / 2, (bmp.height - cut) / 2, cut, cut, 0, 0, 12, 12)
  g.drawImage(tiny, 1, 1, 10, 10, 0, 0, side, side)
  // paler than the picture, so the picture stands out
  g.fillStyle = 'rgba(255, 255, 255, 0.45)'
  g.fillRect(0, 0, side, side)
}

export const ITEM_PHOTO = { square: true, maxWidth: 1000, maxChars: 330_000 }
/** One flavour or colour. Smaller, because twenty of them travel in one form. */
export const KIND_PHOTO = { square: true, maxWidth: 800, maxChars: 110_000 }
/** A parcel as proof. Small, because three are kept for every order for two months. */
export const PARCEL_PHOTO = { maxWidth: 900, maxHeight: 900, maxChars: 150_000 }
/** A buyer's photo with a review. */
export const REVIEW_PHOTO = { maxWidth: 1000, maxHeight: 1000, maxChars: 300_000 }
export const BANNER_PHOTO = { maxWidth: 1280, maxHeight: 1280, maxChars: 420_000 }
