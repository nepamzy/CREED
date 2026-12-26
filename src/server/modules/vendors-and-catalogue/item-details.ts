/** What a shop types about one item, checked before it reaches the database. Pure, so it can be tested. */
import { nairaToKobo } from '@/server/modules/shared/money-input'
import { COUNT, parseKinds, readCount, type KindRow } from './kinds'
import { parseOptionGroups, type OptionGroupInput } from './options'

export const CONDITIONS = ['new', 'used', 'refurbished'] as const
export type Condition = (typeof CONDITIONS)[number]

/** How things are counted in the markets here. The shop can type another word. */
export const UNITS = [
  'piece',
  'pair',
  'pack',
  'set',
  'yard',
  'bundle',
  'kg',
  'mudu',
  'bag',
  'carton',
  'crate',
  'dozen',
  'plate',
  'bottle',
  'litre',
  'roll',
  'metre',
]

export type BulkRow = { min_qty: number; unit_price_kobo: number }
export type ItemDetails = {
  name: string
  description: string
  section: string
  unit: string
  condition: Condition
  categoryId: string | null
  priceKobo: number
  stock: number | null
  available: boolean
  groups: OptionGroupInput[]
  kinds: KindRow[]
  /** sold by the half: counts are in half pieces */
  halves: boolean
  /** what it takes to carry one */
  size: 'small' | 'medium' | 'large'
  /** the count was not touched, so what was sold while the form was open still counts */
  keepStock: boolean
  bulk: BulkRow[]
}
type Refused = { ok: false; error: string; field?: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseBulk(
  json: string,
  priceKobo: number,
): { ok: true; rows: BulkRow[] } | Refused {
  const no = (error: string): Refused => ({ ok: false, error, field: 'bulk' })
  if (!json.trim()) return { ok: true, rows: [] }
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return no('We could not read the prices for buying more. Reload the page and try again.')
  }
  if (!Array.isArray(raw)) return no('We could not read the prices for buying more.')
  const rows: BulkRow[] = []
  for (const r of raw as { qty?: unknown; price?: unknown; percent?: unknown }[]) {
    const qty = String(r.qty ?? '').trim()
    const percent = String(r.percent ?? '').trim()
    const price = percent || String(r.price ?? '').trim()
    if (qty === '' && price === '') continue
    if (!/^\d{1,4}$/.test(qty) || Number(qty) < 2)
      return no('Buying more starts at 2 pieces. Enter how many.')
    // with several kinds the shop gives a share: every kind goes down by it
    if (r.percent !== undefined) {
      if (!/^\d{1,2}$/.test(percent) || Number(percent) < 1 || Number(percent) > 90)
        return no(`Enter how many percent off when someone buys ${qty}, from 1 to 90.`)
      const off = Math.round((priceKobo * (100 - Number(percent))) / 100)
      rows.push({ min_qty: Number(qty), unit_price_kobo: Math.max(1, off) })
      continue
    }
    const kobo = nairaToKobo(price)
    if (kobo === null || kobo < 1) return no(`Enter the price each when someone buys ${qty}.`)
    rows.push({ min_qty: Number(qty), unit_price_kobo: kobo })
  }
  rows.sort((a, b) => a.min_qty - b.min_qty)
  if (rows.length > 4) return no('Give at most 4 prices for buying more.')
  let last = { min_qty: 1, unit_price_kobo: priceKobo }
  for (const r of rows) {
    if (r.min_qty === last.min_qty) return no(`You gave two prices for ${r.min_qty} pieces.`)
    if (r.unit_price_kobo >= last.unit_price_kobo)
      return no(`The price each for ${r.min_qty} must be lower than for ${last.min_qty}.`)
    last = r
  }
  return { ok: true, rows }
}

export function parseItem(
  fd: FormData,
  { categories }: { categories: { id: string }[] },
): { ok: true; item: ItemDetails } | Refused {
  const read = (key: string, max: number) =>
    String(fd.get(key) ?? '')
      .trim()
      .slice(0, max)
  const no = (error: string, field: string): Refused => ({ ok: false, error, field })
  const name = read('name', 80).replace(/\s+/g, ' ')
  if (name.length < 2) return no('Give the item a name.', 'name')
  const halves = fd.get('halves') === 'on'
  const kinds = parseKinds(read('kinds', 60_000), halves)
  if ('error' in kinds) return no(kinds.error, 'kinds')
  const many = kinds.rows.length > 0
  const price = many
    ? Math.min(...kinds.rows.map((k) => k.price_kobo))
    : nairaToKobo(read('price', 20))
  if (price === null || price < 1) return no('Enter the price in naira, for example 1500.', 'price')
  const stockText = many ? '' : read('stock', 10)
  const stock = readCount(stockText, halves)
  if (stock === undefined)
    return no(`Enter how many you have ${COUNT[halves ? 1 : 0]}, or leave it empty.`, 'stock')
  const category = read('category', 40)
  if (category && !(UUID.test(category) && categories.some((c) => c.id === category)))
    return no('Choose a category from the list.', 'category')
  const condition = read('condition', 20)
  const groups = parseOptionGroups(read('options', 20_000))
  if ('error' in groups) return no(groups.error, 'options')
  if (kinds.groups.length + groups.groups.length > 10)
    return no('Use at most 10 choices and extras together.', 'options')
  const bulk = parseBulk(read('bulk', 2_000), price)
  if (!bulk.ok) return bulk
  return {
    ok: true,
    item: {
      name,
      description: read('description', 1500),
      section: read('section', 40).replace(/\s+/g, ' '),
      unit: read('unit', 20).toLowerCase(),
      condition: (CONDITIONS as readonly string[]).includes(condition)
        ? (condition as Condition)
        : 'new',
      categoryId: category || null,
      priceKobo: price,
      stock,
      available: fd.get('available') === 'on',
      groups: [...kinds.groups, ...groups.groups],
      kinds: kinds.rows,
      halves,
      size: (['medium', 'large'] as const).find((s) => fd.get('size') === s) ?? 'small',
      keepStock: fd.get('stockWas') !== null && read('stockWas', 10) === stockText,
      bulk: bulk.rows,
    },
  }
}

export const DEAL_DAYS = [1, 3, 7, 14, 30] as const
/** A deal ends at midnight in Kaduna. "Today only" late in the evening runs through tomorrow, so nobody misses it. */
export function dealEnd(days: number, now = new Date()): Date {
  const hour = 3_600_000
  const lagos = new Date(now.getTime() + hour)
  const midnight = (plus: number) =>
    new Date(
      Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate() + plus) - hour,
    )
  const end = midnight(days)
  return end.getTime() - now.getTime() < 3 * hour ? midnight(days + 1) : end
}
