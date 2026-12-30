import type { OrderHoldState } from '@/components/admin/order-hold'
import 'server-only'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

/** Everything here is answered by the database for the person who asks; someone without the right role gets nothing. */
async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T | null> {
  const sb = await createSupabaseServerClient()
  return answer<T>(await sb.rpc(fn, args), fn)
}
const isId = (v: string) => z.uuid().safeParse(v).success
export const ADMIN_PAGE_SIZE = 25
const page = (n: number) => ({ p_limit: ADMIN_PAGE_SIZE, p_offset: (n - 1) * ADMIN_PAGE_SIZE })

// ------------------------------------------------------------------ the day
export type Stuck = {
  id: string
  order_number: string
  vendor_id: string
  vendor_name: string
  what: 'trip' | 'rider' | 'shop' | 'pickup' | 'packing' | 'collect'
  minutes: number
  total_kobo: number
  delivery_by: 'creed' | 'shop'
  shop_phone: string | null
  area: string | null
  rider_id: string | null
  rider_name: string | null
  rider_phone: string | null
}
export type OrderLine = {
  id: string
  order_number: string
  /** left out on the page of that shop */
  vendor_name?: string
  status: string
  payment_timing: 'now' | 'on_delivery'
  total_kobo: number
  created_at: string
  area?: string | null
}
export type Goal = {
  goal_kobo: number
  month_sales_kobo: number
  forecast_kobo: number
  month_passed_percent: number
}
/** Money is null for a helper who may not see it. */
export type Today = {
  days: { day: string; orders: number; sales_kobo: number | null }[]
  goal: Goal | null
  finished_today: number
  new_people_today: number
  on_the_way: number
  riders_working: number
  riders: number
  shops_open_now: number
  shops: number
  owed_shops_kobo: number | null
  owed_riders_kobo: number | null
  stuck: Stuck[]
  recent: OrderLine[]
}
export const adminToday = () => rpc<Today>('admin_today')

type Period = {
  orders: number
  finished: number
  sales_kobo: number
  average_order_kobo: number
  commission_kobo: number
  delivery_kept_kobo: number
  service_fee_kobo: number
  sponsored_kobo: number
  given_away_kobo: number
  creed_earned_kobo: number
  buyers: number
  new_buyers: number
  repeat_percent: number
  not_completed: number
}
export type Growth = {
  days: number
  goal: Goal
  now: Period
  before: Period
  by_day: { day: string; orders: number; sales_kobo: number }[]
  steps: { visits: number; signups: number; carts: number; buyers: number }
  top_shops: { name: string; orders: number; sales_kobo: number }[]
  top_products: { name: string; pieces: number; sales_kobo: number }[]
  top_areas: { name: string; orders: number }[]
  not_found: { words: string; times: number }[]
  searched: { words: string; times: number }[]
  shops_open: number
  riders_ready: number
  products_live: number
}
export const adminGrowth = (days: number) => rpc<Growth>('admin_growth', { p_days: days })

export type Report = {
  days: number
  orders: number
  orders_completed: number
  orders_cancelled: number
  payments_received_kobo: number
  refunds_paid_kobo: number
  new_users: number
  by_status: { status: string; n: number }[]
  by_day: { day: string; orders: number; received_kobo: number }[]
  top_vendors: { vendor_name: string; orders: number; completed_items_kobo: number }[]
}

export type Analytics = {
  days: number
  visits: number
  app_installs: number
  app_opens: number
  new_users: number
  users_total: number
  users_with_alerts: number
  orders: number
  buyers: number
  sales_kobo: number
  visits_by_source: { source: string; n: number }[]
  visits_by_device: { device: string; n: number }[]
  installs_by_device: { device: string; n: number }[]
  by_day: { day: string; visits: number; installs: number; signups: number }[]
  top_vendors: { vendor_name: string; orders: number }[]
}
export const adminAnalytics = (days: number) => rpc<Analytics>('admin_analytics', { p_days: days })

// ------------------------------------------------------------------ people
export type AdminUser = {
  id: string
  email: string
  display_name: string | null
  created_at: string
  last_sign_in_at: string | null
  suspended: boolean
  roles: string[]
}
export const listUsers = (q: string, role: string | null, n: number) =>
  rpc<{ total: number; rows: AdminUser[] }>('admin_list_users', {
    p_q: q || null,
    p_role: role,
    ...page(n),
  })

