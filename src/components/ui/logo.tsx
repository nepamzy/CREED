import Link from '@/components/ui/link'
import { cn } from './cn'
import { MARK_MOUTH, WORD_BOX, WORD_C, WORD_RATIO, WORD_REED } from './logo-shape'

/** The Creed name, drawn. `light` is for zobo and plum backgrounds. */
export function Wordmark({
  height = 26,
  tone = 'dark',
  className,
}: {
  height?: number
  tone?: 'dark' | 'light'
  className?: string
}) {
  return (
    <svg
      viewBox={WORD_BOX}
      width={Math.round(height * WORD_RATIO)}
      height={height}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path className={tone === 'light' ? 'fill-cuke-400' : 'fill-brand-700'} d={WORD_C} />
      <path className={tone === 'light' ? 'fill-white' : 'fill-ink'} d={WORD_REED} />
    </svg>
  )
}

/** The square app icon, for places too small for the name. */
export function BrandMark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect width="100" height="100" rx="25" className="fill-brand-700" />
      <path
        d={MARK_MOUTH}
        className="fill-cuke-400 stroke-cuke-400"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle cx="56" cy="25" r="9.6" className="fill-brand-700" />
      <circle cx="56" cy="25" r="7.6" fill="#fff" />
      <circle cx="57.8" cy="25" r="3.8" className="fill-ink" />
    </svg>
  )
}

/** The name as a link home. */
export function Logo({
  href = '/',
  tone = 'dark',
  height = 26,
  className,
}: {
  href?: string
  tone?: 'dark' | 'light'
  height?: number
  className?: string
}) {
  return (
    <Link
      href={href}
      aria-label="Creed home"
      className={cn('touch-target inline-flex items-center', className)}
    >
      <Wordmark height={height} tone={tone} />
    </Link>
  )
}
