import type { ReactNode } from 'react'
import { WhatsAppLink } from '@/components/domain/whatsapp'
import { ButtonLink } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'
import { HelpTabs } from './help-tabs'
import { Wrap } from './store-shell'

const HELP: [href: string, label: string][] = [
  ['/faq', 'Questions'],
  ['/delivery', 'Delivery'],
  ['/payments', 'Payments'],
  ['/reports', 'Returns and problems'],
  ['/contact', 'Contact us'],
]
const H2 = 'scroll-mt-28 text-xl font-bold leading-tight sm:text-[1.65rem]'

/**
 * The top of a help page: a cucumber-green band torn at the bottom, the other help pages as tabs, and, where there is something to
 * work out, a bill that hangs over the edge.
 */
export function HelpHero({
  here,
  title,
  lead,
  bill,
  children,
}: {
  /** The address of this page, when it is one of the help pages. */
  here?: string
  title: string
  lead: ReactNode
  bill?: ReactNode
  /** Buttons. */
  children?: ReactNode
}) {
  return (
    <section aria-labelledby="help-h" className="relative">
      <div
        aria-hidden="true"
        className={cn('zig-bottom absolute inset-0 bg-cuke-400', bill ? 'max-md:bottom-28' : null)}
      />
      <div className={cn('relative mx-auto max-w-6xl px-4 pt-4', bill ? 'md:pb-16' : 'pb-14')}>
        {here && <HelpTabs here={here} pages={HELP} />}
        <div
          className={cn(
            !here && 'pt-6 md:pt-10',
            bill ? 'grid grid-cols-1 items-center gap-9 md:grid-cols-[1.2fr_1fr] lg:gap-16' : null,
          )}
        >
          <div>
            <h1
              id="help-h"
              className="max-w-[17ch] text-[2rem] font-extrabold leading-[1.08] sm:text-5xl"
            >
              {title}
            </h1>
            <div className="mt-4 max-w-[46ch] space-y-3 text-[1.05rem] leading-relaxed lg:text-xl">
              {lead}
            </div>
            {children && <div className="mt-6 flex flex-wrap gap-3">{children}</div>}
          </div>
          {bill && <div className="w-full max-w-[25rem] justify-self-center">{bill}</div>}
        </div>
      </div>
    </section>
  )
}

export function HelpBody({ children }: { children: ReactNode }) {
  return <Wrap className="space-y-14 pt-11 lg:space-y-18 lg:pt-14">{children}</Wrap>
}

/** What happens, one thing after the other. The dashed line is the road. */
export function HelpSteps({
  id,
  title,
  steps,
}: {
  id: string
  title: string
  steps: { icon: IconName; name: string; text: ReactNode }[]
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={H2}>
        {title}
      </h2>
      <ol className="mt-6 grid grid-cols-1 gap-x-6 md:grid-flow-col md:auto-cols-fr">
        {steps.map((s, i) => (
          <li
            key={s.name}
            className="relative flex gap-4 pb-7 last:pb-0 md:flex-col md:gap-3.5 md:pb-0"
          >
            {i < steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-6 top-12 border-l-2 border-dashed border-line-strong/60 md:bottom-auto md:-right-6 md:left-12 md:top-6 md:border-l-0 md:border-t-2"
              />
            )}
            <span className="relative grid size-12 shrink-0 place-items-center rounded-2xl bg-ink text-cuke-400">
              <Icon name={s.icon} size={24} />
            </span>
            <div className="md:pr-3">
              <h3 className="font-sans text-[1.05rem] font-bold">{s.name}</h3>
              <p className="mt-0.5 text-muted">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Short answers next to what they are about. A line between them is enough. */
export function HelpRows({
  id,
  title,
  rows,
}: {
  id: string
  title: string
  rows: { name: string; text: ReactNode }[]
}) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className={H2}>
        {title}
      </h2>
      <dl className="mt-4 divide-y divide-line border-y border-line">
        {rows.map((r) => (
          <div
            key={r.name}
            className="grid grid-cols-1 gap-x-10 gap-y-1 py-4 md:grid-cols-[17rem_1fr] md:py-5"
          >
            <dt className="text-[1.05rem] font-bold">{r.name}</dt>
            <dd className="max-w-[64ch] space-y-2 [&_a]:font-semibold [&_a]:text-brand-700 [&_a]:underline">
              {r.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The way to a person, at the end of every help page. */
export function StillStuck() {
  return (
    <section
      aria-labelledby="stuck-h"
      className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5 rounded-[1.75rem] bg-surface px-6 py-7 sm:px-9"
    >
      <div>
        <h2 id="stuck-h" className="text-xl font-bold">
          Still stuck?
        </h2>
        <p className="mt-1 text-muted">Write to us. A person at Creed reads every message.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <WhatsAppLink />
        <ButtonLink href="/contact" variant="primary" size="lg">
          Write to Creed
        </ButtonLink>
      </div>
    </section>
  )
}
