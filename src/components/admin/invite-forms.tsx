'use client'
import { ActionForm } from '@/components/forms/action-form'
import { WhatsAppLogo } from '@/components/domain/whatsapp-logo'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { CopyButton } from '@/components/ui/copy-button'
import { Input } from '@/components/ui/fields'
import {
  createCreatorInviteAction,
  createVendorInvitesAction,
  revokeVendorInviteAction,
} from '@/server/modules/vendor-invites/actions'

export function InviteForm() {
  return (
    <ActionForm
      action={createVendorInvitesAction}
      submitLabel="Make the links"
      pendingLabel="Making them…"
      variant="fresh"
    >
      <Input
        label="Name of the shop, if you know it"
        hint="Only you see this. It helps you remember who got which link."
        name="label"
        maxLength={80}
        placeholder="Mama Zainab Fabrics"
      />
      <Input
        label="How many links?"
        name="count"
        type="number"
        min={1}
        max={200}
        required
        defaultValue={1}
        className="max-w-32"
      />
    </ActionForm>
  )
}

export function CreatorInviteForm() {
  return (
    <ActionForm action={createCreatorInviteAction} submitLabel="Make a creator link">
      <Input label="Creator’s name" name="label" required maxLength={60} />
    </ActionForm>
  )
}

/** One link that still works: send it, copy it or stop it. */
export function InviteLine({
  id,
  label,
  url,
  creator,
}: {
  id: string
  label: string | null
  url: string
  creator?: boolean
}) {
  const hello = `Hello${label ? ` ${label}` : ''}! You are invited to open your shop on Creed, where Kaduna shops online.`
  const offer = creator
    ? ' As one of our creators you pay no Creed fee on your sales for 3 months and your shop is among the top shops for 1 month, both from the day shopping opens. Please do not talk about Creed until we confirm the launch date.'
    : ''
  const words = `${hello}${offer} This link is only for you: ${url}`
  return (
    <li className="space-y-3 border-line px-4 py-4 not-first:border-t sm:px-5">
      <div>
        <p className="font-bold">{label ?? 'Link without a name'}</p>
        {creator && <p className="text-sm font-semibold">Creator link, with the offer</p>}
        <p className="truncate text-sm text-muted">{url}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`https://wa.me/?text=${encodeURIComponent(words)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-control)] bg-cuke-400 px-4 font-bold hover:bg-cuke-500"
        >
          <WhatsAppLogo size={20} /> Send it
        </a>
        <CopyButton text={url} label="Copy link" />
        <ConfirmAction
          action={revokeVendorInviteAction}
          fields={{ inviteId: id }}
          label="Stop it"
          title="Stop this link?"
          description="Nobody can use it any more. You can always make a new one."
          confirmLabel="Stop it"
          danger
          variant="ghost"
        />
      </div>
    </li>
  )
}

export const UnusedLinks = ({ text }: { text: string }) => (
  <CopyButton text={text} label="Copy all of them" done="All copied" size="md" />
)