export type UserDetail = {
  id: string
  email: string
  display_name: string | null
  full_name: string | null
  phone_cipher: string | null
  created_at: string
  last_sign_in_at: string | null
  email_confirmed: boolean
  suspended: boolean
  lock: { reason: string; at: string; until: string | null; by_guard: boolean } | null
  /** where the account was opened, the latest first */
  devices: { name: string; first_at: string; last_at: string }[]
  /** accounts that seem to belong to the same person */
  other_accounts: { id: string; name: string | null; email: string; locked: boolean }[]
  has_authenticator: boolean
  roles: string[]
  orders_as_customer: number
  spent_kobo: number
  recent: OrderLine[]
  credit_kobo: number
  credits: { amount_kobo: number; reason: string; note: string | null; created_at: string }[]
  vendor: { id: string; name: string; status: string } | null
  rider_status: string | null
}
export const userDetail = (id: string) =>
  isId(id) ? rpc<UserDetail>('admin_user_detail', { p_user: id }) : null

export type StaffMember = {
  id: string
  name: string | null
  email: string
  last_sign_in_at: string | null
  me: boolean
  has_authenticator: boolean
  roles: string[]
}
export const listStaff = async () => (await rpc<StaffMember[]>('admin_staff')) ?? []

// ------------------------------------------------------------------ shops
export type ShopRow = {
  id: string
  name: string
  slug: string
  status: 'approved' | 'pending' | 'suspended'
  pending: boolean
  delivery_by: 'creed' | 'shop'
  temporarily_closed: boolean
  area: string | null
  phone: string | null
  owner_name: string | null
  items: number
  orders: number
  sales_kobo: number | null
  rating_count: number
  rating: number | null
  commission_bps: number | null
  open_now: boolean
}
export type ShopList = {
  counts: { all: number; approved: number; pending: number; suspended: number }
  rows: ShopRow[]
}
export const listShops = (q: string, status: string | null, n: number) =>
  rpc<ShopList>('admin_shops', { p_q: q || null, p_status: status, ...page(n) })

export const featuredShops = () => rpc<string[]>('admin_featured_shops', {})

export type BankWords = { bank_name: string; last4: string; name: string; own_account?: boolean }
export type Change = {
  action: string
  reason: string | null
  status: string | null
  at: string
  by_name: string | null
}
export type ShopDetail = {
  id: string
  name: string
  slug: string
  status: 'approved' | 'pending' | 'suspended'
  description: string | null
  phone: string | null
  place: string | null
  area: string | null
  has_pin: boolean
  delivery_by: 'creed' | 'shop'
  delivery_fee_kobo: number | null
  max_delivery_km: number | null
  free_delivery_over_kobo: number | null
  prep_minutes: number | null
  temporarily_closed: boolean
  open_now: boolean
  /** its own rate, or null when it has the usual one */
  commission_bps: number | null
  usual_commission_bps: number
  created_at: string
  approved_at: string | null
  rating_count: number
  rating: number | null
  owner: { id: string; name: string | null; email: string; last_seen: string | null } | null
  categories: string[]
  items: number
  followers: number
  riders: number
  orders_30: number
  sales_30_kobo: number | null
  declined_30: number
  pay: { balance_kobo: number; paid_kobo: number; bank: BankWords | null } | null
  recent: OrderLine[]
  changes: Change[]
}
export const getShopDetail = (id: string) =>
  isId(id) ? rpc<ShopDetail>('admin_shop', { p_vendor: id }) : null

// ------------------------------------------------------------------ riders
export type RiderRow = {
  id: string
  name: string
  phone: string | null
  status: 'approved' | 'suspended'
  vehicle_type: string | null
  plate: string | null
  in_pool: boolean
  area: string | null
  created_at: string
  shop: string | null
  working: boolean
  carrying: number
  deliveries: number
  balance_kobo: number | null
}
export const RIDER_GROUPS = ['all', 'working', 'creed', 'shop', 'stopped'] as const
export type RiderGroup = (typeof RIDER_GROUPS)[number]
/** Fifty riders at a time, with how many there are in every group. */
export const listRiders = (show: RiderGroup, q: string, n: number) =>
  rpc<{ rows: RiderRow[]; more: boolean; counts: Record<RiderGroup, number> }>('admin_riders', {
    p_show: show,
    p_q: q || null,
    p_page: n,
  })

