import { lagosDateTime } from '@/lib/time'
import 'server-only'
import { after } from 'next/server'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit, sha256Hex } from '@/server/modules/identity-and-access/security'
import {
  applicationDecisionEmail,
  applicationReceivedEmail,
  notificationEmail,
  passwordChangedEmail,
  signInAlertEmail,
  welcomeEmail,
  type RenderedEmail,
} from './email-templates'
import { mailConfig, sendMail, type MailConfig, type MailResult } from './mail'
import {
  pushConfig,
  sendPush,
  type PushConfig,
  type PushPayload,
  type PushResult,
  type PushSub,
} from './push'
import { safePushText } from '@/lib/push-text'
import { TAGS, tagFor } from '@/lib/notification-tag'

/**
 * Delivery worker: turns each in-app notification (written by the database triggers for orders, refunds, returns and
 * support cases) into one branded e-mail and one pop-up per registered device, exactly once.
 *  - The database hands each notification to one caller only (public.dispatch_claim), so two workers never double-send.
 *  - A channel that is not configured, a person who opted out of e-mail, or an unconfirmed address is "skipped", never an error.
 *  - A transient failure leaves the channel pending (retried by a later claim, three attempts in all), then marks it failed.
 *  - If neither channel is configured nothing is claimed, so notifications are delivered once configuration is added.
 *  - Many people are served at once, so news for thousands of followers takes a minute or two. What is meant for one person goes out in order.
 *  - Never throws to its caller. Never logs addresses, keys or message text.
 */
export type Claimed = {
  id: string
  user_id: string
  kind: string
  title: string
  body: string
  link: string | null
  attempts: number
  email_status: 'pending' | 'sent' | 'skipped' | 'failed'
  push_status: 'pending' | 'sent' | 'skipped' | 'failed'
}
export type Report = {
  email_status: Claimed['email_status']
  push_status: Claimed['push_status']
  last_error: string | null
}
export type StoredSub = PushSub & { id: string; user_id: string }

export type Deps = {
  mail: MailConfig | null
  push: PushConfig | null
  siteUrl: string
  claim: (limit: number) => Promise<Claimed[]>
  confirmedEmail: (userId: string) => Promise<string | null>
  emailOptOuts: (userIds: string[]) => Promise<Set<string>>
  subscriptions: (userIds: string[]) => Promise<Map<string, StoredSub[]>>
  sendEmail: (to: string, mail: RenderedEmail) => Promise<MailResult>
  sendPush: (sub: PushSub, payload: PushPayload) => Promise<PushResult>
  dropSubscription: (endpoint: string) => Promise<void>
  report: (id: string, r: Report) => Promise<void>
}
export type DrainResult = {
  disabled: boolean
  claimed: number
  emailed: number
  pushed: number
  failed: number
}

const MAX_ATTEMPTS = 3
/** As many as the database hands out in one go. */
const AT_ONCE = 50

/** Sends what waits until nothing waits any more, or the time is up. */
export async function drainNotifications(
  seconds: number,
  deps: Deps = defaultDeps(),
): Promise<DrainResult> {
  const out: DrainResult = { disabled: false, claimed: 0, emailed: 0, pushed: 0, failed: 0 }
  const end = Date.now() + seconds * 1000
  try {
    if (!deps.mail && !deps.push) return { ...out, disabled: true }
    for (;;) {
      const items = await deps.claim(AT_ONCE)
      out.claimed += items.length
      if (items.length > 0) await send(items, deps, out)
      if (items.length < AT_ONCE || Date.now() >= end) break
    }
  } catch (e) {
    logger.warn('notification delivery run failed', { err: e instanceof Error ? e.name : 'error' })
  }
  return out
}

