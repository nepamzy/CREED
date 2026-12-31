import { WhatsAppLogo } from '@/components/domain/whatsapp-logo'
import { ButtonLink } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

/** Paid order alerts on WhatsApp. No money is taken here yet: a shop that wants it tells Creed. */
export function WhatsAppAlertsCard({ open }: { open: boolean }) {
  return (
    <Card>
      <h3 className="flex items-center gap-2 text-lg font-bold">
        <WhatsAppLogo size={22} /> Order alerts on your WhatsApp
      </h3>
      <p className="mt-2">
        Get each new order straight to your WhatsApp for ₦20 an alert, topped up from ₦1,000.
      </p>
      {open ? (
        <ButtonLink href="/contact" variant="secondary" className="mt-3">
          Ask Creed to join
        </ButtonLink>
      ) : (
        <p className="mt-3 font-bold">Coming soon</p>
      )}
    </Card>
  )
}
