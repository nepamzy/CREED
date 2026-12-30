'use server'

import { randomBytes } from 'node:crypto'
import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { z } from 'zod'
import { serverEnv } from '@/lib/env'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient, holdSignIn } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { pourBagIntoCart } from '@/server/modules/cart-and-checkout/merge'
import { areaFromMyAddress } from '@/server/modules/customer/addresses'
import { notifyPasswordChanged, notifySignIn } from '@/server/modules/engagement/dispatch'
import { resetCodeEmail, signInCodeEmail } from '@/server/modules/engagement/email-templates'
import { mailConfig, sendMail } from '@/server/modules/engagement/mail'
import { parseRiderDetails, parseShopCode } from '@/server/modules/riders/rider-details'
import { joinShopAsRider } from '@/server/modules/riders/rider-from-signup'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { checkInvite, vendorInviteOnly } from '@/server/modules/vendor-invites/invites'
import { parseShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'
import { keyed, newCode, whereFrom, type Here } from './device'
import {
  accountOf,
  knock,
  newPasswordSet,
  ownerOfCode,
  rememberDevice,
  rightPassword,
  wrongAuthenticator,
  wrongConfirmCode,
  wrongPassword,
} from './doors'
import { checkAccess, loadPrincipal } from './guard'
import { hasSignature } from './identity'
import { forgetJoiner, rememberJoiner, sameJoiner } from './joiner'
import { openAccount, sendCodeAgain, settleNewAccount } from './new-account'
import { passwordRefused } from './password'
import { experienceOf, homeFor, isPrivilegedRole, mayShop, safeNextPath } from './policy'
import { carryCode, dropProof, linkMark, proofHere } from './proof'
import { crowdLimit, rateLimit, recordSecurityEvent, sha256Hex, undoCrowd } from './security'
import { loadSession } from './session'
import { parseFriendCode, parsePerson } from './signup-details'
import { atLeast } from './slowly'

/** `field` names the box an error belongs to, so the form can show it there. */
export type FormState = {
  ok?: boolean
  error?: string
  field?: string
  message?: string
  email?: string
  /** The sign-in form asks for the code from the email next. */
  step?: 'code'
}

const emailSchema = z
  .email('Enter a valid email address.')
  .max(254)
  .transform((e) => e.trim().toLowerCase())
const TOO_MANY = 'Too many attempts. Please wait a few minutes and try again.'
const NOT_NOW = 'Creed did not answer. Please try again in a moment.'
const CHECK_EMAIL = 'We sent a code to your email.'
const digits = (fd: FormData) => String(fd.get('code') ?? '').replace(/\s+/g, '')

/** The part every sign-up shares: name, birthday, phone, email, password and agreeing to the terms. */
async function readAccount(fd: FormData): Promise<
  | {
      ok: true
      fullName: string
      phone: string
      birthday: string
      email: string
      password: string
    }
  | { ok: false; state: FormState }
> {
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
  const refused = await passwordRefused(password)
  if (refused) return no('password', refused)
  if (fd.get('agree') !== 'on') return no('agree', 'Tick the box to agree to the terms.')
  return { ...person, email: email.data, password }
}

/** A new customer. Asked for a name, a birthday, a phone number, an email and a password, and nothing else. */
export async function signUpAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const a = await readAccount(fd)
  if (!a.ok) return a.state
  const friend = String(fd.get('ref') ?? '').trim()
  const ref = parseFriendCode(friend)
  if (friend && !ref)
    return { field: 'ref', error: 'That code does not look right. Check it, or leave it empty.' }
  const next = safeNextPath(String(fd.get('next') ?? ''))
  const opened = await openAccount({ ...a, metadata: ref ? { ref } : {}, next })
  if (opened.state === 'refused')
    return { error: opened.error, field: opened.field, email: a.email }
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

/** A new shop: the account and the shop application in one go. An administrator approves the shop before customers see it. */
export async function signUpShopAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const invite = String(fd.get('invite') ?? '').trim()
  if (invite || (await vendorInviteOnly())) {
    if (!(await crowdLimit('invite', 3600, 200))) return { error: TOO_MANY }
    if (!(await checkInvite(invite)))
      return {
        error: 'This invitation link has been used or cancelled. Ask Creed for a new one.',
      }
  }
  const a = await readAccount(fd)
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
  if (invite && opened.userId) {
    // The link is used up by this account. If someone else used it a moment earlier, the application asks for an invitation again.
    const used = await createSupabaseServiceClient().rpc('vendor_invite_consume', {
      p_token: invite,
      p_user: opened.userId,
    })
    if (used.error || used.data !== true) logger.warn('shop invitation not applied at sign-up')
  }
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

/** A new rider: the account, and straight into a shop's team with the shop's six-digit code. */
export async function signUpRiderAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const a = await readAccount(fd)
  if (!a.ok) return a.state
  const r = parseRiderDetails(fd, await listAreas())
  if (!r.ok) return { field: r.field, error: r.error, email: a.email }
  const code = parseShopCode(fd.get('shopCode'))
  const badCode = {
    field: 'shopCode',
    error: 'That code is wrong or has run out. Ask the shop for a new one.',
    email: a.email,
  }
  if (!code) return badCode // every rider rides for a shop
  {
    if (!(await crowdLimit('shopcode', 3600, 100))) return { error: TOO_MANY }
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
  // The code only lasts ten minutes, so it is used now and not after the email is confirmed.
  if (opened.userId) {
    const joined = await joinShopAsRider(opened.userId, code, a, r.rider)
    if (!joined.ok) logger.warn('rider code not applied at sign-up')
  }
  return { ok: true, email: a.email, message: CHECK_EMAIL }
}

const WRONG_PASSWORD =
  'Email or password is incorrect. Check for a capital letter or a space, or use "Forgot your password?" below.'
const WRONG_CODE =
  'That code is not right, or it has run out. Use the newest email, or ask for a new code.'
const LOCKED = 'This account is locked. Write to us under Help and a person will look at it.'

/**
 * Signing in. A phone or computer the account knows needs the password. One it does not know may be asked for a code from the account's own
 * email as well: always for shops and riders, for everybody else while somebody is guessing. The form then sends email and password again,
 * together with the code. Until all of it is right the browser gets no session at all.
 */
export async function signInAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const started = Date.now()
  const parsed = emailSchema.safeParse(fd.get('email'))
  const password = String(fd.get('password') ?? '')
  const next = safeNextPath(String(fd.get('next') ?? ''))
  if (!parsed.success || !password)
    return {
      error: 'Enter your email and password.',
      field: parsed.success ? 'password' : 'email',
      email: String(fd.get('email') ?? '').slice(0, 254),
    }
  const email = parsed.data
  const typed = fd.get('step') === 'code' && fd.get('again') !== '1' ? digits(fd) : null
  // every "no" takes as long as the slowest one, so the clock says nothing about who has an account
  const say = async (state: FormState): Promise<FormState> => {
    await atLeast(started, 750)
    return { ...state, email }
  }
  const wrongCode = () => say({ step: 'code', field: 'code', error: WRONG_CODE })
  const here = await whereFrom()
  const k = await knock(email, here)
  if (!k) return say({ error: NOT_NOW })
  if (!k.go) {
    await recordSecurityEvent(k.user, 'auth.login_rate_limited', {
      email_hash: sha256Hex(email).slice(0, 16),
    })
    return say({ error: TOO_MANY })
  }
  // while somebody is guessing, right and wrong passwords get the same answer
  const maybe = () =>
    say({
      step: 'code',
      message:
        'If the password is right, a code is on its way to your email. No email after two minutes? Then go back and check the password.',
    })

  const held = await holdSignIn()
  const { data, error } = await held.client.auth.signInWithPassword({ email, password })
  if (error || !data.user) {
    if (error?.code === 'email_not_confirmed') {
      // who knows the password is who opened the account, so confirming the email on this phone keeps that password
      const was = await accountOf(email)
      if (was && was !== '?' && was.waiting && was.join) await rememberJoiner(was.join, next)
      await sendCodeAgain(email)
      return say({ ok: true, message: 'Your email is not confirmed yet. We sent you a new code.' })
    }
    if (error && (error.status ?? 500) >= 500) return say({ error: NOT_NOW })
    await wrongPassword(email, k.user, here)
    if (k.careful) return typed ? wrongCode() : maybe()
    return say({ error: WRONG_PASSWORD })
  }

  const user = data.user
  const mail = mailConfig()
  const fresh = newCode(6)
  const mark = (code: string) => keyed('sign-in', `${user.id}:${here.device}:${code}`)
  const verdict = await rightPassword(user.id, here, {
    mail: mail !== null,
    typed: typed === null ? null : mark(typed),
    fresh: typed === null ? mark(fresh) : null,
  })
  if (verdict !== 'go' && verdict !== 'new') await held.drop()
  switch (verdict) {
    case null:
      return say({ error: NOT_NOW })
    case 'locked':
      return say({ error: LOCKED })
    case 'code':
      after(() =>
        sendMail(email, signInCodeEmail(fresh, here.name, serverEnv().SITE_URL), { config: mail }),
      )
      return k.careful
        ? maybe()
        : say({
            step: 'code',
            message: 'We do not know this phone or computer yet, so we sent a code to your email.',
          })
    case 'code_wait':
      return k.careful
        ? maybe()
        : say({
            step: 'code',
            message: 'We sent you a code a moment ago. Wait a minute before you ask for another.',
          })
    case 'code_many':
      return k.careful
        ? maybe()
        : say({
            step: 'code',
            error: 'We have sent many codes already. Please try again in an hour.',
          })
    case 'code_wrong':
    case 'code_over':
      return wrongCode()
  }
  held.keep()
  if (verdict === 'new') notifySignIn(email, here.name)
  return finishSignIn(next, user.user_metadata?.intended_role)
}

