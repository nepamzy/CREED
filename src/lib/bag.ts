/**
 * The cart of someone who has not signed in yet. It travels in one small cookie, so it needs no account and no script, and it is
 * poured into the real cart when they sign in. Nothing in it is trusted: the database prices every line again.
 */
/** `halves`: the quantity counts half pieces. Only for the number on the bag; the database knows it better. */
export type BagLine = { product_id: string; quantity: number; option_ids: string[]; halves?: true }

export const BAG_COOKIE = 'creed_bag'
export const BAG_MAX_LINES = 20
export const BAG_MAX_QUANTITY = 100
const MAX_LENGTH = 3600
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const SHORT = 22

const pack = (id: string) => Buffer.from(id.replace(/-/g, ''), 'hex').toString('base64url')
function unpack(s: string): string | null {
  const h = Buffer.from(s, 'base64url').toString('hex')
  if (h.length !== 32) return null
  const id = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  return UUID.test(id) ? id : null
}

/** The same thing with the same choices is one line, whatever order the choices were ticked in. */
export const lineKey = (l: { product_id: string; option_ids: string[] }) =>
  [l.product_id, ...[...l.option_ids].sort()].join('_')

export const encodeBag = (lines: BagLine[]) =>
  lines
    .map((l) =>
      [
        pack(l.product_id),
        `${l.quantity}${l.halves ? 'h' : ''}`,
        l.option_ids.map(pack).join(''),
      ].join('.'),
    )
    .join('~')

export function decodeBag(raw: string | undefined): BagLine[] {
  if (!raw || raw.length > MAX_LENGTH) return []
  const out: BagLine[] = []
  for (const part of raw.split('~').slice(0, BAG_MAX_LINES)) {
    const [p, q, o = ''] = part.split('.')
    const id = p?.length === SHORT ? unpack(p) : null
    const halves = q?.endsWith('h') ? (true as const) : undefined
    const quantity = Number(halves ? q!.slice(0, -1) : q)
    if (!id || !Number.isInteger(quantity) || quantity < 1 || quantity > BAG_MAX_QUANTITY) continue
    const option_ids = (o.match(/.{22}/g) ?? []).map(unpack).filter((x): x is string => x !== null)
    out.push({ product_id: id, quantity, option_ids, ...(halves ? { halves } : {}) })
  }
  return out
}

export type BagChange = { ok: true; lines: BagLine[] } | { ok: false; reason: 'full' }
export function addToBag(lines: BagLine[], add: BagLine): BagChange {
  const key = lineKey(add)
  const found = lines.some((l) => lineKey(l) === key)
  const next = found
    ? lines.map((l) =>
        lineKey(l) === key
          ? { ...l, quantity: Math.min(l.quantity + add.quantity, BAG_MAX_QUANTITY) }
          : l,
      )
    : [...lines, { ...add, option_ids: [...add.option_ids].sort() }]
  if (next.length > BAG_MAX_LINES || encodeBag(next).length > MAX_LENGTH)
    return { ok: false, reason: 'full' }
  return { ok: true, lines: next }
}
export const setInBag = (lines: BagLine[], key: string, quantity: number) =>
  lines.flatMap((l) =>
    lineKey(l) !== key
      ? [l]
      : quantity < 1
        ? []
        : [{ ...l, quantity: Math.min(quantity, BAG_MAX_QUANTITY) }],
  )
export const bagCount = (lines: BagLine[]) =>
  lines.reduce((n, l) => n + (l.halves ? 1 : l.quantity), 0)
