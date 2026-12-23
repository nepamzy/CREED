'use client'
import { WhatsAppLogo } from '@/components/domain/whatsapp-logo'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'

/** The customer's own invitation: a code to read out, a link to send. */
export function InviteFriend({ code, url, give }: { code: string; url: string; give: string }) {
  const toast = useToast()
  const words = `I buy from Kaduna shops on Creed and it comes to my door. Use my link and get ${give} off your first order: ${url}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied', 'success')
    } catch {
      toast(`Your link: ${url}`, 'info')
    }
  }
  return (
    <div className="zig-bottom bg-brand-700 px-6 pb-9 pt-6 text-white">
      <p>Your code</p>
      <p className="display text-4xl font-bold tracking-[0.08em]">{code}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(words)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="touch-target inline-flex items-center gap-2.5 rounded-[var(--radius-control)] bg-white px-5 font-bold text-ink hover:bg-brand-50"
        >
          <WhatsAppLogo size={24} /> Send on WhatsApp
        </a>
        <Button type="button" variant="fresh" onClick={copy}>
          <Icon name="copy" size={20} /> Copy the link
        </Button>
      </div>
    </div>
  )
}
