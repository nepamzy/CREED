'use server'

import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyApplicationReceived } from '@/server/modules/engagement/dispatch'
import { refresh, revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { normalizePhone } from '@/lib/phone'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { saveProfileDetails } from '@/server/modules/identity-and-access/identity'
import { signedInEmail } from '@/server/modules/identity-and-access/guard'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { parseContact } from '@/server/modules/identity-and-access/signup-details'
import { checkFix } from '@/server/modules/location/geo'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { listAreas } from '@/server/modules/shop/queries'
import { locationSettings } from './queries'
import { parseRiderDetails, parseShopCode } from './rider-details'
import { joinShopAsRider } from './rider-from-signup'

const uuid = z.uuid()
const RIDER: AccessRequirement = { roles: ['rider'], aal: 'aal2' }

/** Applicants are plain customers (the rider role is granted on approval). */
export async function submitRiderApplicationAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const r = parseRiderDetails(fd, await listAreas())
  if (!r.ok) return failed(r.error, r.field)
  const person = parseContact({ fullName: text(fd, 'fullName', 120), phone: text(fd, 'phone', 30) })
  if (!person.ok) return failed(person.error, person.field)
  if (fd.get('accept') !== 'on')
    return failed('Tick the box to agree to the rider agreement.', 'accept')
  if (!(await rateLimit(`riderapply:${g.who.userId}`, 3600, 5)))
    return failed('Too many attempts. Please try again later.')
  if (g.who.userId) await saveProfileDetails(g.who.userId, person)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('submit_rider_application', {
    p_name: person.fullName,
    p_phone: person.phone,
    p_vehicle: null,
    p_accept: true,
    p_vehicle_type: r.rider.vehicle,
    p_plate: r.rider.plate,
    p_area: r.rider.areaId,
  })
  if (error) return dbFailed(error, 'We could not send your application. Please try again.')
  notifyAdmin({ type: 'rider_application' })
  notifyApplicationReceived(await signedInEmail(), 'rider')
  revalidatePath('/rider-apply')
  return done('Your application is in.')
}

export async function ackTermsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  if (fd.get('accept') !== 'on') return failed('Tick the box to accept the rider terms.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_ack_terms', { p_version: text(fd, 'version', 60) })
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  return done('Thank you. You can start work now.')
}

export async function goActiveAction(): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_go_active')
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  return done('You are working. We ring when there is a delivery for you.')
}

export async function goInactiveAction(): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('rider_go_inactive')
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  const n = (data as { released: number }).released
  return done(
    n > 0
      ? `You stopped working. ${n === 1 ? 'The delivery you had not collected goes' : `The ${n} deliveries you had not collected go`} to other riders.`
      : 'You stopped working. Rest well.',
  )
}

export async function acceptOfferAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const orderId = text(fd, 'orderId', 40)
  if (!uuid.safeParse(orderId).success) return failed('That delivery was not found.')
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`accept:${g.who.userId}`, 300, 30)))
    return failed('Too many attempts. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_accept_order', { p_order: orderId })
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  return done('It is yours. Go to the shop and collect it.')
}

export async function startRouteAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'assignmentId', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery was not found.')
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_start_route', { p_assignment: id })
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  return done('Safe trip. Keep Creed open, so the customer can see you coming.')
}

/** "I have arrived": the rider marks arrival instead of waiting for the GPS; the hand-over (signatures or QR code) opens straight away. */
export async function arrivedAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'assignmentId', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery was not found.')
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`arrived:${g.who.userId}`, 300, 20)))
    return failed('Too many attempts. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_tap_arrived', { p_assignment: id })
  if (error) return dbFailed(error)
  revalidatePath('/rider')
  return done('The customer knows you are there.')
}

/** Hands a delivery back that the rider has not collected yet, so another rider can take it. */
export async function giveBackAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'assignmentId', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery was not found.')
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_give_back', {
    p_assignment: id,
    p_reason: text(fd, 'reason', 40),
  })
  if (error) return dbFailed(error, 'You cannot give this delivery back any more.')
  revalidatePath('/rider')
  return done('Given back. Another rider can take it now.')
}

/** What the rider rides, its plate, their area and their phone number. */
export async function saveRiderDetailsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const r = parseRiderDetails(fd, await listAreas())
  if (!r.ok) return failed(r.error, r.field)
  const phone = normalizePhone(text(fd, 'phone', 30))
  if (!phone) return failed('Enter a phone number shops can call.', 'phone')
  if (!(await rateLimit(`riderdetails:${g.who.userId}`, 3600, 20)))
    return failed('Too many changes. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_save_details', {
    p_phone: phone,
    p_vehicle_type: r.rider.vehicle,
    p_plate: r.rider.plate,
    p_area: r.rider.areaId,
  })
  if (error) return dbFailed(error, 'We could not save that. Please try again.')
  refresh()
  return done('Saved')
}

