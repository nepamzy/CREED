import type { Metadata } from 'next'
import { TryAgain } from '@/components/admin/support-forms'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Icon } from '@/components/ui/icons'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { lagosDateTime } from '@/lib/time'
import { failedMessages, jobHealth } from '@/server/modules/engagement/queries'

export const metadata: Metadata = { title: 'Background work' }

const JOB: Record<string, { name: string; text: string }> = {
  'expire-orders': {
    name: 'Drop orders that nobody paid',
    text: 'The items go back on the shelf.',
  },
  'check-payments': {
    name: 'Ask Paystack about payments',
    text: 'Finds money that arrived when nobody was looking.',
  },
  'dispatch-notifications': {
    name: 'Send messages',
    text: 'Most go out at once. This sends what was left over.',
  },
  'settle-refunds': {
    name: 'Send money back',
    text: 'For orders that a shop did not answer or that were stopped.',
  },
  birthdays: {
    name: 'Say happy birthday',
    text: 'With a gift, if you switched that on.',
  },
  'cart-reminders': {
    name: 'Remind people of their cart',
    text: 'Only if you switched that on.',
  },
  guard: {
    name: 'Check the house',
    text: 'The guard looks every five minutes and checks everything at night.',
  },
  'purge-location': {
    name: 'Delete old routes of riders',
    text: 'Creed keeps them only for a short time.',
  },
}
const TROUBLE: Record<string, string> = {
  never_run: 'has never run',
  stale: 'has not run for more than a day',
  last_run_failed: 'did not work the last time',
  repeated_failures: 'has failed several times today',
  messages_failed: 'has messages that could not be sent',
  messages_waiting: 'has messages that wait for more than a day',
  write_errors: 'could not write some messages',
}
const HOW = {
  email: 'The email failed',
  phone: 'The phone could not be reached',
  both: 'Email and phone both failed',
}

export default async function Jobs() {
  const [h, lost] = await Promise.all([jobHealth(), failedMessages()])
  if (!h) return <ErrorState>This could not be read.</ErrorState>
  const m = h.messages
  const count = (n: number) => n.toLocaleString('en-NG')
  const never = h.jobs.every((j) => j.last_run_at === null)
  return (
    <>
      <PageHeader
        title="Background work"
        subtitle="What Creed does by itself. You only need this page when something is red."
      />
      {h.problems.length === 0 ? (
        <p className="mb-6 flex items-center gap-3 rounded-[1.35rem] bg-leaf-50 px-5 py-5 font-semibold text-leaf-700">
          <Icon name="check-circle" size={26} className="shrink-0" />
          Everything works.
        </p>
      ) : (
        <div className="mb-6 rounded-[1.35rem] border-2 border-warning-700/40 bg-card p-4 sm:p-5">
          <h2 className="text-lg font-bold">
            {never ? 'The daily work has not started yet' : 'Look at this'}
          </h2>
          {never ? (
            <p className="mt-1">
              It starts once a day on the hosting. If this stays, check that CRON_SECRET is set
              there.
            </p>
          ) : (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {h.problems.map((p, i) => (
                <li key={i}>
                  “{JOB[p.job]?.name ?? p.job}” {TROUBLE[p.kind] ?? p.kind.replaceAll('_', ' ')}.
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <Section id="work" title="Every day">
        <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
          {h.jobs.map((j) => (
            <li
              key={j.job}
              className="flex items-center justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
            >
              <span className="min-w-0">
                <span className="block font-bold">{JOB[j.job]?.name ?? j.job}</span>
                <span className="block text-sm text-muted">
                  {JOB[j.job]?.text}{' '}
                  {j.last_ok_at ? `Last done on ${lagosDateTime(j.last_ok_at)}.` : 'Not done yet.'}
                </span>
              </span>
              <Badge
                tone={j.last_run_ok === null ? 'neutral' : j.last_run_ok ? 'success' : 'danger'}
              >
                {j.last_run_ok === null ? 'Not yet' : j.last_run_ok ? 'Works' : 'Failed'}
              </Badge>
            </li>
          ))}
        </ul>
      </Section>
      <Section id="messages" title="Messages to people">
        <Figures
          items={[
            { label: 'Emails sent', value: count(m.emailed), note: 'in 30 days' },
            { label: 'Shown on a phone', value: count(m.pushed), note: 'in 30 days' },
            { label: 'Waiting', value: count(m.waiting) },
            { label: 'Could not be sent', value: count(m.failed), note: 'in 7 days' },
          ]}
        />
        {lost.length > 0 && (
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {lost.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-3 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="min-w-0">
                  <span className="block font-semibold">{d.title}</span>
                  <span className="block text-sm text-muted">
                    To {d.who ?? 'someone'}, {lagosDateTime(d.created_at)}. {HOW[d.how]}.
                  </span>
                </span>
                <TryAgain messageId={d.id} />
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  )
}
