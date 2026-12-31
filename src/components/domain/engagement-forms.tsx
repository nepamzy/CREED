'use client'
import { REVIEW_PHOTO, shrinkPhoto } from '@/lib/shrink-photo'
import { Icon } from '@/components/ui/icons'
import { buttonLook } from '@/components/ui/button'
import { useState } from 'react'
import { ActionForm } from '@/components/forms/action-form'
import { StarInput } from '@/components/shop/star-input'
import { Checkbox, Select, Textarea } from '@/components/ui/fields'
import {
  createReviewAction,
  markNotificationsReadAction,
  reportReviewAction,
  setNotificationPreferenceAction,
  submitDataRequestAction,
} from '@/server/modules/engagement/actions'

function ReviewPhoto() {
  const [photo, setPhoto] = useState('')
  const [bad, setBad] = useState(false)
  return (
    <div>
      <label className={buttonLook({ variant: 'secondary' })}>
        <Icon name="camera" size={20} /> {photo ? 'Change the photo' : 'Add a photo'}
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            try {
              setPhoto(await shrinkPhoto(file, REVIEW_PHOTO))
              setBad(false)
            } catch {
              setBad(true)
            }
          }}
        />
      </label>
      <input type="hidden" name="photo" value={photo} />
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="The photo you chose" className="mt-2 max-h-40 rounded-xl" />
      )}
      {bad && <p className="mt-1 text-sm">That file is not a picture.</p>}
    </div>
  )
}

export function ReviewForm({ orderId, shop }: { orderId: string; shop: string }) {
  return (
    <ActionForm
      action={createReviewAction}
      submitLabel="Publish my review"
      pendingLabel="Publishing…"
    >
      <input type="hidden" name="orderId" value={orderId} />
      <StarInput />
      <ReviewPhoto />
      <Textarea
        label={`Tell others about ${shop} (you can leave this empty)`}
        name="comment"
        maxLength={500}
        hint="Everybody can read it. Leave out phone numbers and addresses. You cannot change it later."
      />
    </ActionForm>
  )
}

export function MarkReadButton({ id }: { id?: string }) {
  return (
    <ActionForm
      action={markNotificationsReadAction}
      submitLabel={id ? 'Mark as read' : 'Mark all as read'}
      pendingLabel="Saving…"
      variant="secondary"
      size="sm"
    >
      {id && <input type="hidden" name="id" value={id} />}
    </ActionForm>
  )
}

export function PreferenceForm({ email, offers }: { email: boolean; offers: boolean }) {
  return (
    <ActionForm
      action={setNotificationPreferenceAction}
      submitLabel="Save"
      pendingLabel="Saving…"
      variant="secondary"
    >
      <Checkbox
        label="Email me when something happens with my orders"
        name="email_enabled"
        defaultChecked={email}
      />
      <Checkbox
        label="Tell me about deals, price drops and new items in shops I follow"
        name="offers_enabled"
        defaultChecked={offers}
      />
    </ActionForm>
  )
}

export function ReportReviewForm({ reviewId }: { reviewId: string }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm font-semibold text-brand-700 underline">
        Report this review
      </summary>
      <ActionForm
        action={reportReviewAction}
        submitLabel="Send report"
        pendingLabel="Sending…"
        className="mt-2"
      >
        <input type="hidden" name="reviewId" value={reviewId} />
        <Select label="Why?" name="reason" required defaultValue="">
          <option value="" disabled>
            Choose…
          </option>
          <option value="abusive">Abusive or hateful</option>
          <option value="spam">Spam</option>
          <option value="off_topic">Not about this shop</option>
          <option value="personal_info">Shows personal information</option>
          <option value="other">Something else</option>
        </Select>
        <Textarea label="Note (optional)" name="note" maxLength={300} />
      </ActionForm>
    </details>
  )
}

export function DataRequestForm() {
  return (
    <ActionForm action={submitDataRequestAction} submitLabel="Send request" pendingLabel="Sending…">
      <Select label="What do you need?" name="kind" required defaultValue="">
        <option value="" disabled>
          Choose…
        </option>
        <option value="access">A copy of my personal data</option>
        <option value="correction">Correct something about me</option>
        <option value="deletion">Delete my personal data</option>
        <option value="closure">Close my account</option>
        <option value="other">Something else</option>
      </Select>
      <Textarea
        label="Anything we should know? Leave out passwords and codes."
        name="detail"
        maxLength={500}
      />
    </ActionForm>
  )
}
