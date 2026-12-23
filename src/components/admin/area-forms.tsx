'use client'
import { useMemo, useState } from 'react'
import { ActionForm } from '@/components/forms/action-form'
import { AreaSelect } from '@/components/domain/area-select'
import { PinPicker } from '@/components/shop/pin-picker'
import { Badge } from '@/components/ui/badge'
import { Input, Select, Textarea } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { Switch } from '@/components/ui/switch'
import {
  importAreasAction,
  importSpotsAction,
  saveAreaAction,
  saveSpotAction,
} from '@/server/modules/admin/actions'
import type { AdminArea, AdminSpot } from '@/server/modules/admin/queries'
import type { Area } from '@/server/modules/shop/types'

const OTHER = '__other'

/** The line of one thing in a long list. Its form is only made once it is opened, so a list of a hundred stays quick. */
function OpenLine({
  title,
  text,
  off,
  children,
}: {
  title: string
  text: string
  off: boolean
  children: () => React.ReactNode
}) {
  const [seen, setSeen] = useState(false)
  return (
    <details
      className="group border-line not-first:border-t"
      onToggle={(e) => e.currentTarget.open && setSeen(true)}
    >
      <summary className="flex min-h-15 cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-surface sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block font-bold [overflow-wrap:anywhere]">{title}</span>
          <span className="block text-sm text-muted [overflow-wrap:anywhere]">{text}</span>
        </span>
        {off && <Badge tone="neutral">Off</Badge>}
        <Icon
          name="chevron-down"
          size={20}
          className="shrink-0 text-muted transition-transform group-open:rotate-180"
        />
      </summary>
      {seen && <div className="px-4 pb-6 pt-2 sm:px-5">{children()}</div>}
    </details>
  )
}

