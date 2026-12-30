'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { forget } from '@/server/kept'
import { notifyApplicationDecision } from '@/server/modules/engagement/dispatch'
import type { AccessRequirement, AppRole } from '@/server/modules/identity-and-access/policy'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import {
  dbFailed,
  done,
  failed,
  gate,
  int,
  nairaToKobo,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { CATALOGUE_TAG, FACTS_TAG, PAGES_TAG } from '@/server/modules/shop/queries'
import { MOST_LINES, readAreaList, readSpotList } from './area-list'

const uuid = z.uuid()
const isId = (v: string) => uuid.safeParse(v).success
const ADMIN: AccessRequirement = { roles: ['platform_admin'], aal: 'aal2' }
const STAFF_ROLES: AppRole[] = ['support_agent', 'finance_admin', 'platform_admin']

/** Customers see a change at once: the shop front reads again, and so does this page. */
function shown() {
  forget(CATALOGUE_TAG, PAGES_TAG, FACTS_TAG, 'areas')
  refresh()
}

// ------------------------------------------------------------------ people
export async function setUserSuspendedAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'userId', 40)
  const suspend = text(fd, 'suspend', 5) === '1'
  const reason = text(fd, 'reason', 300)
  if (!isId(id)) return failed('That account was not found.')
  if (reason.length < 5) return failed('Say why in a few words.')
  if (!(await rateLimit(`admin:suspend:${g.who.userId}`, 600, 20)))
    return failed('Too many changes. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_set_user_suspended', {
    p_user: id,
    p_suspended: suspend,
    p_reason: reason,
  })
  if (error) return dbFailed(error, 'This account could not be changed.')
  shown()
  return done(suspend ? 'The account is closed and signed out.' : 'The account is open again.')
}

export async function giveRoleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const email = text(fd, 'email', 200).toLowerCase()
  const role = text(fd, 'role', 30) as AppRole
  if (!z.email().safeParse(email).success) return failed('Enter their email address.', 'email')
  if (!STAFF_ROLES.includes(role)) return failed('Choose what they may do.', 'role')
  const { data: id } = await createSupabaseServiceClient().rpc('auth_user_id_by_email', {
    p_email: email,
  })
  if (!id)
    return failed(
      'Nobody has an account with this email. Ask them to sign up as a customer first.',
      'email',
    )
  if (id === g.who.userId)
    return failed('You cannot change your own roles. Ask another administrator.', 'email')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('grant_role', { p_user: id, p_role: role })
  if (error) return dbFailed(error, 'This role could not be given.')
  refresh()
  return done('Done. They set up an authenticator app the next time they sign in.')
}

export async function takeRoleAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'userId', 40)
  const role = text(fd, 'role', 30) as AppRole
  if (!isId(id) || !STAFF_ROLES.includes(role)) return failed('That role was not found.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('revoke_role', { p_user: id, p_role: role })
  if (error) return dbFailed(error, 'This role could not be taken away.')
  refresh()
  return done('The role is gone.')
}

export async function giveCreditAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'userId', 40)
  if (!isId(id)) return failed('That account was not found.')
  const kobo = nairaToKobo(text(fd, 'amount', 20))
  if (!kobo || kobo <= 0) return failed('Enter an amount in naira, like 1000.', 'amount')
  if (kobo > 5_000_000) return failed('At most ₦50,000 at a time.', 'amount')
  const note = text(fd, 'note', 200)
  if (note.length < 5) return failed('Say why in a few words. The customer reads it.', 'note')
  const take = text(fd, 'way', 5) === 'take'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_give_credit', {
    p_user: id,
    p_amount_kobo: take ? -kobo : kobo,
    p_note: note,
  })
  if (error) return dbFailed(error, 'The credit could not be changed.')
  refresh()
  return done(`${formatNaira(kobo)} ${take ? 'taken off their' : 'added to their'} credit.`)
}

// ------------------------------------------------------------------ shops
export async function decideShopAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'applicationId', 40)
  if (!isId(id)) return failed('That shop was not found.')
  const yes = text(fd, 'decision', 10) === 'approve'
  const reason = text(fd, 'reason', 500) || null
  if (!yes && (reason ?? '').length < 5)
    return failed('Say why in a few words. The shop gets this by email.', 'reason')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('decide_vendor_application', {
    p_application: id,
    p_decision: yes ? 'approve' : 'reject',
    p_reason: reason,
  })
  if (error) return dbFailed(error, 'This could not be saved.')
  notifyApplicationDecision('vendor_applications', id, { kind: 'vendor', approved: yes, reason })
  shown()
  return done(
    yes ? 'The shop is open. We told the owner by email.' : 'Declined. We told them by email.',
  )
}

