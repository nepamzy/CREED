'use server'

import { createHmac, randomInt } from 'node:crypto'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'
import { serverEnv, serviceEnv } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { pourBagIntoCart } from '@/server/modules/cart-and-checkout/merge'
import { areaFromMyAddress } from '@/server/modules/customer/addresses'
import { notifyPasswordChanged, notifySignIn } from '@/server/modules/engagement/dispatch'
import { resetCodeEmail } from '@/server/modules/engagement/email-templates'
import { mailConfig, sendMail } from '@/server/modules/engagement/mail'
import { parseRiderDetails, parseShopCode } from '@/server/modules/riders/rider-details'
import { joinShopAsRider } from '@/server/modules/riders/rider-from-signup'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { checkInvite, vendorInviteOnly } from '@/server/modules/vendor-invites/invites'
import { parseShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'
import { checkAccess, loadPrincipal } from './guard'
import { hasSignature } from './identity'
import { takeJoiner } from './joiner'
import { openAccount, sendCodeAgain, settleNewAccount } from './new-account'
import { experienceOf, homeFor, isPrivilegedRole, safeNextPath } from './policy'
import { clientIp, rateLimit, recordSecurityEvent, sha256Hex } from './security'
import { parseFriendCode, parsePerson, passwordProblem } from './signup-details'

/** `field` names the box an error belongs to, so the form can show it there. */
export type FormState = {
  ok?: boolean
  error?: string
  field?: string
  message?: string
  email?: string
}

const emailSchema = z
  .email('Enter a valid email address.')
  .max(254)
  .transform((e) => e.trim().toLowerCase())
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.'
const CHECK_EMAIL = 'We sent a code to your email.'

/** The part every sign-up shares: name, birthday, phone, email, password and agreeing to the terms. */
function readAccount(fd: FormData):
  | {
      ok: true
      fullName: string
      phone: string
      birthday: string
      email: string
      password: string
    }
  | { ok: false; state: FormState } {
  const typed = String(fd.get('email') ?? '').slice(0, 254)
  const no = (field: string, error: string) => ({
    ok: false as const,
    state: { field, error, email: typed },
  })
  const person = parsePerson({
    fullName: String(fd.get('fullName') ?? ''),
    phone: String(fd.get('phone') ?? ''),
    birthday: {
      day: String(fd.get('birthDay') ?? ''),
      month: String(fd.get('birthMonth') ?? ''),
      year: String(fd.get('birthYear') ?? ''),
    },
  })
  if (!person.ok) return no(person.field, person.error)
  const email = emailSchema.safeParse(typed.trim())
  if (!email.success) return no('email', 'Enter a valid email address.')
  const password = String(fd.get('password') ?? '')
  const weak = passwordProblem(password)
  if (weak) return no('password', weak)
  if (fd.get('agree') !== 'on') return no('agree', 'Tick the box to agree to the terms.')
  return { ...person, email: email.data, password }
}

/** A new customer. Asked for a name, a birthday, a phone number, an email and a password, and nothing else. */
export async function signUpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const a = readAccount(fd)
  if (!a.ok) return a.state
  const friend = String(fd.get('ref') ?? '').trim()
  const ref = parseFriendCode(friend)
  if (friend && !ref)
    return { field: 'ref', error: 'That code does not look right. Check it, or leave it empty.' }
  const next = safeNextPath(String(fd.get('next') ?? ''))
  const opened = await openAccount({ ...a, metadata: ref ? { ref } : {}, next })
  if (opened.state === 'refused')
    return { error: opened.error, field: opened.field, email: a.email }
  if (opened.state === 'signed_in') redirect((await settleNewAccount(opened.user)) ?? next)
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

/** A new shop: the account and the shop application in one go. An administrator approves the shop before customers see it. */
export async function signUpShopAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ip = await clientIp()
  const invite = String(fd.get('invite') ?? '').trim()
  if (invite || (await vendorInviteOnly())) {
    if (!(await rateLimit(`invite:ip:${ip}`, 3600, 30))) return { error: TOO_MANY }
    if (!(await checkInvite(invite)))
      return {
        error: 'This invitation link has been used or cancelled. Ask Creed for a new one.',
      }
  }
  const a = readAccount(fd)
  if (!a.ok) return a.state
  const [categories, areas] = await Promise.all([listCategories(), listAreas()])
  const s = parseShopDetails(fd, { categories, areas })
  if (!s.ok) return { field: s.field, error: s.error, email: a.email }
  const opened = await openAccount({
    ...a,
    metadata: { intended_role: 'vendor', shop: s.shop },
    next: '/vendor',
  })
  if (opened.state === 'refused')
    return { error: opened.error, field: opened.field, email: a.email }
  const userId = opened.state === 'signed_in' ? opened.user.id : opened.userId
  if (invite && userId) {
    // The link is used up by this account. If someone else used it a moment earlier, the application asks for an invitation again.
    const used = await createSupabaseServiceClient().rpc('vendor_invite_consume', {
      p_token: invite,
      p_user: userId,
    })
    if (used.error || used.data !== true) logger.warn('shop invitation not applied at sign-up')
  }
  if (opened.state === 'signed_in') redirect((await settleNewAccount(opened.user)) ?? '/apply')
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

/** A new rider: the account and the application in one go, or straight into a shop's team with the shop's six-digit code. */
export async function signUpRiderAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const a = readAccount(fd)
  if (!a.ok) return a.state
  const r = parseRiderDetails(fd, await listAreas())
  if (!r.ok) return { field: r.field, error: r.error, email: a.email }
  const code = parseShopCode(fd.get('shopCode'))
  const badCode = {
    field: 'shopCode',
    error: 'That code is wrong or has run out. Ask the shop for a new one, or leave it empty.',
    email: a.email,
  }
  if (code === false) return badCode
  if (code) {
    if (!(await rateLimit(`shopcode:ip:${await clientIp()}`, 3600, 20))) return { error: TOO_MANY }
    const found = await createSupabaseServiceClient().rpc('rider_code_check', { p_code: code })
    if (!found.data) return badCode
  }
  const opened = await openAccount({
    ...a,
    metadata: { intended_role: 'rider', rider: r.rider },
    next: '/rider',
  })
  if (opened.state === 'refused')
    return { error: opened.error, field: opened.field, email: a.email }
  const userId = opened.state === 'signed_in' ? opened.user.id : opened.userId
  // The code only lasts ten minutes, so it is used now and not after the email is confirmed.
  if (code && userId) {
    const joined = await joinShopAsRider(userId, code, a, r.rider)
    if (!joined.ok) logger.warn('rider code not applied at sign-up')
  }
  if (opened.state === 'signed_in')
    redirect((await settleNewAccount(opened.user)) ?? '/rider-apply')
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

export async function signInAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const emailParsed = emailSchema.safeParse(formData.get('email'))
  const password = String(formData.get('password') ?? '')
  const next = safeNextPath(String(formData.get('next') ?? ''))
  if (!emailParsed.success || !password)
    return {
      error: 'Enter your email and password.',
      email: String(formData.get('email') ?? '').slice(0, 254),
    }
  const email = emailParsed.data
  const emailKey = sha256Hex(email)
  const ip = await clientIp()
  if (
    !(await rateLimit(`login:ip:${ip}`, 900, 30)) ||
    !(await rateLimit(`login:email:${emailKey}`, 900, 10))
  ) {
    await recordSecurityEvent(null, 'auth.login_rate_limited', {
      email_hash: emailKey.slice(0, 16),
    })
    return { error: TOO_MANY, email }
  }
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error || !data.user) {
    if (error?.code === 'email_not_confirmed') {
      await sendCodeAgain(email)
      // the page then shows the box for the code
      return {
        ok: true,
        email,
        message: 'Your email is not confirmed yet. We sent you a new code.',
      }
    }
    await recordSecurityEvent(null, 'auth.login_failed', { email_hash: emailKey.slice(0, 16) })
    return {
      error:
        'Email or password is incorrect. Check for a capital letter or a space, or use "Forgot your password?" below.',
      email,
    }
  }
  notifySignIn(email, (await headers()).get('user-agent'))
  return finishSignIn(next, data.user.user_metadata?.intended_role)
}

