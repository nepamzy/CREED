'use client'
import { useState } from 'react'
import { Button } from './button'

/** Puts a text on the clipboard and says so on the button itself. */
export function CopyButton({
  text,
  label = 'Copy',
  done = 'Copied',
  variant = 'secondary',
  size = 'sm',
  className,
}: {
  text: string
  label?: string
  done?: string
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 2000)
        } catch {
          // the text is on the page as well, so it can be copied by hand
        }
      }}
    >
      <span aria-live="polite">{copied ? done : label}</span>
    </Button>
  )
}
