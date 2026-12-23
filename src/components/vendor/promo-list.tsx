import { ActionButton } from '@/components/forms/action-button'
import { Badge } from '@/components/ui/badge'
import { formatNaira } from '@/lib/money'
import { lagosDate } from '@/lib/time'
import { switchPromoAction } from '@/server/modules/vendors-and-catalogue/promote-actions'
import type { Promo } from '@/server/modules/vendors-and-catalogue/shop-desk'

/** What a code gives, in one sentence. */
export function promoWords(p: Promo): string {
  const cap = p.max_discount_kobo ? `, up to ${formatNaira(p.max_discount_kobo)}` : ''
  const what =
    p.kind === 'percent'
      ? `${(p.percent_bps ?? 0) / 100}% off${cap}`
      : p.kind === 'amount'
        ? `${formatNaira(p.amount_kobo ?? 0)} off`
        : `Free delivery${cap}`
  return [
    what,
    p.min_spend_kobo > 0 && `on orders from ${formatNaira(p.min_spend_kobo)}`,
    p.first_order_only && 'for a first order',
  ]
    .filter(Boolean)
    .join(' ')
}

export function promoState(p: Promo, now = Date.now()): 'on' | 'off' | 'ended' | 'used up' {
  if (p.ends_at && new Date(p.ends_at).getTime() <= now) return 'ended'
  if (p.max_uses !== null && p.uses >= p.max_uses) return 'used up'
  return p.is_active ? 'on' : 'off'
}

/** Codes with what each one brought in, so it is clear which ones are worth repeating. */
export function PromoList({ promos, owner }: { promos: Promo[]; owner: 'shop' | 'creed' }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {promos.map((p) => {
        const s = promoState(p)
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5">
            <div className="min-w-0 flex-1 basis-56">
              <p className="flex flex-wrap items-center gap-2">
                <span className="display text-lg font-bold tracking-wide">{p.code}</span>
                <Badge tone={s === 'on' ? 'success' : 'neutral'}>
                  {s === 'on'
                    ? 'Working'
                    : s === 'off'
                      ? 'Off'
                      : s === 'ended'
                        ? 'Ended'
                        : 'Used up'}
                </Badge>
              </p>
              <p>{promoWords(p)}</p>
              <p className="text-sm text-muted">
                {p.uses === 0
                  ? 'Not used yet'
                  : `Used ${p.uses} ${p.uses === 1 ? 'time' : 'times'}, brought in ${formatNaira(p.sales_kobo)} and cost ${formatNaira(p.given_kobo)}`}
                {p.max_uses !== null && `, ${Math.max(0, p.max_uses - p.uses)} left`}
                {p.ends_at && s !== 'ended' && `, until ${lagosDate(p.ends_at)}`}
              </p>
            </div>
            {(s === 'on' || s === 'off') && (
              <ActionButton
                action={switchPromoAction}
                fields={{ id: p.id, owner, on: s === 'on' ? '0' : '1' }}
                label={s === 'on' ? 'Stop' : 'Start again'}
                variant="secondary"
                size="sm"
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}
