'use client'
import { ActionButton } from '@/components/forms/action-button'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { goActiveAction, goInactiveAction } from '@/server/modules/riders/actions'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/** Phones ask for the location only when the page wants it, so it is asked once, right after "Start work". Nothing is sent. */
function askOnce() {
  if (!('geolocation' in navigator)) return
  navigator.geolocation.getCurrentPosition(
    () => undefined,
    () => undefined,
    { maximumAge: 60_000, timeout: 10_000 },
  )
}
const startWork = async (): Promise<ActionState> => {
  const r = await goActiveAction()
  if (r.ok) askOnce()
  return r
}
const stopWork = async (): Promise<ActionState> => goInactiveAction()

export const StartWork = () => (
  <ActionButton
    action={startWork}
    label="Start work"
    pendingLabel="Starting…"
    variant="fresh"
    size="lg"
  />
)

/** Stopping hands back what was not collected yet, so that is said first. */
export function StopWork({ waiting }: { waiting: number }) {
  if (waiting === 0)
    return (
      <ActionButton
        action={stopWork}
        label="Stop work"
        pendingLabel="Stopping…"
        variant="secondary"
      />
    )
  return (
    <ConfirmAction
      action={stopWork}
      label="Stop work"
      title="Stop work?"
      description={
        waiting === 1
          ? 'You have not collected one delivery yet. It goes to another rider.'
          : `You have not collected ${waiting} deliveries yet. They go to other riders.`
      }
      confirmLabel="Stop work"
      variant="secondary"
    />
  )
}
