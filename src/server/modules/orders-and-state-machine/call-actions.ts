'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { dbFailed, failed, text, type ActionState } from '@/server/modules/shared/action-helpers'

/** What the customer said on the phone. Who may say so for them is for the database. */
async function answer(fd: FormData, yes: boolean): Promise<ActionState> {
  const order = text(fd, 'orderId', 40)
  if (!z.uuid().safeParse(order).success) return failed('That order was not found.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc(yes ? 'delivery_call_yes' : 'delivery_call_no', { p_order: order })
  if (error) return dbFailed(error, 'We could not save that. Try again.')
  revalidatePath('/rider')
  revalidatePath('/vendor', 'layout')
  revalidatePath(`/orders/${order}`)
  return {
    ok: true,
    message: yes
      ? 'Good. You can go.'
      : 'Order cancelled. The shop and the customer have been told.',
  }
}

export async function callYesAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await loadPrincipal())) return failed('Sign in again, then try once more.')
  return answer(fd, true)
}

export async function callNoAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await loadPrincipal())) return failed('Sign in again, then try once more.')
  return answer(fd, false)
}
