import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'

const WIDTHS = [200, 400, 600, 900] as const
export type PhotoWidth = (typeof WIDTHS)[number]

/** The address of an item's photo. `v` is the photo's version, so a changed photo gets a new address and old ones can be kept for good. */
export const photoUrl = (id: string, v: number, w: PhotoWidth, slot = 0) =>
  `/api/products/${id}/image?v=${v}&w=${w}${slot ? `&n=${slot}` : ''}`

/** An item's photo in the size the screen needs. An item without one gets a calm tile, and no picture is requested. */
export function ProductImage({
  id,
  photo,
  slot = 0,
  alt = '',
  sizes,
  eager,
  className,
}: {
  id: string
  photo: number | null | undefined
  slot?: number
  alt?: string
  /** How wide the photo is on the page, for example "(min-width: 1024px) 220px, 46vw". */
  sizes: string
  eager?: boolean
  className?: string
}) {
  if (!photo)
    return (
      <span
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        className={cn('grid size-full place-items-center bg-brand-50 text-brand-200', className)}
      >
        <Icon name="bag" size={44} strokeWidth={1.4} />
      </span>
    )
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the photo route already makes the right size and format
    <img
      src={photoUrl(id, photo, 400, slot)}
      srcSet={WIDTHS.map((w) => `${photoUrl(id, photo, w, slot)} ${w}w`).join(', ')}
      sizes={sizes}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      className={cn('size-full bg-surface object-contain', className)}
    />
  )
}
