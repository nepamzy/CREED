import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadMe } from '@/server/modules/identity-and-access/guard'
import { profileDetails } from '@/server/modules/identity-and-access/identity'

export type Profile = {
  email: string | null
  displayName: string | null
  phone: string | null
  birthday: string | null
  createdAt: string | null
}
/** What the signed-in person told us about themselves. */
export async function myProfile(): Promise<Profile> {
  const { who, email } = await loadMe()
  if (!who.userId)
    return { email: null, displayName: null, phone: null, birthday: null, createdAt: null }
  const sb = await createSupabaseServerClient()
  const [{ data: p }, own] = await Promise.all([
    sb.from('profiles').select('display_name, created_at').eq('id', who.userId).maybeSingle(),
    profileDetails(who.userId),
  ])
  return {
    email,
    displayName: (p?.display_name as string | null | undefined) ?? own?.fullName ?? null,
    phone: own?.phone ?? null,
    birthday: own?.birthday ?? null,
    createdAt: (p?.created_at as string | undefined) ?? null,
  }
}

export type CreditEntry = {
  id: number
  amount_kobo: number
  reason: 'friend_reward' | 'order_spent' | 'order_returned' | 'gift' | 'correction'
  note: string | null
  created_at: string
  order_number: string | null
}
export type Rewards = {
  code: string | null
  enabled: boolean
  give_kobo: number
  get_kobo: number
  min_order_kobo: number
  balance_kobo: number
  invited: number
  rewarded: number
  entries: CreditEntry[]
}
/** Store credit and the customer's own invitation code. */
export async function myRewards(): Promise<Rewards | null> {
  const { data, error } = await (await createSupabaseServerClient()).rpc('my_rewards')
  return error ? null : (data as Rewards)
}
