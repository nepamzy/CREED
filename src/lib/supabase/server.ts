import 'server-only'
import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { serverEnv } from '@/lib/env'
import { doorHeaders, SESSION_COOKIE, SESSION_COOKIE_OPTIONS } from './shared'

type CookieToSet = { name: string; value: string; options: CookieOptions }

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

/**
 * Checks a password without letting anybody in yet: the session stays here until `keep()` hands it to the browser. `drop()` ends it, and
 * the browser never sees it. So a right password on a phone we do not know opens nothing before the code was typed.
 */
export async function holdSignIn() {
  const store = await cookies()
  const env = serverEnv()
  let held: CookieToSet[] = []
  const client = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: { name: SESSION_COOKIE },
    global: { headers: doorHeaders() },
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        held = list
      },
    },
  })
  return {
    client,
    keep() {
      for (const { name, value, options } of held)
        store.set(name, value, { ...options, ...SESSION_COOKIE_OPTIONS })
    },
    async drop() {
      await client.auth.signOut({ scope: 'local' })
      held = []
    },
  }
}

/** Is this really the person's password? Asked again before something that a thief with an open phone must not do. */
export async function passwordIsRight(email: string, password: string): Promise<boolean> {
  const env = serverEnv()
  const once = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: doorHeaders() },
    cookies: { getAll: () => [], setAll: () => {} },
  })
  const { data, error } = await once.auth.signInWithPassword({ email, password })
  if (error || !data.session) return false
  await once.auth.signOut({ scope: 'local' })
  return true
}
