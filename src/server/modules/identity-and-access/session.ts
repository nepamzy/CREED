import 'server-only'
import { cache } from 'react'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/** The signed-in person's e-mail address, for the account menu. */
export const signedInEmail = cache(async (): Promise<string | undefined> => {
  const { data } = await (await createSupabaseServerClient()).auth.getUser()
  return data.user?.email ?? undefined
})
