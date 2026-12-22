'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { EDITABLE_SETTINGS } from './queries'
import { isAllowedPushEndpoint } from './push'
import { notifyAdmin } from './admin-alerts'
import { renderEmail } from './email-templates'
import { mailConfig, sendMailDetailed } from './mail'
import { clientIp, sha256Hex } from '@/server/modules/identity-and-access/security'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import {
  dbFailed,
  done,
  failed,
  gate,
  int,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const uuid = z.uuid()
const CUSTOMER: AccessRequirement = { roles: ['customer'], aal: 'aal2' }
const ANY_USER: AccessRequirement = { aal: 'aal2' }
const SUPPORT: AccessRequirement = { roles: ['platform_admin', 'support_agent'], aal: 'aal2' }
const ADMIN: AccessRequirement = { roles: ['platform_admin'], aal: 'aal2' }

export async function markNotificationsReadAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (id && !uuid.safeParse(id).success) return failed('That notification was not found.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('notification_mark_read', { p_id: id || null })
  if (error) return dbFailed(error, 'Could not update your notifications.')
  revalidatePath('/notifications')
  return id ? { ok: true } : done('All read.')
}

export async function setNotificationPreferenceAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const [mail, offers] = await Promise.all([
    sb.rpc('set_notification_preference', { p_email: text(fd, 'email_enabled', 5) === 'on' }),
    sb.rpc('set_offers_preference', { p_on: text(fd, 'offers_enabled', 5) === 'on' }),
  ])
  const error = mail.error ?? offers.error
  if (error) return dbFailed(error, 'Could not save your choice.')
  revalidatePath('/notifications')
  return done('Saved.')
}

export async function createReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const order = text(fd, 'orderId', 40)
  if (!uuid.safeParse(order).success) return failed('That order was not found.')
  const g = await gate(CUSTOMER)
  if ('state' in g) return g.state
  const rating = int(fd, 'rating')
  if (rating === null || rating < 1 || rating > 5) return failed('Choose a rating from 1 to 5.')
  if (!(await rateLimit(`review:${g.who.userId}`, 3600, 10)))
    return failed('Too many requests. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('create_review', {
    p_order: order,
    p_rating: rating,
    p_comment: text(fd, 'comment', 500) || null,
  })
  if (error) return dbFailed(error, 'Your review could not be saved.')
  revalidatePath(`/orders/${order}`)
  return done('Thank you. Your review is published and cannot be edited.')
}

export async function reportReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const review = text(fd, 'reviewId', 40)
  if (!uuid.safeParse(review).success) return failed('That review was not found.')
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`review-report:${g.who.userId}`, 3600, 10)))
    return failed('Too many requests. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('report_review', {
    p_review: review,
    p_reason: text(fd, 'reason', 20),
    p_note: text(fd, 'note', 300) || null,
  })
  if (error) return dbFailed(error, 'Your report could not be sent. Choose a reason.')
  return done('Thanks. Our team will look at it. The review stays visible until a decision.')
}

export async function moderateReportAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'reportId', 40)
  if (!uuid.safeParse(id).success) return failed('That report was not found.')
  const g = await gate(SUPPORT)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('moderate_review_report', {
    p_report: id,
    p_action: text(fd, 'decision', 10),
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error, 'Give a reason of at least 10 characters.')
  revalidatePath('/admin/reviews')
  return done('Decision recorded.')
}

export async function unhideReviewAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'reviewId', 40)
  if (!uuid.safeParse(id).success) return failed('That review was not found.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('unhide_review', {
    p_review: id,
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error, 'Give a reason of at least 10 characters.')
  revalidatePath('/admin/reviews')
  return done('Review restored.')
}

export async function requeueNotificationAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const id = text(fd, 'outboxId', 40)
  if (!uuid.safeParse(id).success) return failed('That notification was not found.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('admin_requeue_notification', {
    p_outbox: id,
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error, 'Give a reason of at least 10 characters.')
  revalidatePath('/admin/jobs')
  const r = data as { requeued?: boolean; blocked_by?: string } | null
  if (!r?.requeued)
    return failed(`Not requeued: ${(r?.blocked_by ?? 'not eligible').replaceAll('_', ' ')}.`)
  return done('Requeued. It will be retried by the next notification job run.')
}

export async function setSettingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const key = text(fd, 'key', 60)
  if (!(EDITABLE_SETTINGS as readonly string[]).includes(key))
    return failed('That setting cannot be changed here.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  let value: unknown
  try {
    value = JSON.parse(text(fd, 'value', 2000))
  } catch {
    return failed('The value must be a number, "text in quotes", or a JSON object.')
  }
  const sb = await createSupabaseServerClient()
  const reason = text(fd, 'reason', 500)
  if (reason.length < 10) return failed('Give a reason of at least 10 characters.')
  const { error } = await sb.rpc('set_platform_setting', {
    p_key: key,
    p_value: value,
    p_reason: reason,
  })
  if (error) {
    // Key and database code only: never the value or the reason text.
    logger.warn('setting change refused', { setting: key, sqlstate: error.code })
    return dbFailed(error, 'That value was refused. Check the allowed range.')
  }
  revalidatePath('/admin/settings')
  return done('Saved and recorded in the audit trail.')
}

