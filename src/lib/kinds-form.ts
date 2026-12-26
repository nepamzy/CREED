/** The table of kinds while a shop fills it in: what stands in each box, and what is sent. Kept apart from the page so it can be tested. */
export type KindPhoto = { src: string | null; data: string; drop: boolean; v: number | null }
export type KindOption = { key: number; id?: string; name: string; photo: KindPhoto }
export type KindGroup = { key: number; id?: string; name: string; options: KindOption[] }
export type Cell = {
  price: string
  /** typed here, not taken from the price for the whole size */
  own: boolean
  stock: string
  /** the count when the page was opened; null for a new kind */
  was: string | null
  on: boolean
}
export type KindsState = {
  groups: KindGroup[]
  /** the price of a whole size, by the key of the size */
  column: Record<number, string>
  cells: Record<string, Cell>
}
type Saved = {
  groups: {
    id: string
    kind: boolean
    name: string
    options: { id: string; name: string; photo: { slot: number; photo: number } | null }[]
  }[]
  kinds: {
    a: string
    b: string | null
    price_kobo: number
    stock: number | null
    available: boolean
  }[]
}

let next = 1
const key = () => next++
export const NO_PHOTO: KindPhoto = { src: null, data: '', drop: false, v: null }
export const EMPTY: Cell = { price: '', own: false, stock: '', was: null, on: true }
export const NO_KINDS: KindsState = { groups: [], column: {}, cells: {} }
const at = (a: number, b?: number) => `${a}|${b ?? ''}`
const naira = (kobo: number) => String(kobo / 100)
const count = (n: number | null) => (n === null ? '' : String(n))
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export const newOption = (name: string): KindOption => ({ key: key(), name, photo: NO_PHOTO })
export const newGroup = (name: string, options: string[] = []): KindGroup => ({
  key: key(),
  name,
  options: options.map(newOption),
})
export const cellOf = (s: KindsState, a: KindOption, b?: KindOption) =>
  s.cells[at(a.key, b?.key)] ?? EMPTY
/** What stands in the price box: its own price, or the one for the whole size. */
export const priceIn = (s: KindsState, a: KindOption, b?: KindOption) => {
  const c = cellOf(s, a, b)
  return c.own || !b ? c.price : (s.column[b.key] ?? '')
}
export const setCell = (
  s: KindsState,
  a: KindOption,
  b: KindOption | undefined,
  to: Partial<Cell>,
): KindsState => ({
  ...s,
  cells: { ...s.cells, [at(a.key, b?.key)]: { ...cellOf(s, a, b), ...to } },
})
/** An emptied box goes back to the price for the whole size. */
export const setPrice = (s: KindsState, a: KindOption, b: KindOption | undefined, price: string) =>
  setCell(s, a, b, { price, own: price.trim() !== '' })
/** The names somebody typed at once: "1 litre, 50 cl, 35 cl" is three. Names that are there already are left out. */
export function addNames(g: KindGroup, typed: string, max: number): KindGroup {
  const options = [...g.options]
  for (const raw of typed.split(/[,;\n]/)) {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 40)
    if (name && options.length < max && !options.some((o) => same(o.name, name)))
      options.push(newOption(name))
  }
  return { ...g, options }
}

/** A size row nobody has filled in yet. It is not sent. */
const blank = (s: KindsState, o: KindOption) =>
  !o.id && !o.name.trim() && !o.photo.data && !cellOf(s, o).price && !cellOf(s, o).stock
/** The rows that count. With one choice, rows are added empty and filled in; two choices only know names. */
export const filled = (s: KindsState): KindGroup[] =>
  s.groups.length === 1
    ? s.groups.map((g) => ({ ...g, options: g.options.filter((o) => !blank(s, o)) }))
    : s.groups

/** "Other sizes": what the shop has typed becomes the first size, and an empty one waits below it. */
export function startSizes(price: string, stock: string): KindsState {
  const size = newGroup('Size', ['', ''])
  return setCell({ ...NO_KINDS, groups: [size] }, size.options[0]!, undefined, {
    price,
    own: true,
    stock,
  })
}
/** The sizes also come in flavours or colours: prices become the price of the size, whatever the flavour. */
export function addFirst(s: KindsState, name: string): KindsState {
  const size = filled(s)[0]
  if (!size) return s
  const options = size.options.filter((o) => o.name.trim())
  return {
    ...s,
    groups: [newGroup(name), { ...size, options }],
    column: Object.fromEntries(options.map((o) => [o.key, cellOf(s, o).price])),
  }
}

