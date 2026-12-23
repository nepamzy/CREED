'use client'
import { useState } from 'react'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { Chip, ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Input } from '@/components/ui/fields'
import { STAFF_ROLES } from '@/lib/staff-words'
import {
  giveCreditAction,
  giveRoleAction,
  setCommissionAction,
  setShopStatusAction,
  setUserSuspendedAction,
  takeRoleAction,
} from '@/server/modules/admin/actions'
import { setRiderPoolAction, setRiderStatusAction } from '@/server/modules/riders/admin-actions'

export function GiveRoleForm({ email }: { email?: string }) {
  return (
    <ActionForm action={giveRoleAction} submitLabel="Give this role" announce>
      {email ? (
        <input type="hidden" name="email" value={email} />
      ) : (
        <Input
          label="Their email address"
          hint="They need a Creed account first; they can sign up like any customer."
          name="email"
          type="email"
          required
          autoComplete="off"
        />
      )}
      <ChoiceGroup legend="What may they do?" field="role">
        <div className="grid grid-cols-1 gap-2">
          {STAFF_ROLES.map((r, i) => (
            <ChoiceCard
              key={r.role}
              name="role"
              value={r.role}
              title={r.name}
              defaultChecked={i === 0}
            >
              {r.can}
            </ChoiceCard>
          ))}
        </div>
      </ChoiceGroup>
    </ActionForm>
  )
}

export const TakeRole = ({
  userId,
  role,
  name,
  who,
}: {
  userId: string
  role: string
  name: string
  who: string
}) => (
  <ConfirmAction
    action={takeRoleAction}
    fields={{ userId, role }}
    label={`Take “${name}” away`}
    title={`Take “${name}” away from ${who}?`}
    description="They lose these pages at once. Their own account stays."
    confirmLabel="Take it away"
    danger
    variant="secondary"
  />
)

export const SuspendUser = ({ userId, suspended }: { userId: string; suspended: boolean }) =>
  suspended ? (
    <ConfirmAction
      action={setUserSuspendedAction}
      fields={{ userId, suspend: '0' }}
      label="Open the account again"
      title="Open this account again?"
      description="They can sign in and order again."
      confirmLabel="Open it"
      reasonLabel="Why?"
    />
  ) : (
    <ConfirmAction
      action={setUserSuspendedAction}
      fields={{ userId, suspend: '1' }}
      label="Close this account"
      title="Close this account?"
      description="They are signed out everywhere and cannot sign in again. Their orders stay. You can open it again later."
      confirmLabel="Close it"
      danger
      variant="secondary"
      reasonLabel="Why? Only staff see this."
    />
  )

export function CreditForm({ userId }: { userId: string }) {
  return (
    <ActionForm action={giveCreditAction} submitLabel="Save" announce>
      <input type="hidden" name="userId" value={userId} />
      <ChoiceGroup legend="What do you want to do?">
        <span className="flex flex-wrap gap-2">
          <Chip type="radio" name="way" value="give" defaultChecked>
            Give credit
          </Chip>
          <Chip type="radio" name="way" value="take">
            Take credit off
          </Chip>
        </span>
      </ChoiceGroup>
      <Input
        label="Amount (₦)"
        hint="At most ₦50,000 at a time."
        name="amount"
        inputMode="decimal"
        required
        placeholder="1000"
      />
      <Input
        label="Why?"
        hint="The customer reads this."
        name="note"
        required
        minLength={5}
        maxLength={200}
        placeholder="Sorry that your order came late"
      />
    </ActionForm>
  )
}

export function CommissionForm({
  vendorId,
  own,
  usual,
}: {
  vendorId: string
  /** in basis points; null when the shop has the usual rate */
  own: number | null
  usual: number
}) {
  const [which, setWhich] = useState(own === null ? 'usual' : 'own')
  return (
    <ActionForm action={setCommissionAction} submitLabel="Save" announce>
      <input type="hidden" name="vendorId" value={vendorId} />
      <ChoiceGroup legend="What does Creed keep from a sale here?">
        <div className="grid grid-cols-1 gap-2">
          <ChoiceCard
            name="which"
            value="usual"
            title={`The usual ${usual / 100}%`}
            checked={which === 'usual'}
            onChange={() => setWhich('usual')}
          >
            It follows the setting for all shops.
          </ChoiceCard>
          <ChoiceCard
            name="which"
            value="own"
            title="A rate of its own"
            checked={which === 'own'}
            onChange={() => setWhich('own')}
          >
            For a big shop you want to win, or a special agreement.
          </ChoiceCard>
        </div>
      </ChoiceGroup>
      {which === 'own' && (
        <Input
          label="Percent"
          name="percent"
          inputMode="decimal"
          required
          defaultValue={own === null ? '' : String(own / 100)}
          placeholder="4"
          className="max-w-32"
        />
      )}
      <Input label="Note, if you like" name="reason" maxLength={300} />
      <p className="text-sm text-muted">It counts for orders that finish from now on.</p>
    </ActionForm>
  )
}

export const ShopStatus = ({ vendorId, stopped }: { vendorId: string; stopped: boolean }) =>
  stopped ? (
    <ConfirmAction
      action={setShopStatusAction}
      fields={{ vendorId, status: 'approved' }}
      label="Open the shop again"
      title="Open this shop again?"
      description="Its items are on sale at once."
      confirmLabel="Open it"
      reasonLabel="Why?"
      size="md"
    />
  ) : (
    <ConfirmAction
      action={setShopStatusAction}
      fields={{ vendorId, status: 'suspended' }}
      label="Close this shop"
      title="Close this shop?"
      description="Nobody sees it or its items, and nobody can order. Orders it has accepted can still be finished."
      confirmLabel="Close it"
      danger
      variant="secondary"
      reasonLabel="Why? The owner reads this."
      size="md"
    />
  )

export const RiderStatus = ({ riderId, stopped }: { riderId: string; stopped: boolean }) =>
  stopped ? (
    <ConfirmAction
      action={setRiderStatusAction}
      fields={{ riderId, status: 'approved' }}
      label="Let them ride again"
      title="Let this rider work again?"
      description="They can go on duty and take deliveries."
      confirmLabel="Yes, let them ride"
      reasonLabel="Why?"
      size="md"
    />
  ) : (
    <ConfirmAction
      action={setRiderStatusAction}
      fields={{ riderId, status: 'suspended' }}
      label="Stop this rider"
      title="Stop this rider?"
      description="They get no more deliveries. Parcels they have not collected go to another rider; what they carry now they can still hand over."
      confirmLabel="Stop them"
      danger
      variant="secondary"
      reasonLabel="Why? The rider reads this."
      size="md"
    />
  )

export const RiderPool = ({ riderId, inPool }: { riderId: string; inPool: boolean }) => (
  <ActionButton
    action={setRiderPoolAction}
    fields={{ riderId, pool: inPool ? '0' : '1' }}
    label={inPool ? 'Only for the shop from now on' : 'Give them Creed deliveries too'}
    variant={inPool ? 'secondary' : 'fresh'}
  />
)