/** "Send me the confirmation e-mail again" on the page shown after sign-up. The answer never says whether the address has an account. */
export async function resendConfirmationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.' }
  const email = parsed.data
  const ip = await clientIp()
  if (!(await rateLimit(`resend:ip:${ip}`, 3600, 10))) return { error: TOO_MANY, email }
  const r = await sendCodeAgain(email)
  if (r === 'wait')
    return {
      error: 'We sent one a moment ago. Please wait a few minutes before asking for another.',
      email,
    }
  return {
    ok: true,
    email,
    message: `If ${email} is waiting for confirmation, we have sent a fresh code. It can take a minute. Check Spam too.`,
  }
}

/** The code from the confirmation e-mail. The right code also signs the person in and takes them on to where they were going. */
export async function confirmEmailCodeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.' }
  const email = parsed.data
  const code = String(formData.get('code') ?? '').replace(/\s+/g, '')
  if (!/^[0-9]{6,8}$/.test(code))
    return { error: 'Enter the code from the email (numbers only).', email }
  const ip = await clientIp()
  if (
    !(await rateLimit(`confirm-code:ip:${ip}`, 900, 30)) ||
    !(await rateLimit(`confirm-code:email:${sha256Hex(email)}`, 900, 8))
  )
    return { error: TOO_MANY, email }
  const supabase = await createSupabaseServerClient()
  // A fresh code may have been made for a sign-up or as a sign-in code: the same one-time number, tried by kind.
  for (const type of ['signup', 'email', 'magiclink'] as const) {
    const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type })
    if (!error && data.user) {
      const going =
        (await takeJoiner(email))?.next ?? safeNextPath(String(formData.get('next') ?? ''))
      const task = await settleNewAccount(data.user)
      return finishSignIn(task ?? going, data.user.user_metadata?.intended_role)
    }
  }
  return {
    error:
      'That code is not right, or it has run out. Use the newest email, or ask for a new code.',
    email,
  }
}

