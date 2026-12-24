import Link from '@/components/ui/link'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { categoryIcon, categoryPicture } from '@/lib/category-look'
import { ProductImage } from './photo'

/** A category as a picture with its name below. */
export function CategoryTile({
  slug,
  name,
  photo,
  eager,
  className,
}: {
  slug: string
  name: string
  /** an item from the category, shown when the category has no picture of its own */
  photo?: { id: string; photo: number } | null
  eager?: boolean
  className?: string
}) {
  const picture = categoryPicture(slug)
  return (
    <Link
      href={`/products?category=${slug}`}
      className={cn('group flex flex-col items-center gap-2 text-center', className)}
    >
      <span className="relative block aspect-square w-full max-w-28 overflow-hidden rounded-[1.4rem] bg-brand-50 text-brand-700">
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small ready-made file
          <img
            src={picture}
            alt=""
            width={180}
            height={180}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="size-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : photo ? (
          <ProductImage id={photo.id} photo={photo.photo} sizes="112px" />
        ) : (
          <Icon
            name={categoryIcon(slug)}
            size={40}
            strokeWidth={1.5}
            className="absolute inset-0 m-auto size-1/2"
          />
        )}
      </span>
      <span className="text-[0.84rem] font-medium leading-tight">{name}</span>
    </Link>
  )
}
