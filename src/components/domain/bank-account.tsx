'use client'
import { useRef, useState } from 'react'
import { ActionForm } from '@/components/forms/action-form'
import { Input, Select } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { PasswordInput } from '@/components/ui/password-input'
import { lagosDateTime } from '@/lib/time'
import type { Bank, BankLookup } from '@/server/modules/payments/bank-account'
import type { ActionState } from '@/server/modules/shared/action-helpers'

type Lookup = (bankCode: string, number: string) => Promise<BankLookup>
type Save = (prev: ActionState, fd: FormData) => Promise<ActionState>

/** Choose the bank, type the number: the bank tells us whose account it is, and only then it can be saved. */
export function BankForm({
  banks,
  lookup,
  save,
  again = false,
}: {
  banks: Bank[]
  lookup: Lookup
  save: Save
  /** There is an account already: the password is asked once more. */
  again?: boolean
}) {
  const [code, setCode] = useState('')
  const [number, setNumber] = useState('')
  const [found, setFound] = useState<BankLookup | null>(null)
  const [busy, setBusy] = useState(false)
  // only the answer for the number that is in the box now counts: a slow one for an earlier number would show the wrong name
  const question = useRef(0)

  async function check(nextCode: string, nextNumber: string) {
    const mine = ++question.current
    const complete = nextCode !== '' && /^[0-9]{10}$/.test(nextNumber)
    setCode(nextCode)
    setNumber(nextNumber)
    setFound(null)
    setBusy(complete)
    if (!complete) return
    const answer = await lookup(nextCode, nextNumber).catch((): BankLookup => ({
      ok: false,
      message: 'The bank does not answer. Please try again.',
    }))
    if (mine !== question.current) return
    setFound(answer)
    setBusy(false)
  }

  if (banks.length === 0)
    return (
      <p role="status" className="text-muted">
        We cannot reach the banks right now. Please come back a little later.
      </p>
    )
  return (
    <ActionForm
      action={save}
      submitLabel="Pay me into this account"
      pendingLabel="Saving…"
      variant="fresh"
      hideSubmit={!found?.ok}
    >
      <Select
        label="Bank"
        name="bank_code"
        required
        value={code}
        onChange={(e) => void check(e.target.value, number)}
      >
        <option value="">Choose your bank</option>
        {banks.map((b) => (
          <option key={b.code} value={b.code}>
            {b.name}
          </option>
        ))}
      </Select>
      <Input
        label="Account number"
        name="account_number"
        required
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]{10}"
        maxLength={10}
        value={number}
        onChange={(e) => void check(code, e.target.value.replace(/\D/g, ''))}
        hint="10 digits"
      />
      <div aria-live="polite" className="min-h-8">
        {busy && <p className="text-muted">Asking the bank…</p>}
        {found?.ok && (
          <p data-testid="resolved-name">
            <span className="block text-sm text-muted">The bank says this account belongs to</span>
            <strong className="text-xl uppercase tracking-wide">{found.name}</strong>
          </p>
        )}
        {found && !found.ok && <p className="font-medium text-danger-700">{found.message}</p>}
      </div>
      {again && found?.ok && (
        <PasswordInput
          label="Your Creed password"
          hint="So that nobody who finds your phone can send your money somewhere else."
          name="password"
          autoComplete="current-password"
          required
        />
      )}
    </ActionForm>
  )
}

/** Where somebody is paid: the account on file, and a way to add or change it. */
export function BankCard({
  account,
  banks,
  lookup,
  save,
  locked,
}: {
  account: {
    set: boolean
    bank_name?: string
    account_name?: string
    account_masked?: string
    ready_at?: string | null
  }
  banks: Bank[]
  lookup: Lookup
  save: Save
  /** Said instead of the form when this person may not change it. */
  locked?: string
}) {
  return (
    <section
      id="bank"
      aria-labelledby="bank-h"
      className="scroll-mt-20 rounded-[1.35rem] border border-line bg-card p-5 sm:p-6"
    >
      <h2 id="bank-h" className="mb-3 flex items-center gap-2 text-lg font-bold">
        <Icon name="bank" className="text-brand-700" /> Where we pay you
      </h2>
      {account.set && !account.account_name ? (
        <p className="text-muted">
          The owner of the shop has added a bank account. Only the owner can see and change it.
        </p>
      ) : account.set ? (
        <>
          <p className="text-lg font-bold uppercase">{account.account_name}</p>
          <p className="nums text-muted">
            {account.bank_name}, {account.account_masked}
          </p>
          {account.ready_at ? (
            <p className="mt-3 rounded-[1.1rem] bg-warning-50 px-4 py-3 text-warning-700">
              <strong className="block">
                We pay into this account from {lagosDateTime(account.ready_at)}
              </strong>
              It was changed a short while ago. If that was not you, choose a new password now and
              write to us under Help.
            </p>
          ) : (
            <p className="mt-2 flex items-center gap-1.5 font-semibold text-leaf-600">
              <Icon name="check-circle" size={20} /> Checked with the bank
            </p>
          )}
          {!locked && (
            <details className="mt-3">
              <summary className="touch-target inline-flex cursor-pointer items-center font-semibold text-brand-700">
                Use another account
              </summary>
              <div className="pt-3">
                <BankForm banks={banks} lookup={lookup} save={save} again />
              </div>
            </details>
          )}
        </>
      ) : locked ? (
        <p className="text-muted">{locked}</p>
      ) : (
        <>
          <p className="mb-4 text-muted">
            Choose your bank and type the account number. The name on the account appears, so you
            can see that it is right.
          </p>
          <BankForm banks={banks} lookup={lookup} save={save} />
        </>
      )}
    </section>
  )
}