const DATA_KINDS = ['access', 'correction', 'deletion', 'closure', 'other'] as const

export async function submitDataRequestAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const kind = text(fd, 'kind', 20)
  if (!(DATA_KINDS as readonly string[]).includes(kind))
    return failed('Choose what you are asking for.')
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('submit_data_request', {
    p_kind: kind,
    p_detail: text(fd, 'detail', 500) || null,
  })
  if (error) return dbFailed(error, 'Could not record your request.')
  revalidatePath('/account/data-requests')
  const r = data as { created?: boolean } | null
  return r?.created
    ? done('Your request was recorded. A person will review it; nothing is changed automatically.')
    : failed('You already have an open request of this kind.')
}

export async function eraseAccountAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const user = text(fd, 'userId', 40)
  const request = text(fd, 'requestId', 40)
  if (!uuid.safeParse(user).success) return failed('That account was not found.')
  if (request && !uuid.safeParse(request).success) return failed('That request was not found.')
  if (text(fd, 'confirm', 5) !== 'on')
    return failed('Tick the box to confirm that you understand erasure cannot be undone.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('admin_erase_account', {
    p_user: user,
    p_reason: text(fd, 'reason', 500),
    p_data_request: request || null,
  })
  if (error) return dbFailed(error, 'Give a reason of at least 10 characters.')
  revalidatePath('/admin/data-requests')
  const r = data as { erased: boolean; blockers?: string[]; already_erased?: boolean }
  if (!r.erased)
    return failed(`Not erased yet. Unfinished business: ${(r.blockers ?? []).join(', ')}.`)
  return done(
    r.already_erased
      ? 'Already erased earlier; nothing changed.'
      : 'Account erased. Financial records were kept without personal details.',
  )
}

export async function resolveDataRequestAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const id = text(fd, 'requestId', 40)
  if (!uuid.safeParse(id).success) return failed('That request was not found.')
  const status = text(fd, 'status', 20)
  if (!['in_progress', 'completed', 'declined'].includes(status))
    return failed('Choose an outcome.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_resolve_data_request', {
    p_id: id,
    p_status: status,
    p_note: text(fd, 'note', 500),
  })
  if (error) return dbFailed(error, 'Give a note of at least 10 characters.')
  revalidatePath('/admin/data-requests')
  return done('Recorded.')
}

const pushSub = z.object({
  endpoint: z.string().max(1000).refine(isAllowedPushEndpoint),
  p256dh: z.string().min(20).max(200),
  auth: z.string().min(8).max(100),
})
const MAX_DEVICES = 5

/** Registers this browser/phone for pop-up notifications. One person may register up to five devices. */
export async function savePushSubscriptionAction(input: unknown): Promise<ActionState> {
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const userId = g.who.userId
  if (!userId) return failed('Please sign in to continue.')
  if (!(await rateLimit(`push:save:${userId}`, 3600, 20)))
    return failed('Too many attempts. Please try again later.')
  const parsed = pushSub.safeParse(input)
  if (!parsed.success) return failed('This device cannot receive pop-ups.')
  const svc = createSupabaseServiceClient()
  const mine = await svc.from('push_subscriptions').select('endpoint').eq('user_id', userId)
  if (mine.error) return failed('Could not turn on pop-ups. Please try again.')
  const known = (mine.data ?? []).some((r) => r.endpoint === parsed.data.endpoint)
  if (!known && (mine.data ?? []).length >= MAX_DEVICES)
    return failed('You have pop-ups on five devices already. Turn one off first.')
  const { error } = await svc
    .from('push_subscriptions')
    .upsert({ user_id: userId, ...parsed.data }, { onConflict: 'endpoint' })
  if (error) {
    logger.warn('push subscription save failed', { code: error.code })
    return failed('Could not turn on pop-ups. Please try again.')
  }
  revalidatePath('/notifications')
  return done('Pop-ups are on for this device.')
}

/**
 * Quietly (re)binds this device to whoever is signed in right now. A phone is often used by more than one account
 * (customer, shop, rider): the pop-up address belongs to the device, so it must follow the person who is signed in.
 * Makes room by dropping the oldest device when the person already has five.
 */