/** "Send me the confirmation e-mail again" on the page shown after sign-up. The answer never says whether the address has an account. */
export async function resendConfirmationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.' }
  const email = parsed.data
  if (!(await crowdLimit('resend', 3600, 200))) return { error: TOO_MANY, email }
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

/**
 * The code from the confirmation e-mail. In the browser the account was opened in it signs the person in and takes them on to where they were
 * going. In any other browser they choose a password first: the one the account was opened with may be a stranger's.
 */
export async function confirmEmailCodeAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.' }
  const email = parsed.data
  const code = digits(formData)
  if (!/^[0-9]{6,8}$/.test(code))
    return { error: 'Enter the code from the email (numbers only).', email }
  const mark = sha256Hex(email)
  if (
    // only wrong codes count for the address: a right one gives its place back
    !(await crowdLimit('confirm-code', 900, 150)) ||
    !(await rateLimit(`confirm-code:email:${mark}`, 900, 8)) ||
    !(await rateLimit(`confirm-code:day:${mark}`, 86400, 20))
  )
    return { error: TOO_MANY, email }
  const here = await whereFrom()
  const wrong = () => {
    after(() => wrongConfirmCode(here))
    return { error: WRONG_CODE, email }
  }
  const was = await accountOf(email)
  const joiner = was && was !== '?' && was.waiting ? await sameJoiner(was.join) : null
  if (!joiner) {
    if (!(await ownerOfCode(email, code))) return wrong()
    after(() => undoCrowd('confirm-code'))
    await carryCode(email, code)
    redirect('/reset-password')
  }
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'signup' })
  if (error || !data.user) return wrong()
  after(() => undoCrowd('confirm-code'))
  await Promise.all([forgetJoiner(), rememberDevice(data.user.id, here)])
  const task = await settleNewAccount(data.user)
  return finishSignIn(task ?? joiner.next, data.user.user_metadata?.intended_role)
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
  if (mayShop(who)) await Promise.all([pourBagIntoCart(), areaFromMyAddress()])
  // Shops and riders sign when goods change hands, so their signature is saved first. Customers save theirs at their first checkout.
  if (home !== 'customer' && !staff && who.userId && !(await hasSignature(who.userId)))
    next = `/signature-setup?next=${encodeURIComponent(next)}`
  if (who.hasVerifiedFactor && who.aal !== 'aal2')
    redirect(`/mfa/challenge?next=${encodeURIComponent(next)}`)
  if (staff && !who.hasVerifiedFactor) redirect(`/mfa/enroll?next=${encodeURIComponent(next)}`)
  redirect(next)
}

