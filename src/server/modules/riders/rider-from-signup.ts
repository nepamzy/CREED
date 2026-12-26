import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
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
 * Every rider rides for a shop. Someone whose code was not taken while the account was opened types a shop's code after confirming the
 * e-mail; nothing here makes them a rider of Creed's own. Safe to call twice.
 */
export async function startRiderFromSignup(user: AuthUser): Promise<'joined' | 'none' | 'code'> {
  const rider = (user.user_metadata ?? {}).rider
  if (!rider || typeof rider !== 'object') return 'none'
  const svc = createSupabaseServiceClient()
  const already = await svc
    .from('rider_profiles')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle()
  await svc.auth.admin.updateUserById(user.id, { user_metadata: { rider: null } })
  return already.data ? 'joined' : 'code'
}
