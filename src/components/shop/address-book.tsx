'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { Icon } from '@/components/ui/icons'
import { Sheet } from '@/components/ui/sheet'
import { EmptyState } from '@/components/ui/states'
import { deleteAddressAction } from '@/server/modules/customer/actions'
import type { Address } from '@/server/modules/customer/addresses'
import type { Area } from '@/server/modules/shop/types'
import { AddressForm } from './address-form'

/** The places a customer has things delivered to. Up to ten. */
export function AddressBook({
  addresses,
  areas,
  areaId,
  mapKey,
}: {
  addresses: Address[]
  areas: Area[]
  areaId: string | null
  mapKey: string | null
}) {
  const [editing, setEditing] = useState<Address | 'new' | null>(null)
  const add = (
    <Button type="button" onClick={() => setEditing('new')}>
      <Icon name="plus" size={20} /> Add an address
    </Button>
  )
  return (
    <>
      {addresses.length === 0 ? (
        <EmptyState title="No address yet" icon="pin" action={add}>
          Save your house, office or shop once. At checkout you only tap it.
        </EmptyState>
      ) : (
        <>
          <ul className="mb-5 grid gap-3 md:grid-cols-2">
            {addresses.map((a) => (
              <li key={a.id} className="rounded-[1.35rem] border border-line p-5">
                <div className="flex items-start gap-3">
                  <Icon name="pin" size={24} className="mt-0.5 shrink-0 text-brand-700" />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-sans text-lg font-bold tracking-normal">{a.label}</h2>
                    <p>
                      {a.street}, {a.area}
                    </p>
                    {(a.spot ?? a.landmark) && (
                      <p className="text-muted">{a.spot ?? a.landmark}</p>
                    )}
                    {a.receiver_name && <p className="text-muted">For {a.receiver_name}</p>}
                    {a.lat !== null && (
                      <p className="mt-1 flex items-center gap-1 text-sm font-semibold text-leaf-600">
                        <Icon name="check" size={16} /> Pinned on the map
                      </p>
                    )}
                    {!a.area_active && (
                      <p className="mt-1 text-sm font-semibold text-danger-700">
                        We do not deliver to {a.area} right now.
                      </p>
                    )}
                  </div>
                  {a.is_default && (
                    <span className="shrink-0 rounded-full bg-cuke-200 px-3 py-1 text-sm font-semibold">
                      Used first
                    </span>
                  )}
                </div>
                <div className="mt-3 flex gap-2 pl-9">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setEditing(a)}
                    aria-label={`Change ${a.label}`}
                  >
                    Change
                  </Button>
                  <ConfirmAction
                    action={deleteAddressAction}
                    fields={{ id: a.id }}
                    label="Remove"
                    title={`Remove ${a.label}?`}
                    description="Orders you already placed keep their address."
                    confirmLabel="Remove"
                    variant="ghost"
                    danger
                  />
                </div>
              </li>
            ))}
          </ul>
          {addresses.length < 10 ? (
            add
          ) : (
            <p className="text-muted">You have ten addresses. Remove one to add another.</p>
          )}
        </>
      )}
      <Sheet
        open={editing !== null}
        title={editing === 'new' ? 'New address' : 'Change this address'}
        onClose={() => setEditing(null)}
      >
        {editing !== null && (
          <AddressForm
            key={editing === 'new' ? 'new' : editing.id}
            areas={areas}
            areaId={areaId}
            address={editing === 'new' ? undefined : editing}
            mapKey={mapKey}
            onSaved={() => setEditing(null)}
          />
        )}
      </Sheet>
    </>
  )
}
