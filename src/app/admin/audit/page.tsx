import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { PageHeader } from '@/components/ui/card'
import { DataTable } from '@/components/ui/data-table'
import { LinkTabs } from '@/components/ui/list-controls'
import { Pager } from '@/components/ui/pager'
import { EmptyState, ErrorState } from '@/components/ui/states'
import { formatNaira } from '@/lib/money'
import { ROLE_WORDS, actionWords } from '@/lib/staff-words'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { lagosDateTime } from '@/lib/time'
import type { AuditRow } from '@/server/modules/admin/queries'
import { pageParam } from '@/server/modules/engagement/queries'
import { SETTING_INFO } from '@/server/modules/engagement/settings-catalog'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { customerNamesFor } from '@/server/modules/orders-and-state-machine/queries'

export const metadata: Metadata = { title: 'Record of changes' }

const PAGE = 30
const TABS: { key: string; label: string; like: string[] }[] = [
  { key: 'all', label: 'Everything', like: [] },
  {
    key: 'money',
    label: 'Money',
    like: [
      '%.paid',
      'payment%',
      'refund%',
      'reconciliation%',
      'credit%',
      '%bank%',
      '%pay_adjusted%',
      'boost%',
      '%commission%',
    ],
  },
  {
    key: 'orders',
    label: 'Orders',
    like: ['order%', 'case%', 'return%', 'delivery.%', 'delivery_proof%', 'pickup%', 'assignment%'],
  },
  {
    key: 'people',
    label: 'Shops and people',
    like: ['vendor%', 'rider%', 'role%', 'admin.user%', 'account%', 'data_request%', 'review%'],
  },
  {
    key: 'settings',
    label: 'Settings',
    like: ['%setting%', 'area%', 'delivery_point%', 'category%', 'promo%'],
  },
]
const PLACE: Record<string, (id: string) => string> = {
  order: (id) => `/admin/orders/${id}`,
  vendor: (id) => `/admin/vendors/${id}`,
  rider: (id) => `/admin/riders/${id}`,
  user: (id) => `/admin/users/${id}`,
  profile: (id) => `/admin/users/${id}`,
  support_case: (id) => `/admin/cases/${id}`,
  case: (id) => `/admin/cases/${id}`,
}
const isUuid = (v: string | null) => !!v && /^[0-9a-f-]{36}$/i.test(v)

/** The words that were given with a change, and the money, if there was any. */
function more(d: Record<string, unknown> | null): string {
  if (!d) return ''
  const amount = Number(d.amount_kobo)
  return [
    Number.isFinite(amount) && amount !== 0 && formatNaira(Math.abs(amount)),
    typeof d.setting === 'string' &&
      (SETTING_INFO[d.setting]?.title ?? d.setting.replaceAll('_', ' ')),
    typeof d.role === 'string' && (ROLE_WORDS[d.role] ?? d.role.replaceAll('_', ' ')),
    typeof d.reason === 'string' && d.reason,
    typeof d.note === 'string' && d.note,
  ]
    .filter(Boolean)
    .join('. ')
    .slice(0, 220)
}

/** Read as the signed-in person: the database lets only administrators and support see it. */
export default async function Audit({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; page?: string }>
}) {
  const sp = await searchParams
  const tab = TABS.find((t) => t.key === sp.show) ?? TABS[0]!
  const page = pageParam(sp.page)
  const sb = await createSupabaseServerClient()
  let query = sb
    .from('audit_events')
    .select('id, occurred_at, actor_id, action, entity_type, entity_id, details')
    .order('id', { ascending: false })
  if (tab.like.length) query = query.or(tab.like.map((l) => `action.ilike.${l}`).join(','))
  const [{ data, error }, me] = await Promise.all([
    query.range((page - 1) * PAGE, page * PAGE),
    loadPrincipal(),
  ])
  const admin = me.roles.includes('platform_admin')
  if (error) return <ErrorState>The record could not be read.</ErrorState>
  const all = (data ?? []) as AuditRow[]
  const rows = all.slice(0, PAGE)
  const names = await customerNamesFor(rows.flatMap((r) => (r.actor_id ? [r.actor_id] : [])))
  return (
    <>
      <PageHeader
        title="Record of changes"
        subtitle="Who did what, and when. Nobody can change or delete it."
      />
      <LinkTabs
        label="Kind of change"
        active={tab.key}
        tabs={TABS.map((t) => ({
          key: t.key,
          label: t.label,
          href: `/admin/audit${t.key === 'all' ? '' : `?show=${t.key}`}`,
        }))}
      />
      <DataTable
        caption="Record of changes"
        rows={rows}
        rowKey={(e) => String(e.id)}
        empty={<EmptyState title="Nothing here yet" icon="clipboard" />}
        columns={[
          {
            header: 'What',
            cell: (e) => <span className="font-semibold">{actionWords(e.action)}</span>,
          },
          { header: 'When', cell: (e) => lagosDateTime(e.occurred_at) },
          {
            header: 'Who',
            cell: (e) =>
              e.actor_id ? (
                admin ? (
                  <Link href={`/admin/users/${e.actor_id}`} className="hover:underline">
                    {names.get(e.actor_id) ?? 'Someone'}
                  </Link>
                ) : (
                  (names.get(e.actor_id) ?? 'Someone')
                )
              ) : (
                <span className="text-muted">Creed itself</span>
              ),
          },
          { header: 'Details', cell: (e) => more(e.details) },
          {
            header: '',
            cell: (e) => {
              const to = e.entity_type && PLACE[e.entity_type]
              const mayOpen = admin || !['user', 'profile'].includes(e.entity_type ?? '')
              return to && mayOpen && isUuid(e.entity_id) ? (
                <Link
                  href={to(e.entity_id!)}
                  className="font-bold text-brand-700 underline underline-offset-4"
                >
                  Open
                </Link>
              ) : null
            },
          },
        ]}
      />
      <Pager
        basePath="/admin/audit"
        page={page}
        hasMore={all.length > PAGE}
        params={{ show: tab.key === 'all' ? undefined : tab.key }}
      />
    </>
  )
}
