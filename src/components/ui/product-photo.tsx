import { cn } from './cn'

/** An item's photo on the shop's own screens and in lists that do not know the photo's version. The shop front uses `ProductImage`. */
export function ProductPhoto({
  productId,
  className,
  label,
  fresh,
}: {
  productId: string
  className?: string
  label?: string
  /** the shop's own screens: always the current photo, never a kept one */
  fresh?: boolean
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the photo route already makes the right size and format
    <img
      src={`/api/products/${productId}/image?w=400${fresh ? '&fresh' : ''}`}
      alt={label ?? ''}
      width={400}
      height={400}
      loading="lazy"
      decoding="async"
      className={cn('aspect-square w-full bg-brand-50 object-cover', className)}
    />
  )
}
