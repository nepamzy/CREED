'use client'
import { useOptimistic, useTransition } from 'react'
import { SwitchKnob } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { setAvailableAction } from '@/server/modules/vendors-and-catalogue/item-actions'

/** Takes an item off sale, or puts it back, straight from the list. */
export function ItemSwitch({ id, name, on }: { id: string; name: string; on: boolean }) {
  const toast = useToast()
  const [shown, show] = useOptimistic(on)
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      aria-label={`${name} is on sale`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          show(!shown)
          const r = await setAvailableAction(id, !shown)
          if (r.error) toast(r.error, 'error')
        })
      }
      className="grid h-11 shrink-0 place-items-center rounded-full px-1"
    >
      <SwitchKnob on={shown} />
    </button>
  )
}
