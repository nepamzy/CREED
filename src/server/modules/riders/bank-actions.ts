'use server'

import { refresh } from 'next/cache'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import {
  bankSaved,
  lookUpAccount,
  passwordAgain,
  readBankForm,
  type BankLookup,
} from '@/server/modules/payments/bank-account'
import {
  dbFailed,
  done,
  failed,
  gate,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const RIDER = { roles: ['rider' as const], aal: 'aal2' as const }

export async function lookupRiderBankAction(bankCode: string, number: string): Promise<BankLookup> {
  const g = await gate(RIDER)
  if ('state' in g) return { ok: false, message: g.state.error ?? 'Please sign in again.' }
  if (!(await rateLimit(`rbank-lookup:${g.who.userId}`, 3600, 20)))
    return { ok: false, message: 'Too many tries. Please try again later.' }
  return lookUpAccount(bankCode, number)
}

/** The account the rider is paid into. The number is stored locked; only its last four digits are ever shown to them again. */
export async function saveRiderBankAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(RIDER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`rbank-save:${g.who.userId}`, 3600, 10)))
    return failed('Too many tries. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { data: now, error: unread } = await sb.rpc('my_rider_bank_details')
  if (unread) return dbFailed(unread, 'We could not save the account. Please try again.')
  const wrong = (now as { set?: boolean } | null)?.set && (await passwordAgain(fd, g.who.userId!))
  if (wrong) return wrong
  const f = await readBankForm(fd)
  if (!f.ok) return f.state
  const { data, error } = await sb.rpc('rider_set_bank_details', {
    p_bank: f.bank.name,
    p_cipher: f.cipher,
    p_last4: f.last4,
    p_name: f.name,
  })
  if (error) return dbFailed(error, 'We could not save the account. Please try again.')
  // the bank's number at Paystack, so the rider can receive their share of a payment
  const { error: coded } = await createSupabaseServiceClient().rpc('payout_set_rider_bank_code', {
    p_rider: g.who.userId!,
    p_code: f.bank.code,
  })
  if (coded) logger.error('rider bank code not saved', { code: coded.code })
  refresh()
  return done(bankSaved((data as { ready_at?: string | null } | null)?.ready_at))
}