export async function setShopStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'vendorId', 40)
  if (!isId(id)) return failed('That shop was not found.')
  const stop = text(fd, 'status', 12) === 'suspended'
  const reason = text(fd, 'reason', 300)
  if (reason.length < 5) return failed('Say why in a few words.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('set_vendor_status', {
    p_vendor: id,
    p_status: stop ? 'suspended' : 'approved',
    p_reason: reason,
  })
  if (error) return dbFailed(error, 'The shop could not be changed.')
  shown()
  return done(
    stop
      ? 'The shop is closed. Orders it already accepted can still be finished.'
      : 'The shop is open again.',
  )
}

export async function featureShopAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'vendorId', 40)
  if (!isId(id)) return failed('That shop was not found.')
  const on = text(fd, 'on', 3) === 'yes'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_feature_shop', { p_vendor: id, p_on: on })
  if (error) return dbFailed(error, 'The shop could not be changed.')
  shown()
  return done(on ? 'The shop is featured.' : 'The shop is not featured now.')
}

export async function setCommissionAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'vendorId', 40)
  if (!isId(id)) return failed('That shop was not found.')
  const usual = text(fd, 'which', 10) === 'usual'
  const raw = text(fd, 'percent', 10).replace('%', '').trim()
  const percent = Number(raw)
  if (!usual && (raw === '' || !Number.isFinite(percent) || percent < 0 || percent > 30))
    return failed('Enter a number from 0 to 30.', 'percent')
  const why = text(fd, 'reason', 300)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_set_vendor_commission', {
    p_vendor: id,
    p_bps: usual ? null : Math.round(percent * 100),
    p_reason: why.length >= 5 ? why : 'Changed on the page of the shop',
  })
  if (error) return dbFailed(error, 'The rate could not be changed.')
  refresh()
  return done(usual ? 'This shop has the usual rate again.' : `Creed keeps ${percent}% here now.`)
}

// ------------------------------------------------------------------ items and categories
export async function setProductVisibilityAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'productId', 40)
  const hide = text(fd, 'hide', 5) === '1'
  const reason = text(fd, 'reason', 300)
  if (!isId(id)) return failed('That item was not found.')
  if (reason.length < 5) return failed('Say why in a few words.')
  if (!(await rateLimit(`admin:product:${g.who.userId}`, 600, 40)))
    return failed('Too many changes. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_set_product_visibility', {
    p_product: id,
    p_hidden: hide,
    p_reason: reason,
  })
  if (error) return dbFailed(error, 'This item could not be changed.')
  shown()
  return done(hide ? 'Nobody sees this item any more.' : 'The item is back in the shop.')
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

export async function saveCategoryAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const name = text(fd, 'name', 60)
  if (name.length < 2) return failed('Give it a name.', 'name')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('category_upsert', {
    p_category: isId(id) ? id : null,
    // a category keeps the address it has, so that links people shared go on working
    p_slug: text(fd, 'slug', 40) || slugOf(name),
    p_name: name,
    p_sort: int(fd, 'sort') ?? 100,
    p_active: fd.get('active') === 'on',
  })
  if (error?.code === '23505') return failed('There is a category with this name already.', 'name')
  if (error) return dbFailed(error, 'Check the name.')
  shown()
  return done(isId(id) ? 'Saved.' : `${name} is a category now.`)
}

// ------------------------------------------------------------------ places
const place = (fd: FormData) => {
  const lat = Number(text(fd, 'lat', 20))
  const lng = Number(text(fd, 'lng', 20))
  return text(fd, 'lat', 20) && text(fd, 'lng', 20) && Number.isFinite(lat) && Number.isFinite(lng)
    ? { lat, lng }
    : null
}

export async function saveAreaAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const name = text(fd, 'name', 60)
  if (name.length < 2) return failed('Give the area a name.', 'name')
  const zone = text(fd, 'otherZone', 40) || text(fd, 'zone', 40)
  if (zone.length < 2) return failed('Choose the part of Kaduna it is in.', 'zone')
  const at = place(fd)
  if (!at) return failed('Put the pin in the middle of the area.', 'pin')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('area_save', {
    p_id: isId(id) ? id : null,
    p_name: name,
    p_zone: zone,
    p_lat: at.lat,
    p_lng: at.lng,
    p_active: fd.get('active') === 'on',
    p_sort: int(fd, 'sort'),
  })
  if (error) return dbFailed(error, 'The area could not be saved.')
  shown()
  return done(isId(id) ? `${name} is saved.` : `${name} is on the list now.`)
}