const REASONS = [
  'vendor_not_ready',
  'recipient_unavailable',
  'blocked_route',
  'safety_security_restriction',
  'gps_issue',
]
export async function reportIssueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'assignmentId', 40)
  const reason = text(fd, 'reason', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery was not found.')
  if (!REASONS.includes(reason)) return failed('Choose what is wrong.', 'reason')
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`issue:${g.who.userId}`, 600, 20)))
    return failed('Too many reports. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('rider_report_issue', {
    p_assignment: id,
    p_reason: reason,
    p_note: text(fd, 'note', 300) || null,
  })
  if (error) return dbFailed(error)
  return done('We have it and will call you if we need to. Carry on if you can.')
}

export type LocationResult = { accepted: boolean; reason?: string }
/**
 * Called by the browser while (and only while) the rider is active with an accepted delivery. The browser never talks
 * to Supabase: this action re-checks access, pre-validates, rate-limits and calls the database function, which is the
 * authority on every rule (shift, active work, freshness, accuracy, frequency, arrival).
 */
export async function postLocationAction(input: {
  lat: number
  lng: number
  accuracyM: number
  observedAtMs: number
}): Promise<LocationResult> {
  const g = await gate(RIDER)
  if ('state' in g) return { accepted: false, reason: 'not_allowed' }
  const s = await locationSettings()
  const pre = checkFix(
    {
      lat: Number(input.lat),
      lng: Number(input.lng),
      accuracyM: Number(input.accuracyM),
      observedAtMs: Number(input.observedAtMs),
    },
    Date.now(),
    s,
  )
  if (!pre.ok) return { accepted: false, reason: pre.reason }
  if (!(await rateLimit(`loc:${g.who.userId}`, 600, 400)))
    return { accepted: false, reason: 'rate_limited' }
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('rider_post_location', {
    p_lat: input.lat,
    p_lng: input.lng,
    p_accuracy: input.accuracyM,
    p_observed_at: new Date(input.observedAtMs).toISOString(),
  })
  if (error)
    return {
      accepted: false,
      reason: /tracking_not_active/.test(error.message) ? 'tracking_not_active' : 'error',
    }
  const r = data as { accepted: boolean; reason?: string }
  if (r.accepted) revalidatePath('/rider')
  return { accepted: r.accepted, reason: r.reason }
}

// ---- hand-over from the shop: the shop shows a one-time QR code, the rider scans it ----------------------------
export type PickupTokenState = ActionState & { token?: string; expiresAt?: string }

/** The shop makes a fresh one-time code for the rider who is collecting this order. */
export async function showPickupQrAction(
  _p: PickupTokenState,
  fd: FormData,
): Promise<PickupTokenState> {
  const orderId = text(fd, 'orderId', 40)
  if (!uuid.safeParse(orderId).success) return failed('That order was not found.')
  const g = await gate({ roles: ['vendor_owner', 'vendor_staff'], aal: 'aal2' })
  if ('state' in g) return g.state
  if (!(await rateLimit(`pickupqr:${g.who.userId}`, 600, 40)))
    return failed('Too many codes. Please wait a few minutes.')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('vendor_issue_pickup_token', { p_order: orderId })
  if (error) return dbFailed(error, 'There is no rider waiting to collect this order any more.')
  const r = data as { token: string; expires_at: string }
  return { ok: true, token: r.token, expiresAt: r.expires_at }
}

/** The rider scans (or types) the shop's code. A correct code completes the hand-over. */
export async function confirmPickupScanAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  const token = text(fd, 'token', 20)
  if (!token) return failed('Scan the shop’s code or type it.', 'token')
  if (!(await rateLimit(`pickupscan:${g.who.userId}`, 600, 12)))
    return failed('Too many tries. Please wait a few minutes, then ask the shop for a new code.')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('rider_confirm_pickup', { p_token: token })
  if (error) return dbFailed(error)
  const r = data as { ok: boolean; reason?: string; order_number?: string }
  if (!r.ok) {
    const msg: Record<string, string> = {
      wrong_code:
        'That code is not right, or it is not for one of your deliveries. Ask the shop to show it again.',
      code_expired: 'That code has expired. Ask the shop to show a new one.',
      no_pending_pickup: 'This order is not waiting to be collected.',
    }
    return failed(msg[r.reason ?? ''] ?? 'That code is not valid.')
  }
  revalidatePath('/rider')
  revalidatePath('/vendor/handover')
  return done('You have the parcel. Start the trip when you leave.')
}

/** A signed-in person who is not yet a rider joins a shop with its rider code (6 digits, good for 10 minutes, works once). */
export async function joinShopWithCodeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['customer', 'rider'], aal: 'aal2' })
  if ('state' in g) return g.state
  const code = parseShopCode(fd.get('shopCode'))
  if (!code) return failed('Enter the six numbers the shop gave you.', 'shopCode')
  const person = parseContact({ fullName: text(fd, 'fullName', 120), phone: text(fd, 'phone', 30) })
  if (!person.ok) return failed(person.error, person.field)
  if (!g.who.userId || !(await rateLimit(`joinshop:${g.who.userId}`, 3600, 8)))
    return failed('Too many tries. Please wait a while and ask the shop for a new code.')
  const joined = await joinShopAsRider(g.who.userId, code, person)
  if (!joined.ok) return failed('That code did not work. Ask the shop for a new one.', 'shopCode')
  await saveProfileDetails(g.who.userId, person)
  revalidatePath('/rider-apply')
  revalidatePath('/rider')
  redirect('/rider')
}
