import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import { after } from 'next/server'
import { serverEnv } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { pourBagIntoCart } from '@/server/modules/cart-and-checkout/merge'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyWelcome } from '@/server/modules/engagement/dispatch'
import { alreadyHereEmail, confirmEmail } from '@/server/modules/engagement/email-templates'
import { mailConfig, sendMail, sendMailDetailed } from '@/server/modules/engagement/mail'
import { startRiderFromSignup } from '@/server/modules/riders/rider-from-signup'
import { startShopFromSignup } from '@/server/modules/vendors-and-catalogue/shop-from-signup'
import { whereFrom } from './device'
import { accountOf, accountOpened, takeOver } from './doors'
import { saveProfileDetails } from './identity'
import { rememberJoiner } from './joiner'
import { crowdLimit, rateLimit, sha256Hex, undoCrowd } from './security'
import { atLeast } from './slowly'

export type AuthUser = {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}
export type NewAccount = {
  email: string
  password: string
  fullName: string
  phone: string
  /** 1998-03-14, already checked: nobody under 18 gets here */
  birthday: string
  /** Kept with the account until the address is confirmed: what the person came to do. */
  metadata: Record<string, unknown>
  /** Where to take them once they are in. */
  next: string
}
export type Opened =
  /** `userId` is null when the address had an account already. The person is not told so on the screen; the email tells them. */
  | { state: 'check_email'; userId: string | null }
  | { state: 'refused'; error: string; field?: string }

const TOO_MANY = 'Too many tries. Wait a few minutes, then try again.'
const NOT_NOW = 'We could not open your account right now. Please try again.'
/** What an earlier sign-up with the same address may have left behind. */
const NOTHING = { intended_role: null, shop: null, rider: null, ref: null }

const site = () => serverEnv().SITE_URL
const linkFor = (token: string) =>
  `${site()}/auth/confirm?token_hash=${encodeURIComponent(token)}&type=signup`
/** The sign-in service keeps a code as the fingerprint of address and code together: the same text its link carries. */
export const tokenOf = (email: string, code: string) =>
  createHash('sha224')
    .update(email + code)
    .digest('hex')

/**
 * Opens an account and sends the confirmation code. The caller has already checked every answer.
 *
 * The screen says the same whether the address is new or has an account, and takes as long, so nobody finds out here who is a customer.
 */
export async function openAccount(a: NewAccount): Promise<Opened> {
  const started = Date.now()
  const mark = sha256Hex(a.email)
  if (
    // only accounts that nobody confirmed count: a confirmed one gives its place back
    !(await crowdLimit('signup', 3600, 500)) ||
    // one at a time, so two taps do not open the same account twice
    !(await rateLimit(`signup:now:${mark}`, 5, 1)) ||
    !(await rateLimit(`signup:email:${mark}`, 3600, 4)) ||
    !(await rateLimit(`signup:day:${mark}`, 86400, 8))
  )
    return { state: 'refused', error: TOO_MANY }
  const here = await whereFrom()
  const was = await accountOf(a.email, here)
  if (was === '?') return { state: 'refused', error: NOT_NOW }
  if (was?.closed)
    return {
      state: 'refused',
      error: was.crowded
        ? 'Very many accounts are being opened from your network right now. Please try again in an hour.'
        : 'New accounts are switched off for a short while. Please come back later today.',
    }

  const join = randomBytes(18).toString('base64url')
  const mail = mailConfig()
  let userId: string | null = null
  if (was && !was.waiting) {
    if (mail) after(() => sendMail(a.email, alreadyHereEmail(site()), { config: mail }))
  } else {
    const made = was ? await openAgain(was.id, a, join) : await openNew(a, join)
    if (!made.ok)
      return made.weak
        ? { state: 'refused', field: 'password', error: 'Choose a stronger password.' }
        : { state: 'refused', error: NOT_NOW }
    userId = made.id
    if (!(await saveProfileDetails(made.id, a)))
      logger.warn('name, birthday and phone not saved at sign-up')
    after(async () => {
      await accountOpened(made.id, here)
      if (made.token) await sendCode(a.email, made.token, made.code)
      else await askProvider(a.email)
    })
    notifyAdmin({ type: 'signup', email: a.email })
  }
  await rememberJoiner(join, a.next)
  await atLeast(started, 900)
  return { state: 'check_email', userId }
}

type Made = { ok: true; id: string; token?: string; code?: string } | { ok: false; weak: boolean }
const refusedBy = (e: { code?: string } | null, what: string): Made => {
  if (e?.code !== 'weak_password') logger.warn(what, { code: e?.code })
  return { ok: false, weak: e?.code === 'weak_password' }
}