/** Which lines of a pasted list these are, for the person who pasted it. */
const linesOf = (rows: { line: number }[], left: number[], bad: { line: number }[] = []) =>
  [...bad.map((b) => b.line), ...left.map((n) => rows[n - 1]?.line ?? n)]
    .sort((x, y) => x - y)
    .join(', ')
const howMany = (n: number, what: string) => `${n} new ${what}${n === 1 ? '' : 's'}`

export async function importAreasAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const list = readAreaList(text(fd, 'list', 30_000), text(fd, 'zone', 40))
  if (list.rows.length === 0)
    return failed(
      list.bad.length
        ? `We could not read ${list.bad.length === 1 ? 'that line' : 'those lines'}. Write a name, a zone and the two numbers from the map on each line.`
        : 'Paste your list first.',
      'list',
    )
  if (list.rows.length > MOST_LINES) return failed(`At most ${MOST_LINES} areas at a time.`, 'list')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('areas_import', {
    p_rows: list.rows.map(({ name, zone, lat, lng }) => ({ name, zone, lat, lng })),
  })
  if (error) return dbFailed(error, 'The list could not be saved.')
  const r = data as { added: number; moved: number; skipped: number[] }
  const left = linesOf(list.rows, r.skipped, list.bad)
  shown()
  const said = [
    r.added > 0 && howMany(r.added, 'area'),
    r.moved > 0 && `${r.moved} moved to the new place`,
  ].filter(Boolean)
  return done(
    `${said.join(', ') || 'Nothing changed'}.${left ? ` We could not read line ${left}.` : ''}`,
  )
}

/** Many pickup spots of one area at once. */
export async function importSpotsAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const area = text(fd, 'area', 40)
  if (!isId(area)) return failed('Choose the area these places are in.', 'area')
  const list = readSpotList(text(fd, 'list', 60_000))
  if (list.rows.length === 0)
    return failed(
      list.bad.length
        ? `We could not read ${list.bad.length === 1 ? 'that line' : 'those lines'}. Write a name and the two numbers from the map on each line.`
        : 'Paste your list first.',
      'list',
    )
  if (list.rows.length > MOST_LINES) return failed(`At most ${MOST_LINES} spots at a time.`, 'list')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('spots_import', {
    p_area: area,
    p_rows: list.rows.map(({ name, how, lat, lng }) => ({ name, how, lat, lng })),
  })
  if (error) return dbFailed(error, 'The list could not be saved.')
  type Told = { added: number; moved: number; skipped: number[]; twice: number[]; far: number[] }
  const r = data as Told
  const unread = linesOf(list.rows, r.skipped, list.bad)
  const said = [
    `${[r.added > 0 && howMany(r.added, 'spot'), r.moved > 0 && `${r.moved} moved to the new place`].filter(Boolean).join(', ') || 'Nothing changed'}.`,
    unread && `We could not read line ${unread}.`,
    r.twice.length > 0 &&
      `Line ${linesOf(list.rows, r.twice)} has a name that is on the list twice.`,
    r.far.length > 0 && `Line ${linesOf(list.rows, r.far)} is more than 8 km away from this area.`,
  ].filter(Boolean)
  if (r.added + r.moved === 0) return failed(said.join(' '), 'list')
  shown()
  return done(said.join(' '))
}

/** A place where riders and customers meet, with its pin. */
export async function saveSpotAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const label = text(fd, 'label', 80)
  if (label.length < 3) return failed('Give the place a name.', 'label')
  const area = text(fd, 'area', 40)
  if (!isId(area)) return failed('Choose the area it is in.', 'area')
  const at = place(fd)
  if (!at) return failed('Put the pin on the place.', 'pin')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb.rpc('delivery_point_upsert', {
    p_id: isId(id) ? id : null,
    p_label: label,
    p_instructions: text(fd, 'instructions', 200) || null,
    p_active: fd.get('active') === 'on',
    p_sort: int(fd, 'sort') ?? 0,
    p_area: area,
  })
  if (error) return dbFailed(error, 'The place could not be saved.')
  const geo = await sb.rpc('delivery_point_set_geo', {
    p_id: data as string,
    p_lat: at.lat,
    p_lng: at.lng,
    p_radius: int(fd, 'radius') ?? 60,
    p_real: true,
  })
  if (geo.error) return dbFailed(geo.error, 'The name is saved, but the pin is not. Try again.')
  shown()
  return done(isId(id) ? 'Saved.' : `${label} is on the list now.`)
}