async function send(items: Claimed[], deps: Deps, out: DrainResult): Promise<void> {
  const userIds = [...new Set(items.map((n) => n.user_id))]
  const [optOut, subs] = await Promise.all([
    deps.mail ? deps.emailOptOuts(userIds) : new Set<string>(),
    deps.push ? deps.subscriptions(userIds) : new Map<string, StoredSub[]>(),
  ])
  const forOne = async (userId: string) => {
    for (const n of items.filter((x) => x.user_id === userId)) {
      let email = n.email_status
      let pushStatus = n.push_status
      let err: string | null = null
      const last = n.attempts >= MAX_ATTEMPTS
      if (email === 'pending') {
        // what is about the safety of an account goes out whatever somebody switched off
        if (!deps.mail || (optOut.has(n.user_id) && n.kind !== 'safety')) email = 'skipped'
        else {
          const to = await deps.confirmedEmail(n.user_id)
          if (!to) email = 'skipped'
          else {
            const r = await deps.sendEmail(to, notificationEmail(n, deps.siteUrl))
            if (r === 'sent') {
              email = 'sent'
              out.emailed++
            } else if (r === 'disabled') email = 'skipped'
            else {
              email = last ? 'failed' : 'pending'
              err = 'e-mail not accepted'
            }
          }
        }
      }
      if (pushStatus === 'pending') {
        const mine = subs.get(n.user_id) ?? []
        if (!deps.push || mine.length === 0) pushStatus = 'skipped'
        else {
          const text = safePushText(n.title, n.body)
          const tag = tagFor(n.kind, n.title)
          const payload: PushPayload = {
            id: n.id,
            tag,
            title: `${TAGS[tag].dot} ${text.title}`,
            body: text.body,
            url: n.link && /^\/[A-Za-z0-9_/-]{0,120}$/.test(n.link) ? n.link : '/notifications',
          }
          const results = await Promise.all(
            mine.map(async (s) => {
              const r = await deps.sendPush(s, payload)
              if (r === 'gone') await deps.dropSubscription(s.endpoint)
              return r
            }),
          )
          if (results.includes('sent')) {
            pushStatus = 'sent'
            out.pushed++
          } else if (results.every((r) => r === 'gone' || r === 'disabled')) pushStatus = 'skipped'
          else {
            pushStatus = last ? 'failed' : 'pending'
            err = err ?? 'push not accepted'
          }
        }
      }
      if (email === 'failed' || pushStatus === 'failed') out.failed++
      await deps.report(n.id, { email_status: email, push_status: pushStatus, last_error: err })
    }
  }
  // trouble with one person's messages stops nobody else's: theirs are taken up again after ten minutes
  const done = await Promise.allSettled(userIds.map(forOne))
  const bad = done.filter((d) => d.status === 'rejected').length
  if (bad > 0) logger.warn('some messages were not sent', { people: bad })
}

export function defaultDeps(): Deps {
  const svc = createSupabaseServiceClient()
  return {
    mail: mailConfig(),
    push: pushConfig(),
    siteUrl: process.env.SITE_URL ?? 'http://localhost:3000',
    async claim(limit) {
      const { data, error } = await svc.rpc('dispatch_claim', { p_limit: limit })
      if (error) throw new Error(`dispatch_claim failed: ${error.code ?? ''}`)
      return (data ?? []) as Claimed[]
    },
    async confirmedEmail(userId) {
      const { data } = await svc.auth.admin.getUserById(userId)
      const u = data?.user
      return u?.email && u.email_confirmed_at ? u.email : null
    },
    async emailOptOuts(userIds) {
      const { data } = await svc
        .from('notification_preferences')
        .select('user_id')
        .in('user_id', userIds)
        .eq('email_enabled', false)
      return new Set((data ?? []).map((r) => r.user_id as string))
    },
    async subscriptions(userIds) {
      const { data } = await svc
        .from('push_subscriptions')
        .select('id, user_id, endpoint, p256dh, auth')
        .in('user_id', userIds)
      const m = new Map<string, StoredSub[]>()
      for (const r of (data ?? []) as StoredSub[])
        m.set(r.user_id, [...(m.get(r.user_id) ?? []), r])
      return m
    },
    sendEmail: (to, mail) => sendMail(to, mail),
    sendPush: (sub, payload) => sendPush(sub, payload),
    async dropSubscription(endpoint) {
      await svc.from('push_subscriptions').delete().eq('endpoint', endpoint)
    },
    async report(id, r) {
      const done = r.email_status !== 'pending' && r.push_status !== 'pending'
      await svc
        .from('notification_dispatch')
        .update({
          email_status: r.email_status,
          push_status: r.push_status,
          last_error: r.last_error,
          done_at: done ? new Date().toISOString() : null,
        })
        .eq('notification_id', id)
    },
  }
}

