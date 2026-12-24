'use client'
import Link from '@/components/ui/link'
import { Sheet } from '@/components/ui/sheet'
import type { ProductPage } from '@/server/modules/shop/types'
import { BuyForm } from './buy-form'
import { ChoiceProvider, LivePrice, useChoice } from './choice'
import { ProductImage } from './photo'

function Picture({ p }: { p: ProductPage['product'] }) {
  const { groups, chosen } = useChoice()
  const own = groups[0]?.options.find((o) => o.id === chosen[0])?.photo
  return (
    <span className="block size-24 shrink-0 overflow-hidden rounded-2xl">
      <ProductImage id={p.id} photo={own?.photo ?? p.photo} slot={own?.slot ?? 0} sizes="96px" />
    </span>
  )
}

/** Every size of an item with its price, opened from its card, so nobody has to leave the list to buy. */
export function QuickBuy({
  p,
  href,
  boost,
  open,
  onClose,
}: {
  p: ProductPage['product']
  href: string
  boost?: string | null
  open: boolean
  onClose: () => void
}) {
  return (
    <Sheet open={open} title={p.name} onClose={onClose}>
      <ChoiceProvider groups={p.options} kinds={p.kinds}>
        <div className="mb-5 flex items-center gap-4">
          <Picture p={p} />
          <div className="min-w-0">
            <LivePrice
              kobo={p.price_kobo}
              was={p.regular_kobo}
              unit={p.unit}
              left={p.available ? p.stock_left : null}
              ends={null}
            />
            <Link href={href} className="mt-1 inline-block font-semibold text-brand-700 underline">
              See everything about it
            </Link>
          </div>
        </div>
        <BuyForm p={p} boost={boost} panel onAdded={onClose} />
      </ChoiceProvider>
    </Sheet>
  )
}
