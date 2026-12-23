'use client'
import { useState } from 'react'
import { Bars } from '@/components/ui/bars'
import { formatNaira } from '@/lib/money'
import { GoalLine, type Goal } from './goal-line'

type Day = { label: string; orders: number; sales_kobo: number | null }

/** What all of Creed sold today, the last two weeks as bars, and the way to the goal. A helper who may not see money sees orders. */
export function TodayBoard({ days, goal }: { days: Day[]; goal: Goal | null }) {
  const last = days.length - 1
  const [at, setAt] = useState(last)
  const day = days[Math.min(at, last)]
  if (!day) return null
  const money = day.sales_kobo !== null
  const orders = `${day.orders === 0 ? 'No' : day.orders} ${day.orders === 1 ? 'order' : 'orders'}`
  return (
    <section
      aria-label="Sales of Creed"
      className="on-dark zig-bottom rounded-t-[1.75rem] bg-plum-900 px-5 pb-12 pt-6 text-white sm:px-8 sm:pt-8"
    >
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2 md:items-end">
        <div aria-live="polite">
          <p className="text-lg font-semibold text-plum-text">
            {at === last ? (money ? 'Sold today' : 'Today') : day.label}
          </p>
          <p className="display nums mt-1 text-[clamp(2.4rem,10vw,4rem)] font-extrabold leading-none tracking-tight">
            {money ? formatNaira(day.sales_kobo ?? 0) : orders}
          </p>
          {money && <p className="mt-2.5 text-lg">{orders}</p>}
        </div>
        <div>
          <Bars
            values={days.map((d) => d.sales_kobo ?? d.orders)}
            chosen={Math.min(at, last)}
            onChoose={setAt}
            rest={last}
            label={money ? 'Sales of the last two weeks' : 'Orders of the last two weeks'}
            tone="dark"
            className="h-28 sm:h-32"
          />
          <p aria-hidden="true" className="mt-2 flex justify-between text-sm text-plum-text">
            <span>{days[0]!.label}</span>
            <span>Today</span>
          </p>
        </div>
      </div>
      {goal && (
        <div className="mt-6 border-t border-white/20 pt-4 text-plum-text">
          <GoalLine goal={goal} />
        </div>
      )}
    </section>
  )
}
