import { keepBroughtBy } from './shop-codes'
import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyApplicationReceived } from '@/server/modules/engagement/dispatch'
import { profileDetails } from '@/server/modules/identity-and-access/identity'
import type { ShopDetails } from './shop-details'

type AuthUser = {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

/**
 * A shop applies while its account is being opened. The answers wait with the new account and become the application, together with
 * the pending shop, the moment the address is confirmed. Safe to call twice. Answers 'none' when the person did not come to sell.
 */
export async function startShopFromSignup(user: AuthUser): Promise<'created' | 'none' | 'failed'> {
  const shop = (user.user_metadata ?? {}).shop as ShopDetails | null | undefined
  if (!shop || typeof shop !== 'object') return 'none'
  const svc = createSupabaseServiceClient()
  const pending = await svc
    .from('vendor_applications')
    .select('id')
    .eq('applicant_id', user.id)
    .eq('status', 'pending')
    .maybeSingle()
  if (!pending.data) {
    const person = await profileDetails(user.id)
    if (!person) {
      logger.warn('shop application from sign-up has no phone number')
      return 'failed'
    }
    const made = await svc.from('vendor_applications').insert({
      applicant_id: user.id,
      business_name: shop.businessName,
      contact_phone: person.phone,
      category_id: shop.main,
      description: shop.description,
      pickup_location_text: shop.pickup,
      terms_accepted_at: new Date().toISOString(),
      extra_category_ids: shop.extras,
      other_category: shop.other,
      area_id: shop.areaId,
      delivery_by: shop.deliveryBy,
    })
    if (made.error) {
      logger.warn('shop application from sign-up not saved', { code: made.error.code })
      return 'failed'
    }
    await keepBroughtBy(user.id, shop.referral)
    notifyAdmin({ type: 'vendor_application', businessName: shop.businessName })
    notifyApplicationReceived(user.email, 'vendor')
  }
  await keepPremises(user.id, shop.premises)
  await svc.auth.admin.updateUserById(user.id, { user_metadata: { shop: null } })
  return 'created'
}

/** The shop's physical address, when it gave one. A failure is not the end: the shop can save it again under My shop. */
export async function keepPremises(owner: string, premises: ShopDetails['premises']) {
  if (!premises) return
  const { error } = await createSupabaseServiceClient().rpc('premises_keep', {
    p_owner: owner,
    p_address: premises.address,
    p_number: premises.number,
    p_percent: premises.percent,
  })
  if (error) logger.warn('shop address not saved with the application', { code: error.code })
}
