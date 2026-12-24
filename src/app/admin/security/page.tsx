import type { Metadata } from 'next'
import {
  BlockedPlaces,
  Brakes,
  GuardState,
  HeldMoney,
  Incidents,
  LockedAccounts,
  NightCheck,
  Settled,
} from '@/components/admin/guard-desk'
import { PageHeader } from '@/components/ui/card'
import { Figures } from '@/components/ui/figures'
import { Section } from '@/components/ui/section'
import { ErrorState } from '@/components/ui/states'
import { guardOverview } from '@/server/modules/guard/queries'

export const metadata: Metadata = { title: 'Guard' }

export default async function GuardPage() {
  const g = await guardOverview()
  if (!g) return <ErrorState>What the guard saw could not be read.</ErrorState>
  const urgent = g.open.filter((i) => i.level !== 'note')
  const notes = g.open.filter((i) => i.level === 'note')
  const n = (v: number) => v.toLocaleString('en-NG')
  return (
    <>
      <PageHeader
        title="Guard"
        subtitle="Watches Creed day and night for hackers and scammers, and stops what it can by itself."
      />
      <GuardState g={g} />
      {urgent.length > 0 && (
        <Section id="now" title="Needs you">
          <Incidents rows={urgent} />
        </Section>
      )}
      {g.holds.length > 0 && (
        <Section
          id="money"
          title="Money held back"
          description="It stays on their balance, but nobody can pay it out."
        >
          <HeldMoney rows={g.holds} />
        </Section>
      )}
      {g.locks.length > 0 && (
        <Section id="locked" title="Locked accounts">
          <LockedAccounts rows={g.locks} />
        </Section>
      )}
      {g.blocks.length > 0 && (
        <Section
          id="blocked"
          title="Blocked internet addresses"
          description="They ended up here by themselves and get out by themselves."
        >
          <BlockedPlaces rows={g.blocks} />
        </Section>
      )}
      {notes.length > 0 && (
        <Section id="notes" title="Good to know">
          <Incidents rows={notes} />
        </Section>
      )}
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-2">
        <div>
          <Section
            id="brakes"
            title="Emergency brakes"
            description="If you think that somebody got in, stop the money first and look afterwards."
          >
            <Brakes modes={g.modes} />
          </Section>
          <Section id="week" title="The last seven days">
            <Figures
              items={[
                { label: 'Signed in', value: n(g.week.signed_in) },
                { label: 'Wrong passwords', value: n(g.week.wrong_passwords) },
                { label: 'Wrong codes', value: n(g.week.wrong_codes) },
                { label: 'Addresses blocked', value: n(g.week.blocks) },
                { label: 'Accounts locked by the guard', value: n(g.week.locks) },
                { label: 'False payment messages', value: n(g.week.forged_payments) },
              ]}
              className="mb-0! lg:[&>div]:basis-[calc(50%-1px)]"
            />
          </Section>
        </div>
        <Section
          id="check"
          title="Checked at night"
          description="Twelve questions about the house itself. Green means the answer was right."
        >
          <NightCheck rows={g.checks} />
        </Section>
      </div>
      {g.handled.length > 0 && (
        <Section id="settled" title="Settled">
          <Settled rows={g.handled} />
        </Section>
      )}
    </>
  )
}