// ------------------------------- Forgot password (an email with a code and a link) -----------------------

const resetMark = (userId: string, code: string) => keyed('reset-code', `${userId}:${code}`)
const userOf = async (email: string): Promise<string | null> => {
  const { data } = await createSupabaseServiceClient().rpc('auth_user_id_by_email', {
    p_email: email,
  })
  return typeof data === 'string' ? data : null
}

/** Step 1: an email with a code and a link. The answer is the same whether or not the address has an account. */
export async function requestPasswordResetAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success) return { error: 'Enter a valid email address.', field: 'email' }
  const email = parsed.data
  const mark = sha256Hex(email)
  if (
    !(await crowdLimit('reset', 3600, 200)) ||
    !(await rateLimit(`reset:email:${mark}`, 3600, 3)) ||
    !(await rateLimit(`reset:day:${mark}`, 86400, 8))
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
      const user = await userOf(email)
      if (!user) return
      const [code, key, site] = [
        newCode(8),
        randomBytes(32).toString('base64url'),
        serverEnv().SITE_URL,
      ]
      const { error } = await createSupabaseServiceClient().rpc('password_reset_issue', {
        p_user: user,
        p_hash: resetMark(user, code),
        p_link: linkMark(key),
      })
      if (error) {
        logger.warn('password reset not prepared', { code: error.code })
        return
      }
      await sendMail(email, resetCodeEmail(code, `${site}/auth/reset?key=${key}`, site), {
        config: mail,
      })
      await recordSecurityEvent(user, 'auth.password_reset_requested', {})
    } catch (e) {
      logger.warn('password reset request failed', { err: e instanceof Error ? e.name : 'error' })
    }
  })
  return { ok: true, email }
}

