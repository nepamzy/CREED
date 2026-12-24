/** The table of kinds a shop fills in: every flavour in every size, with a price, a count and a switch. Pure, so it can be tested. */
import { nairaToKobo } from '@/server/modules/shared/money-input'
import { knownId, type OptionGroupInput } from './options'

/** A count as typed: whole pieces, or half ones for what is sold by the half. Comes back in the pieces the item counts in; undefined is wrong. */
export function readCount(typed: string, halves: boolean): number | null | undefined {
  const text = typed.replace(/[,\s]/g, '').replace('½', '.5')
  if (text === '') return null
  if (!(halves ? /^(\d{1,6}(\.[05])?|\.5)$/ : /^\d{1,6}$/).test(text)) return undefined
  const n = Number(text) * (halves ? 2 : 1)
  return n <= 100_000 ? n : undefined
}
export const MAX_KINDS = 100
export const MAX_CHOICES = 20
export type KindRow = {
  /** places of its options in the first and the second choice */
  a: number
  b: number | null
  price_kobo: number
  stock: number | null
  available: boolean
  /** the count was not touched in the form, so what was sold meanwhile still counts */
  keep: boolean
}
export const COUNT = ['as a whole number', 'in whole or half pieces, like 2 or 2.5'] as const
type Raw = {
  groups?: { id?: unknown; name?: unknown; options?: { id?: unknown; name?: unknown }[] }[]
  rows?: {
    a?: unknown
    b?: unknown
    price?: unknown
    stock?: unknown
    on?: unknown
    keep?: unknown
  }[]
}

export function parseKinds(
  json: string,
  halves = false,
): { groups: OptionGroupInput[]; rows: KindRow[] } | { error: string } {
  if (!json.trim()) return { groups: [], rows: [] }
  const broken = { error: 'The kinds could not be read. Reload the page and try again.' }
  let raw: Raw
  try {
    raw = JSON.parse(json) as Raw
  } catch {
    return broken
  }
  if (!raw || !Array.isArray(raw.groups) || !Array.isArray(raw.rows)) return broken
  if (raw.groups.length === 0) return { groups: [], rows: [] }
  if (raw.groups.length > 2) return broken
  const groups: OptionGroupInput[] = []
  for (const g of raw.groups) {
    const name = String(g.name ?? '')
      .trim()
      .replace(/\s+/g, ' ')
    if (!name || name.length > 40)
      return { error: 'Say what the customer chooses, for example Flavour or Size.' }
    const options = (Array.isArray(g.options) ? g.options : []).map((o) => ({
      ...knownId(o.id),
      name: String(o.name ?? '')
        .trim()
        .replace(/\s+/g, ' '),
      price_delta_kobo: 0,
      available: true,
    }))
    if (options.length === 0)
      return { error: `Add at least one ${name.toLowerCase()}, or remove it.` }
    if (options.length > MAX_CHOICES)
      return { error: `“${name}” can have at most ${MAX_CHOICES} choices.` }
    if (options.some((o) => !o.name || o.name.length > 40))
      return { error: `Every ${name.toLowerCase()} needs a name of up to 40 letters.` }
    const names = options.map((o) => o.name.toLowerCase())
    const twice = options.find((o, i) => names.indexOf(o.name.toLowerCase()) !== i)
    if (twice) return { error: `“${twice.name}” is there twice. Remove one.` }
    groups.push({ ...knownId(g.id), kind: true, name, min: 1, max: 1, options })
  }
  const [first, second] = groups as [OptionGroupInput, OptionGroupInput?]
  const many = first.options.length * (second?.options.length ?? 1)
  if (many > MAX_KINDS)
    return { error: `That makes ${many} kinds. One item can have ${MAX_KINDS}; split it in two.` }
  const rows: KindRow[] = []
  const seen = new Set<string>()
  for (const r of raw.rows) {
    const a = Number(r.a)
    const b = second ? Number(r.b) : null
    const one = first.options[a]
    const two = b === null ? null : second!.options[b]
    if (!Number.isInteger(a) || !one || two === undefined || seen.has(`${a}|${b}`)) return broken
    seen.add(`${a}|${b}`)
    const what = two ? `${one.name}, ${two.name}` : one.name
    const price = nairaToKobo(String(r.price ?? '').trim())
    if (price === null || price < 1) return { error: `Enter the price of ${what}.` }
    if (price > 100_000_000) return { error: `The price of ${what} is too high.` }
    const stock = readCount(String(r.stock ?? ''), halves)
    if (stock === undefined)
      return {
        error: `Enter how many you have of ${what} ${COUNT[halves ? 1 : 0]}, or leave it empty.`,
      }
    rows.push({
      a,
      b,
      price_kobo: price,
      stock,
      available: r.on !== false,
      keep: r.keep === true,
    })
  }
  if (rows.length !== many) return broken
  return { groups, rows }
}
