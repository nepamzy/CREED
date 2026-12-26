import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'
import { whereFrom } from './device'

export type MyDevice = { name: string; first_at: string; last_at: string; this: boolean }

/** The phones and computers this account was opened on, the one in the hand first. */
export async function myDevices(): Promise<MyDevice[]> {
  const [sb, here] = await Promise.all([createSupabaseServerClient(), whereFrom()])
  return (
    answer<MyDevice[]>(await sb.rpc('my_devices', { p_device: here.device }), 'my_devices') ?? []
  )
}
