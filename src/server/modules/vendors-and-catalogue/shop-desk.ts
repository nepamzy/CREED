import type { Packs } from '@/lib/packs'
import 'server-only'
import { cache } from 'react'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

/** What the shop's own pages read. The database checks that the reader works in this shop. */
async function ask<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  return answer<T>(await (await createSupabaseServerClient()).rpc(name, args), name)
}

export type SalesSum = { orders: number; sales_kobo: number }
export type ShopHome = {
  shop: {
    name: string
    slug: string
    status: 'pending' | 'approved' | 'suspended'
    role: 'owner' | 'staff'
    paused: boolean
    open_now: boolean
    opens_at: string | null
    rating_tenths: number | null
    rating_count: number
    followers: number
    saved: number
  }
  today: SalesSum
  week: SalesSum
  week_before: SalesSum
  by_day: (SalesSum & { day: string })[]
  balance_kobo: number
  todo: {
    new: number
    waiting_since: string | null
    preparing: number
    pickups: number
    riders: number
    returns: number
  }
  setup: {
    items: number
    without_photo: number
    hours: boolean
    bank: boolean
    banner: boolean
    pin: boolean
    deals: number
    codes: number
  }
  low: { id: string; name: string; left: number; photo: number | null }[]
  best: { id: string; name: string; pieces: number; sales_kobo: number; photo: number | null }[]
  wanted: { words: string; times: number }[]
}
export const shopHome = cache((vendor: string) => ask<ShopHome>('shop_home', { p_vendor: vendor }))

export type ShopOrder = {
  id: string
  number: string
  status: string
  fulfilment: 'pickup' | 'delivery'
  placed_at: string
  paid_at: string | null
  finished_at: string | null
  prep_minutes: number | null
  auto_ready_at: string | null
  customer: string | null
  at_door: boolean
  paid: boolean
  total_kobo: number
  goods_kobo: number
  discount_kobo: number
  promo_code: string | null
  commission_kobo: number
  shop_delivery_kobo: number
  delivery_fee_kobo: number
  due_kobo: number
  delivery_by: 'creed' | 'shop'
  note: string | null
  area: string | null
  chosen_rider: string | null
  rider: { name: string; status: string; vehicle: string | null; plate: string | null } | null
  reason: string | null
  items: {
    id: string
    product_id: string | null
    name: string
    quantity: number
    line_kobo: number
    photo: number | null
    options: string[]
  }[]
}
export const shopOrders = async (
  vendor: string,
  view: 'open' | 'done',
  page = 1,
  search = '',
): Promise<{ rows: ShopOrder[]; more: boolean; new_ids: string[]; to_do: number } | null> =>
  ask('shop_orders', { p_vendor: vendor, p_view: view, p_page: page, p_search: search || null })

export type ShopItemRow = {
  id: string
  name: string
  section: string | null
  category: string | null
  unit: string | null
  condition: string
  price_kobo: number
  kinds: number
  from: boolean
  deal_kobo: number | null
  deal_starts_at: string | null
  deal_ends_at: string | null
  available: boolean
  stock: number | null
  photo: number | null
  sold: number
  saved: number
  rating_tenths: number | null
  sponsored_until: string | null
}
export const ITEM_VIEWS = ['all', 'deals', 'gone', 'photo'] as const
export type ItemView = (typeof ITEM_VIEWS)[number]
export const shopItems = async (
  vendor: string,
  { search = '', show = 'all', page = 1 }: { search?: string; show?: ItemView; page?: number } = {},
): Promise<{ counts: Record<ItemView, number>; found: number; rows: ShopItemRow[] } | null> =>
  ask('shop_items', { p_vendor: vendor, p_search: search || null, p_show: show, p_page: page })

export type ShopItem = {
  id: string
  vendor_id: string
  name: string
  description: string | null
  section: string | null
  price_kobo: number
  available: boolean
  stock: number | null
  category_id: string | null
  condition: 'new' | 'used' | 'refurbished'
  /** sold by the half */
  halves: boolean
  unit: string | null
  sold: number
  saved: number
  price_raised_at: string | null
  deal: { price_kobo: number; starts_at: string; ends_at: string } | null
  /** slot (0 is the main photo) to version */
  photos: Record<string, number>
  bulk: { min_qty: number; unit_price_kobo: number }[]
  kinds: {
    a: string
    b: string | null
    price_kobo: number
    stock: number | null
    available: boolean
  }[]
  groups: {
    id: string
    /** its options make kinds with a price and a count of their own */
    kind: boolean
    name: string
    min: number
    max: number
    options: {
      id: string
      name: string
      price_kobo: number
      available: boolean
      photo: { slot: number; photo: number } | null
    }[]
  }[]
}
export const shopItem = async (id: string): Promise<ShopItem | null> =>
  z.uuid().safeParse(id).success ? ask('shop_item', { p_product: id }) : null
