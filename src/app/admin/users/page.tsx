import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs, SearchBar } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { ROLE_WORDS } from '@/lib/staff-words'
import { lagosDate, lagosDateTime } from '@/lib/time'
import { ADMIN_PAGE_SIZE, listUsers } from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Users' }

const TABS = [
  ['all', 'Everyone'],
  ['customer', 'Customers'],
  ['vendor_owner', 'Shop owners'],
  ['rider', 'Riders'],
  ['support_agent', 'Support'],
  ['finance_admin', 'Money'],
  ['platform_admin', 'Administrators'],
] as const

export default async function Users({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; role?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = (sp.q ?? '').trim().slice(0, 80)
  const tab = TABS.find(([k]) => k === sp.role)?.[0] ?? 'all'
  const page = pageParam(sp.page)
  const found = await listUsers(q, tab === 'all' ? null : tab, page)
  if (!found) return <ErrorState>The accounts could not be read.</ErrorState>
  const { total, rows } = found
  const keep = q ? `&q=${encodeURIComponent(q)}` : ''
  return (
    <>
      <PageHeader
        title="Users"
        subtitle={`${total.toLocaleString('en-NG')} ${total === 1 ? 'account' : 'accounts'}`}
      />
      <LinkTabs
        label="Kind of account"
        active={tab}
        tabs={TABS.map(([k, l]) => ({
          key: k,
          label: l,
          href:
            k === 'all'
              ? `/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`
              : `/admin/users?role=${k}${keep}`,
        }))}
      />
      <SearchBar
        action="/admin/users"
        q={q}
        label="Find a person"
        placeholder="Name or email"
        hidden={{ role: tab === 'all' ? undefined : tab }}
      />
      <DataTable
        caption="Users"
        rows={rows}
        rowKey={(u) => u.id}
        empty={
          <EmptyState title="Nobody found" icon="users">
            Try a shorter word.
          </EmptyState>
        }
        columns={[
          {
            header: 'Person',
            cell: (u) => (
              <>
                <Link
                  href={`/admin/users/${u.id}`}
                  className="font-bold text-brand-700 hover:underline"
                >
                  {u.display_name || u.email}
                </Link>
                {u.display_name && <span className="block text-sm text-muted">{u.email}</span>}
              </>
            ),
          },
          {
            header: 'Is',
            cell: (u) => (
              <span className="inline-flex flex-wrap gap-1.5 max-md:justify-end">
                {u.suspended && <Badge tone="danger">Closed</Badge>}
                {(u.roles.length > 1 ? u.roles.filter((r) => r !== 'customer') : u.roles).map(
                  (r) => (
                    <Badge
                      key={r}
                      tone={
                        ['platform_admin', 'finance_admin', 'support_agent'].includes(r)
                          ? 'brand'
                          : 'neutral'
                      }
                    >
                      {ROLE_WORDS[r] ?? r}
                    </Badge>
                  ),
                )}
              </span>
            ),
          },
          { header: 'Joined', cell: (u) => lagosDate(u.created_at) },
          {
            header: 'Signed in last',
            cell: (u) =>
              u.last_sign_in_at ? (
                lagosDateTime(u.last_sign_in_at)
              ) : (
                <span className="text-muted">Not yet</span>
              ),
          },
        ]}
      />
      <Pager
        basePath="/admin/users"
        page={page}
        hasMore={page * ADMIN_PAGE_SIZE < total}
        params={{ q: q || undefined, role: tab === 'all' ? undefined : tab }}
      />
    </>
  )
}