/** With our own mailer the code is made here, so it does not depend on the sign-in service's mailer, which only sends a few an hour. */
async function openNew(a: NewAccount, join: string): Promise<Made> {
  const admin = createSupabaseServiceClient().auth.admin
  const data = { adult_declared: true, ...a.metadata }
  if (!mailConfig()) {
    const made = await admin.createUser({
      email: a.email,
      password: a.password,
      user_metadata: data,
      app_metadata: { join },
    })
    if (made.error || !made.data.user) return refusedBy(made.error, 'account not opened')
    return { ok: true, id: made.data.user.id }
  }
  const made = await admin.generateLink({
    type: 'signup',
    email: a.email,
    password: a.password,
    options: { data },
  })
  if (made.error || !made.data.user) return refusedBy(made.error, 'account not opened')
  const id = made.data.user.id
  const tied = await admin.updateUserById(id, { app_metadata: { join } })
  if (tied.error) return refusedBy(tied.error, 'account not tied to its sign-up')
  return {
    ok: true,
    id,
    token: made.data.properties?.hashed_token,
    code: made.data.properties?.email_otp,
  }
}

/**
 * An address that an earlier sign-up left unconfirmed. Whoever that was, the new sign-up counts: its password replaces the old one before a
 * new code goes out, and whatever the first one had tied to the account is taken off.
 */
async function openAgain(id: string, a: NewAccount, join: string): Promise<Made> {
  const admin = createSupabaseServiceClient().auth.admin
  if (!(await takeOver(id))) return { ok: false, weak: false }
  const changed = await admin.updateUserById(id, {
    password: a.password,
    user_metadata: { ...NOTHING, adult_declared: true, ...a.metadata },
    app_metadata: { join },
  })
  if (changed.error) return refusedBy(changed.error, 'waiting account not taken over')
  return { ok: true, id, ...(await freshLink(a.email)) }
}

/** A new link and code for an address that waits. The password it was opened with stays as it is. */
async function freshLink(email: string): Promise<{ token?: string; code?: string }> {
  if (!mailConfig()) return {}
  const made = await createSupabaseServiceClient().auth.admin.generateLink({
    type: 'signup',
    email,
    // only used if the account vanished a moment ago, and then nobody knows it
    password: `${randomBytes(24).toString('base64url')}7a`,
    options: { data: { adult_declared: true } },
  })
  return { token: made.data?.properties?.hashed_token, code: made.data?.properties?.email_otp }
}

async function sendCode(email: string, token: string, code?: string) {
  const mail = mailConfig()
  const out = mail
    ? await sendMailDetailed(email, confirmEmail(linkFor(token), site(), code), { config: mail })
    : null
  if (out?.result === 'sent') return
  if (out) logger.warn('confirmation email not sent', { status: out.status, reason: out.reason })
  await askProvider(email)
}

/** The last resort: the sign-in service's own mailer. */
async function askProvider(email: string) {
  await createSupabaseServiceClient().auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: `${site()}/auth/confirm` },
  })
}

/**
 * Everything that happens once, when a new address is confirmed and the person is signed in: the shop or rider application they made
 * while signing up is sent, and a visitor's cart moves into the account. Answers where to take them, or null for "where they were going".
 */
export async function settleNewAccount(user: AuthUser): Promise<string | null> {
  if (user.email) notifyWelcome(user.email)
  after(() => undoCrowd('signup'))
  const shop = await startShopFromSignup(user)
  if (shop === 'created') return '/shop-applied'
  if (shop === 'failed') return '/apply'
  const rider = await startRiderFromSignup(user)
  if (rider === 'joined') return '/rider'
  if (rider === 'applied' || rider === 'failed') return '/rider-apply'
  await pourBagIntoCart()
  return null
}

/**
 * A fresh code for an address that never confirmed. At most one every few minutes and six a day for each address. An address that has no
 * account, or an open one, gets nothing; the answer does not say so.
 */
export async function sendCodeAgain(email: string): Promise<'done' | 'wait'> {
  const mark = sha256Hex(email)
  if (
    !(await rateLimit(`confirm-resend:${mark}`, 180, 1)) ||
    !(await rateLimit(`confirm-resend-day:${mark}`, 86400, 6))
  )
    return 'wait'
  after(async () => {
    const was = await accountOf(email)
    if (was === '?' || !was?.waiting) return
    const link = await freshLink(email)
    if (link.token) await sendCode(email, link.token, link.code)
    else await askProvider(email)
  })
  return 'done'
}
