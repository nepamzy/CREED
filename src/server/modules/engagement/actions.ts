'use server'

import { jpegFrom } from '@/server/modules/vendors-and-catalogue/my-shop'
import { refresh, revalidatePath } from 'next/cache'
import { z } from 'zod'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { drainNotifications } from './dispatch'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { forget, forgetNowAndThen } from '@/server/kept'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { CATALOGUE_TAG, FACTS_TAG, PAGES_TAG } from '@/server/modules/shop/queries'
import { SETTING_INFO, readSetting, showValue } from './settings-catalog'
import { isAllowedPushEndpoint } from './push'
import { notifyAdmin } from './admin-alerts'
import { renderEmail } from './email-templates'
import { mailConfig, sendMailDetailed } from './mail'
import { crowdLimit, sha256Hex } from '@/server/modules/identity-and-access/security'
import { loadPrincipal, signedInEmail } from '@/server/modules/identity-and-access/guard'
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
  const photo = jpegFrom(fd.get('photo'), 250_000)
  const lost = photo
    ? (await sb.rpc('add_review_photo', { p_order: order, p_jpeg: photo })).error
    : null
  forgetNowAndThen(PAGES_TAG)
  revalidatePath(`/orders/${order}`)
  return done(
    lost
      ? 'Your review is published, but the photo could not be saved.'
      : 'Thank you. Your review is published and cannot be edited.',
  )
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
  if (error) return dbFailed(error, 'Say why in a few more words.')
  forget(PAGES_TAG)
  refresh()
  return done(
    text(fd, 'decision', 10) === 'hide'
      ? 'The review is hidden. Nobody sees it any more.'
      : 'The review stays.',
  )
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
  if (error) return dbFailed(error, 'Say why in a few more words.')
  forget(PAGES_TAG)
  refresh()
  return done('Everybody can see the review again.')
}

export async function sendMessageAgainAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'messageId', 40)
  if (!uuid.safeParse(id).success) return failed('That message was not found.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_retry_message', { p_message: id })
  if (error) return dbFailed(error, 'It could not be sent again.')
  await drainNotifications(10)
  refresh()
  return done('We tried it again. If it is still in the list, it did not work.')
}

export async function setSettingAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const key = text(fd, 'key', 60)
  const info = SETTING_INFO[key]
  if (!info) return failed('That setting cannot be changed here.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const read = readSetting(info.kind, text(fd, 'value', 3000))
  if (!read.ok) return failed(read.error, 'value')
  const why = text(fd, 'reason', 500)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('set_platform_setting', {
    p_key: key,
    p_value: read.value,
    // the record of changes always has a reason; the owner does not have to type one each time
    p_reason: why.length >= 10 ? why : `Changed on the settings page. ${why}`.trim(),
  })
  if (error) {
    // Key and database code only: never the value or the reason text.
    logger.warn('setting change refused', { setting: key, sqlstate: error.code })
    return dbFailed(error, 'That is outside what is possible for this setting.')
  }
  // the shop front reads these from its memory: let it look again at once
  forget(FACTS_TAG, CATALOGUE_TAG, PAGES_TAG)
  refresh()
  return done(`${info.title}: ${showValue(info.kind, read.value)}`)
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
    return failed('Tick the box first. This cannot be undone.', 'confirm')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('admin_erase_account', {
    p_user: user,
    p_reason: text(fd, 'reason', 500),
    p_data_request: request || null,
  })
  if (error) return dbFailed(error, 'Say why in a few more words.')
  refresh()
  const r = data as { erased: boolean; blockers?: string[]; already_erased?: boolean }
  if (!r.erased) return failed('This account still has something open, so it was not erased.')
  return done(
    r.already_erased
      ? 'This account was erased before.'
      : 'The account is erased. Orders and payments are kept, without the person’s details.',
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
  if (error) return dbFailed(error, 'Write a little more; the person reads it.')
  refresh()
  return done('Saved. The person sees your answer in their account.')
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
  if (
    !(await crowdLimit('contact', 3600, 50)) ||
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
  if (error) return dbFailed(error, 'The message could not be changed.')
  refresh()
  return done(status === 'closed' ? 'Closed.' : 'Marked as read.')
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
    return failed('Wait a few minutes before you send another test.')
  if (!mailConfig())
    return failed(
      'Email is not set up yet: BREVO_API_KEY or MAIL_FROM is missing in the hosting settings.',
    )
  const to = await signedInEmail()
  if (!to) return failed('Your account has no email address.')
  const site = process.env.SITE_URL ?? 'http://localhost:3000'
  const out = await sendMailDetailed(
    to,
    renderEmail({
      subject: 'A test from Creed',
      preheader: 'If you can read this, email works.',
      heading: 'Email works',
      paragraphs: ['You sent this test from the settings page.'],
      siteUrl: site,
    }),
  )
  if (out.result === 'sent') return done(`Sent to ${to}. Look in the inbox and in spam.`)
  return failed(
    `Brevo did not take it${out.status ? ` (code ${out.status})` : ''}${out.reason ? `: ${out.reason}` : ''}.`,
  )
}
