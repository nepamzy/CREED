import type { ReactNode } from 'react'
import { AllowLocationButton } from '@/components/domain/allow-location-button'
import { LocationNotice } from '@/components/domain/location-notice'
import { VendorLocationBeacon } from '@/components/domain/vendor-location-beacon'
import { AppShell } from '@/components/shells/app-shell'
import { VENDOR_NAV } from '@/components/shells/nav-config'
import { Alert } from '@/components/ui/alert'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'
import { signedInEmail } from '@/server/modules/identity-and-access/session'
import { getMyVendor } from '@/server/modules/vendors-and-catalogue/vendor-queries'

export default async function Layout({ children }: { children: ReactNode }) {
  await enforceRoutePolicy('/vendor')
  const [email, vendor] = await Promise.all([signedInEmail(), getMyVendor()])
  return (
    <AppShell
      name={vendor?.name ?? 'My shop'}
      signedInAs={email}
      items={VENDOR_NAV}
      theme="vendor"
      moreHref="/vendor/menu"
    >
      {vendor?.status === 'suspended' && (
        <Alert tone="danger" title="Your shop is suspended" className="mb-5">
          Customers cannot see it or order from it, and you cannot change anything. Contact us.
        </Alert>
      )}
      {vendor?.status === 'pending' && (
        <Alert tone="warning" title="Your shop is waiting for approval" className="mb-5">
          Set it up now: photos, prices, opening hours and your bank account. Customers see it and
          can order as soon as we approve it.
        </Alert>
      )}
      {vendor?.status === 'approved' && (
        <>
          <VendorLocationBeacon />
          <AllowLocationButton className="mb-4" />
          <LocationNotice
            id="vendor"
            text="We use your shop’s location while you have open orders, so riders and customers can find you."
          />
        </>
      )}
      {children}
    </AppShell>
  )
}