/**
 * Sends right after the response, so people hear of something within seconds. Two starts in five seconds are enough for the whole town;
 * whoever comes too late for them leaves it to one more start when the five seconds are over, so that nothing lies until the next timer.
 */
export function kickDispatch(): void {
  if (!mailConfig() && !pushConfig()) return
  afterSafely(async () => {
    try {
      if (!(await rateLimit('dispatch:kick', 5, 2))) {
        if (!(await rateLimit('dispatch:late', 5, 1))) return
        await new Promise((r) => setTimeout(r, 5000))
      }
      await drainNotifications(25)
    } catch {
      /* best effort */
    }
  })
}

/** Welcome e-mail, at most once per address per year. */
export function notifyWelcome(email: string): void {
  afterSafely(async () => {
    try {
      if (!mailConfig()) return
      if (!(await rateLimit(`welcome:${sha256Hex(email)}`, 31536000, 1))) return
      await sendMail(email, welcomeEmail(process.env.SITE_URL ?? 'http://localhost:3000'))
    } catch {
      /* best effort */
    }
  })
}

function afterSafely(run: () => Promise<void>): void {
  try {
    after(run)
  } catch {
    void run()
  }
}

/** "New sign-in" alert, for a phone or computer that was not used before: at most one per person every 30 minutes. */
export function notifySignIn(email: string, device: string): void {
  afterSafely(async () => {
    try {
      if (!mailConfig()) return
      if (!(await rateLimit(`signin-alert:${sha256Hex(email)}`, 1800, 1))) return
      const when = `${lagosDateTime(new Date())} (Nigeria time)`
      await sendMail(
        email,
        signInAlertEmail({ when, device }, process.env.SITE_URL ?? 'http://localhost:3000'),
      )
    } catch {
      /* best effort */
    }
  })
}

/** Tells the owner of the account that the password was changed. */
export function notifyPasswordChanged(email: string): void {
  afterSafely(async () => {
    try {
      if (!mailConfig()) return
      await sendMail(email, passwordChangedEmail(process.env.SITE_URL ?? 'http://localhost:3000'))
    } catch {
      /* best effort */
    }
  })
}

/** "We received your application" to the person who just applied (their own signed-in address). */
export function notifyApplicationReceived(
  email: string | null | undefined,
  kind: 'vendor' | 'rider',
): void {
  if (!email) return
  afterSafely(async () => {
    try {
      if (!mailConfig()) return
      await sendMail(
        email,
        applicationReceivedEmail(kind, process.env.SITE_URL ?? 'http://localhost:3000'),
      )
    } catch {
      /* best effort */
    }
  })
}

/** Tells the applicant about an administrator's decision. The address is looked up on the server from the application. */
export function notifyApplicationDecision(
  table: 'vendor_applications' | 'rider_applications',
  applicationId: string,
  d: { kind: 'vendor' | 'rider'; approved: boolean; reason?: string | null },
): void {
  afterSafely(async () => {
    try {
      if (!mailConfig()) return
      const svc = createSupabaseServiceClient()
      const { data: app } = await svc
        .from(table)
        .select('applicant_id')
        .eq('id', applicationId)
        .maybeSingle()
      const applicant = (app as { applicant_id?: string } | null)?.applicant_id
      if (!applicant) return
      const { data: u } = await svc.auth.admin.getUserById(applicant)
      const email = u.user?.email
      if (!email) return
      await sendMail(
        email,
        applicationDecisionEmail(d, process.env.SITE_URL ?? 'http://localhost:3000'),
      )
    } catch {
      /* best effort */
    }
  })
}
