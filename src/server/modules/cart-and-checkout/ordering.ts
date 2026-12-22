import 'server-only'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

/**
 * Whether orders are being taken. Switched on and off in Administration, Settings (`ordering_open`), for example during a public
 * holiday or a problem. People can still look around and fill a cart. The database enforces it; administrators can test.
 */
export async function orderingOpen(): Promise<boolean> {
  const { data } = await createSupabaseServiceClient()
    .from('platform_settings')
    .select('value')
    .eq('key', 'ordering_open')
    .maybeSingle()
  return data?.value === true
}
