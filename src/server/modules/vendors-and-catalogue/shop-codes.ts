import { createSupabaseServerClient } from '@/lib/supabase/server'
import 'server-only'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

export const UNKNOWN_CODE = 'Nobody has that code. Check it, or leave the box empty.'

/** True when the box was left empty or somebody has that code. */
export async function codeIsFine(code: string | null | undefined): Promise<boolean> {
  if (!code) return true
  const { data, error } = await createSupabaseServiceClient().rpc('shop_code_known', {
    p_code: code,
  })
  // a shop is not turned away because this could not be asked
  return error ? true : data === true
}

export async function keepBroughtBy(applicant: string, code: string | null | undefined) {
  if (!code) return
  const { error } = await createSupabaseServiceClient().rpc('shop_brought_by', {
    p_applicant: applicant,
    p_code: code,
  })
  if (error) logger.warn('referral code not saved with the application', { code: error.code })
}

/** The name behind an invite code, or nothing when nobody has it. */
export async function codeOwner(code: string): Promise<string | null> {
  const { data } = await createSupabaseServiceClient().rpc('shop_code_owner', { p_code: code })
  return typeof data === 'string' ? data : null
}

/** Who invited a shop. Only the shop itself and the team are told. */
export async function shopInvitedBy(vendorId: string): Promise<string | null> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('shop_invited_by', { p_vendor: vendorId })
  return typeof data === 'string' ? data : null
}
