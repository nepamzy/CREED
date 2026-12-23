'use server'

import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import {
  notifyApplicationDecision,
  notifyApplicationReceived,
} from '@/server/modules/engagement/dispatch'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { saveProfileDetails } from '@/server/modules/identity-and-access/identity'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { parseContact } from '@/server/modules/identity-and-access/signup-details'
import {
  dbFailed,
  done,
  failed,
  gate,
  int,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { parseShopDetails } from './shop-details'

const uuid = z.uuid()
const ADMIN = { roles: ['platform_admin'] as const, aal: 'aal2' as const }
const asReq = (r: {
  roles: readonly ('vendor_owner' | 'vendor_staff' | 'platform_admin')[]
  aal: 'aal2'
}) => ({ roles: [...r.roles], aal: r.aal })

// ---------------------------------------------------------------- vendor application (customer)
export async function submitApplicationAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const [categories, areas] = await Promise.all([listCategories(), listAreas()])
  const s = parseShopDetails(fd, { categories, areas })
  if (!s.ok) return failed(s.error, s.field)
  const person = parseContact({ fullName: text(fd, 'fullName', 120), phone: text(fd, 'phone', 30) })
  if (!person.ok) return failed(person.error, person.field)
  if (fd.get('accept') !== 'on')
    return failed('Tick the box to agree to the shop agreement.', 'accept')
  if (!(await rateLimit(`apply:${g.who.userId}`, 86400, 5)))
    return failed('Too many applications today. Please try again tomorrow.')
  if (g.who.userId) await saveProfileDetails(g.who.userId, person)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('submit_vendor_application', {
    p_business_name: s.shop.businessName,
    p_phone: person.phone,
    p_category: s.shop.main,
    p_description: s.shop.description,
    p_pickup: s.shop.pickup,
    p_accept: true,
    p_extra_categories: s.shop.extras,
    p_other_category: s.shop.other,
    p_area: s.shop.areaId,
    p_delivery_by: s.shop.deliveryBy,
  })
  if (error) return dbFailed(error, 'We could not open your shop. Please try again.')
  notifyAdmin({ type: 'vendor_application', businessName: s.shop.businessName })
  notifyApplicationReceived((await sb.auth.getUser()).data.user?.email, 'vendor')
  redirect('/shop-applied')
}

// ---------------------------------------------------------------- admin
export async function decideApplicationAction(fd: FormData): Promise<void> {
  const g = await gate(asReq(ADMIN))
  if ('state' in g) return
  const id = String(fd.get('applicationId') ?? '')
  const decision = fd.get('decision') === 'approve' ? 'approve' : 'reject'
  if (!uuid.safeParse(id).success) return
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('decide_vendor_application', {
    p_application: id,
    p_decision: decision,
    p_reason: text(fd, 'reason', 500) || null,
  })
  revalidatePath('/admin/applications')
  if (!error)
    notifyApplicationDecision('vendor_applications', id, {
      kind: 'vendor',
      approved: decision === 'approve',
      reason: text(fd, 'reason', 500) || null,
    })
  if (error)
    redirect(`/admin/applications?error=${encodeURIComponent(dbFailed(error).error ?? 'Failed')}`)
  redirect('/admin/applications?saved=1')
}

export async function setVendorStatusAction(fd: FormData): Promise<void> {
  const g = await gate(asReq(ADMIN))
  if ('state' in g) return
  const id = String(fd.get('vendorId') ?? '')
  const status = fd.get('status') === 'approved' ? 'approved' : 'suspended'
  if (!uuid.safeParse(id).success) return
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('set_vendor_status', {
    p_vendor: id,
    p_status: status,
    p_reason: text(fd, 'reason', 500),
  })
  revalidatePath('/admin/vendors')
  if (error)
    redirect(`/admin/vendors?error=${encodeURIComponent(dbFailed(error).error ?? 'Failed')}`)
  redirect('/admin/vendors?saved=1')
}

export async function saveCategoryAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(asReq(ADMIN))
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('category_upsert', {
    p_category: uuid.safeParse(id).success ? id : null,
    p_slug: text(fd, 'slug', 40).toLowerCase(),
    p_name: text(fd, 'name', 60),
    p_sort: int(fd, 'sort') ?? 0,
    p_active: fd.get('active') === 'on',
  })
  if (error) return dbFailed(error, 'Check the slug (lowercase letters, numbers, dashes) and name.')
  revalidatePath('/admin/categories')
  return done('Category saved.')
}

export async function saveDeliveryPointAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(asReq(ADMIN))
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('delivery_point_upsert', {
    p_id: uuid.safeParse(id).success ? id : null,
    p_label: text(fd, 'label', 80),
    p_instructions: text(fd, 'instructions', 200) || null,
    p_active: fd.get('active') === 'on',
    p_sort: int(fd, 'sort') ?? 0,
  })
  if (error) return dbFailed(error, 'The label must be 3-80 characters.')
  revalidatePath('/admin/delivery-points')
  return done('Delivery point saved.')
}

export async function setDeliveryPointGeoAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const g = await gate(asReq(ADMIN))
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery point was not found.')
  const lat = Number(text(fd, 'lat', 20).replace(',', '.'))
  const lng = Number(text(fd, 'lng', 20).replace(',', '.'))
  const radius = int(fd, 'radius') ?? 60
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  )
    return failed('Enter latitude and longitude as plain numbers, for example 10.5105 and 7.4165.')
  if (radius < 10 || radius > 500)
    return failed('The arrival radius must be between 10 and 500 metres.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('delivery_point_set_geo', {
    p_id: id,
    p_lat: lat,
    p_lng: lng,
    p_radius: radius,
    p_real: fd.get('real') === 'on',
  })
  if (error) return dbFailed(error, 'Could not save the location.')
  revalidatePath('/admin/delivery-points')
  return done('Location saved. New deliveries to this point use it.')
}
