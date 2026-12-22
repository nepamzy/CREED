'use client'
import { useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/fields'
import { OtpCode } from '@/components/ui/otp-code'
import { joinShopWithCodeAction } from '@/server/modules/riders/actions'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/** Type the shop's code (and your name and phone) to become one of that shop's riders. */
export function JoinShopForm({ person }: { person?: { fullName: string; phone: string } }) {
  const { state, pending, form } = useForm<ActionState>(joinShopWithCodeAction, {})
  const [code, setCode] = useState('')
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} className="space-y-5" noValidate>
      <FormNote error={state.field === 'shopCode' || !state.field ? state.error : undefined} />
      <OtpCode
        name="shopCode"
        label="The shop’s code"
        value={code}
        onChange={setCode}
        length={6}
        status={pending ? 'checking' : state.field === 'shopCode' ? 'bad' : 'idle'}
        hint="The shop makes it under My riders. It works once and lasts ten minutes."
      />
      <Input
        label="Your name"
        name="fullName"
        autoComplete="name"
        maxLength={80}
        required
        defaultValue={person?.fullName}
        error={at('fullName')}
      />
      <Input
        label="Phone number"
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        required
        defaultValue={person?.phone}
        error={at('phone')}
      />
      <Button type="submit" variant="secondary" size="lg" disabled={pending || code.length < 6}>
        {pending ? 'Joining…' : 'Join this shop'}
      </Button>
    </form>
  )
}
