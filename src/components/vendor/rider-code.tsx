'use client'
import { useActionState, useEffect, useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import {
  generateRiderCodeAction,
  type RiderCodeState,
} from '@/server/modules/vendors-and-catalogue/shop-actions'

const left = (iso: string, now: number) =>
  Math.max(0, Math.round((new Date(iso).getTime() - now) / 1000))

/** Makes a code for a new rider and counts down its ten minutes. */
export function RiderCode({ active }: { active: { code: string; expires_at: string }[] }) {
  const [state, action, pending] = useActionState<RiderCodeState>(generateRiderCodeAction, {})
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const codes =
    state.code && state.expiresAt ? [{ code: state.code, expires_at: state.expiresAt }] : active
  const live = codes.find((c) => left(c.expires_at, now) > 0)
  const s = live ? left(live.expires_at, now) : 0
  return (
    <div className="space-y-4">
      {live && (
        <div className="rounded-[1.35rem] bg-cuke-100 px-5 py-5 text-center">
          <p>Your new rider types this code</p>
          <p
            className="display nums my-1 text-5xl font-extrabold tracking-[0.16em]"
            aria-label={`Rider code ${live.code.split('').join(' ')}`}
          >
            {live.code}
          </p>
          <p className="nums font-semibold" suppressHydrationWarning>
            Works once, for {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')} more minutes
          </p>
        </div>
      )}
      <FormNote error={state.error} />
      <form action={action}>
        <Button type="submit" variant={live ? 'secondary' : 'fresh'} disabled={pending}>
          <Icon name="plus" size={20} />
          {pending ? 'Making a code…' : live ? 'Make another code' : 'Make a code for a rider'}
        </Button>
      </form>
    </div>
  )
}