export type RiderDetail = Omit<RiderRow, 'shop' | 'balance_kobo' | 'carrying'> & {
  email: string
  shop: { id: string; name: string } | null
  working_since: string | null
  given_back: number
  pay: { balance_kobo: number; paid_kobo: number; bank: BankWords | null } | null
  trips: {
    order_id: string
    order_number: string
    vendor_name: string
    area: string | null
    status: string
    release_reason: string | null
    at: string
    earned_kobo: number | null
  }[]
  changes: Change[]
}
export const getRiderDetail = (id: string) =>
  isId(id) ? rpc<RiderDetail>('admin_rider', { p_rider: id }) : null

// ------------------------------------------------------------------ who wants to join
export type ShopApplication = {
  id: string
  name: string
  description: string | null
  phone: string | null
  place: string | null
  area: string | null
  delivery_by: 'creed' | 'shop' | null
  other_category: string | null
  vendor_id: string | null
  slug: string | null
  applicant_id: string
  person: string | null
  email: string
  created_at: string
  status: string
  decided_at: string | null
  decision_reason: string | null
  decided_by: string | null
  categories: string[]
  items: number
  has_bank: boolean
}
export type RiderApplicationRow = {
  id: string
  name: string
  phone: string | null
  vehicle_type: string | null
  plate: string | null
  note: string | null
  area: string | null
  applicant_id: string
  email: string
  created_at: string
  status: string
  decided_at: string | null
  decision_reason: string | null
  decided_by: string | null
}
export const listApplications = (status: 'pending' | 'approved' | 'rejected') =>
  rpc<{ shops: ShopApplication[]; riders: RiderApplicationRow[] }>('admin_applications', {
    p_status: status,
  })

// ------------------------------------------------------------------ one order
export type OrderRefund = {
  id: string
  amount_kobo: number
  status: string
  source: string
  carried_by: 'shop' | 'creed'
  reason: string | null
  detail: string | null
  at: string
  by_name: string | null
}
export type StaffOrder = {
  area: string | null
  customer: {
    id: string
    name: string | null
    email: string
    phone_cipher: string | null
    orders: number
  }
  shop: {
    id: string
    name: string
    slug: string
    phone: string | null
    place: string | null
    open_now: boolean
  }
  trips: {
    id: string
    rider_id: string
    rider: string | null
    phone: string | null
    status: string
    accepted_at: string
    picked_up_at: string | null
    arrived_at: string | null
    completed_at: string | null
    released_at: string | null
    why: string | null
    earned_kobo: number | null
  }[]
  signed: { by: string | null; at: string; method: string } | null
  money: {
    received_kobo: number
    left_kobo: number
    commission_kobo: number | null
    shop_gets_kobo: number | null
    rider_gets_kobo: number | null
    delivery_cost_kobo: number | null
  } | null
  items: { id: string; back_kobo: number; left: number }[]
  payments: { reference: string; amount_kobo: number; status: string; at: string }[] | null
  refunds: OrderRefund[]
  cases: { id: string; case_no: string; type: string; status: string; at: string }[]
  returns: { id: string; status: string; reason: string; at: string }[]
}
export const getStaffOrder = (id: string) =>
  isId(id) ? rpc<StaffOrder>('admin_order', { p_order: id }) : null

export const getOrderHold = async (id: string) =>
  isId(id) ? rpc<OrderHoldState>('admin_order_hold', { p_order: id }) : null

