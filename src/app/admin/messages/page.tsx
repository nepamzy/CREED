import type { Metadata } from 'next'
import { MessageStatus } from '@/components/admin/support-forms'
import { PageHeader } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { LinkTabs } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { lagosDateTime } from '@/lib/time'
import { ADMIN_PAGE_SIZE, listContactMessages } from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Messages' }

const TABS = [
  ['new', 'New'],
  ['read', 'Read'],
  ['closed', 'Closed'],
  ['all', 'All'],
] as const

export default async function Messages({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; page?: string }>
}) {
  const sp = await searchParams
  const tab = TABS.find(([k]) => k === sp.show)?.[0] ?? 'new'
  const page = pageParam(sp.page)
  const found = await listContactMessages(tab === 'all' ? null : tab, page)
  if (!found) return <ErrorState>The messages could not be read.</ErrorState>
  const { rows, total } = found
  return (
    <>
      <PageHeader
        title="Messages"
        subtitle="From the “Contact us” page. Your answer goes out by email."
      />
      <LinkTabs
        label="Messages"
        active={tab}
        tabs={TABS.map(([k, l]) => ({ key: k, label: l, href: `/admin/messages?show=${k}` }))}
      />
      {rows.length === 0 ? (
        <EmptyState title={tab === 'new' ? 'No new messages' : 'Nothing here'} icon="mail" />
      ) : (
        <ul className="grid grid-cols-1 gap-4">
          {rows.map((m) => (
            <li
              key={m.id}
              className="space-y-3 rounded-[1.35rem] border border-line bg-card p-4 sm:p-5"
            >
              <div>
                <h2 className="text-lg font-bold [overflow-wrap:anywhere]">{m.subject}</h2>
                <p className="text-sm text-muted [overflow-wrap:anywhere]">
                  {m.name}, {m.email}, {lagosDateTime(m.created_at)}
                </p>
              </div>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.message}</p>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`mailto:${m.email}?subject=${encodeURIComponent(`Re: ${m.subject}`)}`}
                  className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-brand-700 px-4 font-bold text-white hover:bg-brand-800"
                >
                  <Icon name="mail" size={18} /> Answer
                </a>
                <MessageStatus id={m.id} status={m.status} />
              </div>
            </li>
          ))}
        </ul>
      )}
      <Pager
        basePath="/admin/messages"
        page={page}
        hasMore={page * ADMIN_PAGE_SIZE < total}
        params={{ show: tab === 'new' ? undefined : tab }}
      />
    </>
  )
}
