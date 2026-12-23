import type { ReactNode } from 'react'
import { Wrap } from '@/components/shells/store-shell'
import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'

/** The top of the page for shops (deep zobo) and the page for riders (leaf): the colour of the workplace behind each door. */
export function DoorHero({
  title,
  lead,
  tone,
  bill,
  children,
}: {
  title: string
  lead: ReactNode
  tone: 'shop' | 'rider'
  bill?: ReactNode
  /** Buttons. */
  children: ReactNode
}) {
  return (
    <section aria-labelledby="door-h" className="on-dark relative">
      <div
        aria-hidden="true"
        className={cn(
          'zig-bottom absolute inset-0 max-md:bottom-24',
          tone === 'shop' ? 'bg-vendor-900' : 'bg-rider-900',
        )}
      />
      <div className="relative mx-auto grid grid-cols-1 max-w-6xl items-center gap-9 px-4 pt-8 text-white md:grid-cols-[1.2fr_1fr] md:px-8 md:pb-16 md:pt-14 lg:gap-16">
        <div>
          <h1
            id="door-h"
            className="max-w-[13ch] text-[2rem] font-extrabold leading-[1.08] sm:text-5xl lg:text-[3.4rem]"
          >
            {title}
          </h1>
          <div className="mt-4 max-w-[42ch] space-y-3 text-[1.05rem] leading-relaxed text-white/90 lg:text-xl">
            {lead}
          </div>
          <div className="mt-6 flex flex-wrap gap-3">{children}</div>
        </div>
        {bill && <div className="justify-self-center md:justify-self-end">{bill}</div>}
      </div>
    </section>
  )
}

/** What the person gets, as a plain list: a drawing, a name and one sentence. */
export function DoorFacts({
  title,
  facts,
}: {
  title: string
  facts: { icon: IconName; name: string; text: ReactNode }[]
}) {
  return (
    <section aria-labelledby="facts-h">
      <h2 id="facts-h" className="text-xl font-bold leading-tight sm:text-[1.65rem]">
        {title}
      </h2>
      <ul className="mt-6 grid grid-cols-1 gap-x-10 gap-y-7 sm:grid-cols-2 lg:grid-cols-3">
        {facts.map((f) => (
          <li key={f.name} className="flex gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-cuke-400">
              <Icon name={f.icon} size={24} />
            </span>
            <div>
              <h3 className="font-sans text-[1.05rem] font-bold">{f.name}</h3>
              <p className="mt-0.5 text-muted">{f.text}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The form, with what happens afterwards next to it. */
export function DoorForm({
  title,
  steps,
  children,
}: {
  title: string
  steps: { name: string; text: string }[]
  children: ReactNode
}) {
  return (
    <section
      id="start"
      aria-labelledby="start-h"
      className="grid grid-cols-1 scroll-mt-24 items-start gap-x-14 gap-y-12 lg:grid-cols-[1.35fr_1fr]"
    >
      <div className="min-w-0">
        <h2 id="start-h" className="mb-6 text-xl font-bold leading-tight sm:text-[1.65rem]">
          {title}
        </h2>
        {children}
      </div>
      <div className="lg:sticky lg:top-28">
        <h2 className="text-lg font-bold">What happens next</h2>
        <ol className="mt-4 space-y-5">
          {steps.map((s, i) => (
            <li key={s.name} className="flex gap-4">
              <span
                aria-hidden="true"
                className="display grid size-9 shrink-0 place-items-center rounded-full bg-ink text-sm font-extrabold text-white"
              >
                {i + 1}
              </span>
              <div>
                <h3 className="font-sans font-bold">{s.name}</h3>
                <p className="text-muted">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/** Questions people ask before they start. */
export function DoorQuestions({ items }: { items: { q: string; a: ReactNode }[] }) {
  return (
    <section aria-labelledby="ask-h" className="max-w-3xl">
      <h2 id="ask-h" className="text-xl font-bold leading-tight sm:text-[1.65rem]">
        Questions people ask
      </h2>
      <div className="mt-4 divide-y divide-line border-y border-line">
        {items.map(({ q, a }) => (
          <details key={q} className="group">
            <summary className="touch-target flex cursor-pointer list-none items-center justify-between gap-4 py-3.5 text-[1.05rem] font-bold [&::-webkit-details-marker]:hidden">
              {q}
              <Icon
                name="chevron-down"
                className="shrink-0 text-brand-700 transition-transform group-open:rotate-180"
              />
            </summary>
            <div className="max-w-[62ch] pb-5 text-muted">{a}</div>
          </details>
        ))}
      </div>
    </section>
  )
}

export function DoorBody({ children }: { children: ReactNode }) {
  return <Wrap className="space-y-16 pt-12 lg:space-y-20 lg:pt-16">{children}</Wrap>
}
