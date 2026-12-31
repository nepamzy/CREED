import { Icon } from '@/components/ui/icons'
import { stars } from '@/lib/shop-text'
import { lagosDate } from '@/lib/time'

export function Stars({ rating }: { rating: number }) {
  return (
    <span role="img" aria-label={`${rating} out of 5`} className="inline-flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon
          key={n}
          name="star"
          size={17}
          strokeWidth={1.4}
          fill="currentColor"
          className={n <= rating ? 'text-star' : 'text-line'}
        />
      ))}
    </span>
  )
}

export function ReviewSummary({ tenths, count }: { tenths: number; count: number }) {
  return (
    <p className="flex items-center gap-3">
      <span className="display text-4xl font-extrabold">{stars(tenths)}</span>
      <span>
        <Stars rating={Math.round(tenths / 10)} />
        <span className="block text-sm text-muted">
          from {count} {count === 1 ? 'buyer' : 'buyers'}
        </span>
      </span>
    </p>
  )
}

export function ReviewList({
  items,
  children,
}: {
  items: {
    id: string
    rating: number
    comment: string | null
    created_at: string
    area?: string | null
    photo?: boolean
  }[]
  /** what goes under a review, for example "Report" */
  children?: (id: string) => React.ReactNode
}) {
  return (
    <ul className="divide-y divide-line">
      {items.map((r) => (
        <li key={r.id} className="py-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <Stars rating={r.rating} />
            <span className="text-muted">
              {r.area ? `A buyer in ${r.area}, ` : ''}
              {lagosDate(r.created_at)}
            </span>
          </p>
          {r.comment && <p className="mt-1.5 max-w-prose">{r.comment}</p>}
          {r.photo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/reviews/${r.id}/photo?w=600`}
              alt="Photo from the buyer"
              loading="lazy"
              className="mt-2 max-h-72 rounded-xl"
            />
          )}
          {children?.(r.id)}
        </li>
      ))}
    </ul>
  )
}