export function AreaForm({
  area,
  zones,
  around,
  mapKey,
}: {
  area?: AdminArea
  zones: string[]
  /** where the map opens for a new area */
  around: { lat: number; lng: number } | null
  mapKey: string | null
}) {
  const [zone, setZone] = useState(area?.zone ?? '')
  return (
    <ActionForm
      action={saveAreaAction}
      submitLabel={area ? 'Save' : 'Add this area'}
      variant={area ? 'primary' : 'fresh'}
      announce
    >
      {area && <input type="hidden" name="id" value={area.id} />}
      {area && <input type="hidden" name="sort" value={area.sort_order} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Name of the area"
          name="name"
          required
          minLength={2}
          maxLength={60}
          defaultValue={area?.name}
          placeholder="Barnawa"
        />
        <Select
          label="Part of Kaduna"
          name="zone"
          required
          value={zone}
          onChange={(e) => setZone(e.target.value)}
        >
          <option value="" disabled>
            Choose one
          </option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
          <option value={OTHER}>Another part</option>
        </Select>
      </div>
      {zone === OTHER && (
        <Input
          label="Name of that part"
          name="otherZone"
          required
          minLength={2}
          maxLength={40}
          placeholder="Kachia"
        />
      )}
      <PinPicker
        saved={area ? { lat: area.lat, lng: area.lng } : null}
        around={around}
        place="the middle of the area"
        title="Middle of the area"
        hint="Delivery prices for people without a pin of their own are worked out from here."
        mapKey={mapKey}
      />
      <Switch
        name="active"
        label="Customers can choose it"
        hint="When it is off, nobody can order to this area."
        defaultChecked={area ? area.active : true}
      />
    </ActionForm>
  )
}

/** All areas of one part of Kaduna. */
export function AreaRows({
  areas,
  zones,
  mapKey,
}: {
  areas: AdminArea[]
  zones: string[]
  mapKey: string | null
}) {
  const words = (a: AdminArea) =>
    [
      `${a.shops === 0 ? 'No' : a.shops} ${a.shops === 1 ? 'shop' : 'shops'}`,
      a.spots > 0 && `${a.spots} pickup ${a.spots === 1 ? 'spot' : 'spots'}`,
      a.approximate && 'check the pin',
    ]
      .filter(Boolean)
      .join(', ')
  return (
    <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {areas.map((a) => (
        <OpenLine key={a.id} title={a.name} text={words(a)} off={!a.active}>
          {() => (
            <AreaForm area={a} zones={zones} around={{ lat: a.lat, lng: a.lng }} mapKey={mapKey} />
          )}
        </OpenLine>
      ))}
    </div>
  )
}

export function AreaImport({ zones }: { zones: string[] }) {
  return (
    <ActionForm
      action={importAreasAction}
      submitLabel="Add these areas"
      pendingLabel="Adding…"
      announce
    >
      <Textarea
        label="One area on each line"
        hint="Name, part of Kaduna, and the two numbers of the place. In Google Maps, press and hold on the place and the two numbers show at the top."
        name="list"
        required
        rows={7}
        placeholder={'Barnawa, Kaduna South, 10.4806, 7.4308\nNarayi, Chikun, 10.4630, 7.4560'}
        className="nums"
      />
      <Select label="Part of Kaduna for lines that have none" name="zone" defaultValue="">
        <option value="">Every line has its own</option>
        {zones.map((z) => (
          <option key={z} value={z}>
            {z}
          </option>
        ))}
      </Select>
      <p className="text-sm text-muted">
        An area that is on the list already is not added twice; it moves to the new place.
      </p>
    </ActionForm>
  )
}

export function SpotImport({ areas }: { areas: Area[] }) {
  return (
    <ActionForm
      action={importSpotsAction}
      submitLabel="Add these spots"
      pendingLabel="Adding…"
      announce
    >
      <AreaSelect areas={areas} name="area" label="Area they are in" required />
      <Textarea
        label="One spot on each line"
        hint="Its name and the two numbers of the place. In Google Maps, press and hold on the place and the two numbers show at the top. After them you can write how to find it."
        name="list"
        required
        rows={7}
        placeholder={'Main gate, 10.5202, 7.4312\nWomen’s hostel, 10.5211, 7.4330, ask the porter'}
        className="nums"
      />
      <p className="text-sm text-muted">
        A spot whose name is in this area already is not added twice; it moves to the new place.
      </p>
    </ActionForm>
  )
}

export function SpotForm({
  spot,
  areas,
  mapKey,
}: {
  spot?: AdminSpot
  areas: Area[]
  mapKey: string | null
}) {
  const [area, setArea] = useState(spot?.area_id ?? '')
  const around = useMemo(() => {
    const a = areas.find((x) => x.id === area)
    return a ? { lat: a.lat, lng: a.lng } : null
  }, [areas, area])
  return (
    <ActionForm
      action={saveSpotAction}
      submitLabel={spot ? 'Save' : 'Add this spot'}
      variant={spot ? 'primary' : 'fresh'}
      announce
    >
      {spot && <input type="hidden" name="id" value={spot.id} />}
      {spot && <input type="hidden" name="sort" value={spot.sort_order} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label="Name of the place"
          name="label"
          required
          minLength={3}
          maxLength={80}
          defaultValue={spot?.label}
          placeholder="Main gate"
        />
        <AreaSelect
          areas={areas}
          name="area"
          required
          value={area}
          onChange={(e) => setArea(e.target.value)}
        />
      </div>
      <Input
        label="How to find it"
        hint="Customers and riders read this."
        name="instructions"
        maxLength={200}
        defaultValue={spot?.instructions ?? ''}
        placeholder="Beside the security post"
      />
      <PinPicker
        key={spot ? spot.id : area}
        saved={spot?.lat && spot.lng ? { lat: spot.lat, lng: spot.lng } : null}
        around={around}
        place="the place"
        title="Where it is"
        hint="Riders are guided to this pin."
        mapKey={mapKey}
      />
      <Input
        label="A rider has arrived within (metres)"
        name="radius"
        type="number"
        min={10}
        max={500}
        defaultValue={spot?.radius_m ?? 60}
        className="max-w-40"
      />
      <Switch
        name="active"
        label="Customers can choose it"
        defaultChecked={spot ? spot.active : true}
      />
    </ActionForm>
  )
}

export function SpotRows({
  spots,
  areas,
  mapKey,
}: {
  spots: AdminSpot[]
  areas: Area[]
  mapKey: string | null
}) {
  return (
    <div className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
      {spots.map((s) => (
        <OpenLine
          key={s.id}
          title={s.label}
          text={s.lat === null ? 'It has no pin yet' : (s.instructions ?? 'With a pin on the map')}
          off={!s.active}
        >
          {() => <SpotForm spot={s} areas={areas} mapKey={mapKey} />}
        </OpenLine>
      ))}
    </div>
  )
}
