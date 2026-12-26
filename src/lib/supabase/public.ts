import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { serverEnv } from '@/lib/env'
import { doorHeaders } from './shared'

/** A signed-out client with no cookies. For the public catalogue, which is the same for everyone and may therefore be cached. */
export function createSupabasePublicClient() {
  const env = serverEnv()
  return createClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: doorHeaders() },
  })
}
