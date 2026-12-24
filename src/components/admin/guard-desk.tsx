import Link from '@/components/ui/link'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { ButtonLink } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Input } from '@/components/ui/fields'
import { Icon, type IconName } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { lagosDateTime, since } from '@/lib/time'
import {
  freeMoneyAction,
  holdMoneyAction,
  liftBlockAction,
  lookNowAction,
  pullBrakeAction,
  releaseBrakeAction,
  rulesWereOursAction,
  settleAlikeAction,
  settleIncidentAction,
} from '@/server/modules/guard/actions'
import type {
  GuardOverview,
  Hold,
  Incident,
  Level,
  Mode,
  Stop,
} from '@/server/modules/guard/queries'

const LOOK: Record<Level, { icon: IconName; mark: string; word: string }> = {
  danger: { icon: 'alert', mark: 'bg-danger-50 text-danger-700', word: 'Act now' },
  warning: { icon: 'alert', mark: 'bg-warning-50 text-warning-700', word: 'Look at this' },
  note: { icon: 'info', mark: 'bg-brand-50 text-brand-700', word: 'Good to know' },
}

/** How the house is right now, in one sentence. */
export function GuardState({ g }: { g: GuardOverview }) {
  const danger = g.open.some((i) => i.level === 'danger')
  const calm = g.open_count === 0 && !g.asleep && g.modes.length === 0
  const alarm = g.modes.some((m) => m.what === 'alarm')
  return (
    <section
      aria-labelledby="state-h"
      className={cn(
        'mb-8 flex flex-wrap items-center gap-x-6 gap-y-5 rounded-[1.75rem] px-5 py-6 sm:px-8 sm:py-8',
        calm ? 'bg-cuke-400' : danger || g.asleep ? 'bg-danger-50' : 'bg-warning-50',
      )}
    >
      <span
        className={cn(
          'grid size-16 shrink-0 place-items-center rounded-full bg-card',
          calm ? 'text-leaf-700' : danger || g.asleep ? 'text-danger-700' : 'text-warning-700',
        )}
      >
        <Icon name="shield" size={34} />
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <h2 id="state-h" className="text-2xl font-bold sm:text-3xl">
          {g.asleep
            ? 'The guard is asleep'
            : alarm
              ? 'Somebody is trying many doors'
              : g.open_count > 0
                ? `${g.open_count} ${g.open_count === 1 ? 'thing needs' : 'things need'} you`
                : g.modes.length > 0
                  ? 'Something is stopped'
                  : 'All quiet'}
        </h2>
        <p className="mt-1 max-w-prose">
          {g.asleep
            ? 'It has not looked for more than half an hour. The timers of the database do not run. Press “Look now”, and tell whoever looks after Creed’s hosting.'
            : `It looked ${g.watched_at ? sinceWords(g.watched_at) : 'just now'}. It looks every five minutes, checks the whole house at night, and tells you by email when something is wrong.`}
        </p>
      </div>
      <ActionButton action={lookNowAction} label="Look now" pendingLabel="Looking…" />
    </section>
  )
}
const sinceWords = (at: string) => {
  const s = since(at)
  return s === 'just now' ? s : `${s} ago`
}

