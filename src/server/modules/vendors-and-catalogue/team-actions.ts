'use server'

import { refresh } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

/** Yes or no to a shop that asked for help. */
export async function answerTeamInviteAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ aal: 'aal2' })
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!z.uuid().safeParse(id).success) return failed('That invitation is no longer there.')
  const yes = text(fd, 'answer', 3) === 'yes'
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('team_invite_answer', { p_invite: id, p_yes: yes })
  if (error) return dbFailed(error, 'That did not work. Please try again.')
  if (yes) redirect('/vendor')
  refresh()
  return done('You said no. The shop does not hear about it.')
}
