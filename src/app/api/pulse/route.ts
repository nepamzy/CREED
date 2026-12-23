import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadSession, sessionIsOver } from '@/server/modules/identity-and-access/session'

export const dynamic = 'force-dynamic'

const asked = z.object({ page: z.enum(['order', 'shop', 'rider']), id: z.uuid().optional() })

/**
 * What an open page asks every few seconds: the id of the person's newest unread message, for the sound, and a stamp of what the page
 * shows, so that it is only read again when something changed. The database answers for the person's own rows only. No text leaves here.
 */
export async function GET(req: NextRequest) {
  const answer = (body: object, status = 200) =>
    NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
  // signed out is a normal answer (200), not an error: it keeps the browser console clean
  if (!(await loadSession())) return answer({ signedIn: false })
  const page = asked.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('pulse', page.success ? { p_page: page.data.page, p_id: page.data.id ?? null } : {})
  if (sessionIsOver(error)) return answer({ signedIn: false })
  if (error) return answer({ error: 'try_again' }, 503)
  return answer({ signedIn: true, ...(data as object | null) })
}
