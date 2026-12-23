'use client'
import { useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { Slider } from '@/components/ui/slider'
import { formatNaira } from '@/lib/money'
import { distance } from '@/lib/shop-text'
import { percent, roadMetres, shareOf, tripPriceKobo, type TripPrices } from '@/lib/trip-price'
import type { Area } from '@/server/modules/shop/types'
import { Slip, SlipLine, SlipLines, SlipTotal } from './slip'

type Trip = {
  areas: Area[]
  /** Slugs of the two areas to start with. */
  from: string
  to: string
  prices: TripPrices
}

/** Two real areas to pick, and how far apart they are by road. */
function useTrip({ areas, from, to }: Omit<Trip, 'prices'>, labels: [string, string]) {
  const start = (slug: string, i: number) => (areas.find((a) => a.slug === slug) ?? areas[i])!.id
  const [a, setA] = useState(() => start(from, 0))
  const [b, setB] = useState(() => start(to, 1))
  const at = (id: string) => areas.find((x) => x.id === id)!
  return {
    metres: roadMetres(at(a), at(b)),
    picks: (
      <div className="mt-4 grid grid-cols-1 gap-3">
        <AreaSelect
          areas={areas}
          label={labels[0]}
          value={a}
          onChange={(e) => setA(e.target.value)}
        />
        <AreaSelect
          areas={areas}
          label={labels[1]}
          value={b}
          onChange={(e) => setB(e.target.value)}
        />
      </div>
    ),
  }
}
const byRoad = (metres: number) => (metres < 500 ? 'under 1 km' : distance(metres))

/** A rider's day on one bill: pick two real areas and read the distance, the price and the rider's part of it. */
export function TripBill({ prices, shareBps, ...trip }: Trip & { shareBps: number }) {
  const { metres, picks } = useTrip(trip, ['From', 'To'])
  const [trips, setTrips] = useState(8)
  const price = tripPriceKobo(prices, metres)
  const mine = shareOf(price, shareBps)
  return (
    <Slip
      title="What a trip pays"
      note="An example. Fuel is yours, and how many trips you get depends on the orders that day."
    >
      {picks}
      <SlipLines>
        <SlipLine name="By road, about">{byRoad(metres)}</SlipLine>
        <SlipLine name="The customer pays">{formatNaira(price)}</SlipLine>
        <SlipTotal name={`You keep ${percent(shareBps)}`}>{formatNaira(mine)}</SlipTotal>
      </SlipLines>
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
    </Slip>
  )
}

/** What a delivery costs the customer, and how the price is made. */
export function DeliveryBill({ prices, maxKm, ...trip }: Trip & { maxKm: number }) {
  const { metres, picks } = useTrip(trip, ['The shop is in', 'You are in'])
  const more = Math.max(metres / 1000 - prices.delivery_base_km, 0)
  const far = metres > maxKm * 1000
  return (
    <Slip
      title="What delivery costs"
      note={
        far
          ? `Creed riders go up to ${maxKm} km. This is further, so look for a shop nearer to you.`
          : 'An example from the middle of one area to the middle of the other. At checkout you see the price to your own door.'
      }
    >
      {picks}
      <SlipLines>
        <SlipLine name="By road, about">{byRoad(metres)}</SlipLine>
        {!far && (
          <>
            <SlipLine name={`The first ${prices.delivery_base_km} km`}>
              {formatNaira(prices.delivery_base_kobo)}
            </SlipLine>
            {more >= 0.05 && (
              <SlipLine
                name={`${more.toFixed(1).replace(/\.0$/, '')} km more, ${formatNaira(prices.delivery_per_km_kobo)} each`}
              >
                {formatNaira(Math.round((more * prices.delivery_per_km_kobo) / 100) * 100)}
              </SlipLine>
            )}
          </>
        )}
        <SlipTotal name="Delivery">
          {far ? 'Too far' : formatNaira(tripPriceKobo(prices, metres))}
        </SlipTotal>
      </SlipLines>
      {!far && more >= 0.05 && (
        <p className="mt-2 text-right text-sm text-muted">rounded up to the next ₦50</p>
      )}
    </Slip>
  )
}
