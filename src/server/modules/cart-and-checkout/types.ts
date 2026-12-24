import type { CheckoutProblem } from '@/lib/db-errors'

export type CartLine = {
  item_id: string | null
  product_id: string
  name: string
  /** half pieces when `halves` */
  quantity: number
  halves: boolean
  unit: string | null
  option_ids: string[]
  options: { id: string; group: string; name: string; price_delta_kobo: number }[]
  regular_price_kobo: number
  base_price_kobo: number
  unit_price_kobo: number
  line_total_kobo: number
  line_regular_kobo: number
  stock_left: number | null
  photo: number | null
  /** which photo that is: 0 is the main one, a kind can have its own */
  photo_slot: number
}
export type CartGroup = {
  vendor_id: string
  vendor_name: string
  vendor_slug: string
  is_food: boolean
  open_now: boolean
  opens_at: string | null
  free_over_kobo: number | null
  lines: CartLine[]
  problems: CheckoutProblem[]
  items_total_kobo: number
  regular_total_kobo: number
  pieces: number
}
export type Cart = {
  empty: boolean
  groups: CartGroup[]
  pieces: number
  goods_kobo: number
  regular_kobo: number
}
export type Fulfilment = 'delivery' | 'pickup'
/** One shop's part of a checkout: its own lines, how it reaches the customer, and when it is paid. */
export type CheckoutGroup = CartGroup & {
  fulfilment: Fulfilment
  delivery_by: 'creed' | 'shop'
  shop_away: boolean
  rider_available: boolean
  delivery_fee_kobo: number
  discount_kobo: number
  creed_discount_kobo: number
  creed_delivery_kobo: number
  gift_kobo: number
  credit_kobo: number
  total_kobo: number
  distance_m: number | null
  to_free_kobo: number | null
  promo_kobo: number
  pay_timing: 'now' | 'door'
  door_allowed: boolean
  door_charge_kobo: number
}
export type Promo = {
  code: string
  ok: boolean
  problem: string | null
  amount_kobo: number
  kind: 'percent' | 'amount' | 'free_delivery' | null
  by: 'creed' | 'shop' | null
  min_spend_kobo: number | null
  vendor_id: string | null
}
export type CheckoutAddress = {
  id: string
  label: string
  area: string
  area_id: string
  street: string
  landmark: string | null
  spot: string | null
}
export type Checkout = Omit<Cart, 'groups'> & {
  groups: CheckoutGroup[]
  problems: CheckoutProblem[]
  delivery_kobo: number
  discount_kobo: number
  creed_discount_kobo: number
  gift_kobo: number
  credit_kobo: number
  credit_balance_kobo: number
  total_kobo: number
  /** What is paid online before the order goes ahead: goods, Paystack's charge, and the sum Paystack asks for. */
  pay_now_items_kobo: number
  pay_now_charge_kobo: number
  pay_now_total_kobo: number
  door_items_kobo: number
  door_enabled: boolean
  door_max_kobo: number
  promo: Promo | null
  address: CheckoutAddress | null
}
export type CheckoutChoices = {
  fulfilment: Record<string, Fulfilment>
  address: string | null
  payAtDoor: boolean
  promo: string | null
  useCredit: boolean
}
