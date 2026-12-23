import 'server-only'
import { logger } from '@/lib/logger'
import { FieldCryptoError, encryptField } from '@/server/security/field-crypto'
import { failed, text, type ActionState } from '@/server/modules/shared/action-helpers'
import { PaymentsUnavailable, listBanks, resolveAccountName } from './paystack'

export type BankLookup = { ok: true; name: string } | { ok: false; message: string }
export type Bank = { name: string; code: string }

/** The banks to choose from. Empty when Paystack does not answer. */
export async function bankChoices(): Promise<Bank[]> {
  try {
    return await listBanks()
  } catch {
    return []
  }
}

/** Asks the bank (through Paystack) whose account this is. The answer is only shown; saving asks again. */
export async function lookUpAccount(bankCode: string, number: string): Promise<BankLookup> {
  if (!/^[0-9]{10}$/.test(number))
    return { ok: false, message: 'The account number has 10 digits.' }
  if (!/^[0-9A-Za-z-]{2,12}$/.test(bankCode)) return { ok: false, message: 'Choose your bank.' }
  try {
    const name = await resolveAccountName(number, bankCode)
    return name
      ? { ok: true, name }
      : { ok: false, message: 'We could not find that account. Check the bank and the number.' }
  } catch (e) {
    if (!(e instanceof PaymentsUnavailable)) logger.error('bank lookup failed', {})
    return { ok: false, message: 'We cannot reach the banks right now. Please try again later.' }
  }
}

/** Reads the bank form, asks the bank for the name once more (it never comes from the browser) and locks the number away. */
export async function readBankForm(
  fd: FormData,
): Promise<
  | { ok: true; bank: Bank; name: string; cipher: string; last4: string }
  | { ok: false; state: ActionState }
> {
  const no = (message: string, field?: string) => ({
    ok: false as const,
    state: failed(message, field),
  })
  const number = text(fd, 'account_number', 20).replace(/\s/g, '')
  if (!/^[0-9]{10}$/.test(number)) return no('The account number has 10 digits.', 'account_number')
  const bank = (await bankChoices()).find((b) => b.code === text(fd, 'bank_code', 12))
  if (!bank) return no('Choose your bank from the list.', 'bank_code')
  const found = await lookUpAccount(bank.code, number)
  if (!found.ok) return no(found.message)
  try {
    return {
      ok: true,
      bank,
      name: found.name,
      cipher: encryptField(number),
      last4: number.slice(-4),
    }
  } catch (e) {
    logger.error('bank account not saved: encryption unavailable', {
      code: e instanceof FieldCryptoError ? e.code : 'unknown',
    })
    return no('We cannot save the account right now. Please try again later.')
  }
}
