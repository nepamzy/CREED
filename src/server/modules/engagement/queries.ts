import 'server-only'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export type NotificationItem = {
  id: string
  kind: string
  title: string
  body: string
  link: string | null
  read: boolean
  created_at: string
}
export type NotificationPage = { unread: number; items: NotificationItem[] }
export type OrderReviewState = {
  can_review: boolean
  reason?: 'already_reviewed' | 'own_shop' | 'not_finished'
  review?: { rating: number; comment: string | null; status: string }
}
export type PublicReviews = {
  count: number
  average_tenths: number | null
  reviews: { id: string; rating: number; comment: string | null; created_at: string }[]
}
export type ReviewReportRow = {
  id: string
  review_id: string
  reason: string
  note: string | null
  status: 'open' | 'upheld' | 'dismissed'
  created_at: string
  resolution_reason: string | null
  rating: number
  comment: string | null
  review_status: string
  vendor: string
}
export type JobHealth = {
  jobs: {
    job: string
    last_run_at: string | null
    last_ok_at: string | null
    last_run_ok: boolean | null
    failures_24h: number
    max_age_minutes: number
  }[]
  problems: { job: string; kind: string }[]
  notifications: Record<string, number | null>
  note: string
}

export const PAGE_SIZE = 20
const uuid = z.uuid()

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T | null> {
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc(fn, args)
  if (error) return null
  return data as T
}

/** Page numbers come from the URL: clamp to a sane integer before they reach the database. */
export function pageParam(v: string | string[] | undefined): number {
  const n = Number(Array.isArray(v) ? v[0] : v)
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 1
}

export const listNotifications = (page = 1, unreadOnly = false) =>
  rpc<NotificationPage>('list_my_notifications', {
    p_limit: PAGE_SIZE,
    p_offset: (page - 1) * PAGE_SIZE,
    p_unread_only: unreadOnly,
  })
export const unreadCount = async () =>
  (await rpc<NotificationPage>('list_my_notifications', { p_limit: 1, p_offset: 0 }))?.unread ?? 0
export const getNotificationPreferences = async () =>
  (await rpc<{ email_enabled: boolean; offers_enabled: boolean }>(
    'get_notification_preferences',
  )) ?? { email_enabled: false, offers_enabled: true }

export const myOrderReview = (order: string) =>
  uuid.safeParse(order).success
    ? rpc<OrderReviewState>('my_order_review', { p_order: order })
    : null
export const vendorReviews = (slug: string, page = 1) =>
  rpc<PublicReviews>('get_vendor_reviews', {
    p_slug: slug,
    p_limit: 10,
    p_offset: (page - 1) * 10,
  })

export const listReviewReports = async (status: string | null, page = 1) =>
  (await rpc<{ total: number; rows: ReviewReportRow[] }>('staff_list_review_reports', {
    p_status: status,
    p_limit: PAGE_SIZE,
    p_offset: (page - 1) * PAGE_SIZE,
  })) ?? { total: 0, rows: [] }

export type DeliverySummary = {
  queued: number
  delivered_to_test_sink: number
  failed: number
  not_requested: number
}
export const myDeliverySummary = () => rpc<DeliverySummary>('my_notification_delivery_summary')

export const adminOverview = () => rpc<Record<string, number>>('admin_overview')
export const jobHealth = () => rpc<JobHealth>('admin_job_health')

export type DeadNotification = {
  id: string
  kind: string
  attempts: number
  last_error: string | null
  created_at: string
  requeues: number
  eligible: boolean
  blocked_by: string | null
}
/** Dead notification items (ids, counts and the system-written error only: never the message text). */
export const deadNotifications = async () =>
  (await rpc<DeadNotification[]>('admin_list_dead_notifications', { p_limit: 20 })) ?? []

/** Settings an administrator may change here. The database validates each value again and refuses locked keys. */
export const EDITABLE_SETTINGS = [
  'delivery_fee_kobo',
  'vendor_commission_bps',
  'commission_afit_bps',
  'unpaid_order_expiry_minutes',
  'max_cart_item_quantity',
  'handover_token_ttl_minutes',
  'location_max_accuracy_m',
  'location_max_age_seconds',
  'location_min_interval_seconds',
  'location_stale_after_seconds',
  'arrival_max_accuracy_m',
  'arrival_max_age_seconds',
  'default_geofence_radius_m',
  'location_history_retention_hours',
  'delivery_proof_ttl_minutes',
  'refund_support_approval_limit_kobo',
  'refund_fee_policy',
  'delivery_fee_collection_mode',
  'return_policy',
  // opens ordering for customers once the AFIT board has approved the launch (type true or false)
  'ordering_open',
  'pay_on_delivery_enabled',
  // pay each shop through its own Paystack sub-account (see Admin, Settings); leave off until the Paystack side is ready
  'payment_split_enabled',
  // shop sign-up by personal invitation link only (on during the beta)
  'vendor_invite_only',
] as const

export type SettingRow = {
  key: string
  value: unknown
  note: string | null
  updated_at: string | null
}
export const listSettings = async (): Promise<SettingRow[]> => {
  const sb = await createSupabaseServerClient()
  const { data } = await sb
    .from('platform_settings')
    .select('key, value, note, updated_at')
    .order('key')
  return (data ?? []) as SettingRow[]
}

export type DataRequest = {
  id: string
  kind: 'access' | 'correction' | 'deletion' | 'closure' | 'other'
  status: 'open' | 'in_progress' | 'completed' | 'declined'
  response_note: string | null
  created_at: string
  handled_at: string | null
}
export type AdminDataRequest = DataRequest & {
  detail: string | null
  requester: string | null
  user_id: string
  erased: boolean
}
export type ErasurePreview = { erased: boolean; blockers: string[] }
export const erasurePreview = async (userId: string) =>
  await rpc<ErasurePreview>('admin_erasure_preview', { p_user: userId })
export const myDataRequests = async () => (await rpc<DataRequest[]>('my_data_requests')) ?? []
export const adminDataRequests = async () =>
  (await rpc<AdminDataRequest[]>('admin_list_data_requests', { p_status: null })) ?? []
