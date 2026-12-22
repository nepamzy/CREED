import 'server-only'
import { serverEnv } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { pourBagIntoCart } from '@/server/modules/cart-and-checkout/merge'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyWelcome } from '@/server/modules/engagement/dispatch'
import { confirmEmail } from '@/server/modules/engagement/email-templates'
import { mailConfig, sendMailDetailed } from '@/server/modules/engagement/mail'
import { startRiderFromSignup } from '@/server/modules/riders/rider-from-signup'
import { startShopFromSignup } from '@/server/modules/vendors-and-catalogue/shop-from-signup'
import { saveProfileDetails } from './identity'
import { rememberJoiner } from './joiner'
import { signUpOutcome } from './policy'
import { clientIp, rateLimit, sha256Hex } from './security'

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
  | { state: 'check_email'; userId: string | null }
  | { state: 'signed_in'; user: AuthUser }
  | { state: 'refused'; error: string; field?: string }

const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.'

/** Opens an account and sends the confirmation code. The caller has already checked every answer. */
export async function openAccount(a: NewAccount): Promise<Opened> {
  if (
    !(await rateLimit(`signup:ip:${await clientIp()}`, 3600, 10)) ||
    !(await rateLimit(`signup:email:${sha256Hex(a.email)}`, 3600, 3))
  )
    return { state: 'refused', error: TOO_MANY }

  const site = serverEnv().SITE_URL
  const metadata = { adult_declared: true, ...a.metadata }
  const mail = mailConfig()
  const supabase = await createSupabaseServerClient()
  let error: { code?: string; status?: number } | null = null
  let user: AuthUser | null = null
  let hasSession = false
  if (mail) {
    // Our own e-mail: the code is made here and sent through Brevo, so it does not depend on the sign-in provider's own mailer,
    // which only sends a few messages an hour.
    const made = await createSupabaseServiceClient().auth.admin.generateLink({
      type: 'signup',
      email: a.email,
      password: a.password,
      options: { data: metadata, redirectTo: `${site}/auth/confirm` },
    })
    if (made.error) error = { code: made.error.code, status: made.error.status }
    else {
      user = made.data.user
      const link = `${site}/auth/confirm?token_hash=${encodeURIComponent(made.data.properties?.hashed_token ?? '')}&type=signup`
      const out = await sendMailDetailed(
        a.email,
        confirmEmail(link, site, made.data.properties?.email_otp),
        { config: mail },
      )
      if (out.result !== 'sent') {
        logger.warn('confirmation e-mail not sent', { status: out.status, reason: out.reason })
        // the last resort: the sign-in provider's own mailer
        await supabase.auth.resend({
          type: 'signup',
          email: a.email,
          options: { emailRedirectTo: `${site}/auth/confirm` },
        })
      }
    }
  } else {
    const made = await supabase.auth.signUp({
      email: a.email,
      password: a.password,
      options: { emailRedirectTo: `${site}/auth/confirm`, data: metadata },
    })
    error = made.error
    user = made.data?.user ?? null
    hasSession = Boolean(made.data?.session)
  }

  const outcome = signUpOutcome({ error, hasSession })
  if (outcome === 'weak_password')
    return { state: 'refused', field: 'password', error: 'Choose a stronger password.' }
  if (outcome === 'unavailable')
    return {
      state: 'refused',
      error: 'We could not open your account right now. Please try again.',
    }
  if (outcome === 'exists')
    return {
      state: 'refused',
      field: 'email',
      error: 'This email already has an account. Sign in instead.',
    }

  if (!error && user) {
    notifyAdmin({ type: 'signup', email: a.email })
    if (!(await saveProfileDetails(user.id, a)))
      logger.warn('name, birthday and phone not saved at sign-up')
  }
  await rememberJoiner(a.email, a.next)
  // Outside our own mailer a taken address answers like a new one, so nobody can find out who has an account.
  if (outcome === 'signed_in' && user) return { state: 'signed_in', user }
  return { state: 'check_email', userId: error ? null : (user?.id ?? null) }
}

/**
 * Everything that happens once, when a new address is confirmed and the person is signed in: the shop or rider application they made
 * while signing up is sent, and a visitor's cart moves into the account. Answers where to take them, or null for "where they were going".
 */
export async function settleNewAccount(user: AuthUser): Promise<string | null> {
  if (user.email) notifyWelcome(user.email)
  const shop = await startShopFromSignup(user)
  if (shop === 'created') return '/shop-applied'
  if (shop === 'failed') return '/apply'
  const rider = await startRiderFromSignup(user)
  if (rider === 'joined') return '/rider'
  if (rider === 'applied' || rider === 'failed') return '/rider-apply'
  await pourBagIntoCart()
  return null
}

/** A fresh code for an address that never confirmed. At most one every few minutes for each address. */
export async function sendCodeAgain(email: string): Promise<'done' | 'wait'> {
  try {
    if (!(await rateLimit(`confirm-resend:${sha256Hex(email)}`, 180, 1))) return 'wait'
    const site = serverEnv().SITE_URL
    const mail = mailConfig()
    if (mail) {
      const made = await createSupabaseServiceClient().auth.admin.generateLink({
        type: 'magiclink',
        email,
      })
      const hashed = made.data?.properties?.hashed_token
      if (!made.error && hashed) {
        const link = `${site}/auth/confirm?token_hash=${encodeURIComponent(hashed)}&type=magiclink`
        const out = await sendMailDetailed(
          email,
          confirmEmail(link, site, made.data?.properties?.email_otp),
          { config: mail },
        )
        if (out.result === 'sent') return 'done'
        logger.warn('confirmation e-mail not sent', { status: out.status, reason: out.reason })
      }
    }
    await (
      await createSupabaseServerClient()
    ).auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: `${site}/auth/confirm` },
    })
  } catch {
    /* best effort: the answer is the same either way */
  }
  return 'done'
}
