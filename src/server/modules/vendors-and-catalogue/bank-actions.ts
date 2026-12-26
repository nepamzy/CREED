'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { ensureSubaccounts } from '@/server/modules/payments/subaccounts'
import {
  bankSaved,
  lookUpAccount,
  passwordAgain,
  readBankForm,
  type BankLookup,
} from '@/server/modules/payments/bank-account'
import { deactivateSubaccount } from '@/server/modules/payments/paystack'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'
import { getMyVendor } from './vendor-queries'

const OWNER = { roles: ['vendor_owner' as const], aal: 'aal2' as const }

/** Asks the bank (through Paystack) whose account this is. The answer is only shown; saving asks again. */
export async function lookupVendorBankAction(
  bankCode: string,
  number: string,
): Promise<BankLookup> {
  const g = await gate(OWNER)
  if ('state' in g) return { ok: false, message: 'Please sign in as the owner of the shop.' }
  if (!(await rateLimit(`vbank-lookup:${g.who.userId}`, 3600, 20)))
    return { ok: false, message: 'Too many tries. Please try again later.' }
  return lookUpAccount(bankCode, number)
}

export async function saveVendorBankAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(OWNER)
  if ('state' in g) return g.state
  const me = await getMyVendor()
  if (!me || me.staff_role !== 'owner') return failed('Only the shop owner can do this.')
  if (!(await rateLimit(`vbank-save:${g.who.userId}`, 3600, 10)))
    return failed('Too many tries. Please try again later.')
  const sb = await createSupabaseServerClient()
  const { data: now, error: unread } = await sb.rpc('my_vendor_bank', { p_vendor: me.id })
  if (unread) return dbFailed(unread, 'The account could not be saved. Please try again.')
  const wrong = (now as { set?: boolean } | null)?.set && (await passwordAgain(fd, g.who.userId!))
  if (wrong) return wrong
  const f = await readBankForm(fd)
  if (!f.ok) return f.state
  const { data: saved, error } = await sb.rpc('vendor_save_bank', {
    p_vendor: me.id,
    p_bank_code: f.bank.code,
    p_bank_name: f.bank.name,
    p_cipher: f.cipher,
    p_last4: f.last4,
    p_name: f.name,
  })
  if (error) {
    return dbFailed(error, 'The account could not be saved. Please try again.')
  }
  // the shop now has somewhere to be paid: its splits go to the new account
  const old = (saved ?? {}) as { old_subaccount?: string | null; ready_at?: string | null }
  after(async () => {
    // a changed account: the former one is removed from Paystack; the new one is set up once its waiting time is over
    if (old.old_subaccount)
      await deactivateSubaccount(old.old_subaccount).catch((e) =>
        logger.error('old sub-account not switched off', { err: String(e) }),
      )
    await ensureSubaccounts([me.id])
  })
  revalidatePath('/vendor/earnings')
  return done(bankSaved(old.ready_at))
}

export async function unlockVendorBankAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ roles: ['platform_admin'], aal: 'aal2' })
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_unlock_vendor_bank', {
    p_vendor: text(fd, 'vendorId', 40),
    p_reason: text(fd, 'reason', 300),
  })
  if (error) return dbFailed(error, 'Give a reason of at least 5 characters, then try again.')
  revalidatePath('/admin/vendors')
  return done('Unlocked. The shop owner can now enter the account again.')
}
