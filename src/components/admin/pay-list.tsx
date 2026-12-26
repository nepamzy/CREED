import Link from '@/components/ui/link'
import type { ReactNode } from 'react'
import { Alert } from '@/components/ui/alert'
import { CopyButton } from '@/components/ui/copy-button'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import { lagosDate, lagosDateTime } from '@/lib/time'
import type { Paid } from '@/server/modules/admin/queries'
import { PaidForm } from './pay-forms'

export type PayRow = {
  id: string
  name: string
  href: string
  balance_kobo: number
  facts: string
  last_paid_at: string | null
  /** the account was changed: nothing is paid into it before this moment */
  readyAt: string | null
  /** what the guard or somebody of the team keeps back */
  held_kobo: number
  held_why: string | null
  bank: { name: string; number: string | null; last4: string | null; holder: string | null } | null
}

export const PayoutsStopped = () => (
  <Alert tone="warning" title="Payouts are stopped" className="mb-6">
    Somebody pulled the emergency brake.{' '}
    <Link href="/admin/security#brakes" className="font-bold underline">
      See why on the Guard page
    </Link>
    .
  </Alert>
)

/** Who has money waiting, with the account to send it to. */
export function PayList({
  rows,
  kind,
  stopped,
  extra,
}: {
  rows: PayRow[]
  kind: 'shop' | 'rider'
  stopped: boolean
  /** something more that can be done for one row */
  extra?: (r: PayRow) => ReactNode
}) {
  return (
    <ul className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {rows.map((r) => (
        <li key={r.id} className="flex flex-col rounded-[1.35rem] border border-line bg-card">
          <div className="flex items-start justify-between gap-4 px-4 pt-4 sm:px-5 sm:pt-5">
            <div className="min-w-0">
              <h3 className="text-lg font-bold [overflow-wrap:anywhere]">
                <Link href={r.href} className="hover:underline">
                  {r.name}
                </Link>
              </h3>
              <p className="text-sm text-muted">{r.facts}</p>
              {r.last_paid_at && (
                <p className="text-sm text-muted">Paid last on {lagosDate(r.last_paid_at)}</p>
              )}
            </div>
            <p className="display nums shrink-0 text-xl font-extrabold sm:text-2xl">
              {formatNaira(r.balance_kobo)}
            </p>
          </div>
          {r.bank ? (
            <div className="mx-4 mt-4 rounded-[1.1rem] bg-surface px-4 py-3 sm:mx-5">
              <p className="text-sm text-muted">
                {r.bank.name}
                {r.bank.holder ? `, ${r.bank.holder}` : ''}
              </p>
              {r.bank.number ? (
                <div className="mt-1 flex items-center justify-between gap-3">
                  <span className="nums text-xl font-bold tracking-wide">{r.bank.number}</span>
                  {!r.readyAt && <CopyButton text={r.bank.number} label="Copy number" />}
                </div>
              ) : (
                <p className="mt-1 font-semibold text-danger-700">
                  This number (ending in {r.bank.last4 ?? '????'}) cannot be read any more. Ask them
                  to enter it again.
                </p>
              )}
            </div>
          ) : (
            <p className="mx-4 mt-4 flex items-start gap-2.5 rounded-[1.1rem] bg-warning-50 px-4 py-3 text-warning-700 sm:mx-5">
              <Icon name="alert" size={20} className="mt-0.5 shrink-0" />
              No bank account yet. Ask them to add one on their{' '}
              {kind === 'shop' ? 'Earnings' : 'My pay'} page.
            </p>
          )}
          {r.readyAt && (
            <Brake>
              <strong className="block">Do not pay before {lagosDateTime(r.readyAt)}</strong>
              This account was changed a short while ago. Call them first, on the number you know,
              and ask if it was them.
            </Brake>
          )}
          {r.held_kobo > 0 && (
            <Brake>
              <strong className="block">
                {r.held_kobo >= r.balance_kobo ? 'All of it' : formatNaira(r.held_kobo)} is held
                back
              </strong>
              {r.held_why ? `${r.held_why}. ` : ''}
              <Link href="/admin/security#money" className="font-bold underline">
                Guard page
              </Link>
            </Brake>
          )}
          {!stopped && !r.readyAt && r.held_kobo < r.balance_kobo ? (
            <details className="group mt-4 border-t border-line">
              <summary className="flex min-h-13 cursor-pointer list-none items-center justify-between px-4 font-bold text-brand-700 hover:bg-surface sm:px-5 [&::-webkit-details-marker]:hidden">
                I have sent it
                <Icon
                  name="chevron-down"
                  size={20}
                  className="transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="px-4 pb-5 pt-1 sm:px-5">
                <PaidForm kind={kind} id={r.id} balanceKobo={r.balance_kobo - r.held_kobo} />
              </div>
            </details>
          ) : (
            <div className="mt-4" />
          )}
          {extra?.(r)}
        </li>
      ))}
    </ul>
  )
}

const Brake = ({ children }: { children: ReactNode }) => (
  <p className="mx-4 mt-4 rounded-[1.1rem] bg-warning-50 px-4 py-3 text-warning-700 sm:mx-5">
    {children}
  </p>
)

/** The payments written down last. */
export function PaidBefore({ rows }: { rows: Paid[] }) {
  if (rows.length === 0)
    return (
      <p className="rounded-[1.35rem] bg-surface px-4 py-8 text-center text-muted">
        No payment has been written down yet.
      </p>
    )
  return (
    <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {rows.map((p) => (
        <li
          key={p.id}
          className="flex items-baseline justify-between gap-4 border-line px-4 py-3 not-first:border-t sm:px-5"
        >
          <span className="min-w-0">
            <span className="block font-semibold [overflow-wrap:anywhere]">{p.name}</span>
            <span className="block text-sm text-muted [overflow-wrap:anywhere]">
              {lagosDate(p.at)}
              {p.by_name ? `, by ${p.by_name}` : ''}
              {p.note ? `. ${p.note}` : ''}
            </span>
          </span>
          <span className="nums shrink-0 font-bold">{formatNaira(p.amount_kobo)}</span>
        </li>
      ))}
    </ul>
  )
}
