import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { serverEnv } from '@/lib/env'
import { doorHeaders, SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from './shared'

/** Supabase client acting AS THE SIGNED-IN USER (RLS applies). */
export async function createSupabaseServerClient() {
  const store = await cookies()
  const env = serverEnv()
  return createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { name: SESSION_COOKIE },
    global: { headers: doorHeaders() },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) {
            store.set(name, value, { ...options, ...SESSION_COOKIE_OPTIONS })
          }
        } catch {
          // Called from a Server Component: cookies are refreshed by proxy.ts instead.
        }
      },
    },
  })
}
