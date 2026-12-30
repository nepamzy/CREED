'use server'

import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyApplicationReceived } from '@/server/modules/engagement/dispatch'
import { redirect } from 'next/navigation'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { saveProfileDetails } from '@/server/modules/identity-and-access/identity'
import { signedInEmail } from '@/server/modules/identity-and-access/guard'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { parseContact } from '@/server/modules/identity-and-access/signup-details'
import {
  dbFailed,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { listAreas, listCategories } from '@/server/modules/shop/queries'
import { parseShopDetails } from './shop-details'
import { codeIsFine, keepBroughtBy, UNKNOWN_CODE } from './shop-codes'
import { keepPremises } from './shop-from-signup'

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
  if (!(await codeIsFine(s.shop.referral))) return failed(UNKNOWN_CODE, 'referral')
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
  await keepPremises(g.who.userId!, s.shop.premises)
  await keepBroughtBy(g.who.userId!, s.shop.referral)
  notifyAdmin({ type: 'vendor_application', businessName: s.shop.businessName })
  notifyApplicationReceived(await signedInEmail(), 'vendor')
  redirect('/shop-applied')
}
