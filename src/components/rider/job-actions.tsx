'use client'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { Input } from '@/components/ui/fields'
import {
  acceptOfferAction,
  arrivedAction,
  giveBackAction,
  reportIssueAction,
  startRouteAction,
} from '@/server/modules/riders/actions'

export const TakeIt = ({ orderId }: { orderId: string }) => (
  <ActionButton
    action={acceptOfferAction}
    fields={{ orderId }}
    label="Take it"
    pendingLabel="One moment…"
    variant="fresh"
    size="lg"
  />
)
export const StartTrip = ({ assignmentId }: { assignmentId: string }) => (
  <ActionButton
    action={startRouteAction}
    fields={{ assignmentId }}
    label="Start the trip"
    pendingLabel="Starting…"
    variant="fresh"
    size="lg"
  />
)
/** Tells the customer that the rider is at the door and opens the signature. */
export const IAmThere = ({ assignmentId }: { assignmentId: string }) => (
  <ActionButton
    action={arrivedAction}
    fields={{ assignmentId }}
    label="I am there"
    pendingLabel="One moment…"
    variant="fresh"
    size="lg"
  />
)

const BACK: [string, string][] = [
  ['shop_not_ready', 'The shop is not ready'],
  ['too_far', 'It is too far'],
  ['vehicle_problem', 'Problem with my ride'],
  ['other', 'Something else'],
]
const WRONG: [string, string][] = [
  ['vendor_not_ready', 'The shop is not ready'],
  ['recipient_unavailable', 'Nobody receives it'],
  ['blocked_route', 'The road is closed'],
  ['safety_security_restriction', 'It is not safe'],
  ['gps_issue', 'My GPS does not work'],
]
const Reasons = ({ legend, all }: { legend: string; all: [string, string][] }) => (
  <ChoiceGroup legend={legend} field="reason">
    <div className="flex flex-wrap gap-2">
      {all.map(([value, label]) => (
        <Chip key={value} type="radio" name="reason" value={value} required>
          {label}
        </Chip>
      ))}
    </div>
  </ChoiceGroup>
)

/** Before the parcel is collected a delivery can be given back; after that only a problem can be reported. */
export function JobTrouble({
  assignmentId,
  canGiveBack,
}: {
  assignmentId: string
  canGiveBack: boolean
}) {
  return (
    <details className="group">
      <summary className="touch-target inline-flex cursor-pointer items-center font-semibold text-muted hover:text-ink">
        Something is wrong
      </summary>
      <div className="space-y-6 pt-3">
        <ActionForm
          announce
          action={reportIssueAction}
          submitLabel="Tell Creed"
          pendingLabel="Sending…"
          variant="secondary"
        >
          <input type="hidden" name="assignmentId" value={assignmentId} />
          <Reasons legend="What is the problem?" all={WRONG} />
          <Input label="Tell us more (optional)" name="note" maxLength={300} />
        </ActionForm>
        {canGiveBack && (
          <div className="border-t border-line pt-5">
            <ActionForm
              announce
              action={giveBackAction}
              submitLabel="Give the delivery back"
              pendingLabel="One moment…"
              variant="secondary"
            >
              <input type="hidden" name="assignmentId" value={assignmentId} />
              <Reasons legend="Can’t you do it? Another rider takes over." all={BACK} />
            </ActionForm>
          </div>
        )}
      </div>
    </details>
  )
}
