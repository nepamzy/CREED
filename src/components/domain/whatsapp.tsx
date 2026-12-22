import { cn } from '@/components/ui/cn'
import { whatsappDisplay, whatsappUrl } from '@/lib/contact'

/** The WhatsApp mark: a green circle with a speech bubble and a phone. */
export function WhatsAppLogo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <circle cx="32" cy="32" r="30" fill="rgb(37 211 102)" />
      <path
        d="M32 12.5a19.4 19.4 0 0 0-16.6 29.5L12.6 52l10.2-2.7A19.4 19.4 0 1 0 32 12.5Z"
        fill="white"
      />
      <path
        d="M32 15.8a16.1 16.1 0 0 0-13.8 24.4l.4.6-1.6 5.9 6-1.6.6.3A16.1 16.1 0 1 0 32 15.8Z"
        fill="rgb(37 211 102)"
      />
      <path
        d="M25.6 23.6c-.5-1.1-1-1.1-1.5-1.1h-1.2c-.4 0-1.1.2-1.7.8-.6.7-2.2 2.1-2.2 5.1s2.2 5.9 2.5 6.3c.3.4 4.3 6.9 10.6 9.4 5.2 2 6.3 1.6 7.4 1.5 1.1-.1 3.6-1.5 4.1-2.9.5-1.4.5-2.7.4-2.9-.2-.3-.6-.4-1.2-.7s-3.6-1.8-4.1-2c-.6-.2-1-.3-1.4.3-.4.6-1.6 2-2 2.4-.4.4-.7.5-1.3.2-.6-.3-2.6-1-4.9-3-1.8-1.6-3-3.6-3.4-4.2-.4-.6 0-.9.3-1.2.3-.3.6-.7.9-1.1.3-.4.4-.6.6-1 .2-.4.1-.8 0-1.1-.2-.3-1.4-3.4-1.9-4.6Z"
        fill="white"
      />
    </svg>
  )
}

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
