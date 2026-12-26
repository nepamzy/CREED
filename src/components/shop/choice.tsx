'use client'
import { packWords, type Packs } from '@/lib/packs'
import { createContext, use, useState, type ReactNode } from 'react'
import { amount } from '@/lib/amount'
import { canPick, pickedKinds, priceNow, type Kind, type Picked } from '@/lib/kinds'
import { formatNaira } from '@/lib/money'
import type { OptionGroup } from '@/server/modules/shop/types'
import { Price } from './price'

type Choosing = {
  groups: OptionGroup[]
  kinds: Kind[]
  picked: Picked
  pick: (group: OptionGroup, option: string) => void
}
const Ctx = createContext<Choosing | null>(null)

/** What the visitor is choosing on an item's page. The photo, the price and the button beside each other all follow it. */
export function ChoiceProvider({
  groups,
  kinds,
  children,
}: {
  groups: OptionGroup[]
  kinds: Kind[]
  children: ReactNode
}) {
  // a choice with one option is no choice
  const [picked, setPicked] = useState<Picked>(() =>
    Object.fromEntries(
      groups.filter((g) => g.kind && g.options.length === 1).map((g) => [g.id, [g.options[0]!.id]]),
    ),
  )
  const pick = (g: OptionGroup, id: string) =>
    setPicked((p) => {
      const now = p[g.id] ?? []
      if (g.max !== 1)
        return now.includes(id)
          ? { ...p, [g.id]: now.filter((x) => x !== id) }
          : now.length >= g.max
            ? p
            : { ...p, [g.id]: [...now, id] }
      const next = { ...p, [g.id]: now.includes(id) ? [] : [id] }
      // another flavour may not have the size that was chosen
      const [first, second] = groups.filter((x) => x.kind)
      const size = second && next[second.id]?.[0]
      if (g.kind && g === first && size && !canPick(kinds, 1, size, next[g.id]![0]))
        next[second.id] = []
      return next
    })
  return <Ctx value={{ groups, kinds, picked, pick }}>{children}</Ctx>
}
export function useChoice() {
  const c = use(Ctx)
  if (!c) throw new Error('ChoiceProvider is missing')
  return { ...c, chosen: pickedKinds(c.groups, c.picked) }
}

/** The price at the top of the page, what a deal saves, and how many are left of the kind that is chosen. */
export function LivePrice({
  kobo,
  was,
  unit,
  left,
  ends,
}: {
  /** what stands there for an item without kinds */
  kobo: number
  was: number | null
  unit: string | null
  left: number | null
  /** when the deal ends, in words */
  ends: string | null
}) {
  const { kinds, chosen } = useChoice()
  const now = kinds.length ? priceNow(kinds, chosen) : null
  const price = now?.price ?? kobo
  const before = now ? now.was : was
  const few = kinds.length ? (now?.left ?? null) : left
  return (
    <div aria-live="polite">
      <Price kobo={price} was={before} from={now?.from} unit={unit} size="xl" className="mt-2" />
      {before !== null && before > price && (
        <p className="mt-1 font-semibold text-leaf-600">
          You save {formatNaira(before - price)}.{ends && ` ${ends}.`}
        </p>
      )}
      {few !== null && <p className="mt-1 font-semibold text-brand-700">Only {amount(few)} left</p>}
    </div>
  )
}

/** What it costs to buy more. For an item with kinds: the share before a kind is chosen, its own prices after. */
export function BulkPrices({ rows }: { rows: Kind['bulk'] }) {
  const { kinds, chosen } = useChoice()
  const one = kinds.length ? priceNow(kinds, chosen)?.one : null
  const cheapest = kinds.reduce<Kind | null>(
    (x, k) => (!x || k.price_kobo < x.price_kobo ? k : x),
    null,
  )
  const list = one?.bulk ?? cheapest?.bulk ?? rows
  if (!list.length) return null
  return (
    <section aria-labelledby="bulk-h" className="mt-6 rounded-[1.25rem] bg-cuke-100 px-5 py-4">
      <h2 id="bulk-h" className="font-sans text-base font-bold tracking-normal">
        Buying more than one?
      </h2>
      <ul className="mt-1.5 space-y-1">
        {list.map((x) => (
          <li key={x.min_qty} className="flex justify-between gap-4">
            <span>{x.min_qty} or more</span>
            <b className="nums">
              {cheapest && !one
                ? `${Math.round((1 - x.unit_price_kobo / cheapest.price_kobo) * 100)}% off each`
                : `${formatNaira(x.unit_price_kobo)} each`}
            </b>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** How many come in one: of the size that is chosen, or of every size until one is. */
export function PackLine({ packs, unit }: { packs: Packs; unit?: string | null }) {
  const { groups, picked } = useChoice()
  const sizes = groups.filter((g) => g.kind).at(-1)?.options ?? []
  const said = sizes.filter((o) => packs.sizes[o.id])
  const one = said.find((o) => Object.values(picked).some((ids) => ids.includes(o.id)))
  const chosen = sizes.some((o) => Object.values(picked).some((ids) => ids.includes(o.id)))
  const words = one
    ? packWords(packs.sizes[one.id]!, unit)
    : !chosen && said.length > 0
      ? said.map((o) => `${o.name}: ${packWords(packs.sizes[o.id]!, unit)}`).join(', ')
      : packs.item
        ? packWords(packs.item, unit)
        : null
  return words ? (
    <p aria-live="polite" className="mt-1 text-muted">
      {words}
    </p>
  ) : null
}
