import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import { WORD_C, WORD_REED } from '@/components/ui/logo-shape'
import { formatNaira } from '@/lib/money'
import { orderBill, orderStage } from '@/lib/order-view'
import { siteUrl } from '@/lib/site'
import { lagosDateTime } from '@/lib/time'
import type { OrderItemRow, OrderRow } from './queries'

const hex = (h: string): RGB => {
  const n = parseInt(h, 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
// the colours of globals.css
const ZOBO = hex('6e0b33')
const INK = hex('2a0f1c')
const MUTED = hex('6a5460')
const LINE = hex('ecdfe5')
const CUKE = hex('cdf58f')
const LEAF = hex('1d7a3a')
const NOTE = hex('fff2cc')
const WHITE = rgb(1, 1, 1)

const W = 595 // A4 upright, in points
const H = 842
const M = 44
const R = W - M
/** the width of the logo in its own drawing units */
const LOGO_UNITS = 3701

/** the customer has it, whatever happened afterwards */
const THERE = [
  'DELIVERED',
  'COMPLETED',
  'DISPUTED',
  'RETURN_REQUESTED',
  'RETURN_IN_PROGRESS',
  'RETURNED_TO_VENDOR',
  'PARTIALLY_REFUNDED',
]

const PLAIN: Record<string, string> = {
  '’': "'",
  '‘': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '…': '...',
  '•': '-',
  ɓ: 'b',
  Ɓ: 'B',
  ɗ: 'd',
  Ɗ: 'D',
  ƙ: 'k',
  Ƙ: 'K',
  ƴ: 'y',
  Ƴ: 'Y',
}
/** The built-in PDF fonts know Latin letters only. Names in Hausa or Yoruba lose their marks instead of turning into question marks. */
export const plainLetters = (s: string) =>
  [...s]
    .map((c) => {
      if (PLAIN[c]) return PLAIN[c]
      if (/[\x20-\x7E\xA0-\xFF]/.test(c)) return c
      const bare = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      return /^[\x20-\x7E]+$/.test(bare) ? bare : c === '\n' ? ' ' : ''
    })
    .join('')

export type ReceiptProof = {
  recipient: string
  completedAt: string
  signaturePng: Uint8Array | null
  method: 'drawn' | 'typed_acknowledgement' | 'qr'
  typedText: string | null
  arrivalAt?: string | null
}

type Style = { f?: PDFFont; size?: number; color?: RGB; max?: number }

/** The receipt as a PDF. Its money lines are the ones of the order page, so the two can never disagree. */
export async function buildReceiptPdf(a: {
  order: OrderRow
  items: OrderItemRow[]
  /** when the money came in; null while it has not */
  paidAt?: string | null
  /** money that has gone back to the customer */
  back?: { amount_kobo: number; created_at: string }[]
  /** true while payments are only a test */
  rehearsal?: boolean
  evidence: ReceiptProof | null
}): Promise<Uint8Array> {
  const o = a.order
  const delivery = o.fulfilment === 'delivery'
  const ev = a.evidence
  const there = !!ev || THERE.includes(o.status)
  const stopped = ['CANCELLED', 'REFUND_PENDING', 'REFUNDED'].includes(o.status)
  const doc = await PDFDocument.create()
  doc.setTitle(`Creed receipt ${o.order_number}`)
  doc.setAuthor('Creed')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  let page: PDFPage = doc.addPage([W, H])
  let y = H

  const cut = (t: string, f: PDFFont, size: number, max?: number) => {
    let s = plainLetters(t)
    if (!max || f.widthOfTextAtSize(s, size) <= max) return s
    while (s.length > 1 && f.widthOfTextAtSize(s + '...', size) > max) s = s.slice(0, -1)
    return s.trimEnd() + '...'
  }
  const text = (t: string, x: number, yy: number, s: Style = {}) => {
    const f = s.f ?? font
    const size = s.size ?? 10.5
    const out = cut(t, f, size, s.max)
    page.drawText(out, { x, y: yy, size, font: f, color: s.color ?? INK })
    return f.widthOfTextAtSize(out, size)
  }
  const right = (t: string, xr: number, yy: number, s: Style = {}) => {
    const f = s.f ?? font
    text(t, xr - f.widthOfTextAtSize(cut(t, f, s.size ?? 10.5, s.max), s.size ?? 10.5), yy, s)
  }
  /** Money, ending at `xr`. The fonts have no naira sign, so it is an N with its two lines drawn through it. */
  const naira = (kobo: number, xr: number, yy: number, s: Style = {}) => {
    const f = s.f ?? font
    const size = s.size ?? 10.5
    const color = s.color ?? INK
    const sum = formatNaira(Math.abs(kobo)).slice(1)
    const n = f.widthOfTextAtSize('N', size)
    const gap = size * 0.07
    const x = xr - n - gap - f.widthOfTextAtSize(sum, size)
    if (kobo < 0) right('-', x - size * 0.3, yy, { f, size, color })
    page.drawText('N', { x, y: yy, size, font: f, color })
    for (const h of [0.27, 0.43])
      page.drawLine({
        start: { x: x - size * 0.07, y: yy + size * h },
        end: { x: x + n + size * 0.07, y: yy + size * h },
        thickness: size * 0.055,
        color,
      })
    page.drawText(sum, { x: x + n + gap, y: yy, size, font: f, color })
  }
  /** A block with the torn edge of a till receipt at its foot. */
  const torn = (x: number, top: number, w: number, h: number, color: RGB, tooth = 12) => {
    const n = Math.round(w / tooth)
    const step = w / n
    const edge = Array.from({ length: n }, (_, i) => {
      const at = w - i * step
      return `L${at - step / 2} ${h + step * 0.45}L${at - step} ${h}`
    }).join('')
    page.drawSvgPath(`M0 0L${w} 0L${w} ${h}${edge}Z`, { x, y: top, color })
  }
  const need = (h: number) => {
    if (y - h > 78) return
    page = doc.addPage([W, H])
    y = H - 56
  }
  const rule = () =>
    page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 0.8, color: LINE })
  const fact = (label: string, value: string, x: number, max: number) => {
    text(label, x, y, { size: 9, color: MUTED })
    text(value, x, y - 15, { f: bold, size: 11, max })
  }

  // the top: logo and number
  torn(0, H, W, 108, ZOBO, 17)
  const scale = 122 / LOGO_UNITS
  for (const path of [WORD_C, WORD_REED])
    page.drawSvgPath(path, { x: M, y: H - 42, scale, color: WHITE })
  text('Everything Kaduna sells', M, H - 86, { size: 9.5, color: hex('f4b9ce') })
  right('Receipt', R, H - 52, { size: 11, color: hex('f4b9ce') })
  right(o.order_number, R, H - 78, { f: bold, size: 21, color: WHITE })
  y = H - 146

  if (a.rehearsal) {
    page.drawRectangle({ x: M, y: y - 12, width: R - M, height: 26, color: NOTE })
    text('This is only a test. No real money was paid.', M + 12, y - 3, { f: bold, size: 9.5 })
    y -= 40
  }

  const half = M + (R - M) / 2 + 8
  const wide = (R - M) / 2 - 16
  fact('From', o.vendor_name, M, wide)
  fact('Ordered', lagosDateTime(o.created_at), half, wide)
  y -= 42
  fact(
    delivery ? (stopped ? 'Was going to' : there ? 'Brought to' : 'Goes to') : 'Collected at',
    (delivery ? o.delivery_point_label : o.pickup_location_snapshot) ?? o.vendor_name,
    M,
    wide,
  )
  if (a.paidAt) fact('Paid', lagosDateTime(a.paidAt), half, wide)
  else fact('Paid', 'Not yet. You pay when you receive it', half, wide)
  y -= 46

  // what was bought
  rule()
  for (const i of a.items) {
    const extras = i.options.map((x) => x.name).join(', ')
    need(extras ? 44 : 32)
    text(`${i.quantity} x ${i.product_name}`, M, y - 19, {
      f: bold,
      size: 11,
      max: i.quantity > 1 ? 300 : 370,
    })
    if (i.quantity > 1) {
      right('each', R - 96, y - 19, { size: 9, color: MUTED })
      naira(i.unit_price_kobo, R - 119, y - 19, { size: 9, color: MUTED })
    }
    naira(i.line_total_kobo, R, y - 19, { f: bold, size: 11 })
    if (extras) text(extras, M, y - 32, { size: 9, color: MUTED, max: 370 })
    y -= extras ? 42 : 30
    rule()
  }

  // the bill
  const lines = orderBill(o, a.items)
  const bx = R - 238
  need(lines.length * 19 + 96)
  y -= 10
  for (const l of lines) {
    text(l.label, bx, y - 12, { color: MUTED, max: 150 })
    naira(l.off ? -l.kobo : l.kobo, R - 12, y - 12, { color: l.off ? LEAF : INK })
    y -= 19
  }
  y -= 6
  torn(bx - 14, y, R - bx + 14, 48, CUKE, 11)
  text(a.paidAt ? 'You paid' : 'To pay', bx, y - 30, { f: bold, size: 11.5 })
  naira(o.total_kobo, R - 12, y - 32, { f: bold, size: 19 })
  y -= 74

  if (stopped) {
    need(30)
    text(orderStage({ status: o.status, fulfilment: o.fulfilment }).title, bx - 14, y, {
      f: bold,
      size: 11.5,
    })
    y -= 20
  }
  for (const b of a.back ?? []) {
    need(24)
    text(`Went back to you on ${lagosDateTime(b.created_at)}`, bx - 14, y, {
      size: 9.5,
      color: MUTED,
    })
    naira(b.amount_kobo, R - 12, y, { f: bold, size: 10.5, color: LEAF })
    y -= 20
  }

  // who signed for it
  if (ev) {
    const drawn = ev.method === 'drawn' && ev.signaturePng
    need(drawn ? 190 : 104)
    y -= 6
    text(orderStage({ status: o.status, fulfilment: o.fulfilment }).title, M, y - 14, {
      f: bold,
      size: 14,
    })
    y -= 38
    fact('By', ev.recipient, M, wide)
    fact('When', lagosDateTime(ev.completedAt), half, wide)
    y -= 40
    if (delivery && ev.arrivalAt) {
      fact('The rider arrived', lagosDateTime(ev.arrivalAt), M, wide)
      y -= 40
    }
    if (drawn) {
      try {
        const img = await doc.embedPng(ev.signaturePng!)
        const k = Math.min(230 / img.width, 84 / img.height)
        page.drawRectangle({
          x: M,
          y: y - 100,
          width: 262,
          height: 108,
          color: WHITE,
          borderColor: LINE,
          borderWidth: 1,
        })
        page.drawImage(img, {
          x: M + 16,
          y: y - 88 + (84 - img.height * k) / 2,
          width: img.width * k,
          height: img.height * k,
        })
        page.drawLine({
          start: { x: M + 16, y: y - 86 },
          end: { x: M + 246, y: y - 86 },
          thickness: 0.8,
          color: MUTED,
        })
        y -= 116
      } catch {
        text('The picture of the signature could not be shown.', M, y - 8, { color: MUTED })
        y -= 24
      }
    } else {
      text(
        ev.method === 'qr'
          ? 'Confirmed by scanning the code of this order, so nothing was signed by hand.'
          : (ev.typedText ?? 'Confirmed by typing the name.'),
        M,
        y - 6,
        { size: 10, color: MUTED, max: R - M },
      )
      y -= 26
    }
  }

  // the foot of every page
  const pages = doc.getPages()
  const site = siteUrl().replace(/^https?:\/\//, '')
  for (const [i, p] of pages.entries()) {
    page = p
    p.drawLine({ start: { x: M, y: 58 }, end: { x: R, y: 58 }, thickness: 0.8, color: LINE })
    text('Something is not right? Open this order on Creed and tap "Report a problem".', M, 42, {
      size: 9,
      color: MUTED,
    })
    right(pages.length > 1 ? `${site}, page ${i + 1} of ${pages.length}` : site, R, 42, {
      size: 9,
      color: MUTED,
    })
  }
  return doc.save()
}