/** Where someone who signed up to sell or deliver continues while they are not approved yet. Everyone else: null. */
const applicationPathFor = (intent: unknown): '/apply' | '/rider-apply' | null =>
  intent === 'vendor' ? '/apply' : intent === 'rider' ? '/rider-apply' : null

/** After the password or code was accepted: staff and people with an authenticator go to the second step; others are in. */
async function finishSignIn(next: string, intent?: unknown): Promise<never> {
  const who = await loadPrincipal()
  const staff = who.roles.some(isPrivilegedRole)
  const home = experienceOf(who)
  if (next === '/') {
    // A shop, a rider and staff start in their own area. Someone still waiting for approval sees how their application stands.
    if (home !== 'customer') next = homeFor(home)
    else next = applicationPathFor(intent) ?? next
  }
  if (home === 'customer') await Promise.all([pourBagIntoCart(), areaFromMyAddress()])
  // Shops and riders sign when goods change hands, so their signature is saved first. Customers save theirs at their first checkout.
  else if (!staff && who.userId && !(await hasSignature(who.userId)))
    next = `/signature-setup?next=${encodeURIComponent(next)}`
  if (who.hasVerifiedFactor && who.aal !== 'aal2')
    redirect(`/mfa/challenge?next=${encodeURIComponent(next)}`)
  if (staff && !who.hasVerifiedFactor) redirect(`/mfa/enroll?next=${encodeURIComponent(next)}`)
  redirect(next)
}

// ------------------------------- Forgot password (e-mailed 6-digit code) -----------------------

const resetHash = (userId: string, code: string) =>
  createHmac('sha256', serviceEnv().SUPABASE_SERVICE_ROLE_KEY)
    .update(`${userId}:${code}`)
    .digest('hex')

