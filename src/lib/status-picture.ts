import { WORD_BOX, WORD_C, WORD_REED } from '@/components/ui/logo-shape'
import { formatNaira } from '@/lib/money'

/** Draws a picture for a WhatsApp Status, in the browser: the shop's things written on a torn receipt, with a code to scan. */
export type StatusItem = {
  id: string
  name: string
  price_kobo: number
  deal_kobo: number | null
  /** the address of its photo, or null */
  photo: string | null
}
export type StatusShop = { name: string; area: string | null; url: string; qr: string }

const W = 1080
const H = 1920
const INK = '#2a0f1c'
const MUTED = '#6a5460'
const ZOBO = '#b5124e'
const CUKE = '#cdf58f'

type Ctx = CanvasRenderingContext2D
const load = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => resolve(null)
    i.src = src
  })
const type = (g: Ctx, size: number, weight: number, family: 'Unbounded' | 'Archivo') => {
  g.font = `${weight} ${size}px ${family}, sans-serif`
}

/** Breaks a text into at most `lines` lines that fit; the last one gets dots when there is more. */
function wrap(g: Ctx, text: string, width: number, lines: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word
    if (g.measureText(next).width <= width || !line) line = next
    else {
      out.push(line)
      line = word
    }
  }
  out.push(line)
  const cut = out.slice(0, lines)
  const fit = (s: string) => {
    let t = s
    while (t && g.measureText(`${t}…`).width > width) t = t.slice(0, -1)
    return `${t.trimEnd()}…`
  }
  return cut.map((l, i) =>
    (i === lines - 1 && out.length > lines) || g.measureText(l).width > width ? fit(l) : l,
  )
}

function box(g: Ctx, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
}

/** The photo, cut to fit. Without one, the first letter of the item's name stands there. */
function photo(
  g: Ctx,
  img: HTMLImageElement | null,
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  g.save()
  box(g, x, y, w, h, 34)
  g.clip()
  g.fillStyle = img ? '#fef3f7' : '#fbe1ea'
  g.fillRect(x, y, w, h)
  if (img) {
    const s = Math.max(w / img.width, h / img.height)
    const iw = img.width * s
    const ih = img.height * s
    g.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
  } else {
    const size = Math.min(w, h) * 0.42
    type(g, size, 800, 'Unbounded')
    g.fillStyle = ZOBO
    g.textAlign = 'center'
    g.fillText((name.trim()[0] ?? '').toUpperCase(), x + w / 2, y + h / 2 + size * 0.36)
  }
  g.restore()
}

/** The receipt itself: torn at the top and at the bottom. */
function receipt(g: Ctx, x: number, y: number, w: number, h: number) {
  const teeth = 30
  const step = w / teeth
  g.beginPath()
  g.moveTo(x, y + 22)
  for (let i = 0; i < teeth; i++) {
    g.lineTo(x + step * (i + 0.5), y)
    g.lineTo(x + step * (i + 1), y + 22)
  }
  g.lineTo(x + w, y + h - 22)
  for (let i = teeth; i > 0; i--) {
    g.lineTo(x + step * (i - 0.5), y + h)
    g.lineTo(x + step * (i - 1), y + h - 22)
  }
  g.closePath()
  g.fillStyle = '#fff'
  g.fill()
}

