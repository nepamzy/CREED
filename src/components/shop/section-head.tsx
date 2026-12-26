import Link from '@/components/ui/link'

export function SectionHead({
  id,
  title,
  href,
  label = 'See all',
}: {
  id: string
  title: string
  href?: string
  label?: string
}) {
  return (
    <div className="mb-3.5 flex items-baseline justify-between gap-4">
      <h2 id={id} className="text-xl font-bold leading-tight sm:text-[1.65rem]">
        {title}
      </h2>
      {href && (
        <Link
          href={href}
          aria-label={`${label}: ${title}`}
          className="touch-target inline-flex shrink-0 items-center font-bold text-brand-700 hover:underline"
        >
          {label}
        </Link>
      )}
    </div>
  )
}
