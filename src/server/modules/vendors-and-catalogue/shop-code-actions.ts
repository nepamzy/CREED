'use server'

import { refresh } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  dbFailed,
  done,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

export async function chooseShopCodeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['customer'], aal: 'aal2' })
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('choose_shop_code', { p_code: text(fd, 'code', 60) })
  if (error)
    return dbFailed(error, 'That did not work. Please try again.', {
      shop_code_not_usable: 'code',
      shop_code_taken: 'code',
    })
  refresh()
  return done('Saved. Give this code to the shops you bring.')
}