/** Step 1: e-mail a 6-digit code. The answer is the same whether or not the address has an account. */
export async function requestPasswordResetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.' }
  const email = parsed.data
  const ip = await clientIp()
  if (
    !(await rateLimit(`reset:ip:${ip}`, 3600, 10)) ||
    !(await rateLimit(`reset:email:${sha256Hex(email)}`, 3600, 3))
  )
    return { error: TOO_MANY, email }
  const mail = mailConfig()
  if (!mail)
    return {
      error: 'Password reset by e-mail is not switched on yet. Please contact support.',
      email,
    }
  after(async () => {
    try {
      const svc = createSupabaseServiceClient()
      const { data: uid } = await svc.rpc('auth_user_id_by_email', { p_email: email })
      if (typeof uid !== 'string') return
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
      const { error } = await svc.rpc('password_reset_issue', {
        p_user: uid,
        p_hash: resetHash(uid, code),
      })
      if (error) return
      await sendMail(email, resetCodeEmail(code, serverEnv().SITE_URL), { config: mail })
      await recordSecurityEvent(uid, 'auth.password_reset_requested', {})
    } catch (e) {
      logger.warn('password reset request failed', { err: e instanceof Error ? e.name : 'error' })
    }
  })
  redirect(`/reset-password?email=${encodeURIComponent(email)}`)
}

const resetSchema = z.object({
  email: emailSchema,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your email.'),
})

/** Step 2: code + new password. A correct code proves the e-mail is theirs, so the address is also marked confirmed. */
export async function resetPasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = resetSchema.safeParse({
    email: formData.get('email'),
    code: String(formData.get('code') ?? '').replace(/\s+/g, ''),
  })
  if (!parsed.success)
    return {
      error: parsed.error.issues[0]?.message ?? 'Check your details.',
      field: String(parsed.error.issues[0]?.path[0] ?? ''),
      email: String(formData.get('email') ?? '').slice(0, 254),
    }
  const { email, code } = parsed.data
  const password = String(formData.get('password') ?? '')
  const weak = passwordProblem(password)
  if (weak) return { field: 'password', error: weak, email }
  const ip = await clientIp()
  if (
    !(await rateLimit(`resetcode:ip:${ip}`, 3600, 30)) ||
    !(await rateLimit(`resetcode:email:${sha256Hex(email)}`, 3600, 15))
  )
    return { error: TOO_MANY, email }
  const WRONG = 'That code is not right or has expired. Ask for a new one.'
  const svc = createSupabaseServiceClient()
  const { data: uid } = await svc.rpc('auth_user_id_by_email', { p_email: email })
  if (typeof uid !== 'string') return { error: WRONG, email }
  const { data: verdict } = await svc.rpc('password_reset_check', {
    p_user: uid,
    p_hash: resetHash(uid, code),
  })
  if (verdict === 'locked') return { error: 'Too many wrong codes. Ask for a new code.', email }
  if (verdict !== 'ok') return { error: WRONG, email }
  const { error } = await svc.auth.admin.updateUserById(uid, { password, email_confirm: true })
  if (error) {
    logger.warn('password reset update failed', { code: error.code })
    return { error: 'We could not save your new password. Please try again.', email }
  }
  await recordSecurityEvent(uid, 'auth.password_reset_done', {})
  notifyPasswordChanged(email)
  const supabase = await createSupabaseServerClient()
  const signedIn = await supabase.auth.signInWithPassword({ email, password })
  if (signedIn.error) redirect('/login?reset=1')
  return finishSignIn('/')
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient()
  await supabase.auth.signOut({ scope: 'local' })
  redirect('/')
}

// ------------------------------- MFA (TOTP) -------------------------------------------------

export type EnrollStart =
  { ok: true; factorId: string; qr: string; secret: string } | { ok: false; error: string }

