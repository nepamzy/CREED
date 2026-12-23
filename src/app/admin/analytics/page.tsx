import type { Metadata } from 'next'
import { BarChart } from '@/components/ui/bar-chart'
import { Card, PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { LinkTabs } from '@/components/ui/list-controls'
import { RankList } from '@/components/ui/rank-list'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { siteUrl } from '@/lib/site'
import { SIGN_UP_SOURCES } from '@/lib/staff-words'
import { lagosDay } from '@/lib/time'
import { adminAnalytics } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Visits' }

const PERIODS = [7, 30, 90]
const DEVICE: Record<string, string> = {
  android: 'Android phone',
  ios: 'iPhone or iPad',
  desktop: 'Computer',
  other: 'Something else',
}
const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n * 100) / of)}%` : '0%')
const count = (n: number) => n.toLocaleString('en-NG')

export default async function Visits({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>
}) {
  const asked = Number((await searchParams).days)
  const days = PERIODS.includes(asked) ? asked : 30
  const a = await adminAnalytics(days)
  if (!a) return <ErrorState>The visits could not be read.</ErrorState>
  return (
    <>
      <PageHeader
        title="Visits"
        subtitle="Who comes to Creed and how they find it. One visit is counted once, without cookies."
      />
      <LinkTabs
        label="Period"
        active={String(days)}
        tabs={PERIODS.map((d) => ({
          key: String(d),
          label: `${d} days`,
          href: `/admin/analytics?days=${d}`,
        }))}
      />
      <Figures
        items={[
          { label: 'Visits', value: count(a.visits) },
          {
            label: 'New accounts',
            value: count(a.new_users),
            // visits are counted without cookies, so on a small site there can be more accounts than visits
            note: a.new_users <= a.visits ? `${pct(a.new_users, a.visits)} of visits` : undefined,
          },
          {
            label: 'Put Creed on their phone',
            value: count(a.app_installs),
            note: `opened ${count(a.app_opens)} times`,
          },
          {
            label: 'Get messages on their phone',
            value: pct(a.users_with_alerts, a.users_total),
            note: `${count(a.users_with_alerts)} of ${count(a.users_total)} people`,
          },
        ]}
      />
      <Section id="visits" title="Visits day by day">
        <Card>
          <BarChart
            label={`Visits of the last ${days} days`}
            unit="count"
            data={a.by_day.map((d) => ({
              label: lagosDay(d.day),
              value: d.visits,
              note: `${d.signups} new ${d.signups === 1 ? 'account' : 'accounts'}`,
            }))}
          />
        </Card>
      </Section>
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        <Section id="from" title="Where they come from">
          <Card>
            <RankList
              empty="No visits counted yet."
              rows={a.visits_by_source.map((s) => ({
                name: SIGN_UP_SOURCES[s.source] ?? s.source,
                value: s.n,
                shown: count(s.n),
                note: pct(s.n, a.visits),
              }))}
            />
            <p className="mt-4 text-sm text-muted">
              Handing out flyers? Use the link{' '}
              <span className="font-semibold [overflow-wrap:anywhere]">{siteUrl()}/?src=flyer</span>{' '}
              on them, and you see here how many people came.
            </p>
          </Card>
        </Section>
        <Section id="device" title="What they use">
          <Card>
            <RankList
              empty="No visits counted yet."
              rows={a.visits_by_device.map((s) => {
                const got = a.installs_by_device.find((i) => i.device === s.device)?.n ?? 0
                return {
                  name: DEVICE[s.device] ?? s.device,
                  value: s.n,
                  shown: count(s.n),
                  note: got > 0 ? `${count(got)} put Creed on it` : undefined,
                }
              })}
            />
            <p className="mt-4 text-sm text-muted">
              Apple does not tell anyone when an iPhone user puts Creed on the phone, so those are
              not counted.
            </p>
          </Card>
        </Section>
      </div>
    </>
  )
}
