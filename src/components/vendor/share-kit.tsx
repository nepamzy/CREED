'use client'
import { useState } from 'react'
import { WhatsAppLogo } from '@/components/domain/whatsapp-logo'
import { QrImage } from '@/components/domain/qr-image'
import { Button, ButtonLink } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { Sheet } from '@/components/ui/sheet'
import { useToast } from '@/components/ui/toast'

/** The shop's link in every form it is needed: to send, to copy, to scan and to print. */
export function ShareKit({ name, url, poster }: { name: string; url: string; poster: string }) {
  const toast = useToast()
  const [code, setCode] = useState(false)
  const words = `You can now order from ${name} on your phone, and it comes to your door. See everything we have: ${url}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast('Link copied', 'success')
    } catch {
      toast(url, 'info')
    }
  }
  return (
    <div className="on-dark zig-bottom rounded-t-[1.75rem] bg-brand-900 px-5 pb-10 pt-6 text-white sm:px-8 sm:pt-8">
      <h2 className="text-2xl font-bold sm:text-3xl">Send your shop to people you know</h2>
      <p className="mt-2 max-w-xl text-brand-100">
        Your first customers are already in your phone. One message to your WhatsApp contacts does
        more than any advert.
      </p>
      <p className="mt-5 rounded-[1.1rem] bg-white/10 px-4 py-3 font-semibold [overflow-wrap:anywhere]">
        {url.replace(/^https?:\/\//, '')}
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(words)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="touch-target inline-flex items-center gap-2.5 rounded-[var(--radius-control)] bg-white px-5 font-bold text-ink hover:bg-brand-50"
        >
          <WhatsAppLogo size={24} /> Send on WhatsApp
        </a>
        <Button type="button" variant="fresh" onClick={() => void copy()}>
          <Icon name="copy" size={20} /> Copy the link
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="text-white! hover:bg-white/10!"
          onClick={() => setCode(true)}
        >
          <Icon name="grid" size={20} /> Show a code
        </Button>
        <ButtonLink
          href={poster}
          target="_blank"
          variant="ghost"
          className="text-white! hover:bg-white/10!"
        >
          <Icon name="printer" size={20} /> Print a poster
        </ButtonLink>
      </div>
      <Sheet open={code} title={name} onClose={() => setCode(false)}>
        <div className="py-2 text-center">
          <QrImage value={url} label={`Code that opens ${name} on Creed`} />
          <p className="mt-3 text-muted">
            Let the person in front of you point their camera at it. Your shop opens on their phone.
          </p>
        </div>
      </Sheet>
    </div>
  )
}
