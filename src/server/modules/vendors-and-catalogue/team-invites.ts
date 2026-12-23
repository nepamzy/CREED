import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

export type TeamInvite = { id: string; shop: string; at: string }

/** Shops that want this person on their team. Nobody works for a shop without having said yes. */
export async function myTeamInvites(): Promise<TeamInvite[]> {
  const sb = await createSupabaseServerClient()
  return answer<TeamInvite[]>(await sb.rpc('my_team_invites'), 'my_team_invites') ?? []
}
