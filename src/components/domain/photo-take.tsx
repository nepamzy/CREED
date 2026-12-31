'use client'
import { startTransition, useState } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { buttonLook } from '@/components/ui/button'
import { Icon } from '@/components/ui/icons'
import { PARCEL_PHOTO, shrinkPhoto } from '@/lib/shrink-photo'
import { saveParcelPhotoAction } from '@/server/modules/orders-and-state-machine/photo-actions'
import type { ActionState } from '@/server/modules/shared/action-helpers'

/** Opens the camera, makes the picture small and sends it at once. */
export function PhotoTake({
  orderId,
  stage,
  label,
}: {
  orderId: string
  stage: string
  label: string
}) {
  const { state, pending, form } = useForm<ActionState>(saveParcelPhotoAction, {})
  const [bad, setBad] = useState(false)
  return (
    <div>
      <label className={buttonLook({ variant: 'secondary' })}>
        <Icon name="camera" size={20} /> {pending ? 'Sending…' : label}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={pending}
          onChange={async (e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (!file) return
            try {
              const fd = new FormData()
              fd.set('orderId', orderId)
              fd.set('stage', stage)
              fd.set('photo', await shrinkPhoto(file, PARCEL_PHOTO))
              setBad(false)
              startTransition(() => form.action(fd))
            } catch {
              setBad(true)
            }
          }}
        />
      </label>
      <FormNote
        error={bad ? 'That file is not a picture. Take a photo.' : state.error}
        message={state.message}
      />
    </div>
  )
}
