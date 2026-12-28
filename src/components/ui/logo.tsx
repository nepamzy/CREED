/* eslint-disable @next/next/no-img-element -- small pictures of our own, already cut to size */
import Link from '@/components/ui/link'
import { cn } from './cn'

// made from the artwork in brand/ by scripts/brand-pictures.mjs
const WORD = { src: '/brand/logo-word.png', ratio: 600 / 203 }
const FULL = { src: '/brand/logo.png', ratio: 900 / 419 }

/**
 * The Creed logo. `full` adds "Crocodile City, Kaduna" under the name, for places with room for it. The name is deep zobo, so
 * on zobo and plum backgrounds (`light`) it stands on a white card.
 */
export function Wordmark({
  height = 40,
  tone = 'dark',
  full = false,
  className,
}: {
  height?: number
  tone?: 'dark' | 'light'
  full?: boolean
  className?: string
}) {
  const art = full ? FULL : WORD
  return (
    <span
      className={cn(
        'inline-block shrink-0',
        tone === 'light' && 'rounded-xl bg-white px-2.5 py-1.5',
        className,
      )}
    >
      <img src={art.src} width={Math.round(height * art.ratio)} height={height} alt="" />
    </span>
  )
}

/** The crocodile alone, for places too small for the name. */
export function BrandMark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <span className={cn('inline-block rounded-xl bg-white p-1', className)}>
      <img src="/brand/croc.png" width={size - 8} height={size - 8} alt="" />
    </span>
  )
}

/** The name as a link home. */
export function Logo({
  href = '/',
  tone = 'dark',
  height = 40,
  full = false,
  className,
}: {
  href?: string
  tone?: 'dark' | 'light'
  height?: number
  full?: boolean
  className?: string
}) {
  return (
    <Link
      href={href}
      aria-label="Creed home"
      className={cn('touch-target inline-flex shrink-0 items-center', className)}
    >
      <Wordmark height={height} tone={tone} full={full} />
    </Link>
  )
}
