import { cn } from '@/components/ui/cn'
import { whatsappDisplay, whatsappUrl } from '@/lib/contact'
import { WhatsAppLogo } from './whatsapp-logo'

/** Opens a WhatsApp chat with Creed. Shows nothing until SUPPORT_WHATSAPP is set. */
export function WhatsAppLink({
  className,
  label = 'Chat on WhatsApp',
  message,
}: {
  className?: string
  label?: string
  message?: string
}) {
  const url = whatsappUrl(message)
  if (!url) return null
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'inline-flex min-h-14 items-center gap-3 rounded-2xl border border-line-strong bg-card px-4 py-2 font-bold hover:bg-surface',
        className,
      )}
    >
      <WhatsAppLogo size={32} />
      <span>
        {label}
        <span className="block text-sm font-medium text-muted">{whatsappDisplay()}</span>
      </span>
    </a>
  )
}
