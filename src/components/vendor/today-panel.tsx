'use client'
import { useState } from 'react'
import { Bars } from '@/components/ui/bars'
import { formatNaira } from '@/lib/money'

type Day = { label: string; orders: number; sales_kobo: number }

/** What came in today, over the last two weeks as bars. Touching a bar shows that day in the big number. */
export function TodayPanel({
  days,
  week,
  before,
}: {
  days: Day[]
  /** the last seven days, and the seven before them, in kobo */
  week: number
  before: number
}) {
  const last = days.length - 1
  const [at, setAt] = useState(last)
  const day = days[Math.min(at, last)]
  if (!day) return null
  const change = before > 0 ? Math.round(((week - before) * 100) / before) : null
  return (
    <section
      aria-label="Your sales"
      className="on-dark zig-bottom rounded-t-[1.75rem] bg-brand-900 px-5 pb-11 pt-6 text-white sm:px-8 sm:pt-8"
    >
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2 md:items-end">
        <div aria-live="polite">
          <p className="text-lg font-semibold text-brand-100">
            {at === last ? 'Sold today' : `Sold on ${day.label}`}
          </p>
          <p className="display nums mt-1 text-[clamp(2.5rem,10.5vw,4rem)] font-extrabold leading-none tracking-tight">
            {formatNaira(day.sales_kobo)}
          </p>
          <p className="mt-2.5 text-lg">
            {day.orders === 0
              ? 'No orders'
              : `${day.orders} ${day.orders === 1 ? 'order' : 'orders'}`}
          </p>
        </div>
        <div>
          <Bars
            values={days.map((d) => d.sales_kobo)}
            chosen={Math.min(at, last)}
            onChoose={setAt}
            rest={last}
            label="Sales of the last two weeks"
            tone="dark"
            className="h-28 sm:h-32"
          />
          <p aria-hidden="true" className="mt-2 flex justify-between text-sm text-brand-100">
            <span>{days[0]!.label}</span>
            <span>Today</span>
          </p>
        </div>
      </div>
      <p className="mt-5 border-t border-white/20 pt-4 text-brand-100">
        <span className="nums font-bold text-white">{formatNaira(week)}</span> in the last 7 days
        {change !== null &&
          (change === 0
            ? ', the same as the week before'
            : `, ${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than the week before`)}
        .
      </p>
    </section>
  )
}
