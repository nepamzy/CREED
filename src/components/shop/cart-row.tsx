'use client'
import Link from '@/components/ui/link'
import { useRef, useState, useTransition } from 'react'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { formatNaira } from '@/lib/money'
import { setQuantityAction } from '@/server/modules/cart-and-checkout/actions'
import type { CartLine } from '@/server/modules/cart-and-checkout/types'
import { announceCart } from './events'
import { ProductImage } from './photo'
import { Quantity } from './quantity'

/** One line of the cart. Quick taps are sent together, and the price comes back from the server. */
export function CartRow({
  line,
  id,
  problem,
}: {
  line: CartLine
  /** the cart line's id, or the key of a visitor's line */
  id: string
  problem: string | null
}) {
  const [want, setWant] = useState<number | null>(null)
  const [busy, start] = useTransition()
  const wait = useRef<ReturnType<typeof setTimeout> | null>(null)
  const toast = useToast()
  const change = (n: number) => {
    setWant(n)
    if (wait.current) clearTimeout(wait.current)
    wait.current = setTimeout(
      () =>
        start(async () => {
          const r = await setQuantityAction(id, n)
          if (r.ok) announceCart(r.count)
          else toast(r.error, 'error')
          setWant(null)
        }),
      n === 0 ? 0 : 350,
    )
  }
  const quantity = want ?? line.quantity
  const saved = line.line_regular_kobo - line.line_total_kobo
  return (
    <li className={`flex gap-3.5 py-4 transition-opacity ${quantity === 0 ? 'opacity-40' : ''}`}>
      <Link
        href={`/products/${line.product_id}`}
        tabIndex={-1}
        aria-hidden="true"
        className="block size-22 shrink-0 overflow-hidden rounded-2xl"
      >
        <ProductImage id={line.product_id} photo={line.photo} slot={line.photo_slot} sizes="88px" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className="line-clamp-2 font-medium leading-snug">
            <Link href={`/products/${line.product_id}`} className="hover:underline">
              {line.name}
            </Link>
          </h3>
          <p
            className={`display shrink-0 text-[1.02rem] ${busy || want !== null ? 'opacity-50' : ''}`}
          >
            {formatNaira(line.line_total_kobo)}
          </p>
        </div>
        {line.options.length > 0 && (
          <p className="mt-0.5 text-sm text-muted">{line.options.map((o) => o.name).join(', ')}</p>
        )}
        <p className="mt-0.5 text-sm text-muted">
          {line.halves
            ? `${formatNaira(line.unit_price_kobo)} ${line.unit ? `per ${line.unit}` : `for one`}. `
            : line.quantity > 1 && `${formatNaira(line.unit_price_kobo)} each. `}
          {saved > 0 && (
            <span className="font-semibold text-leaf-600">You save {formatNaira(saved)}.</span>
          )}
        </p>
        {problem && (
          <p role="alert" className="mt-1.5 flex gap-1.5 text-sm font-semibold text-danger-700">
            <Icon name="alert" size={18} className="shrink-0" /> {problem}
          </p>
        )}
        <div className="mt-2">
          <Quantity
            value={quantity}
            min={0}
            max={line.stock_left === null ? 100 : line.stock_left * (line.halves ? 2 : 1)}
            halves={line.halves}
            onChange={change}
            label={`How many: ${line.name}`}
            busy={busy}
            size="md"
          />
        </div>
      </div>
    </li>
  )
}
