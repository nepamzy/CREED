import Link from '@/components/ui/link'
import { ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { showPhone } from '@/lib/phone'
import { since } from '@/lib/time'
import type { Stuck } from '@/server/modules/admin/queries'

const long = (minutes: number) => since(0, minutes * 60_000)

/** What is holding the order up, and who can be called about it. */
function trouble(o: Stuck): { text: string; call: { name: string; phone: string } | null } {
  const shop = o.shop_phone ? { name: o.vendor_name, phone: o.shop_phone } : null
  const rider = o.rider_phone ? { name: o.rider_name ?? 'the rider', phone: o.rider_phone } : null
  const who = o.rider_name ?? 'The rider'
  switch (o.what) {
    case 'trip':
      return { text: `${who} has been on the road for ${long(o.minutes)}.`, call: rider }
    case 'rider':
      return {
        text:
          o.delivery_by === 'shop'
            ? `The shop has not sent a rider for ${long(o.minutes)}.`
            : `No rider has taken it for ${long(o.minutes)}.`,
        call: o.delivery_by === 'shop' ? shop : null,
      }
    case 'pickup':
      return { text: `${who} has not collected it for ${long(o.minutes)}.`, call: rider }
    case 'shop':
      return { text: `The shop has not answered for ${long(o.minutes)}.`, call: shop }
    case 'packing':
      return { text: `The shop has been packing for ${long(o.minutes)}.`, call: shop }
    case 'collect':
      return { text: `The customer has not collected it for ${long(o.minutes)}.`, call: null }
  }
}

/** Orders that take longer than they should, the longest first. */
export function StuckOrders({ rows }: { rows: Stuck[] }) {
  return (
    <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {rows.map((o) => {
        const t = trouble(o)
        return (
          <li
            key={o.id}
            className="flex flex-col justify-between gap-3 rounded-[1.35rem] border-2 border-warning-700/40 bg-card p-4 sm:p-5"
          >
            <div>
              <p className="text-lg font-bold leading-snug">{t.text}</p>
              <p className="mt-1 text-muted">
                <Link
                  href={`/admin/orders/${o.id}`}
                  className="nums font-semibold text-brand-700 hover:underline"
                >
                  {o.order_number}
                </Link>{' '}
                from {o.vendor_name}
                {o.area ? ` to ${o.area}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {t.call && (
                <a
                  href={`tel:${t.call.phone.replace(/[^0-9+]/g, '')}`}
                  className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-cuke-400 px-4 font-bold hover:bg-cuke-500"
                >
                  <Icon name="phone" size={18} /> Call {t.call.name}
                  <span className="nums hidden font-semibold sm:inline">
                    {showPhone(t.call.phone)}
                  </span>
                </a>
              )}
              <ButtonLink href={`/admin/orders/${o.id}`} variant="secondary" size="sm">
                Open the order
              </ButtonLink>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
