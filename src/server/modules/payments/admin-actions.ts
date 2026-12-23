'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { formatNaira } from '@/lib/money'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import {
  dbFailed,
  done,
  failed,
  gate,
  nairaToKobo,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const FINANCE: AccessRequirement = { roles: ['platform_admin', 'finance_admin'], aal: 'aal2' }
const isId = (v: string) => z.uuid().safeParse(v).success

export async function resolveFlagAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'flagId', 40)
  if (!isId(id)) return failed('That was not found.')
  const g = await gate(FINANCE)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('resolve_reconciliation_flag', {
    p_flag: id,
    p_note: text(fd, 'note', 500),
  })
  if (error) return dbFailed(error, 'Write what you did in a few words.')
  refresh()
  return done('Settled.')
}

/** The bank transfer was made by hand; this writes it down and takes it off what is owed. */
async function paid(
  fd: FormData,
  fn: 'admin_pay_shop' | 'admin_pay_rider',
  who: 'p_vendor' | 'p_rider',
): Promise<ActionState> {
  const g = await gate(FINANCE)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!isId(id)) return failed('That account was not found.')
  const kobo = nairaToKobo(text(fd, 'amount', 20))
  if (!kobo || kobo <= 0) return failed('Enter the amount you sent, like 25000.', 'amount')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc(fn, {
    [who]: id,
    p_amount_kobo: kobo,
    p_note: text(fd, 'note', 200) || null,
  })
  if (error) return dbFailed(error, 'The payment could not be written down.')
  refresh()
  return done(`${formatNaira(kobo)} is written down. We told them it is on its way.`)
}
export const payShopAction = async (_p: ActionState, fd: FormData) =>
  paid(fd, 'admin_pay_shop', 'p_vendor')
export const payRiderAction = async (_p: ActionState, fd: FormData) =>
  paid(fd, 'admin_pay_rider', 'p_rider')

/** Something extra for a rider, or a mistake put right. */
export async function correctRiderPayAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(FINANCE)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!isId(id)) return failed('That rider was not found.')
  const kobo = nairaToKobo(text(fd, 'amount', 20))
  if (!kobo || kobo <= 0) return failed('Enter an amount in naira, like 500.', 'amount')
  const note = text(fd, 'note', 200)
  if (note.length < 5) return failed('Say why in a few words. The rider reads it.', 'note')
  const less = text(fd, 'way', 5) === 'take'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_adjust_rider_pay', {
    p_rider: id,
    p_amount_kobo: less ? -kobo : kobo,
    p_note: note,
  })
  if (error) return dbFailed(error, 'The balance could not be changed.')
  refresh()
  return done(`${formatNaira(kobo)} ${less ? 'taken off the' : 'added to the'} balance.`)
}