const LINK_OVER = 'That link has been used or has run out. Ask for a new one.'

/** Step 2: the code from the email and a new password. */
export async function resetPasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = emailSchema.safeParse(formData.get('email'))
  if (!parsed.success)
    return {
      error: 'Enter a valid email address.',
      field: 'email',
      email: String(formData.get('email') ?? '').slice(0, 254),
    }
  const email = parsed.data
  const code = digits(formData)
  if (!/^\d{8}$/.test(code))
    return { error: 'Enter the 8-digit code from your email.', field: 'code', email }
  const password = String(formData.get('password') ?? '')
  const refused = await passwordRefused(password)
  if (refused) return { field: 'password', error: refused, email }
  if (
    !(await crowdLimit('resetcode', 3600, 300)) ||
    !(await rateLimit(`resetcode:email:${sha256Hex(email)}`, 3600, 15))
  )
    return { error: TOO_MANY, email }
  const here = await whereFrom()
  const user = await userOf(email)
  if (!user) return { error: WRONG_CODE, field: 'code', email }
  const { data: verdict } = await createSupabaseServiceClient().rpc('password_reset_check', {
    p_user: user,
    p_hash: resetMark(user, code),
    p_place: here.place,
  })
  if (verdict === 'link_only')
    return { error: 'Please use the button in the email this time, not the code.', email }
  if (verdict === 'locked')
    return { error: 'Too many wrong codes. Ask for a new one.', field: 'code', email }
  if (verdict !== 'ok') return { error: WRONG_CODE, field: 'code', email }
  return saveNewPassword({ id: user, email }, password, here)
}

/** Step 2 for somebody who came through the link in an email: only the new password is asked. */
export async function choosePasswordAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const proof = await proofHere()
  if (!proof) return { error: LINK_OVER }
  const { email } = proof
  const password = String(formData.get('password') ?? '')
  const refused = await passwordRefused(password)
  if (refused) return { field: 'password', error: refused, email }
  if (!(await rateLimit(`resetcode:email:${sha256Hex(email)}`, 3600, 15)))
    return { error: TOO_MANY, email }
  const here = await whereFrom()
  if (proof.kind === 'reset') {
    const { data: user } = await createSupabaseServiceClient().rpc('password_reset_link', {
      p_link: linkMark(proof.token),
    })
    if (typeof user !== 'string') return { error: LINK_OVER }
    return saveNewPassword({ id: user, email }, password, here)
  }
  // a new account whose email is confirmed in another browser than the one it was opened in
  const held = await holdSignIn()
  const { data, error } = await held.client.auth.verifyOtp(
    proof.kind === 'code'
      ? { email, token: proof.code, type: 'signup' }
      : { token_hash: proof.token, type: 'signup' },
  )
  if (error || !data.user) return { error: LINK_OVER }
  return saveNewPassword({ id: data.user.id, email, opened: true }, password, here)
}

