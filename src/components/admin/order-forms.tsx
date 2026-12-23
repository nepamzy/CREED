'use client'
import { ActionForm } from '@/components/forms/action-form'
import { Chip, ChoiceGroup } from '@/components/ui/choice'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Input } from '@/components/ui/fields'
import {
  finishOrderAction,
  stopOrderAction,
} from '@/server/modules/orders-and-state-machine/staff-actions'
import { opsReleaseAssignmentAction } from '@/server/modules/riders/admin-actions'
import { opsExceptionAction, refundReconcileAction } from '@/server/modules/support/actions'

export const StopOrder = ({ orderId, paid }: { orderId: string; paid: boolean }) => (
  <ConfirmAction
    action={stopOrderAction}
    fields={{ orderId }}
    label="Stop this order"
    title="Stop this order?"
    description={
      paid
        ? 'The customer gets all of their money back, and the items go back on the shelf.'
        : 'Nothing was paid. The items go back on the shelf.'
    }
    confirmLabel="Stop it"
    danger
    size="md"
    reasonLabel="Why? The customer and the shop read this."
  />
)

export const FinishOrder = ({ orderId }: { orderId: string }) => (
  <ConfirmAction
    action={finishOrderAction}
    fields={{ orderId }}
    label="It has arrived, finish it"
    title="Finish it without a signature?"
    description="Do this only when the customer told you that everything is there. The shop and the rider get their money."
    confirmLabel="Finish it"
    size="md"
    reasonLabel="How do you know?"
  />
)

export const AnotherRider = ({ assignmentId }: { assignmentId: string }) => (
  <ConfirmAction
    action={opsReleaseAssignmentAction}
    fields={{ assignmentId }}
    label="Take it from this rider"
    title="Take the delivery from this rider?"
    description="They have not collected it yet. It goes back on the list, and other riders are told."
    confirmLabel="Take it back"
    size="md"
    reasonLabel="Why?"
  />
)

/** The rider has the parcel and cannot finish. The order waits for a decision. */
export function RoadProblem({ orderId }: { orderId: string }) {
  return (
    <ActionForm action={opsExceptionAction} submitLabel="End this trip" announce>
      <input type="hidden" name="orderId" value={orderId} />
      <p>
        Use this when the rider has the parcel but cannot finish: an accident, or nobody opens and
        nobody answers. The trip ends and a report opens, where you decide about the money. The
        order does not count as delivered.
      </p>
      <Input label="What happened?" name="reason" required minLength={10} maxLength={500} />
    </ActionForm>
  )
}

/** Paystack gave no answer: a person looked and says what is true. */
export function RefundAnswer({ refundId }: { refundId: string }) {
  return (
    <ActionForm action={refundReconcileAction} submitLabel="Save" announce>
      <input type="hidden" name="refundId" value={refundId} />
      <ChoiceGroup legend="Open Refunds in your Paystack account. What do you see?">
        <span className="flex flex-wrap gap-2">
          <Chip type="radio" name="resolution" value="succeeded" defaultChecked>
            The refund is there
          </Chip>
          <Chip type="radio" name="resolution" value="failed">
            There is no such refund
          </Chip>
        </span>
      </ChoiceGroup>
      <Input label="Its number in Paystack, if it is there" name="ref" maxLength={100} />
      <Input
        label="Note"
        name="note"
        required
        minLength={5}
        maxLength={300}
        placeholder="Looked in Paystack today"
      />
    </ActionForm>
  )
}
