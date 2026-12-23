'use client'
import { useOptimistic, useTransition } from 'react'
import { SwitchKnob } from '@/components/ui/switch'
import { useToast } from '@/components/ui/toast'
import { pauseShopAction } from '@/server/modules/vendors-and-catalogue/shop-actions'

/** Takes orders, or stops them for a while. */
export function OpenSwitch({ paused }: { paused: boolean }) {
  const toast = useToast()
  const [shown, show] = useOptimistic(!paused)
  const [pending, start] = useTransition()
  return (
    <button
      type="button"
      role="switch"
      aria-checked={shown}
      disabled={pending}
      onClick={() =>
        start(async () => {
          show(!shown)
          const fd = new FormData()
          fd.set('paused', shown ? '1' : '0')
          const r = await pauseShopAction({}, fd)
          toast(r.error ?? r.message ?? 'Saved', r.error ? 'error' : 'success')
        })
      }
      className="touch-target inline-flex items-center gap-2.5 rounded-full bg-card py-1.5 pl-4 pr-2 font-bold inset-ring-[1.5px] inset-ring-line hover:bg-surface"
    >
      Taking orders
      <SwitchKnob on={shown} />
    </button>
  )
}