/** Whoever got here has proved that the address is theirs, so it counts as confirmed too. */
async function saveNewPassword(
  a: { id: string; email: string; opened?: boolean },
  password: string,
  here: Here,
): Promise<FormState> {
  const { error } = await createSupabaseServiceClient().auth.admin.updateUserById(a.id, {
    password,
    email_confirm: true,
  })
  if (error) {
    logger.warn('password reset update failed', { code: error.code })
    return {
      error: 'We could not save your new password. Ask for a new email and try once more.',
      email: a.email,
    }
  }
  // everybody who was signed in is out, and only this phone is known
  await Promise.all([newPasswordSet(a.id, here), dropProof(), forgetJoiner()])
  if (!a.opened) notifyPasswordChanged(a.email)
  const held = await holdSignIn()
  const { data } = await held.client.auth.signInWithPassword({ email: a.email, password })
  if (!data.user) redirect('/login?reset=1')
  if ((await rightPassword(a.id, here, { mail: false })) === 'locked') {
    await held.drop()
    return { error: LOCKED, email: a.email }
  }
  held.keep()
  const task = a.opened ? await settleNewAccount(data.user) : null
  return finishSignIn(task ?? '/', data.user.user_metadata?.intended_role)
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient()
  await supabase.auth.signOut({ scope: 'local' })
  redirect('/')
}

// ------------------------------- MFA (TOTP) -------------------------------------------------

export type EnrollStart =
  | { ok: true; factorId: string; qr: string; secret: string }
  | { ok: false; error: string; again?: 'code' }

/** Adding or removing an authenticator needs a code from the last half hour: an open phone on a table must not be enough. */
const codeIsFresh = async () =>
  ((await loadSession())?.codeAt ?? 0) > Math.floor(Date.now() / 1000) - 30 * 60
const CODE_AGAIN = {
  ok: false as const,
  error: 'Type a fresh code from your authenticator app to go on.',
  again: 'code' as const,
}

/** Begin TOTP enrollment. Allowed at aal1 only for the FIRST factor (Supabase enforces aal2 for more). */
export async function startEnrollmentAction(kind: 'primary' | 'backup'): Promise<EnrollStart> {
  const who = await loadPrincipal()
  if (!who.authenticated) return { ok: false, error: 'Please sign in first.' }
  if (who.hasVerifiedFactor && who.aal !== 'aal2')
    return { ok: false, error: 'Confirm your current authenticator code first.' }
  if (who.hasVerifiedFactor && !(await codeIsFresh())) return CODE_AGAIN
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
    await wrongAuthenticator(who.userId, await whereFrom())
    return { ok: false, error: 'That code is not correct. Wait for a new code and try again.' }
  }
  // password and authenticator together: from now on Creed knows this phone
  await rememberDevice(who.userId, await whereFrom())
  return { ok: true }
}

/** Everybody else who is signed in to this account is out at once, and their phones are strangers again. */
export async function signOutOthersAction(): Promise<FormState> {
  const { decision } = await checkAccess({ aal: 'aal2' })
  if (!decision.allow) return { error: 'Please sign in again.' }
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('sign_out_others', { p_device: (await whereFrom()).device })
  if (error) return { error: 'That did not work. Please try again.' }
  refresh()
  return { ok: true, message: 'Signed out everywhere else.' }
}

/** The code once more, in the middle of the work: before money, roles and settings it has to be fresh. Any of the person's authenticators will do. */
export async function codeAgainAction(code: string): Promise<{ ok: boolean; error?: string }> {
  const { decision } = await checkAccess({ aal: 'aal1', mfaSetup: true })
  if (!decision.allow) return { ok: false, error: 'Please sign in again.' }
  const { data } = await (await createSupabaseServerClient()).auth.mfa.listFactors()
  const mine = (data?.totp ?? []).filter((f) => f.status === 'verified')
  if (mine.length === 0) return { ok: false, error: 'Please sign in again.' }
  let last: { ok: boolean; error?: string } = { ok: false }
  for (const f of mine.slice(0, 3)) {
    last = await challengeVerify(f.id, code)
    if (last.ok || last.error === TOO_MANY) break
  }
  return last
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
): Promise<{ ok: boolean; error?: string; again?: 'code' }> {
  const { who, decision } = await checkAccess({ aal: 'aal2' })
  if (!decision.allow || !who.userId)
    return { ok: false, error: 'Confirm your authenticator code to continue.' }
  if (!uuidSchema.safeParse(factorId).success) return { ok: false, error: 'Invalid request.' }
  if (!(await codeIsFresh())) return CODE_AGAIN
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

/** Tells a shop signing up whose invite code it typed. */
export async function codeOwnerAction(code: string): Promise<{ name: string | null } | null> {
  if (!(await crowdLimit('shop-code', 3600, 600))) return null
  const { data, error } = await createSupabaseServiceClient().rpc('shop_code_owner', {
    p_code: String(code).slice(0, 40),
  })
  return error ? null : { name: typeof data === 'string' ? data : null }
}