export function pairs(s: KindsState): [KindOption, KindOption | undefined][] {
  const [a, b] = s.groups
  if (!a) return []
  return a.options.flatMap((x): [KindOption, KindOption | undefined][] =>
    b ? b.options.map((y) => [x, y]) : [[x, undefined]],
  )
}

export function readKinds(
  item: Saved | undefined,
  photoAt: (slot: number, v: number) => string,
): KindsState {
  const groups = (item?.groups ?? []).filter((g) => g.kind)
  if (!item || !groups.length) return NO_KINDS
  const byId = new Map<string, KindOption>()
  const s: KindsState = {
    groups: groups.map((g) => ({
      key: key(),
      id: g.id,
      name: g.name,
      options: g.options.map((o) => {
        const one: KindOption = {
          key: key(),
          id: o.id,
          name: o.name,
          photo: o.photo
            ? { ...NO_PHOTO, src: photoAt(o.photo.slot, o.photo.photo), v: o.photo.photo }
            : NO_PHOTO,
        }
        byId.set(o.id, one)
        return one
      }),
    })),
    column: {},
    cells: {},
  }
  // the price most flavours have in a size is the price of that size; the others are the odd ones
  for (const b of s.groups[1]?.options ?? []) {
    const times = new Map<number, number>()
    for (const k of item.kinds)
      if (k.b === b.id) times.set(k.price_kobo, (times.get(k.price_kobo) ?? 0) + 1)
    const most = [...times].sort((x, y) => y[1] - x[1])[0]
    if (most) s.column[b.key] = naira(most[0])
  }
  for (const k of item.kinds) {
    const a = byId.get(k.a)
    const b = k.b ? byId.get(k.b) : undefined
    if (!a) continue
    const price = naira(k.price_kobo)
    s.cells[at(a.key, b?.key)] = {
      price,
      own: !b || s.column[b.key] !== price,
      stock: count(k.stock),
      was: count(k.stock),
      on: k.available,
    }
  }
  return s
}

/**
 * The item came back from the server: after saving, or because something was sold. Ids and counts are taken over; whatever the shop has
 * typed since then stays.
 */
export function takeOver(s: KindsState, fresh: KindsState): KindsState {
  const optionIn = (group: number, o: KindOption) =>
    fresh.groups[group]?.options.find((x) => (o.id ? x.id === o.id : same(x.name, o.name)))
  const cells = { ...s.cells }
  for (const [a, b] of pairs(s)) {
    const fa = optionIn(0, a)
    const fb = b && optionIn(1, b)
    const now = fa && (!b || fb) ? fresh.cells[at(fa.key, fb?.key)] : undefined
    if (!now) continue
    const mine = cellOf(s, a, b)
    const touched = mine.stock !== mine.was && mine.stock !== now.was
    cells[at(a.key, b?.key)] = { ...mine, was: now.was, stock: touched ? mine.stock : now.stock }
  }
  return {
    ...s,
    cells,
    groups: s.groups.map((g, i) => ({
      ...g,
      id: fresh.groups[i]?.id ?? g.id,
      options: g.options.map((o) => {
        const f = optionIn(i, o)
        return f ? { ...o, id: f.id, photo: f.photo.v !== o.photo.v ? f.photo : o.photo } : o
      }),
    })),
  }
}

/** What the form sends. */
export const sendKinds = (s: KindsState) =>
  s.groups.length === 0
    ? ''
    : JSON.stringify({
        groups: filled(s).map((g) => ({
          id: g.id,
          name: g.name,
          options: g.options.map((o) => ({ id: o.id, name: o.name })),
        })),
        rows: filled(s)[0]!.options.flatMap((a, i) =>
          (s.groups[1]?.options ?? [undefined]).map((b, j) => {
            const c = cellOf(s, a, b)
            return {
              a: i,
              b: b ? j : null,
              price: priceIn(s, a, b),
              stock: c.stock,
              on: c.on,
              keep: c.was !== null && c.was === c.stock,
            }
          }),
        ),
      })
