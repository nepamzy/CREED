import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { notifyAdmin } from '@/server/modules/engagement/admin-alerts'
import { notifyApplicationReceived } from '@/server/modules/engagement/dispatch'
import { profileDetails } from '@/server/modules/identity-and-access/identity'
import type { RiderDetails } from './rider-details'

type AuthUser = {
  id: string
  email?: string | null
  user_metadata?: Record<string, unknown> | null
}

/** Someone with a shop's six-digit code becomes that shop's rider at once: the shop vouches for them. */
export async function joinShopAsRider(
  userId: string,
  code: string,
  person: { fullName: string; phone: string },
  rider?: RiderDetails,
): Promise<{ ok: true } | { ok: false; code?: string }> {
  const svc = createSupabaseServiceClient()
  const joined = await svc.rpc('rider_join_with_code', {
    p_user: userId,
    p_code: code,
    p_name: person.fullName,
    p_phone: person.phone,
  })
  if (joined.error) return { ok: false, code: joined.error.message }
  if (rider)
    await svc
      .from('rider_profiles')
      .update({ vehicle_type: rider.vehicle, plate: rider.plate, area_id: rider.areaId })
      .eq('user_id', userId)
  return { ok: true }
}

/**
 * A rider applies while their account is being opened. The answers wait with the new account and become the application the moment
 * the address is confirmed. Safe to call twice.
 */
export async function startRiderFromSignup(
  user: AuthUser,
): Promise<'applied' | 'joined' | 'none' | 'failed'> {
  const rider = (user.user_metadata ?? {}).rider as RiderDetails | null | undefined
  if (!rider || typeof rider !== 'object') return 'none'
  const svc = createSupabaseServiceClient()
  const forget = () =>
    svc.auth.admin.updateUserById(user.id, { user_metadata: { rider: null } })
  const [already, pending] = await Promise.all([
    svc.from('rider_profiles').select('user_id').eq('user_id', user.id).maybeSingle(),
    svc
      .from('rider_applications')
      .select('id')
      .eq('applicant_id', user.id)
      .eq('status', 'pending')
      .maybeSingle(),
  ])
  if (already.data) {
    await forget()
    return 'joined'
  }
  if (!pending.data) {
    const person = await profileDetails(user.id)
    if (!person) return 'failed'
    const made = await svc.from('rider_applications').insert({
      applicant_id: user.id,
      full_name: person.fullName,
      contact_phone: person.phone,
      vehicle_type: rider.vehicle,
      plate: rider.plate,
      area_id: rider.areaId,
    })
    if (made.error) {
      logger.warn('rider application from sign-up not saved', { code: made.error.code })
      return 'failed'
    }
    notifyAdmin({ type: 'rider_application' })
    notifyApplicationReceived(user.email, 'rider')
  }
  await forget()
  return 'applied'
}
