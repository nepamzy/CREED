'use client'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'

/** Opens the phone's own share list (WhatsApp first for most people). Where there is none, the link is copied. */
export function ShareButton({
  url,
  title,
  text,
  look = 'round',
  className,
}: {
  url: string
  title: string
  text: string
  look?: 'round' | 'plain'
  className?: string
}) {
  const toast = useToast()
  const share = async () => {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ url, title, text })
      } catch {
        /* closed without sharing */
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied', 'success')
    } catch {
      toast('Copy the address of this page to share it.', 'info')
    }
  }
  return (
    <button
      type="button"
      onClick={share}
      aria-label={`Share ${title}`}
      className={cn(
        look === 'round'
          ? 'grid size-11 place-items-center rounded-full bg-white/90'
          : 'touch-target inline-flex items-center gap-2 rounded-[var(--radius-control)] px-4 font-bold inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface',
        className,
      )}
    >
      <Icon name="share" size={22} />
      {look === 'plain' && 'Share'}
    </button>
  )
}
