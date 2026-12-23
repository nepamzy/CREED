import type { Metadata } from 'next'
import { RiderApplicationCard, ShopApplicationCard } from '@/components/admin/application-cards'
import { ButtonLink } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/card'
import { LinkTabs } from '@/components/ui/list-controls'
import { Section } from '@/components/ui/section'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { listApplications } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Applications' }

const TABS = [
  ['pending', 'Waiting'],
  ['approved', 'Approved'],
  ['rejected', 'Declined'],
] as const

export default async function Applications({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>
}) {
  const { show } = await searchParams
  const tab = TABS.find(([k]) => k === show)?.[0] ?? 'pending'
  const found = await listApplications(tab)
  if (!found) return <ErrorState>The applications could not be read.</ErrorState>
  const { shops, riders } = found
  return (
    <>
      <PageHeader
        title="Applications"
        subtitle="Nobody sells or delivers on Creed before you say yes."
      />
      <LinkTabs
        label="Applications"
        active={tab}
        tabs={TABS.map(([k, l]) => ({
          key: k,
          label: l,
          href: k === 'pending' ? '/admin/applications' : `/admin/applications?show=${k}`,
        }))}
      />
      <Section id="shops" title="Shops">
        {shops.length === 0 ? (
          <EmptyState
            title={tab === 'pending' ? 'No shop is waiting' : 'Nothing here'}
            icon="store"
            action={
              tab === 'pending' ? (
                <ButtonLink href="/admin/invites" variant="secondary">
                  Invite a shop
                </ButtonLink>
              ) : undefined
            }
          >
            {tab === 'pending' ? 'New shops show here as soon as they ask.' : undefined}
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {shops.map((a) => (
              <li key={a.id}>
                <ShopApplicationCard a={a} />
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="riders" title="Riders">
        {riders.length === 0 ? (
          <EmptyState
            title={tab === 'pending' ? 'No rider is waiting' : 'Nothing here'}
            icon="bike"
          >
            {tab === 'pending' ? 'Share the “Ride” page to find more riders.' : undefined}
          </EmptyState>
        ) : (
          <ul className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            {riders.map((a) => (
              <li key={a.id}>
                <RiderApplicationCard a={a} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