export async function syncPushSubscriptionAction(input: unknown): Promise<ActionState> {
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const userId = g.who.userId
  if (!userId) return failed('Please sign in to continue.')
  if (!(await rateLimit(`push:sync:${userId}`, 3600, 120)))
    return failed('Too many attempts. Please try again later.')
  const parsed = pushSub.safeParse(input)
  if (!parsed.success) return failed('This device cannot receive pop-ups.')
  const svc = createSupabaseServiceClient()
  const mine = await svc
    .from('push_subscriptions')
    .select('endpoint, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
  if (mine.error) return failed('Could not update pop-ups.')
  const rows = mine.data ?? []
  const known = rows.some((r) => r.endpoint === parsed.data.endpoint)
  if (!known && rows.length >= MAX_DEVICES) {
    const drop = rows.slice(0, rows.length - MAX_DEVICES + 1).map((r) => r.endpoint)
    await svc.from('push_subscriptions').delete().eq('user_id', userId).in('endpoint', drop)
  }
  const { error } = await svc
    .from('push_subscriptions')
    .upsert({ user_id: userId, ...parsed.data }, { onConflict: 'endpoint' })
  if (error) {
    logger.warn('push subscription sync failed', { code: error.code })
    return failed('Could not update pop-ups.')
  }
  return { ok: true }
}

export async function removePushSubscriptionAction(endpoint: string): Promise<ActionState> {
  const g = await gate(ANY_USER)
  if ('state' in g) return g.state
  const userId = g.who.userId
  if (!userId) return failed('Please sign in to continue.')
  if (!(await rateLimit(`push:remove:${userId}`, 3600, 20)))
    return failed('Too many attempts. Please try again later.')
  if (typeof endpoint !== 'string' || endpoint.length > 1000) return failed('Not found.')
  const { error } = await createSupabaseServiceClient()
    .from('push_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('endpoint', endpoint)
  if (error) return failed('Could not turn off pop-ups. Please try again.')
  revalidatePath('/notifications')
  return done('Pop-ups are off for this device.')
}

const contactSchema = z.object({
  name: z.string().trim().min(2, 'Enter your name.').max(80),
  email: z.email('Enter a valid email address.').max(254),
  subject: z.string().trim().min(3, 'Enter a short subject.').max(100),
  message: z.string().trim().min(10, 'Write at least a few words.').max(2000),
})

/** Public contact form. No login needed; rate limited by address and e-mail; staff read it in Administration. */
export async function submitContactAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  // a hidden field real people never fill in: bots do. Pretend success so they learn nothing.
  if (text(fd, 'website', 100)) return done('Thank you. We received your message.')
  const parsed = contactSchema.safeParse({
    name: text(fd, 'name', 80),
    email: text(fd, 'email', 254).toLowerCase(),
    subject: text(fd, 'subject', 100),
    message: text(fd, 'message', 2000),
  })
  if (!parsed.success) return failed(parsed.error.issues[0]?.message ?? 'Check your message.')
  const ip = await clientIp()
  if (
    !(await rateLimit(`contact:ip:${ip}`, 3600, 5)) ||
    !(await rateLimit(`contact:email:${sha256Hex(parsed.data.email)}`, 3600, 3))
  )
    return failed('Too many messages. Please try again later.')
  const who = await loadPrincipal()
  const { error } = await createSupabaseServiceClient()
    .from('contact_messages')
    .insert({ ...parsed.data, user_id: who.userId })
  if (error) {
    logger.warn('contact message not saved', { code: error.code })
    return failed('We could not send your message. Please try again.')
  }
  notifyAdmin({ type: 'contact_message' })
  return done('Thank you. We received your message and will reply by email.')
}

export async function setContactStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['platform_admin', 'support_agent'], aal: 'aal2' })
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const status = text(fd, 'status', 10)
  if (!uuid.safeParse(id).success || !['read', 'closed'].includes(status))
    return failed('That message was not found.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('staff_set_contact_message_status', { p_id: id, p_status: status })
  if (error) return dbFailed(error, 'Could not update the message.')
  revalidatePath('/admin/messages')
  return done(status === 'closed' ? 'Marked as closed.' : 'Marked as read.')
}

/**
 * Sends ONE test e-mail to the signed-in administrator and says exactly what the mail provider answered, so a
 * misconfigured key, sender or blocked server address can be seen at once. Rate limited; nothing but the provider's own
 * short reason is shown, never the key.
 */
export async function sendTestEmailAction(): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  if (!g.who.userId || !(await rateLimit(`test-mail:${g.who.userId}`, 300, 5)))
    return failed('Please wait a few minutes before sending another test.')
  if (!mailConfig())
    return failed(
      'E-mail is not switched on: BREVO_API_KEY or MAIL_FROM is missing or invalid on the server.',
    )
  const sb = await createSupabaseServerClient()
  const { data } = await sb.auth.getUser()
  const to = data.user?.email
  if (!to) return failed('Your account has no e-mail address to send to.')
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const out = await sendMailDetailed(
    to,
    renderEmail({
      subject: '\u2705 Creed test e-mail',
      preheader: 'If you can read this, e-mail delivery works.',
      emoji: '\u2705',
      heading: 'E-mail delivery works',
      paragraphs: ['This is a test message from the Creed settings page.'],
      siteUrl: site,
    }),
  )
  if (out.result === 'sent')
    return done(
      `Test e-mail accepted by the provider and sent to ${to}. Check the inbox and spam folder.`,
    )
  return failed(
    `The provider did not accept the e-mail${out.status ? ` (HTTP ${out.status})` : ''}${out.reason ? `: ${out.reason}` : ''}.`,
  )
}
