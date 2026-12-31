import type { Packs } from '@/lib/packs'
import type { Kind } from '@/lib/kinds'

/** What the public catalogue functions of the database return. Money is whole kobo; `photo` is the picture's version (epoch). */
export type Area = {
  id: string
  slug: string
  name: string
  zone: string
  lat: number
  lng: number
  spots: number
}
export type AreaRef = { id: string; name: string }
export type Category = {
  id: string
  slug: string
  name: string
  food: boolean
  products: number
  /** its most bought item with a photo, for a category without a picture of its own */
  photo: { id: string; photo: number } | null
}
/** The numbers public pages quote. They come from the owner's settings. */
export type Facts = {
  ordering_open: boolean
  invite_only: boolean
  commission_bps: number
  rider_share_bps: number
  door: boolean
  door_max_kobo: number
  delivery_base_kobo: number
  delivery_base_km: number
  delivery_per_km_kobo: number
  delivery_max_km: number
  boost: boolean
  referral: boolean
  referral_give_kobo: number
  referral_get_kobo: number
  referral_min_order_kobo: number
}

export type ProductCard = {
  id: string
  name: string
  unit: string | null
  condition: 'new' | 'used' | 'refurbished'
  price_kobo: number
  /** other kinds cost more, so the price reads "from" */
  from: boolean
  regular_kobo: number | null
  deal_ends_at: string | null
  bulk: { min_qty: number; unit_price_kobo: number } | null
  available: boolean
  stock_left: number | null
  photo: number | null
  rating_tenths: number | null
  rating_count: number
  sold: number | null
  needs_choice: boolean
  /** can be bought by the half: ½, 1, 1½ */
  halves: boolean
  section: string | null
  category: string | null
  shop: string
  shop_slug: string
  shop_area: string | null
  open_now: boolean
  food: boolean
  distance_m: number | null
  delivery_kobo: number | null
  too_far: boolean
  free_over_kobo: number | null
  /** the paid place this card was shown in, when it is one */
  sponsored?: string | null
}
export type ShopCard = {
  id: string
  slug: string
  name: string
  description: string | null
  area: string | null
  category: string | null
  category_name: string | null
  open_now: boolean
  opens_at: string | null
  away: boolean
  food: boolean
  prep_minutes: number
  delivery_by: 'creed' | 'shop'
  free_over_kobo: number | null
  rating_tenths: number | null
  rating_count: number
  banner: number | null
  products: number
  photos: { id: string; photo: number }[]
  distance_m: number | null
  delivery_kobo: number | null
  too_far: boolean
}
export type HomeFeed = {
  deals: ProductCard[]
  popular: ProductCard[]
  fresh: ProductCard[]
  shops: ShopCard[]
}
export type ProductOption = {
  id: string
  name: string
  price_delta_kobo: number
  available: boolean
  /** the photo of this flavour or colour */
  photo: { slot: number; photo: number } | null
}
export type OptionGroup = {
  id: string
  /** its options make kinds with a price and a count of their own */
  kind: boolean
  name: string
  min: number
  max: number
  options: ProductOption[]
}
export type ProductPage = {
  product: ProductCard & {
    description: string | null
    category_name: string | null
    photos: { slot: number; photo: number }[]
    bulk_prices: { min_qty: number; unit_price_kobo: number }[]
    options: OptionGroup[]
    kinds: Kind[]
  }
  shop: ShopCard
  area: AreaRef | null
  door: boolean
  reviews: {
    id: string
    rating: number
    comment: string | null
    created_at: string
    area: string | null
  }[]
  more: ProductCard[]
  similar: ProductCard[]
  packs: Packs
  /** percent paid before delivery at a shop that takes no other way */
  payFirst: number | null
}
export type ShopPage = {
  payFirst: number | null
  shop: ShopCard & {
    address: string | null
    since: string
    max_delivery_km: number | null
    door: boolean
    orders_done: number
    categories: { slug: string; name: string }[]
  }
  area: AreaRef | null
  hours: { weekday: number; opens: string; closes: string }[]
  products: ProductCard[]
}
export type Suggestions = {
  products: { id: string; name: string; price_kobo: number; shop: string; photo: number | null }[]
  shops: { slug: string; name: string }[]
  categories: { slug: string; name: string }[]
}
export type PublicReviews = {
  count: number
  average_tenths: number | null
  reviews: { id: string; rating: number; comment: string | null; created_at: string }[]
}
