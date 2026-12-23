'use client'
import { useState } from 'react'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { Quantity } from '@/components/shop/quantity'
import { ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Checkbox, Input, Select, Textarea } from '@/components/ui/fields'
import { setProductVisibilityAction } from '@/server/modules/admin/actions'
import {
  eraseAccountAction,
  moderateReportAction,
  resolveDataRequestAction,
  sendMessageAgainAction,
  sendTestEmailAction,
  setContactStatusAction,
  unhideReviewAction,
} from '@/server/modules/engagement/actions'
import { resolveFlagAction } from '@/server/modules/payments/admin-actions'
import { resolveRiderIssueAction } from '@/server/modules/riders/admin-actions'
import {
  caseCloseAction,
  caseDecideAction,
  caseStartReviewAction,
  returnDecideAction,
} from '@/server/modules/support/actions'
import type { ItemBalance } from '@/server/modules/support/queries'

export const StartReview = ({ caseId }: { caseId: string }) => (
  <ActionButton
    action={caseStartReviewAction}
    fields={{ caseId }}
    label="I am looking at it"
    variant="secondary"
  />
)

/** The answer to a report when no money goes back. */
export function CaseDecision({ caseId, items }: { caseId: string; items: ItemBalance[] }) {
  const [what, setWhat] = useState('replacement')
  const [take, setTake] = useState<Record<string, number>>({})
  const back = items.filter((i) => i.return_left > 0)
  const choices: [string, string, string][] = [
    ['replacement', 'The shop replaces it', 'The shop is told to send the right thing.'],
    ...(back.length > 0
      ? ([
          [
            'return',
            'It goes back to the shop',
            'The customer brings it back, then you decide about the money.',
          ],
        ] as [string, string, string][])
      : []),
    ['no_action', 'It is solved already', 'You talked to both and nothing more is needed.'],
    ['reject', 'The report is not right', 'The customer reads why.'],
  ]
  return (
    <ActionForm action={caseDecideAction} submitLabel="Send this answer" announce>
      <input type="hidden" name="caseId" value={caseId} />
      <ChoiceGroup legend="What happens now?">
        <div className="grid grid-cols-1 gap-2">
          {choices.map(([k, title, text]) => (
            <ChoiceCard
              key={k}
              name="decision"
              value={k}
              title={title}
              checked={what === k}
              onChange={() => setWhat(k)}
            >
              {text}
            </ChoiceCard>
          ))}
        </div>
      </ChoiceGroup>
      {what === 'return' && (
        <ul className="divide-y divide-line rounded-[1.1rem] border border-line px-4">
          {back.map((i) => (
            <li key={i.id} className="flex items-center justify-between gap-3 py-3">
              <span className="font-semibold">{i.name}</span>
              {(take[i.id] ?? 0) > 0 && (
                <>
                  <input type="hidden" name={`item_${i.id}`} value="on" />
                  <input type="hidden" name={`qty_${i.id}`} value={take[i.id]} />
                </>
              )}
              <Quantity
                value={take[i.id] ?? 0}
                min={0}
                max={i.return_left}
                label={i.name}
                onChange={(n) => setTake((t) => ({ ...t, [i.id]: n }))}
              />
            </li>
          ))}
        </ul>
      )}
      <Textarea
        label="Your answer"
        hint="The customer reads this."
        name="reason"
        required
        minLength={10}
        maxLength={1000}
      />
    </ActionForm>
  )
}

export function CloseCase({ caseId }: { caseId: string }) {
  return (
    <ActionForm action={caseCloseAction} submitLabel="Close this report" announce>
      <input type="hidden" name="caseId" value={caseId} />
      <Input label="Last note, if you like" name="note" maxLength={300} />
    </ActionForm>
  )
}

export const ReturnDecision = ({ returnId }: { returnId: string }) => (
  <div className="flex flex-wrap gap-2">
    <ConfirmAction
      action={returnDecideAction}
      fields={{ returnId, decision: 'approve' }}
      label="Yes, it can go back"
      title="Let the customer bring it back?"
      description="They take it to the shop. When the shop has it, you can send the money back."
      confirmLabel="Yes"
      size="md"
      reasonLabel="A word to the customer"
    />
    <ConfirmAction
      action={returnDecideAction}
      fields={{ returnId, decision: 'reject' }}
      label="No"
      title="Say no to this return?"
      description="The customer keeps the item."
      confirmLabel="Say no"
      danger
      variant="secondary"
      size="md"
      reasonLabel="Why? The customer reads this."
    />
  </div>
)

