'use client'
import { useRef, useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { linePrice, missingChoice, type Bulk } from '@/lib/buy-price'
import { formatNaira } from '@/lib/money'
import { addToCartAction } from '@/server/modules/cart-and-checkout/actions'
import type { OptionGroup } from '@/server/modules/shop/types'
import { announceCart } from './events'
import { Quantity } from './quantity'

/** Sizes, colours and extras, how many, and the button. On a phone the last line stays at the bottom of the screen. */
export function BuyForm({
  product,
  groups,
  priceKobo,
  bulk,
  max,
  available,
  boost,
}: {
  product: string
  groups: OptionGroup[]
  priceKobo: number
  bulk: Bulk[]
  max: number
  available: boolean
  boost?: string | null
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [quantity, setQuantity] = useState(1)
  const [problem, setProblem] = useState<{ group: string; text: string } | null>(null)
  const [busy, start] = useTransition()
  const top = useRef<HTMLDivElement>(null)
  const toast = useToast()

  const chosen = groups.flatMap((g) => g.options.filter((o) => picked[g.id]?.includes(o.id)))
  const { unit, total } = linePrice(priceKobo, bulk, chosen, quantity)
  const pick = (g: OptionGroup, id: string) => {
    setProblem(null)
    setPicked((p) => {
      const now = p[g.id] ?? []
      if (now.includes(id)) return { ...p, [g.id]: now.filter((x) => x !== id) }
      if (g.max === 1) return { ...p, [g.id]: [id] }
      return now.length >= g.max ? p : { ...p, [g.id]: [...now, id] }
    })
  }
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
        quantity,
        options: chosen.map((o) => o.id),
        boost,
      })
      if (!r.ok) return toast(r.error, 'error')
      announceCart(r.count)
      toast(quantity > 1 ? `Added ${quantity} to your cart` : 'Added to your cart', 'success', {
        href: '/cart',
        label: 'View cart',
      })
      setQuantity(1)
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
          <div className="flex flex-wrap gap-2">
            {g.options.map((o) => {
              const on = picked[g.id]?.includes(o.id) ?? false
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => pick(g, o.id)}
                  disabled={!o.available}
                  aria-pressed={on}
                  className={cn(
                    'min-h-12 min-w-13 rounded-[var(--radius-control)] px-4 py-2 text-left font-semibold',
                    on
                      ? 'bg-ink text-white'
                      : 'bg-card inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
                    !o.available && 'text-muted line-through opacity-60 hover:bg-card',
                  )}
                >
                  {o.name}
                  {o.price_delta_kobo !== 0 && (
                    <span className={cn('ml-1.5 text-sm', on ? 'text-white/85' : 'text-muted')}>
                      {o.price_delta_kobo > 0 ? '+' : '−'}
                      {formatNaira(Math.abs(o.price_delta_kobo))}
                    </span>
                  )}
                  {!o.available && <span className="sr-only"> sold out</span>}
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
      <div className="buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:static md:border-0 md:p-0">
        <div className="mx-auto flex max-w-xl items-center gap-3 md:mx-0">
          {available ? (
            <>
              <Quantity value={quantity} max={max} onChange={setQuantity} label="How many" />
              <Button
                type="button"
                size="lg"
                onClick={add}
                aria-disabled={busy}
                className="min-w-0 flex-1 px-3!"
              >
                <span className="truncate">
                  {busy ? 'Adding…' : 'Add to cart'}
                  {(quantity > 1 || unit !== priceKobo) && !busy && (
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