/** What is open. Three or more of the same kind share one card, so that the one that matters is not lost between them. Dangers never do. */
export function Incidents({ rows }: { rows: Incident[] }) {
  const kinds = new Map<string, Incident[]>()
  for (const i of rows) {
    const kind = i.level === 'danger' || i.alike < 3 ? String(i.id) : `${i.kind} ${i.level}`
    kinds.set(kind, [...(kinds.get(kind) ?? []), i])
  }
  return (
    <ul className="space-y-4">
      {[...kinds].map(([kind, [i, ...others]]) => {
        if (!i) return null
        const look = LOOK[i.level]
        return (
          <li key={kind} className="rounded-[1.35rem] border border-line bg-card p-4 sm:p-5">
            <div className="flex items-start gap-4">
              <span
                className={cn('grid size-11 shrink-0 place-items-center rounded-full', look.mark)}
              >
                <Icon name={look.icon} size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-muted">
                  <span className="font-semibold text-ink">{look.word}</span>,{' '}
                  {i.times > 1 ? `${i.times} times, last ` : ''}
                  {lagosDateTime(i.last_at)}
                </p>
                <h3 className="text-lg font-bold">{i.title}</h3>
                <p className="mt-1 max-w-prose [overflow-wrap:anywhere]">{i.story}</p>
                {i.did && (
                  <p className="mt-2 max-w-prose text-muted">
                    <span className="font-semibold">What Creed did: </span>
                    {i.did}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap items-start gap-2">
                  {i.kind === 'rules_changed' && (
                    <ConfirmAction
                      action={rulesWereOursAction}
                      label="This was our update"
                      title="Was this our own update?"
                      description="Say yes only if you or your developer changed Creed a moment ago. The guard then takes the new rules as the right ones."
                      confirmLabel="Yes, it was us"
                      variant="primary"
                    />
                  )}
                  {i.link && i.link !== '/admin/security' && (
                    <ButtonLink href={i.link} size="sm">
                      Open it
                    </ButtonLink>
                  )}
                  <details className="group">
                    <summary className="touch-target inline-flex cursor-pointer list-none items-center rounded-[var(--radius-control)] px-4 py-2 text-[0.95rem] font-bold inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface [&::-webkit-details-marker]:hidden">
                      It is settled
                    </summary>
                    <ActionForm
                      action={settleIncidentAction}
                      submitLabel="Settle it"
                      size="sm"
                      announce
                      className="mt-3 w-[min(26rem,calc(100vw-7.5rem))]"
                    >
                      <input type="hidden" name="id" value={i.id} />
                      <Input
                        label="What you did, if you like"
                        name="note"
                        maxLength={300}
                        placeholder="Called the shop, it was them"
                      />
                    </ActionForm>
                  </details>
                </div>
                {others.length > 0 && <Alike first={i} others={others} />}
              </div>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** The rest of a kind, folded away under the newest one. */
const Alike = ({ first, others }: { first: Incident; others: Incident[] }) => (
  <details className="mt-4 border-t border-line pt-2">
    <summary className="touch-target flex cursor-pointer items-center font-bold text-brand-700">
      {first.alike - 1} more like this
    </summary>
    <ul className="mb-4 max-w-prose divide-y divide-line">
      {others.map((o) => (
        <li key={o.id} className="py-2.5 [overflow-wrap:anywhere]">
          <span className="block text-sm text-muted">{lagosDateTime(o.last_at)}</span>
          {o.story}{' '}
          {o.link && o.link !== '/admin/security' && (
            <Link href={o.link} className="font-bold text-brand-700 hover:underline">
              Open it
            </Link>
          )}
        </li>
      ))}
      {first.alike > others.length + 1 && (
        <li className="py-2.5 text-muted">And {first.alike - others.length - 1} older ones.</li>
      )}
    </ul>
    <ConfirmAction
      action={settleAlikeAction}
      fields={{ kind: first.kind, level: first.level, seen: first.last_at }}
      label={`Settle all ${first.alike}`}
      title={`Settle all ${first.alike}?`}
      description="Do this when you have read them and know what happened. What comes in later is shown again."
      confirmLabel="Settle them"
      reasonLabel="What was it? Your team reads this."
      reasonName="note"
    />
  </details>
)

const BRAKES: { what: Stop; name: string; on: string; off: string; ask: string }[] = [
  {
    what: 'accounts',
    name: 'New accounts',
    on: 'Anybody can open one',
    off: 'Nobody can open one',
    ask: 'Nobody can open a new account until you start it again. Everybody who has one goes on as before.',
  },
  {
    what: 'payouts',
    name: 'Paying shops and riders',
    on: 'Payments can be written down',
    off: 'Nothing is paid out',
    ask: 'Nobody of the team can pay a shop or a rider until you start it again. What they are owed stays as it is.',
  },
  {
    what: 'refunds',
    name: 'Sending money back',
    on: 'Your team can send money back',
    off: 'Your team cannot send money back',
    ask: 'Nobody of the team can send money back until you start it again. Orders that a shop declines are still paid back by themselves.',
  },
]

/** The emergency brakes. Pulling one is quick; letting it go asks for a fresh code. */
export function Brakes({ modes }: { modes: Mode[] }) {
  const alarm = modes.find((m) => m.what === 'alarm')
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {alarm && (
        <Brake
          name="Alarm"
          text={`Everybody types a code from their email when they sign in${alarm.until ? `, until ${lagosDateTime(alarm.until)}` : ''}. ${alarm.reason}`}
          stopped
        >
          <ConfirmAction
            action={releaseBrakeAction}
            fields={{ what: 'alarm' }}
            label="End the alarm"
            title="End the alarm?"
            description="People sign in with their password again, without a code."
            confirmLabel="End it"
          />
        </Brake>
      )}
      {BRAKES.map((b) => {
        const m = modes.find((x) => x.what === b.what)
        return (
          <Brake
            key={b.what}
            name={b.name}
            text={
              m
                ? `${b.off} since ${lagosDateTime(m.since)}. ${m.by ? `${m.by}: ` : ''}${m.reason}`
                : b.on
            }
            stopped={Boolean(m)}
          >
            {m ? (
              <ConfirmAction
                action={releaseBrakeAction}
                fields={{ what: b.what }}
                label="Start again"
                title={`Start this again: ${b.name.toLowerCase()}?`}
                description={`${b.on} again at once.`}
                confirmLabel="Start again"
                variant="primary"
              />
            ) : (
              <ConfirmAction
                action={pullBrakeAction}
                fields={{ what: b.what }}
                label="Stop"
                title={`Stop this: ${b.name.toLowerCase()}?`}
                description={b.ask}
                confirmLabel="Stop"
                reasonLabel="Why? The team reads this."
                danger
                variant="secondary"
              />
            )}
          </Brake>
        )
      })}
    </ul>
  )
}
const Brake = ({
  name,
  text,
  stopped,
  children,
}: {
  name: string
  text: string
  stopped: boolean
  children: React.ReactNode
}) => (
  <li
    className={cn(
      'flex flex-wrap items-center gap-x-4 gap-y-3 border-line px-4 py-3.5 not-first:border-t sm:px-5',
      stopped && 'bg-warning-50',
    )}
  >
    <span className="min-w-0 flex-1 basis-56">
      <span className="block font-bold">{name}</span>
      <span className={cn('block [overflow-wrap:anywhere]', !stopped && 'text-muted')}>{text}</span>
    </span>
    {children}
  </li>
)

const Row = ({
  title,
  text,
  children,
}: {
  title: React.ReactNode
  text: string
  children?: React.ReactNode
}) => (
  <li className="flex flex-wrap items-center gap-x-4 gap-y-3 border-line px-4 py-3.5 not-first:border-t sm:px-5">
    <span className="min-w-0 flex-1 basis-56">
      <span className="block font-bold [overflow-wrap:anywhere]">{title}</span>
      <span className="block text-muted [overflow-wrap:anywhere]">{text}</span>
    </span>
    {children}
  </li>
)

export function HeldMoney({ rows }: { rows: Hold[] }) {
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((h) => (
        <Row
          key={h.id}
          title={
            <>
              <Link
                href={`/admin/${h.whose === 'shop' ? 'vendors' : 'riders'}/${h.who_id}`}
                className="text-brand-700 hover:underline"
              >
                {h.name ?? 'Unknown'}
              </Link>
              , {h.amount_kobo === null ? 'everything' : formatNaira(h.amount_kobo)}
            </>
          }
          text={`${h.reason}. Since ${lagosDateTime(h.since)}.`}
        >
          {h.order_id && (
            <Link
              href={`/admin/orders/${h.order_id}`}
              className="touch-target inline-flex items-center font-bold text-brand-700 hover:underline"
            >
              See the order
            </Link>
          )}
          <ConfirmAction
            action={freeMoneyAction}
            fields={{ id: h.id }}
            label="Set it free"
            title="Set this money free?"
            description="It can be paid out again at once. Do this when you know that the order was honest."
            confirmLabel="Set it free"
          />
        </Row>
      ))}
    </ul>
  )
}

export function LockedAccounts({ rows }: { rows: GuardOverview['locks'] }) {
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((l) => (
        <Row
          key={l.user_id}
          title={l.name ?? 'No name'}
          text={`${l.reason}. ${l.by_guard ? 'Locked by the guard' : 'Closed by the team'}, ${l.until ? `until ${lagosDateTime(l.until)}` : `since ${lagosDateTime(l.at)}`}.`}
        >
          <Link
            href={`/admin/users/${l.user_id}`}
            className="touch-target inline-flex items-center font-bold text-brand-700 hover:underline"
          >
            Open the account
          </Link>
        </Row>
      ))}
    </ul>
  )
}

export function BlockedPlaces({ rows }: { rows: GuardOverview['blocks'] }) {
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((b) => (
        <Row
          key={b.id}
          title={b.reason}
          text={`From ${lagosDateTime(b.since)} until ${lagosDateTime(b.until)}`}
        >
          <ConfirmAction
            action={liftBlockAction}
            fields={{ id: b.id }}
            label="Lift it"
            title="Lift this block?"
            description="Whoever is behind this internet address can try again. Many phones can share one address, so a block sometimes hits honest people too."
            confirmLabel="Lift it"
          />
        </Row>
      ))}
    </ul>
  )
}

export function NightCheck({ rows }: { rows: GuardOverview['checks'] }) {
  if (rows.length === 0)
    return (
      <p className="rounded-[1.35rem] border border-line bg-card px-4 py-4 text-muted sm:px-5">
        The first check comes tonight at 3:40. “Look now” at the top does it at once.
      </p>
    )
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((c) => (
        <li
          key={c.name}
          className="flex items-start gap-3 border-line px-4 py-3 not-first:border-t sm:px-5"
        >
          <Icon
            name={c.ok ? 'check-circle' : 'alert'}
            size={22}
            className={cn('mt-0.5 shrink-0', c.ok ? 'text-leaf-600' : 'text-danger-700')}
          />
          <span className="min-w-0 flex-1">
            <span className="sr-only">{c.ok ? 'Good: ' : 'Not good: '}</span>
            {c.said}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function Settled({ rows }: { rows: GuardOverview['handled'] }) {
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((i) => (
        <Row
          key={i.id}
          title={i.title}
          text={`${i.story}${i.note ? ` “${i.note}”` : ''} ${i.by ?? 'The guard'}, ${lagosDateTime(i.handled_at)}.`}
        />
      ))}
    </ul>
  )
}

/** On the page of a shop or a rider: keep their money until something is cleared up. */
export const HoldMoney = ({ vendorId, riderId }: { vendorId?: string; riderId?: string }) => (
  <ConfirmAction
    action={holdMoneyAction}
    fields={vendorId ? { vendorId } : { riderId: riderId! }}
    label="Hold back their money"
    title="Hold back their money?"
    description="Nothing can be paid to them until somebody sets it free on the Guard page. They go on working and earning."
    confirmLabel="Hold it back"
    reasonLabel="Why? Only the team sees this."
    danger
    variant="secondary"
  />
)