export const ReviewDecision = ({ reportId }: { reportId: string }) => (
  <div className="flex flex-wrap gap-2">
    <ConfirmAction
      action={moderateReportAction}
      fields={{ reportId, decision: 'dismiss' }}
      label="Leave the review"
      title="Leave this review?"
      description="A bad review is not a reason to hide it. It stays where it is."
      confirmLabel="Leave it"
      variant="secondary"
      size="md"
      reasonLabel="Why? At least a few words."
    />
    <ConfirmAction
      action={moderateReportAction}
      fields={{ reportId, decision: 'hide' }}
      label="Hide the review"
      title="Hide this review?"
      description="Hide it when it insults someone, shows private details or is not about the order. The stars of the shop are counted again without it."
      confirmLabel="Hide it"
      danger
      variant="secondary"
      size="md"
      reasonLabel="Why? At least a few words."
    />
  </div>
)
export const ShowReview = ({ reviewId }: { reviewId: string }) => (
  <ConfirmAction
    action={unhideReviewAction}
    fields={{ reviewId }}
    label="Show it again"
    title="Show this review again?"
    description="Everybody can read it again."
    confirmLabel="Show it"
    variant="secondary"
    size="md"
    reasonLabel="Why? At least a few words."
  />
)

export const MessageStatus = ({ id, status }: { id: string; status: string }) => (
  <>
    {status === 'new' && (
      <ActionButton
        action={setContactStatusAction}
        fields={{ id, status: 'read' }}
        label="Mark as read"
        variant="ghost"
      />
    )}
    {status !== 'closed' && (
      <ActionButton
        action={setContactStatusAction}
        fields={{ id, status: 'closed' }}
        label="Done, close it"
        variant="secondary"
      />
    )}
  </>
)

export const IssueSolved = ({ issueId }: { issueId: string }) => (
  <ActionButton
    action={resolveRiderIssueAction}
    fields={{ issueId, note: 'Solved with the rider' }}
    label="It is solved"
    variant="fresh"
  />
)

export function FlagSolved({ flagId }: { flagId: string }) {
  return (
    <ActionForm action={resolveFlagAction} submitLabel="It is settled" announce>
      <input type="hidden" name="flagId" value={flagId} />
      <Input label="What did you do?" name="note" required minLength={5} maxLength={300} />
    </ActionForm>
  )
}

export const TryAgain = ({ messageId }: { messageId: string }) => (
  <ActionButton
    action={sendMessageAgainAction}
    fields={{ messageId }}
    label="Try again"
    variant="secondary"
  />
)

export function AnswerDataRequest({ requestId, status }: { requestId: string; status: string }) {
  return (
    <ActionForm action={resolveDataRequestAction} submitLabel="Send this answer" announce>
      <input type="hidden" name="requestId" value={requestId} />
      <Select label="Where is it?" name="status" defaultValue="completed">
        {status === 'open' && <option value="in_progress">I am working on it</option>}
        <option value="completed">Done</option>
        <option value="declined">Not possible</option>
      </Select>
      <Textarea
        label="Your answer"
        hint="The person reads this in their account."
        name="note"
        required
        minLength={10}
        maxLength={500}
      />
    </ActionForm>
  )
}

export function EraseAccount({ userId, requestId }: { userId: string; requestId: string }) {
  return (
    <ActionForm
      action={eraseAccountAction}
      submitLabel="Erase the account"
      variant="danger"
      announce
    >
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="requestId" value={requestId} />
      <p>
        Name, email, phone, addresses, signature and photos are removed for good. Orders and
        payments stay, without the person’s details, because the shop and Creed must keep them.
      </p>
      <Input
        label="Why?"
        name="reason"
        required
        minLength={10}
        maxLength={500}
        defaultValue="The person asked for it"
      />
      <Checkbox label="I understand that this cannot be undone" name="confirm" required />
    </ActionForm>
  )
}

export const TestEmail = () => (
  <ActionButton
    action={sendTestEmailAction}
    label="Send me a test"
    pendingLabel="Sending…"
    variant="secondary"
  />
)

export const ItemVisibility = ({ productId, hidden }: { productId: string; hidden: boolean }) =>
  hidden ? (
    <ConfirmAction
      action={setProductVisibilityAction}
      fields={{ productId, hide: '0' }}
      label="Show again"
      title="Show this item again?"
      description="Everybody can find and buy it again."
      confirmLabel="Show it"
      variant="secondary"
      reasonLabel="Why?"
    />
  ) : (
    <ConfirmAction
      action={setProductVisibilityAction}
      fields={{ productId, hide: '1' }}
      label="Hide"
      title="Hide this item?"
      description="Nobody can find or buy it until you show it again. The shop sees that Creed has hidden it."
      confirmLabel="Hide it"
      danger
      variant="ghost"
      reasonLabel="Why? The shop reads this."
    />
  )