// ------------------------------------------------------------------ money that goes out
/** Why not all of it can be paid now. */
type PayBrakes = { ready_at: string | null; held_kobo: number | null; held_why: string | null }
export type ShopPay = PayBrakes & {
  vendor_id: string
  name: string
  balance_kobo: number
  orders: number
  sales_kobo: number
  commission_kobo: number
  sent_kobo: number
  paid_kobo: number
  last_paid_at: string | null
  bank_name: string | null
  account_cipher: string | null
  account_last4: string | null
  account_name: string | null
}
export type RiderPay = PayBrakes & {
  rider_id: string
  name: string
  phone: string | null
  status: string
  balance_kobo: number
  deliveries: number
  paid_kobo: number
  last_paid_at: string | null
  bank_name: string | null
  account_cipher: string | null
  account_last4: string | null
  account_name: string | null
}
export type Paid = {
  id: string
  name: string
  amount_kobo: number
  note: string | null
  at: string
  by_name: string | null
}
/** Who waits for money, the biggest amount first, twenty at a time; the sums are always about everybody. */
type Waiting<T> = {
  rows: T[]
  more: boolean
  /** how many fit the search */
  found: number
  /** how many wait altogether */
  waiting: number
  /** somebody pulled the emergency brake on the Guard page */
  stopped: boolean
  to_pay_kobo: number
  paid_kobo: number
}
export const shopPay = (q: string, n: number) =>
  rpc<
    Waiting<ShopPay> & {
      kept_kobo: number
      behind: { vendor_id: string; name: string; balance_kobo: number }[]
    }
  >('admin_shop_pay', { p_q: q || null, p_page: n })
export const riderPay = (q: string, n: number) =>
  rpc<Waiting<RiderPay> & { deliveries: number }>('admin_rider_pay', {
    p_q: q || null,
    p_page: n,
  })
export const paymentsMade = async (kind: 'shop' | 'rider') =>
  (await rpc<Paid[]>('admin_payments_made', { p_kind: kind, p_limit: 30 })) ?? []

export type CreditGiven = Paid & { user_id: string }
export const creditsGiven = async () =>
  (await rpc<CreditGiven[]>('admin_credits', { p_limit: 30 })) ?? []

// ------------------------------------------------------------------ places
export type AdminArea = {
  id: string
  slug: string
  name: string
  zone: string
  lat: number
  lng: number
  approximate: boolean
  active: boolean
  sort_order: number
  shops: number
  spots: number
}
export type AdminSpot = {
  id: string
  label: string
  instructions: string | null
  active: boolean
  sort_order: number
  area_id: string | null
  area: string | null
  lat: number | null
  lng: number | null
  radius_m: number | null
  measured: boolean
}
export const listAdminAreas = async () => (await rpc<AdminArea[]>('admin_list_areas')) ?? []
export const listSpots = async () => (await rpc<AdminSpot[]>('admin_spots')) ?? []

export type DeliveryPlace = {
  order_id: string
  order_number: string | null
  vendor_name: string | null
  rider_name: string | null
  lat: number | null
  lng: number | null
  accuracy_m: number | null
  observed_at: string | null
  point_label: string | null
  source: string
  recorded_at: string
}
export const deliveryPlaces = async () =>
  (await rpc<DeliveryPlace[]>('admin_list_delivery_locations', { p_limit: 200 })) ?? []

// ------------------------------------------------------------------ the shop front
export type AdminProduct = {
  id: string
  name: string
  price_kobo: number
  status: 'active' | 'archived' | 'hidden'
  is_available: boolean
  stock_quantity: number | null
  created_at: string
  vendor_id: string
  vendor_name: string
  vendor_status: string
  category: string | null
  photo: number | null
}
export const listProducts = (q: string, status: string | null, n: number) =>
  rpc<{ total: number; rows: AdminProduct[] }>('admin_list_products', {
    p_q: q || null,
    p_status: status,
    ...page(n),
  })

export type AdminCategory = {
  id: string
  slug: string
  name: string
  sort_order: number
  is_active: boolean
}
export const listAdminCategories = async () =>
  (await rpc<AdminCategory[]>('admin_list_categories')) ?? []

export type ContactMessage = {
  id: string
  name: string
  email: string
  subject: string
  message: string
  status: 'new' | 'read' | 'closed'
  created_at: string
  handled_at: string | null
}
export const listContactMessages = (status: string | null, n: number) =>
  rpc<{ total: number; rows: ContactMessage[] }>('staff_list_contact_messages', {
    p_status: status,
    ...page(n),
  })

export type PaymentFlag = {
  id: string
  order_id: string | null
  order_number: string | null
  reason: string
  details: Record<string, unknown> | null
  created_at: string
}
export const openPaymentFlags = async () =>
  (await rpc<PaymentFlag[]>('list_reconciliation_flags', { p_include_resolved: false })) ?? []

/** A recorded change, as the audit page shows it. */
export type AuditRow = {
  id: number
  occurred_at: string
  actor_id: string | null
  action: string
  entity_type: string | null
  entity_id: string | null
  details: Record<string, unknown> | null
}
