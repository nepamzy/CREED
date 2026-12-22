import type { Metadata } from 'next'
import { PhoneSettings } from '@/components/domain/phone-settings'
import { PageHeader } from '@/components/ui/card'
import { pushConfig } from '@/server/modules/engagement/push'

export const metadata: Metadata = { title: 'Alerts and the app' }

export default function PhonePage() {
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Alerts and the app' }]}
        title="Alerts and the app"
      />
      <PhoneSettings publicKey={pushConfig()?.publicKey ?? null} />
    </div>
  )
}