/** Begin TOTP enrollment. Allowed at aal1 only for the FIRST factor (Supabase enforces aal2 for more). */
export async function startEnrollmentAction(kind: 'primary' | 'backup'): Promise<EnrollStart> {
  const who = await loadPrincipal()
  if (!who.authenticated) return { ok: false, error: 'Please sign in first.' }
  if (who.hasVerifiedFactor && who.aal !== 'aal2')
    return { ok: false, error: 'Confirm your current authenticator code first.' }
  const supabase = await createSupabaseServerClient()
  // Remove abandoned, never-verified factors so retries do not pile up.
  const { data: factors } = await supabase.auth.mfa.listFactors()
  for (const f of factors?.all ?? []) {
    if (f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id })
  }
  const base = kind === 'backup' ? 'Backup authenticator' : 'Authenticator app'
  const taken = new Set(
    (factors?.all ?? []).filter((f) => f.status === 'verified').map((f) => f.friendly_name),
  )
  const friendlyName = taken.has(base) ? `${base} ${taken.size + 1}` : base
  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: 'totp',
    friendlyName,
    issuer: 'Creed',
  })
  if (error || !data) return { ok: false, error: 'We could not start setup. Please try again.' }
  return { ok: true, factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret }
}

const codeSchema = z
  .string()
  .regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.')
const uuidSchema = z.uuid()

async function challengeVerify(
  factorId: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const who = await loadPrincipal()
  if (!who.authenticated || !who.userId) return { ok: false, error: 'Please sign in first.' }
  const c = codeSchema.safeParse(code)
  const f = uuidSchema.safeParse(factorId)
  if (!c.success || !f.success)
    return { ok: false, error: c.error?.issues[0]?.message ?? 'Invalid request.' }
  // Brute-force protection (GoTrue does not limit wrong TOTP attempts locally).
  if (!(await rateLimit(`mfa:user:${who.userId}`, 300, 6))) {
    await recordSecurityEvent(who.userId, 'mfa.rate_limited')
    return { ok: false, error: TOO_MANY }
  }
  const supabase = await createSupabaseServerClient()
  const ch = await supabase.auth.mfa.challenge({ factorId: f.data })
  if (ch.error || !ch.data)
    return { ok: false, error: 'That authenticator is not available. Try another one.' }
  const v = await supabase.auth.mfa.verify({
    factorId: f.data,
    challengeId: ch.data.id,
    code: c.data,
  })
  if (v.error) {
    await recordSecurityEvent(who.userId, 'mfa.verify_failed')
    return { ok: false, error: 'That code is not correct. Wait for a new code and try again.' }
  }
  return { ok: true }
}

export async function verifyEnrollmentAction(
  factorId: string,
  code: string,
): Promise<{ ok: boolean; error?: string }> {
  const r = await challengeVerify(factorId, code)
  if (r.ok) await recordSecurityEvent((await loadPrincipal()).userId, 'mfa.enrolled')
  return r
}

export async function verifySignInAction(
  factorId: string,
  code: string,
  next: string,
): Promise<{ ok: false; error: string }> {
  const r = await challengeVerify(factorId, code)
  if (!r.ok) return { ok: false, error: r.error ?? 'Could not verify.' }
  redirect(safeNextPath(next))
}

export async function removeFactorAction(
  factorId: string,
): Promise<{ ok: boolean; error?: string }> {
  const { who, decision } = await checkAccess({ aal: 'aal2' })
  if (!decision.allow || !who.userId)
    return { ok: false, error: 'Confirm your authenticator code to continue.' }
  if (!uuidSchema.safeParse(factorId).success) return { ok: false, error: 'Invalid request.' }
  const supabase = await createSupabaseServerClient()
  const { data: factors } = await supabase.auth.mfa.listFactors()
  const verified = (factors?.totp ?? []).filter((f) => f.status === 'verified')
  if (who.roles.some(isPrivilegedRole) && verified.length <= 1) {
    return {
      ok: false,
      error: 'Your role needs at least one authenticator. Add another before removing this one.',
    }
  }
  const { error } = await supabase.auth.mfa.unenroll({ factorId })
  if (error) return { ok: false, error: 'We could not remove that authenticator.' }
  await recordSecurityEvent(who.userId, 'mfa.factor_removed')
  return { ok: true }
}