export const shopItemPacks = async (id: string): Promise<Packs | null> =>
  z.uuid().safeParse(id).success ? ask('product_packs', { p_product: id }) : null

export const shopItemSize = async (id: string): Promise<string | null> =>
  z.uuid().safeParse(id).success ? ask('product_size', { p_product: id }) : null

export type TeamMember = {
  user_id: string
  role: 'owner' | 'staff'
  since: string
  me: boolean
  name: string | null
  email: string | null
}
export const shopTeam = async (vendor: string) =>
  (await ask<TeamMember[]>('shop_team', { p_vendor: vendor })) ?? []

export type ShopSettings = {
  id: string
  name: string
  slug: string
  description: string | null
  contact_phone: string | null
  pickup_location_text: string | null
  prep_minutes: number
  temporarily_closed: boolean
  status: string
  area_id: string | null
  lat: number | null
  lng: number | null
  delivery_by: 'creed' | 'shop'
  delivery_fee_kobo: number | null
  max_delivery_km: number | null
  free_delivery_over_kobo: number | null
  auto_ready_enabled: boolean
  auto_ready_minutes: number | null
}
/** The shop's own settings and opening hours. */
export async function shopSettings(vendor: string): Promise<{
  shop: ShopSettings | null
  hours: { weekday: number; opens: string; closes: string }[]
  banner: number | null
}> {
  const sb = await createSupabaseServerClient()
  const [{ data: shop }, { data: hours }, { data: banner }] = await Promise.all([
    sb
      .from('vendors')
      .select(
        'id, name, slug, description, contact_phone, pickup_location_text, prep_minutes, temporarily_closed, status, area_id, lat, lng, delivery_by, delivery_fee_kobo, max_delivery_km, free_delivery_over_kobo, auto_ready_enabled, auto_ready_minutes',
      )
      .eq('id', vendor)
      .maybeSingle(),
    sb
      .from('store_hours')
      .select('weekday, opens, closes')
      .eq('vendor_id', vendor)
      .order('weekday')
      .order('opens'),
    sb.rpc('shop_banner_version', { p_vendor: vendor }),
  ])
  return {
    shop: shop as ShopSettings | null,
    hours: ((hours ?? []) as { weekday: number; opens: string; closes: string }[]).map((h) => ({
      weekday: h.weekday,
      opens: String(h.opens),
      closes: String(h.closes),
    })),
    banner: (banner as number | null) ?? null,
  }
}

export type Promo = {
  id: string
  code: string
  vendor_id: string | null
  kind: 'percent' | 'amount' | 'free_delivery'
  percent_bps: number | null
  amount_kobo: number | null
  max_discount_kobo: number | null
  min_spend_kobo: number
  starts_at: string
  ends_at: string | null
  max_uses: number | null
  per_customer: number
  first_order_only: boolean
  is_active: boolean
  created_at: string
  uses: number
  given_kobo: number
  sales_kobo: number
}
/** A shop's codes, or Creed's own when no shop is given (administrators only). */
export const promoList = async (vendor: string | null) =>
  (await ask<Promo[]>('promo_list', { p_vendor: vendor })) ?? []

export type Boosts = {
  enabled: boolean
  day_price_kobo: number
  balance_kobo: number
  boosts: {
    id: string
    product_id: string
    product: string
    days: number
    price_kobo: number
    taps: number
    starts_at: string
    ends_at: string
    state: 'running' | 'waiting' | 'ended' | 'stopped'
  }[]
}
export const boostList = (vendor: string) => ask<Boosts>('boost_list', { p_vendor: vendor })

export type ShopMoney = {
  rates: { commission_bps: number }
  balance_kobo: number
  paid_kobo: number
  finalised: {
    orders: number
    gross_sales_kobo: number
    commission_kobo: number
    refunded_sales_kobo: number
    commission_reversed_kobo: number
    payable_kobo: number
    sent_kobo: number
    delivery_fees_kobo: number
  }
  payments: { id: string; amount_kobo: number; note: string | null; created_at: string }[]
  pending: {
    orders: number
    gross_sales_kobo: number
    estimated_commission_kobo: number
    due_kobo: number
  }
  recent: {
    order_id: string
    order_number: string
    completed_at: string
    gross_kobo: number
    commission_kobo: number
    refunded_kobo: number
    commission_reversed_kobo: number
    payable_kobo: number
    sent_kobo: number
    shop_delivery_kobo: number
  }[]
}
export const shopMoney = (vendor: string) =>
  ask<ShopMoney>('vendor_settlement_summary', { p_vendor: vendor })
