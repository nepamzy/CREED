import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export async function myProfile(): Promise<{
  email: string | null
  displayName: string | null
  createdAt: string | null
}> {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.auth.getUser()
  const u = data.user
  if (!u) return { email: null, displayName: null, createdAt: null }
  const { data: p } = await sb.from('profiles').select('display_name').eq('id', u.id).maybeSingle()
  return {
    email: u.email ?? null,
    displayName: (p?.display_name as string | null | undefined) ?? null,
    createdAt: u.created_at ?? null,
  }
}
