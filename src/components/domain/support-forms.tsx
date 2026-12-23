'use client'
import { useState } from 'react'
import { CASE_TYPES } from '@/lib/case-words'
import { formatNaira } from '@/lib/money'
import { ActionForm } from '@/components/forms/action-form'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/fields'
import {
  addStatementAction,
  confirmReturnReceivedAction,
  openCaseAction,
  requestReturnAction,
} from '@/server/modules/support/actions'
import type { ItemBalance } from '@/server/modules/support/queries'

/** One idempotency key per form instance; it changes after a request has been created so the next one is a new request. */
function useKey(count: number) {
  const [rand] = useState(() => crypto.randomUUID())
  return `${rand}-${count}`
}

function ItemPicker({
  items,
  field,
}: {
  items: ItemBalance[]
  field: 'refund_left' | 'return_left'
}) {
  const rows = items.filter((i) => i[field] > 0)
  if (rows.length === 0)
    return <p className="text-sm text-muted">Nothing is left to choose on this order.</p>
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">Choose the items</legend>
      {rows.map((i) => (
        <div key={i.id} className="flex flex-wrap items-center gap-3">
          <Checkbox label={`${i.name}, ${formatNaira(i.unit_price_kobo)}`} name={`item_${i.id}`} />
          <label className="flex items-center gap-2 text-sm">
            How many
            <input
              type="number"
              name={`qty_${i.id}`}
              min={1}
              max={i[field]}
              defaultValue={1}
              className="touch-target w-20 rounded-[var(--radius-control)] border border-line-strong bg-card px-2 py-1.5"
              aria-label={`Quantity of ${i.name}`}
            />
            <span className="text-muted">of {i[field]}</span>
          </label>
        </div>
      ))}
    </fieldset>
  )
}

export function CustomerReturnForm({
  orderId,
  items,
  existing,
}: {
  orderId: string
  items: ItemBalance[]
  existing: number
}) {
  const key = useKey(existing)
  return (
    <ActionForm
      action={requestReturnAction}
      submitLabel="Ask to return it"
      pendingLabel="Sending…"
      variant="secondary"
    >
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="key" value={key} />
      <ItemPicker items={items} field="return_left" />
      <Textarea
        label="Why do you want to return it?"
        name="reason"
        required
        minLength={5}
        maxLength={500}
      />
      <p className="text-sm text-muted">
        Keep the item until we say yes. Then take it back to the shop yourself.
      </p>
    </ActionForm>
  )
}

export function OpenCaseForm({ orderId, existing }: { orderId: string; existing: number }) {
  const key = useKey(existing)
  return (
    <ActionForm
      action={openCaseAction}
      submitLabel="Send my report"
      pendingLabel="Sending…"
      size="lg"
    >
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="key" value={key} />
      <Select label="What is the problem?" name="type" required defaultValue="missing_item">
        {CASE_TYPES.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
      <Textarea
        label="In your own words"
        hint="What did you order, and what came?"
        name="description"
        required
        minLength={10}
        maxLength={1000}
      />
    </ActionForm>
  )
}

export function StatementForm({ caseId, staff }: { caseId: string; staff?: boolean }) {
  return (
    <ActionForm action={addStatementAction} submitLabel="Send" pendingLabel="Sending…" announce>
      <input type="hidden" name="caseId" value={caseId} />
      <Textarea label="Write something" name="body" required minLength={3} maxLength={1000} />
      {staff && <Checkbox label="Only a note for staff, nobody else reads it" name="internal" />}
    </ActionForm>
  )
}

export function ReturnReceivedForm({ returnId }: { returnId: string }) {
  return (
    <ActionForm
      action={confirmReturnReceivedAction}
      submitLabel="I have it back"
      pendingLabel="Saving…"
      announce
    >
      <input type="hidden" name="returnId" value={returnId} />
      <Input label="How does it look?" name="condition" required minLength={3} maxLength={300} />
    </ActionForm>
  )
}
