/** What a trip costs, worked out the way the database does it (app_private.road_metres and app_private.delivery_price). For examples on public pages only; the price of a real order always comes from the database. */
import { haversineM, type LatLng } from '@/server/modules/location/geo'

export type TripPrices = {
  delivery_base_kobo: number
  delivery_base_km: number
  delivery_per_km_kobo: number
}

/** By road a trip in Kaduna is about 1.3 times the straight line. */
export const roadMetres = (a: LatLng, b: LatLng) => Math.round(haversineM(a, b) * 1.3)

/** Rounded up to the next 50 naira. */
export function tripPriceKobo(p: TripPrices, metres: number): number {
  const extraKm = Math.max(metres / 1000 - p.delivery_base_km, 0)
  return Math.ceil((p.delivery_base_kobo + extraKm * p.delivery_per_km_kobo) / 5000) * 5000
}

export const shareOf = (kobo: number, bps: number) => Math.round((kobo * bps) / 10_000)
export const percent = (bps: number) => `${Number((bps / 100).toFixed(2))}%`
