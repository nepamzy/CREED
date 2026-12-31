import 'server-only'
import { createSupabaseServiceClient } from '@/lib/supabase/service'

/** Whether shops may ask to join the WhatsApp order alerts (`whatsapp_alerts_open`). */
export async function whatsappAlertsOpen(): Promise<boolean> {
  const { data } = await createSupabaseServiceClient()
    .from('platform_settings')
    .select('value')
    .eq('key', 'whatsapp_alerts_open')
    .maybeSingle()
  return data?.value === true
}
