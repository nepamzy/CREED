import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib'
import QRCode from 'qrcode'
import { formatNaira } from '@/lib/money'
import { orderBill, orderStage } from '@/lib/order-view'
import { siteUrl } from '@/lib/site'
import { lagosDateTime } from '@/lib/time'
import type { OrderItemRow, OrderRow } from './queries'
import { RECEIPT_LOGO } from './receipt-logo'

const hex = (h: string): RGB => {
  const n = parseInt(h, 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
// the colours of globals.css
const ZOBO = hex('b5124e')
const DEEP = hex('6e0b33')
const PETAL = hex('fbf4f7')
const PINK = hex('f8d3e0')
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

export type ReceiptPayment = {
  reference: string
  at: string
  /** the part of this order, without Paystack's charge */
  amount_kobo: number
  /** Paystack's charge on top; null when the payment also covered other orders */
  charge_kobo: number | null
}

/** What a payment was for. A delivery that is paid for on arrival is paid in two: the fee first, then the items. */
export function paymentFor(order: OrderRow, amountKobo: number) {
  const fee = order.fulfilment === 'delivery' ? order.delivery_fee_kobo : 0
  if (amountKobo >= order.total_kobo) return 'Whole order'
  if (fee > 0 && amountKobo === fee) return 'Delivery fee'
  if (fee > 0 && amountKobo === order.total_kobo - fee) return 'Items'
  return 'Part of the order'
}

type Style = { f?: PDFFont; size?: number; color?: RGB; max?: number }

/** The receipt as a PDF. Its money lines are the ones of the order page, so the two can never disagree. */
export async function buildReceiptPdf(a: {
  order: OrderRow
  items: OrderItemRow[]
  /** when the whole order was paid for; null while something is still to pay */
  paidAt?: string | null
  /** each payment that came in, oldest first */
  payments?: ReceiptPayment[]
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

  const state = orderStage({ status: o.status, fulfilment: o.fulfilment }).title
  const payments = a.payments ?? []
  const soFar = payments.reduce((n, p) => n + p.amount_kobo, 0)
  const part = !a.paidAt && soFar > 0
  /** a tick drawn as a line: the built-in fonts have none */
  const tick = (x: number, yy: number, size: number, color: RGB) => {
    page.drawLine({
      start: { x, y: yy + size * 0.45 },
      end: { x: x + size * 0.35, y: yy + size * 0.1 },
      thickness: size * 0.16,
      color,
    })
    page.drawLine({
      start: { x: x + size * 0.35, y: yy + size * 0.1 },
      end: { x: x + size, y: yy + size * 0.85 },
      thickness: size * 0.16,
      color,
    })
  }
  const heading = (t: string) => {
    text(t, M, y - 12, { f: bold, size: 13, color: DEEP })
    y -= 22
    page.drawLine({ start: { x: M, y }, end: { x: R, y }, thickness: 1.4, color: DEEP })
  }

  // the top: logo and number
  torn(0, H, W, 108, ZOBO, 17)
  const logo = await doc.embedPng(Buffer.from(RECEIPT_LOGO, 'base64'))
  const logoWidth = 140
  const logoHeight = (logoWidth * logo.height) / logo.width
  page.drawImage(logo, { x: M, y: H - 10 - logoHeight, width: logoWidth, height: logoHeight })
  text('Everything Kaduna sells', M, H - 92, { size: 9.5, color: PINK })
  right('Receipt', R, H - 52, { size: 11, color: PINK })
  right(o.order_number, R, H - 78, { f: bold, size: 21, color: WHITE })
  y = H - 138

  if (a.rehearsal) {
    page.drawRectangle({ x: M, y: y - 18, width: R - M, height: 26, color: NOTE })
    text('This is only a test. No real money was paid.', M + 12, y - 9, { f: bold, size: 9.5 })
    y -= 36
  }

  // whether it is paid, before anything else
  page.drawRectangle({
    x: M,
    y: y - 66,
    width: R - M,
    height: 66,
    color: a.paidAt ? CUKE : NOTE,
  })
  if (a.paidAt) {
    page.drawCircle({ x: M + 34, y: y - 33, size: 17, color: LEAF })
    tick(M + 25, y - 41, 18, WHITE)
    text('Paid in full', M + 62, y - 30, { f: bold, size: 18 })
    text(lagosDateTime(payments.at(-1)?.at ?? a.paidAt), M + 62, y - 48, {
      size: 9.5,
      color: MUTED,
    })
  } else {
    text(part ? 'Partly paid' : 'Not paid yet', M + 18, y - 30, { f: bold, size: 18 })
    text(
      part ? 'The rest is paid when you receive it.' : 'You pay when you receive it.',
      M + 18,
      y - 48,
      { size: 9.5, color: MUTED },
    )
  }
  right(a.paidAt ? 'Order total' : part ? 'Still to pay' : 'To pay', R - 16, y - 23, {
    size: 9,
    color: MUTED,
  })
  naira(a.paidAt ? o.total_kobo : Math.max(0, o.total_kobo - soFar), R - 16, y - 50, {
    f: bold,
    size: 22,
  })
  y -= 80

  // who, where and when
  const half = M + (R - M) / 2 + 8
  const wide = (R - M) / 2 - 28
  page.drawRectangle({ x: M, y: y - 92, width: R - M, height: 92, color: PETAL })
  y -= 18
  fact('From', o.vendor_name, M + 14, wide)
  fact('Ordered', lagosDateTime(o.created_at), half, wide)
  y -= 40
  fact(
    delivery ? (stopped ? 'Was going to' : there ? 'Brought to' : 'Goes to') : 'Collected at',
    (delivery ? o.delivery_point_label : o.pickup_location_snapshot) ?? o.vendor_name,
    M + 14,
    wide,
  )
  fact('Order status', state, half, wide)
  y -= 52

  // what was bought
  heading('What you ordered')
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
  // collecting costs nothing, and the receipt says so
  if (!delivery) lines.splice(1, 0, { label: 'Delivery (you collected it)', kobo: 0 })
  const bx = R - 228
  need(Math.max(lines.length * 19 + 76, ev ? 150 : 0))
  y -= 10
  const top = y

  // how it was handed over, beside the sum
  let proofEnd = top
  if (ev) {
    const drawn = ev.method === 'drawn' && !!ev.signaturePng
    const qr = ev.method === 'qr'
    const boxW = drawn ? 226 : 90
    const boxH = drawn ? 66 : 90
    const boxTop = top - 26
    text(delivery ? 'Handed over at the door' : 'Handed over at the shop', M, top - 14, {
      f: bold,
      size: 12,
      color: DEEP,
    })
    if (drawn || qr)
      page.drawRectangle({
        x: M,
        y: boxTop - boxH,
        width: boxW,
        height: boxH,
        color: WHITE,
        borderColor: LINE,
        borderWidth: 1,
      })
    try {
      if (drawn) {
        const img = await doc.embedPng(ev.signaturePng!)
        const k = Math.min((boxW - 24) / img.width, 50 / img.height)
        page.drawImage(img, {
          x: M + 12,
          y: boxTop - 56 + (50 - img.height * k) / 2,
          width: img.width * k,
          height: img.height * k,
        })
        page.drawLine({
          start: { x: M + 12, y: boxTop - 59 },
          end: { x: M + boxW - 12, y: boxTop - 59 },
          thickness: 0.8,
          color: MUTED,
        })
      } else if (qr) {
        const png = await QRCode.toBuffer(`${siteUrl()}/orders/${o.id}`, {
          margin: 1,
          width: 320,
        })
        page.drawImage(await doc.embedPng(png), { x: M + 3, y: boxTop - 87, width: 84, height: 84 })
      }
    } catch {
      text('The picture could not be shown.', M + 6, boxTop - 30, { size: 8, color: MUTED })
    }
    const fx = qr ? M + boxW + 14 : M
    const max = bx - 24 - fx
    let fy = drawn ? boxTop - boxH - 14 : boxTop - 9
    const row = (t: string, s: Style) => {
      text(t, fx, fy, { max, ...s })
      fy -= 14
    }
    row(
      qr
        ? 'Confirmed by QR code scan'
        : drawn
          ? 'Signed by the person who got it'
          : 'Confirmed by name',
      { f: bold, size: 10 },
    )
    row(ev.recipient, { size: 10 })
    row(lagosDateTime(ev.completedAt), { size: 9, color: MUTED })
    if (delivery && ev.arrivalAt)
      row(`Rider arrived ${lagosDateTime(ev.arrivalAt)}`, { size: 8.5, color: MUTED })
    if (qr) row('Scan to open this order.', { size: 8.5, color: MUTED })
    if (!drawn && !qr && ev.typedText) row(ev.typedText, { size: 9, color: MUTED })
    proofEnd = Math.min(fy, qr ? boxTop - boxH : fy)
  }

  for (const l of lines) {
    text(l.label, bx, y - 12, { color: MUTED, max: 160 })
    if (l.kobo === 0 && l.label.startsWith('Delivery')) right('Free', R - 12, y - 12)
    else naira(l.off ? -l.kobo : l.kobo, R - 12, y - 12, { color: l.off ? LEAF : INK })
    y -= 19
  }
  y -= 6
  torn(bx - 14, y, R - bx + 14, 46, CUKE, 11)
  text('Total', bx, y - 29, { f: bold, size: 11.5 })
  naira(o.total_kobo, R - 12, y - 31, { f: bold, size: 19 })
  y = Math.min(y - 70, proofEnd - 8)

  // every payment, with the reference to quote
  if (payments.length) {
    need(70 + payments.length * 40)
    heading('Payments received')
    for (const p of payments) {
      need(44)
      tick(M, y - 21, 10, LEAF)
      text(paymentFor(o, p.amount_kobo), M + 18, y - 19, { f: bold, size: 11 })
      text(`${lagosDateTime(p.at)}, Paystack reference ${p.reference}`, M + 18, y - 32, {
        size: 9,
        color: MUTED,
        max: 330,
      })
      naira(p.amount_kobo, R, y - 19, { f: bold, size: 11 })
      if (p.charge_kobo) {
        right('Paystack charge on top', R - 46, y - 32, { size: 8.5, color: MUTED })
        naira(p.charge_kobo, R, y - 32, { size: 8.5, color: MUTED })
      }
      y -= 42
      rule()
    }
    y -= 14
  }

  if (stopped) {
    need(30)
    text(state, M, y - 8, { f: bold, size: 11.5 })
    y -= 22
  }
  for (const b of a.back ?? []) {
    need(24)
    text(`Went back to you on ${lagosDateTime(b.created_at)}`, M, y - 8, {
      size: 10,
      color: MUTED,
    })
    naira(b.amount_kobo, R, y - 8, { f: bold, size: 11, color: LEAF })
    y -= 22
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
