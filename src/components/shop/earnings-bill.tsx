'use client'
import { useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { formatNaira } from '@/lib/money'
import { percent, shareOf } from '@/lib/trip-price'

const PRICES = [1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 75, 100, 150, 200].map((k) => k * 100_000)
const DAYS = 26

/** A shop's month on one bill: drag the two handles and read what Creed keeps and what the shop keeps. */
export function EarningsBill({ commissionBps }: { commissionBps: number }) {
  const [step, setStep] = useState(4)
  const [orders, setOrders] = useState(6)
  const sales = PRICES[step]! * orders * DAYS
  const cut = shareOf(sales, commissionBps)
  return (
    <div className="relative w-full max-w-[25rem] text-ink drop-shadow-[0_24px_40px_rgb(27_8_17/0.35)]">
      <div className="zig-bottom zig-sm rounded-t-2xl bg-white px-6 pb-12 pt-6 sm:px-7">
        <h2 className="text-lg font-bold">What your shop could make</h2>
        <div className="mt-4 space-y-3">
          <Slider
            label="A usual order"
            shown={formatNaira(PRICES[step]!)}
            value={step}
            max={PRICES.length - 1}
            onChange={setStep}
          />
          <Slider
            label="Orders a day"
            shown={String(orders)}
            value={orders}
            min={1}
            max={60}
            onChange={setOrders}
          />
        </div>
        <dl className="mt-4 border-t border-line pt-3">
          <div className="flex justify-between gap-4 py-1.5">
            <dt>Sales in a month</dt>
            <dd className="nums font-semibold">{formatNaira(sales)}</dd>
          </div>
          <div className="flex justify-between gap-4 py-1.5">
            <dt>Creed keeps {percent(commissionBps)}</dt>
            <dd className="nums font-semibold">− {formatNaira(cut)}</dd>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-3">
            <dt className="font-bold">You keep</dt>
            <dd className="display text-[1.6rem] font-extrabold leading-none">
              {formatNaira(sales - cut)}
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-sm text-muted">
          An example with {DAYS} selling days. Your own sales decide the real number.
        </p>
      </div>
    </div>
  )
}
