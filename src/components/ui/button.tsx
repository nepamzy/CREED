import Link from '@/components/ui/link'
import type { ButtonHTMLAttributes, ComponentProps } from 'react'
import { cn } from './cn'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'fresh'
type Size = 'md' | 'lg' | 'sm'
const base =
  'inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-bold transition-[background-color,box-shadow,transform] active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100'
const sizes: Record<Size, string> = {
  sm: 'touch-target px-4 py-2 text-[0.95rem]',
  md: 'touch-target px-5 py-2.5 text-base',
  lg: 'min-h-14 px-6 py-3 text-[1.0625rem]',
}
const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800',
  /** The loudest button, for the one thing to do on a dark or zobo area. */
  fresh: 'bg-cuke-400 text-ink hover:bg-cuke-500',
  secondary: 'bg-card text-ink inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
  danger: 'bg-danger-700 text-white hover:bg-danger-800',
  ghost: 'text-brand-700 hover:bg-brand-50',
}

/** A button's look, for something that has to be another element, such as the label of a file box. */
export const buttonLook = ({
  variant = 'primary',
  size = 'md',
}: {
  variant?: Variant
  size?: Size
}) => cn(base, sizes[size], variants[variant], 'cursor-pointer focus-within:ring-2')

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  return <button className={cn(base, sizes[size], variants[variant], className)} {...props} />
}
export function IconButton({
  label,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cn(base, 'touch-target w-11 px-0', variants.ghost, className)}
      {...props}
    >
      {children}
    </button>
  )
}
export function ButtonLink({
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: ComponentProps<typeof Link> & { variant?: Variant; size?: Size }) {
  return <Link className={cn(base, sizes[size], variants[variant], className)} {...props} />
}
