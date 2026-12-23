'use client'
import { useState } from 'react'
import { Slider } from '@/components/ui/slider'
import { formatNaira } from '@/lib/money'
import { percent, shareOf } from '@/lib/trip-price'
import { Slip, SlipLine, SlipLines, SlipTotal } from './slip'

const PRICES = [1, 2, 3, 5, 8, 10, 15, 20, 30, 50, 75, 100, 150, 200].map((k) => k * 100_000)
const DAYS = 26

/** A shop's month on one bill: drag the two handles and read what Creed keeps and what the shop keeps. */
export function EarningsBill({ commissionBps }: { commissionBps: number }) {
  const [step, setStep] = useState(4)
  const [orders, setOrders] = useState(6)
  const sales = PRICES[step]! * orders * DAYS
  const cut = shareOf(sales, commissionBps)
  return (
    <Slip
      title="What your shop could make"
      note={`An example with ${DAYS} selling days. Your own sales decide the real number.`}
    >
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
      <SlipLines>
        <SlipLine name="Sales in a month">{formatNaira(sales)}</SlipLine>
        <SlipLine name={`Creed keeps ${percent(commissionBps)}`}>− {formatNaira(cut)}</SlipLine>
        <SlipTotal name="You keep">{formatNaira(sales - cut)}</SlipTotal>
      </SlipLines>
    </Slip>
  )
}
