'use client'
import { useEffect, useRef, useState } from 'react'
import { useForm } from '@/components/forms/use-form'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import { Sheet } from '@/components/ui/sheet'
import {
  deliverMyselfAction,
  vendorOrderAction,
} from '@/server/modules/orders-and-state-machine/actions'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/** One tap that moves an order on: accept it, or say it is packed. */
export function StepButton({
  orderId,
  step,
  label,
  pendingLabel,
}: {
  orderId: string
  step: 'accept' | 'mark_ready'
  label: string
  pendingLabel: string
}) {
  const { state, pending, form } = useForm<ActionState>(vendorOrderAction, {})
  return (
    <form {...form} className="flex-1">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="action" value={step} />
      <Button type="submit" variant="fresh" size="lg" className="w-full" disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
      {state.error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          {state.error}
        </p>
      )}
    </form>
  )
}

export function DeliverMyself({ orderId }: { orderId: string }) {
  const { state, pending, form } = useForm<ActionState>(deliverMyselfAction, {})
  return (
    <form {...form}>
      <input type="hidden" name="orderId" value={orderId} />
      <Button type="submit" variant="secondary" size="lg" className="w-full" disabled={pending}>
        {pending ? 'Saving…' : 'I am delivering it'}
      </Button>
      {state.error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          {state.error}
        </p>
      )}
    </form>
  )
}

const REASONS = ['It is sold out', 'We are closed today', 'Too many orders right now']

/** Saying no needs a reason, because the customer reads it. The usual ones are one tap. */
export function DeclineOrder({ orderId, paid }: { orderId: string; paid: boolean }) {
  const { state, pending, form } = useForm<ActionState>(vendorOrderAction, {})
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const other = reason !== '' && !REASONS.includes(reason)
  const [typing, setTyping] = useState(false)
  return (
    <>
      <Button type="button" variant="secondary" size="lg" onClick={() => setOpen(true)}>
        Decline
      </Button>
      <Sheet open={open} title="Why can you not do it?" onClose={() => setOpen(false)}>
        <form {...form} className="space-y-4">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="action" value="reject" />
          <input type="hidden" name="reason" value={reason} />
          <FormNote error={state.error} />
          <ChoiceGroup
            legend="The customer reads this"
            hint={paid ? 'Their money goes back to them by itself.' : 'They have not paid yet.'}
          >
            <div className="flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <Chip
                  key={r}
                  type="radio"
                  name="pick"
                  checked={!typing && reason === r}
                  onChange={() => {
                    setTyping(false)
                    setReason(r)
                  }}
                >
                  {r}
                </Chip>
              ))}
              <Chip
                type="radio"
                name="pick"
                checked={typing}
                onChange={() => {
                  setTyping(true)
                  setReason('')
                }}
              >
                Something else
              </Chip>
            </div>
          </ChoiceGroup>
          {typing && (
            <Input
              label="Your reason"
              value={other ? reason : ''}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              autoFocus
            />
          )}
          <Button
            type="submit"
            variant="danger"
            size="lg"
            className="w-full"
            disabled={pending || reason.trim().length < 3}
          >
            {pending ? 'Declining…' : 'Decline this order'}
          </Button>
        </form>
      </Sheet>
    </>
  )
}

/** Two short notes when an order comes in while the page is open. The phone may keep it quiet until the page was touched once. */
export function NewOrderChime({ ids }: { ids: string[] }) {
  const seen = useRef<Set<string> | null>(null)
  const list = ids.join(' ')
  useEffect(() => {
    const now = list ? list.split(' ') : []
    const before = seen.current
    seen.current = new Set([...(before ?? []), ...now])
    if (!before || now.every((id) => before.has(id))) return
    try {
      const ctx = new AudioContext()
      ;[660, 880].forEach((hz, i) => {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        const t = ctx.currentTime + i * 0.22
        o.frequency.value = hz
        g.gain.setValueAtTime(0.0001, t)
        g.gain.exponentialRampToValueAtTime(0.35, t + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3)
        o.connect(g).connect(ctx.destination)
        o.start(t)
        o.stop(t + 0.32)
      })
      setTimeout(() => void ctx.close(), 1200)
    } catch {
      /* no sound here: the notification still comes */
    }
  }, [list])
  return null
}
