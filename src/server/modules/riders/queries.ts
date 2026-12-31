import 'server-only'
import { cache } from 'react'
import type { RiderMap } from '@/components/domain/shop-rider-map'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { answer } from '@/server/modules/shared/answer'

export type MyRider = {
  full_name: string
  phone: string
  /** Takes deliveries from every shop and is paid by Creed. Otherwise the rider only rides for their own shop. */
  in_pool: boolean
  vehicle_type: string | null
  plate: string | null
  area_id: string | null
  area: string | null
  /** The shop whose code the rider used, if any. */
  shop: string | null
  terms_version: string
  terms_title: string
  terms_body: string
  terms_approved: boolean
  terms_acknowledged: boolean
  active: boolean
  shift_started_at: string | null
  active_deliveries: number
  /** Parcels the rider has with them. */
  carrying: number
  offers: number
  today_kobo: number
  today_deliveries: number
  balance_kobo: number
  bank_set: boolean
}
export type Offer = {
  order_id: string
  order_number: string
  vendor_name: string
  pickup: string | null
  pickup_area: string | null
  deliver_to: string | null
  distance_m: number | null
  /** null: the shop pays its own rider */
  pay_kobo: number | null
  offered_at: string
  size?: 'small' | 'medium' | 'large'
  pay_on_delivery: boolean
  pieces: number
  to_shop_m: number | null
}
export type Assignment = {
  assignment_id: string
  order_id: string
  order_number: string
  vendor_name: string
  pickup: string | null
  pickup_area: string | null
  pickup_lat: number | null
  pickup_lng: number | null
  shop_phone: string | null
  deliver_to: string | null
  status: 'accepted' | 'picked_up' | 'en_route'
  order_status: string
  sequence: number
  arrival_detected_at: string | null
  distance_m: number | null
  pay_kobo: number | null
  pieces: number
  pay_on_delivery: boolean
  /** the delivery fee is not in: the trip is locked and the database gives no place of the customer */
  fee_due: boolean
  street: string | null
  landmark: string | null
  spot: string | null
  instructions: string | null
  receiver_name: string | null
  dest_lat: number | null
  dest_lng: number | null
  /** 'area': the customer put no pin, only the middle of the area is known */
  dest_kind: string | null
}
export type RiderIssue = {
  id: string
  order_id: string
  order_status: string
  order_number: string
  reason: string
  note: string | null
  created_at: string
  assignment_id: string | null
  assignment_status: string | null
}

export const getMyRider = cache(async (): Promise<MyRider | null> => {
  const sb = await createSupabaseServerClient()
  return answer<MyRider>(await sb.rpc('my_rider'), 'my_rider')
})
export async function getOffers(): Promise<Offer[]> {
  const sb = await createSupabaseServerClient()
  return answer<Offer[]>(await sb.rpc('list_delivery_offers'), 'list_delivery_offers') ?? []
}
export async function getAssignments(): Promise<Assignment[]> {
  const sb = await createSupabaseServerClient()
  return answer<Assignment[]>(await sb.rpc('my_assignments'), 'my_assignments') ?? []
}

export type HistoryRow = {
  assignment_id: string
  order_number: string
  vendor_name: string
  deliver_to: string | null
  status: 'completed' | 'released'
  finished_at: string
  accepted_at: string
  release_reason: string | null
  distance_m: number | null
  earned_kobo: number | null
}
export type DeliveryHistory = { completed: number; released: number; rows: HistoryRow[] }
/** The signed-in rider's own finished assignments (the database function only ever returns the caller's). */
export async function getDeliveryHistory(limit: number, offset: number): Promise<DeliveryHistory> {
  const sb = await createSupabaseServerClient()
  return (
    answer<DeliveryHistory>(
      await sb.rpc('rider_delivery_history', { p_limit: limit, p_offset: offset }),
      'rider_delivery_history',
    ) ?? { completed: 0, released: 0, rows: [] }
  )
}

/** Thresholds the browser needs for its own pre-checks and polling cadence (the database stays authoritative). */
export async function locationSettings() {
  const { data } = await createSupabaseServiceClient()
    .from('platform_settings')
    .select('key, value')
    .in('key', [
      'location_max_accuracy_m',
      'location_max_age_seconds',
      'location_min_interval_seconds',
      'location_send_interval_seconds',
    ])
  const m = new Map((data ?? []).map((r) => [r.key as string, Number(r.value)]))
  return {
    maxAccuracyM: m.get('location_max_accuracy_m') ?? 100,
    maxAgeSeconds: m.get('location_max_age_seconds') ?? 120,
    minIntervalSeconds: m.get('location_min_interval_seconds') ?? 3,
    sendIntervalSeconds: m.get('location_send_interval_seconds') ?? 30,
  }
}
export async function listOpenRiderIssues(): Promise<RiderIssue[]> {
  const sb = await createSupabaseServerClient()
  return answer<RiderIssue[]>(await sb.rpc('list_rider_issues'), 'list_rider_issues') ?? []
}
export async function listPendingRiderPickups() {
  const sb = await createSupabaseServerClient()
  return (
    answer<{ order_id: string; order_number: string; rider_name: string; assignment_no: number }[]>(
      await sb.rpc('vendor_pending_rider_pickups'),
      'vendor_pending_rider_pickups',
    ) ?? []
  )
}

export type RiderPay = {
  in_pool: boolean
  balance_kobo: number
  today_kobo: number
  week_kobo: number
  total_kobo: number
  deliveries: number
  earnings: {
    id: string
    kind: 'delivery' | 'bonus' | 'correction'
    amount_kobo: number
    note: string | null
    created_at: string
    order_number: string | null
    vendor_name: string | null
    area: string | null
  }[]
  payments: { id: string; amount_kobo: number; note: string | null; created_at: string }[]
}
export async function getMyPay(): Promise<RiderPay | null> {
  const sb = await createSupabaseServerClient()
  return answer<RiderPay>(await sb.rpc('my_rider_pay'), 'my_rider_pay')
}

export type RiderBank = {
  set: boolean
  bank_name?: string
  account_name?: string
  account_masked?: string
  ready_at?: string | null
}
export async function getMyBank(): Promise<RiderBank> {
  const sb = await createSupabaseServerClient()
  return (
    answer<RiderBank>(await sb.rpc('my_rider_bank_details'), 'my_rider_bank_details') ?? {
      set: false,
    }
  )
}

/** Has this person asked to ride with Creed, without being a rider yet? */
export async function waitsAsRider(): Promise<boolean> {
  const who = await loadPrincipal()
  if (!who.authenticated || who.roles.includes('rider')) return false
  const { data } = await (
    await createSupabaseServerClient()
  )
    .from('rider_applications')
    .select('id')
    .eq('applicant_id', who.userId!)
    .in('status', ['pending', 'rejected'])
    .limit(1)
  return Boolean(data?.length)
}

/** Where the rider is who comes to collect this order, for the shop. The database checks that the order is theirs. */
export async function riderOnTheWay(orderId: string): Promise<RiderMap | null> {
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('vendor_rider_map', { p_order: orderId })
  return error ? null : (data as RiderMap)
}
