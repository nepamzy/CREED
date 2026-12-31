'use client'
import { ReferralField } from '@/components/domain/referral-field'
import Link from '@/components/ui/link'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { SHOP_FIELDS, ShopFields, type ShopCategory } from '@/components/domain/shop-fields'
import { FormNote } from '@/components/forms/form-note'
import { focusField, useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { signUpShopAction, type FormState } from '@/server/modules/identity-and-access/actions'
import type { Area } from '@/server/modules/shop/types'
import { parseShopDetails } from '@/server/modules/vendors-and-catalogue/shop-details'
import { AccountFields, AgeAndTerms, LegalLink } from './account-fields'
import { EmailCode } from './email-code'
import { ReportWarning } from '@/components/shop/report-warning'

/** The shop's door: first the shop, then the person behind it. One form, shown in two halves. */
export function ShopSignUpForm({
  categories,
  areas,
  invite,
  code,
  invitedBy,
  commission,
}: {
  categories: ShopCategory[]
  areas: Area[]
  invite?: string
  code?: string
  invitedBy?: string | null
  /** For example "5%". */
  commission: string
}) {
  const { state, pending, form } = useForm<FormState>(signUpShopAction, {})
  const [half, setHalf] = useState<'shop' | 'you'>('shop')
  const [wrong, setWrong] = useState<{ field?: string; error?: string }>({})
  const head = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)

  // an answer from the server about the shop belongs to the first half: go back there
  const [seen, setSeen] = useState(state)
  if (seen !== state) {
    setSeen(state)
    setWrong(state)
    if (state.field && SHOP_FIELDS.includes(state.field)) setHalf('shop')
  }
  useEffect(() => {
    if (!moved.current) return
    head.current?.focus({ preventScroll: true })
    head.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [half])

  if (state.ok && state.email) return <EmailCode email={state.email} next="/vendor" />

  const go = (to: 'shop' | 'you') => {
    moved.current = true
    setWrong({})
    setHalf(to)
  }
  const goOn = () => {
    const el = form.ref.current
    if (!el) return
    const r = parseShopDetails(new FormData(el), { categories, areas })
    if (r.ok) return go('you')
    setWrong({ field: r.field, error: r.error })
    focusField(el, r.field)
  }
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (half === 'you') return form.onSubmit(e)
    e.preventDefault()
    goOn()
  }
  return (
    <form {...form} onSubmit={onSubmit} noValidate>
      {invite && <input type="hidden" name="invite" value={invite} />}
      <h3
        ref={head}
        tabIndex={-1}
        className="mb-5 scroll-mt-28 text-lg font-bold outline-none sm:text-xl"
      >
        {half === 'shop' ? 'Your shop' : 'You, the owner'}
        <span className="ml-3 font-sans text-base font-normal text-muted">
          {half === 'shop' ? 'Step 1 of 2' : 'Step 2 of 2'}
        </span>
      </h3>
      <div className={half === 'shop' ? 'space-y-6' : 'hidden'}>
        <ShopFields state={wrong} categories={categories} areas={areas} />
        <ReferralField start={code} invitedBy={invitedBy} />
        <Button type="button" size="lg" onClick={goOn} className="w-full">
          Continue
        </Button>
      </div>
      <div className={half === 'you' ? 'space-y-5' : 'hidden'}>
        <FormNote error={state.field ? undefined : state.error} />
        <AccountFields
          state={wrong}
          phoneHint="So Creed and your customers’ riders can reach you about an order."
        />
        <ReportWarning />
        <AgeAndTerms state={wrong}>
          the <LegalLink href="/legal/vendor-agreement">shop agreement</LegalLink>. Creed keeps{' '}
          {commission} of what I sell
        </AgeAndTerms>
        <Button type="submit" size="lg" disabled={pending} className="w-full">
          {pending ? 'Opening your shop…' : 'Open my shop'}
        </Button>
        <button
          type="button"
          onClick={() => go('shop')}
          className="touch-target w-full text-center font-semibold text-brand-700 underline"
        >
          Back to your shop’s details
        </button>
      </div>
      <p className="mt-6 text-muted">
        Already have an account?{' '}
        <Link className="font-semibold text-brand-700 underline" href="/login?next=%2Fapply">
          Sign in and add a shop to it
        </Link>
      </p>
    </form>
  )
}
