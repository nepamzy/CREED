'use client'
import { useRef, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { canPick, priceNow, priceOf } from '@/lib/kinds'
import { amount, pieces as say } from '@/lib/amount'
import { linePrice, missingChoice } from '@/lib/buy-price'
import { formatNaira } from '@/lib/money'
import { addToCartAction } from '@/server/modules/cart-and-checkout/actions'
import type { OptionGroup, ProductPage } from '@/server/modules/shop/types'
import { useChoice } from './choice'
import { announceCart } from './events'
import { ProductImage } from './photo'
import { Quantity } from './quantity'

/** Sizes, colours and extras, how many, and the button. On a phone the last line stays at the bottom of the screen. */
export function BuyForm({
  p,
  boost,
  panel,
  onAdded,
}: {
  p: ProductPage['product']
  boost?: string | null
  /** inside a panel: the button stays with the choices */
  panel?: boolean
  onAdded?: () => void
}) {
  const { id: product, price_kobo: priceKobo, bulk_prices: bulk, available, halves } = p
  // what is sold by the half is counted in half pieces, and starts at one whole
  const part = halves ? 2 : 1
  const { groups, kinds, picked, chosen: pair, pick: choose } = useChoice()
  const [quantity, setQuantity] = useState(part)
  const [problem, setProblem] = useState<{ group: string; text: string } | null>(null)
  const [busy, start] = useTransition()
  const top = useRef<HTMLDivElement>(null)
  const toast = useToast()

  const chosen = groups.flatMap((g) => g.options.filter((o) => picked[g.id]?.includes(o.id)))
  const kind = kinds.length ? (priceNow(kinds, pair)?.one ?? null) : null
  const some = kinds.length ? kind?.stock_left : p.stock_left
  const most = some === null || some === undefined ? 100 : some * part
  const pieces = Math.min(quantity, most)
  const { unit, total } = linePrice(
    kind?.price_kobo ?? priceKobo,
    kind?.bulk ?? bulk,
    chosen,
    pieces,
    part,
  )
  const pick = (g: OptionGroup, id: string) => {
    setProblem(null)
    choose(g, id)
  }
  const dearer = kinds.some((k) => k.price_kobo !== kinds[0]!.price_kobo)
  const last = groups.filter((g) => g.kind).at(-1)
  const priced = (g: OptionGroup) => dearer && g === last
  const add = () => {
    const missing = missingChoice(groups, picked)
    if (missing) {
      setProblem({
        group: missing.id,
        text:
          missing.min > 1
            ? `Choose ${missing.min} from ${missing.name.toLowerCase()}.`
            : `Choose ${missing.name.toLowerCase()} first.`,
      })
      top.current
        ?.querySelector(`[data-group="${missing.id}"]`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    start(async () => {
      const r = await addToCartAction({
        product,
        quantity: pieces,
        options: chosen.map((o) => o.id),
        boost,
      })
      if (!r.ok) return toast(r.error, 'error')
      announceCart(r.count)
      toast(
        pieces !== part ? `Added ${say(pieces, halves)} to your cart` : 'Added to your cart',
        'success',
        {
          href: '/cart',
          label: 'View cart',
        },
      )
      setQuantity(part)
      onAdded?.()
    })
  }
  return (
    <div ref={top}>
      {groups.map((g) => (
        <fieldset
          key={g.id}
          data-group={g.id}
          aria-describedby={problem?.group === g.id ? `${g.id}-p` : undefined}
          className="mb-6"
        >
          <legend className="mb-2.5 font-bold">
            {g.name}
            <span className="ml-2 font-normal text-muted">
              {g.min === 0
                ? g.max > 1
                  ? `optional, up to ${g.max}`
                  : 'optional'
                : g.max > 1
                  ? `choose ${g.min === g.max ? g.min : `${g.min} to ${g.max}`}`
                  : ''}
            </span>
          </legend>
          <div className={priced(g) ? 'grid gap-2' : 'flex flex-wrap gap-2'}>
            {g.options.map((o) => {
              const on = picked[g.id]?.includes(o.id) ?? false
              const place = g.kind && g.id !== groups[0]!.id ? 1 : 0
              const open = g.kind
                ? canPick(kinds, place, o.id, place ? pair[0] : null)
                : o.available
              // every size on a line of its own, with what it costs and how many are left
              const line = priced(g) ? priceNow(kinds, place ? [pair[0]!, o.id] : [o.id]) : null
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => pick(g, o.id)}
                  disabled={!open}
                  aria-pressed={on}
                  className={cn(
                    'inline-flex min-h-12 min-w-13 items-center gap-2.5 rounded-[var(--radius-control)] px-4 py-2 text-left font-semibold',
                    o.photo && 'py-1.5 pl-1.5',
                    line && 'w-full',
                    on
                      ? 'bg-ink text-white'
                      : 'bg-card inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
                    !open && 'text-muted opacity-60 hover:bg-card',
                  )}
                >
                  {o.photo && (
                    <span className="size-11 shrink-0 overflow-hidden rounded-[0.7rem]">
                      <ProductImage
                        id={product}
                        photo={o.photo.photo}
                        slot={o.photo.slot}
                        sizes="44px"
                      />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className={cn(!open && 'line-through')}>{o.name}</span>
                    {open && line?.left != null && (
                      <span
                        className={cn(
                          'block text-sm font-medium',
                          on ? 'text-white/85' : 'text-brand-700',
                        )}
                      >
                        Only {amount(line.left)} left
                      </span>
                    )}
                  </span>
                  {line && (
                    <span className="nums shrink-0">
                      {open ? `${line.from ? 'from ' : ''}${formatNaira(line.price)}` : 'Sold out'}
                    </span>
                  )}
                  {o.price_delta_kobo !== 0 && (
                    <span className={cn('text-sm', on ? 'text-white/85' : 'text-muted')}>
                      {o.price_delta_kobo > 0 ? '+' : '−'}
                      {formatNaira(Math.abs(o.price_delta_kobo))}
                    </span>
                  )}
                  {!open && !line && <span className="sr-only"> sold out</span>}
                </button>
              )
            })}
          </div>
          {problem?.group === g.id && (
            <p
              id={`${g.id}-p`}
              role="alert"
              className="mt-2 flex items-center gap-1.5 font-semibold text-danger-700"
            >
              <Icon name="alert" size={18} /> {problem.text}
            </p>
          )}
        </fieldset>
      ))}
      <div
        className={
          panel
            ? 'sticky bottom-0 bg-card pt-1'
            : 'buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:static md:border-0 md:p-0'
        }
      >
        <div className="mx-auto flex max-w-xl items-center gap-3 md:mx-0">
          {available ? (
            <>
              <Quantity
                value={pieces}
                max={most}
                halves={halves}
                onChange={setQuantity}
                label="How many"
              />
              <Button
                type="button"
                size="lg"
                onClick={add}
                aria-disabled={busy}
                className="min-w-0 flex-1 px-3!"
              >
                <span className="truncate">
                  {busy ? 'Adding…' : 'Add to cart'}
                  {(pieces !== part || unit !== priceKobo) && !busy && (
                    <span className="nums ml-2 font-semibold text-white/90">
                      {formatNaira(total)}
                    </span>
                  )}
                </span>
              </Button>
            </>
          ) : (
            <p className="w-full rounded-[var(--radius-control)] bg-neutral-100 px-4 py-4 text-center font-bold">
              Sold out
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
