'use client'
import { useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { Slider } from '@/components/ui/slider'
import { formatNaira } from '@/lib/money'
import { distance } from '@/lib/shop-text'
import { percent, roadMetres, shareOf, tripPriceKobo, type TripPrices } from '@/lib/trip-price'
import type { Area } from '@/server/modules/shop/types'

/** A rider's day on one bill: pick two real areas and read the distance, the price and the rider's part of it. */
export function TripBill({
  areas,
  from,
  to,
  prices,
  shareBps,
}: {
  areas: Area[]
  /** Slugs of the two areas to start with. */
  from: string
  to: string
  prices: TripPrices
  shareBps: number
}) {
  const start = (slug: string, i: number) => (areas.find((a) => a.slug === slug) ?? areas[i])!.id
  const [a, setA] = useState(() => start(from, 0))
  const [b, setB] = useState(() => start(to, 1))
  const [trips, setTrips] = useState(8)
  const A = areas.find((x) => x.id === a)!
  const B = areas.find((x) => x.id === b)!
  const metres = roadMetres(A, B)
  const price = tripPriceKobo(prices, metres)
  const mine = shareOf(price, shareBps)
  return (
    <div className="relative w-full max-w-[25rem] text-ink drop-shadow-[0_24px_40px_rgb(27_8_17/0.35)]">
      <div className="zig-bottom zig-sm rounded-t-2xl bg-white px-6 pb-12 pt-6 sm:px-7">
        <h2 className="text-lg font-bold">What a trip pays</h2>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <AreaSelect areas={areas} label="From" value={a} onChange={(e) => setA(e.target.value)} />
          <AreaSelect areas={areas} label="To" value={b} onChange={(e) => setB(e.target.value)} />
        </div>
        <dl className="mt-4 border-t border-line pt-3">
          <div className="flex justify-between gap-4 py-1.5">
            <dt>By road, about</dt>
            <dd className="nums font-semibold">{metres < 500 ? 'under 1 km' : distance(metres)}</dd>
          </div>
          <div className="flex justify-between gap-4 py-1.5">
            <dt>The customer pays</dt>
            <dd className="nums font-semibold">{formatNaira(price)}</dd>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t-2 border-ink pt-3">
            <dt className="font-bold">You keep {percent(shareBps)}</dt>
            <dd className="display text-[1.6rem] font-extrabold leading-none">
              {formatNaira(mine)}
            </dd>
          </div>
        </dl>
        <div className="mt-5 border-t border-line pt-4">
          <Slider
            label="Trips like this in a day"
            shown={String(trips)}
            value={trips}
            min={1}
            max={25}
            onChange={setTrips}
          />
          <p className="mt-1 flex justify-between gap-4">
            <span>That is, in a day</span>
            <strong className="nums">{formatNaira(mine * trips)}</strong>
          </p>
        </div>
        <p className="mt-3 text-sm text-muted">
          An example. Fuel is yours, and how many trips you get depends on the orders that day.
        </p>
      </div>
    </div>
  )
}