export async function drawStatus(
  canvas: HTMLCanvasElement,
  shop: StatusShop,
  items: StatusItem[],
): Promise<void> {
  canvas.width = W
  canvas.height = H
  const g = canvas.getContext('2d')
  if (!g) return
  const [photos, qr] = await Promise.all([
    Promise.all(items.map((i) => (i.photo ? load(i.photo) : null))),
    load(shop.qr),
    document.fonts.load('800 60px Unbounded', '₦Aa'),
    document.fonts.load('600 40px Archivo', '₦Aa'),
  ])
  g.fillStyle = ZOBO
  g.fillRect(0, 0, W, H)
  const x = 70
  const w = W - 140
  const pad = 62
  const inner = w - pad * 2
  receipt(g, x, 120, w, 1590)

  // the shop
  g.textBaseline = 'alphabetic'
  g.fillStyle = INK
  let size = 76
  type(g, size, 800, 'Unbounded')
  while (size > 48 && wrap(g, shop.name, inner, 9).length > 2)
    type(g, (size -= 4), 800, 'Unbounded')
  let y = 210
  for (const l of wrap(g, shop.name, inner, 2)) {
    y += size * 1.08
    g.fillText(l, x + pad, y)
  }
  if (shop.area) {
    type(g, 38, 500, 'Archivo')
    g.fillStyle = MUTED
    y += 62
    g.fillText(shop.area, x + pad, y)
  }
  y += 46

  const foot = 1355
  const one = items[0]
  if (items.length === 1 && one) {
    const h = Math.min(inner * 0.86, foot - y - 210)
    photo(g, photos[0] ?? null, one.name, x + pad, y, inner, h)
    y += h + 78
    type(g, 54, 700, 'Archivo')
    g.fillStyle = INK
    const names = wrap(g, one.name, inner, 1)
    g.fillText(names[0]!, x + pad, y)
    y += 88
    type(g, 78, 800, 'Unbounded')
    const now = formatNaira(one.deal_kobo ?? one.price_kobo)
    g.fillText(now, x + pad, y)
    if (one.deal_kobo) {
      const from = x + pad + g.measureText(now).width + 34
      type(g, 46, 500, 'Archivo')
      g.fillStyle = MUTED
      const old = formatNaira(one.price_kobo)
      g.fillText(old, from, y - 4)
      g.fillRect(from, y - 21, g.measureText(old).width, 4)
    }
  } else {
    const gap = 26
    const row = Math.min(210, (foot - y - 20 - gap * (items.length - 1)) / items.length)
    items.forEach((i, n) => {
      const top = y + n * (row + gap)
      photo(g, photos[n] ?? null, i.name, x + pad, top, row, row)
      const tx = x + pad + row + 36
      const tw = inner - row - 36
      type(g, 42, 600, 'Archivo')
      g.fillStyle = INK
      const names = wrap(g, i.name, tw, 2)
      let ty = top + row / 2 - (names.length === 2 ? 42 : 18)
      for (const l of names) {
        g.fillText(l, tx, ty)
        ty += 48
      }
      type(g, 50, 800, 'Unbounded')
      const now = formatNaira(i.deal_kobo ?? i.price_kobo)
      g.fillText(now, tx, ty + 18)
      if (i.deal_kobo) {
        const from = tx + g.measureText(now).width + 24
        type(g, 36, 500, 'Archivo')
        g.fillStyle = MUTED
        const old = formatNaira(i.price_kobo)
        g.fillText(old, from, ty + 16)
        g.fillRect(from, ty + 4, g.measureText(old).width, 3)
      }
    })
  }

  // how to order
  g.strokeStyle = INK
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(x + pad, foot + 26)
  g.lineTo(x + w - pad, foot + 26)
  g.stroke()
  if (qr) g.drawImage(qr, x + pad - 8, foot + 52, 250, 250)
  const tx = x + pad + 280
  type(g, 48, 800, 'Unbounded')
  g.fillStyle = INK
  let ty = foot + 120
  for (const l of ['Order it to', 'your door']) {
    g.fillText(l, tx, ty)
    ty += 58
  }
  type(g, 36, 500, 'Archivo')
  g.fillStyle = MUTED
  for (const l of wrap(g, 'Scan the code or tap my link.', inner - 280, 2)) {
    g.fillText(l, tx, ty + 6)
    ty += 44
  }

  // Creed
  const [, , bw, bh] = WORD_BOX.split(' ').map(Number) as [number, number, number, number]
  const s = 300 / bw
  g.save()
  g.translate((W - 300) / 2, 1770)
  g.scale(s, s)
  g.fillStyle = '#fff'
  g.fill(new Path2D(WORD_C))
  g.fill(new Path2D(WORD_REED))
  g.restore()
  g.fillStyle = CUKE
  g.fillRect((W - 300) / 2, 1770 + bh * s + 22, 300, 6)
}
