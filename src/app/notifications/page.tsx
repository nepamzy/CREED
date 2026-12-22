import type { Metadata } from 'next'
import { MarkReadButton, PreferenceForm } from '@/components/domain/engagement-forms'
import { NotificationRow } from '@/components/domain/notification-row'
import { PageHeader } from '@/components/ui/card'
import { Pager } from '@/components/ui/pager'
import { EmptyState } from '@/components/ui/states'
import { lagosDateTime } from '@/lib/time'
import {
  PAGE_SIZE,
  getNotificationPreferences,
  listNotifications,
  pageParam,
} from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Notifications' }

export default async function Notifications({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>
}) {
  const page = pageParam((await searchParams).page)
  const [data, wants] = await Promise.all([listNotifications(page), getNotificationPreferences()])
  const items = data?.items ?? []
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Notifications"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Notifications' }]}
        actions={data && data.unread > 0 ? <MarkReadButton /> : undefined}
      />
      {items.length === 0 ? (
        <EmptyState title="Nothing yet" icon="bell">
          When something happens with one of your orders, you read it here.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {items.map((n) => (
            <li key={n.id}>
              <NotificationRow n={n} when={lagosDateTime(n.created_at)} />
            </li>
          ))}
        </ul>
      )}
      <Pager basePath="/notifications" page={page} hasMore={items.length === PAGE_SIZE} />
      <section aria-labelledby="wants-h" className="mt-10 rounded-[1.35rem] border border-line p-5">
        <h2 id="wants-h" className="mb-3 text-lg font-bold">
          What we may send you
        </h2>
        <PreferenceForm email={wants.email_enabled} offers={wants.offers_enabled} />
      </section>
    </div>
  )
}
