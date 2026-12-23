'use client'
import { startTransition, useActionState, useRef, useState } from 'react'
import { AreaSelect } from '@/components/domain/area-select'
import { CategoryPicker, type ShopCategory } from '@/components/domain/category-picker'
import { ActionButton } from '@/components/forms/action-button'
import { ActionForm } from '@/components/forms/action-form'
import { FormNote } from '@/components/forms/form-note'
import { useForm } from '@/components/forms/use-form'
import { PinPicker } from '@/components/shop/pin-picker'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { ConfirmAction } from '@/components/ui/confirm-action'
import { ChoiceCard, ChoiceGroup } from '@/components/ui/choice'
import { control, Input, Select, Textarea } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { Switch } from '@/components/ui/switch'
import { AUTO_READY_CHOICES } from '@/lib/auto-ready'
import { showPhone } from '@/lib/phone'
import { BANNER_PHOTO, shrinkPhoto } from '@/lib/shrink-photo'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import type { Area } from '@/server/modules/shop/types'
import { WEEKDAYS } from '@/server/modules/vendors-and-catalogue/hours'
import {
  addStaffAction,
  removeStaffAction,
  saveAboutAction,
  saveAutoReadyAction,
  saveBannerAction,
  saveDeliveryAction,
  saveHoursAction,
  savePlaceAction,
  saveShopCategoriesAction,
} from '@/server/modules/vendors-and-catalogue/shop-actions'
import type { ShopSettings, TeamMember } from '@/server/modules/vendors-and-catalogue/shop-desk'

const Save = ({ pending, children = 'Save' }: { pending: boolean; children?: string }) => (
  <Button type="submit" disabled={pending}>
    {pending ? 'Saving…' : children}
  </Button>
)

/** The wide picture on top of the shop. Choosing one saves it at once. */
export function BannerForm({ slug, version }: { slug: string; version: number | null }) {
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [state, run, pending] = useActionState(saveBannerAction, {} as ActionState)
  const choose = async (file?: File) => {
    if (input.current) input.current.value = ''
    if (!file) return
    setNote('')
    try {
      const data = await shrinkPhoto(file, BANNER_PHOTO)
      setPreview(data)
      const fd = new FormData()
      fd.set('banner', data)
      startTransition(() => run(fd))
    } catch {
      setNote('That picture could not be read. Try another one.')
    }
  }
  const src = preview ?? (version ? `/api/vendors/${slug}/banner?v=${version}` : null)
  return (
    <div className="space-y-4">
      {src && (
        // eslint-disable-next-line @next/next/no-img-element -- the shop's own picture, shown in full
        <img
          src={src}
          alt="The picture on top of your shop"
          className="h-auto w-full rounded-2xl"
        />
      )}
      <p className="text-muted">
        Your shop front, your products or your logo. A wide picture works best, and customers see
        all of it.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label="Choose a picture for your shop"
        tabIndex={-1}
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      <FormNote error={note || state.error} message={state.message} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => input.current?.click()} disabled={pending}>
          <Icon name="camera" size={20} />
          {pending ? 'Saving…' : src ? 'Choose another picture' : 'Choose a picture'}
        </Button>
        {version && !preview && (
          <ActionButton
            action={saveBannerAction}
            fields={{ remove: '1' }}
            label="Remove it"
            variant="ghost"
          />
        )}
      </div>
    </div>
  )
}

export function AboutForm({ shop }: { shop: ShopSettings }) {
  const { state, pending, form } = useForm<ActionState>(saveAboutAction, {})
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} noValidate className="space-y-5">
      <Textarea
        label="About your shop"
        name="description"
        rows={3}
        maxLength={500}
        required
        defaultValue={shop.description ?? ''}
        error={at('description')}
      />
      <Input
        label="Phone number for customers and riders"
        name="phone"
        type="tel"
        autoComplete="tel"
        required
        defaultValue={showPhone(shop.contact_phone ?? '')}
        error={at('phone')}
      />
      <Input
        label="Minutes you need to get an order ready"
        name="prep"
        inputMode="numeric"
        required
        defaultValue={shop.prep_minutes}
        hint="Customers see it before they order. Choose what you can really keep."
        error={at('prep')}
      />
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Save pending={pending} />
    </form>
  )
}

export function CategoriesForm({
  categories,
  start,
  other,
}: {
  categories: ShopCategory[]
  start: (string | null)[]
  other?: string | null
}) {
  const { state, pending, form } = useForm<ActionState>(saveShopCategoriesAction, {})
  return (
    <form {...form} noValidate className="space-y-5">
      <CategoryPicker categories={categories} start={start} startOther={other} state={state} />
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Save pending={pending} />
    </form>
  )
}

export function PlaceForm({
  shop,
  areas,
  mapKey,
}: {
  shop: ShopSettings
  areas: Area[]
  mapKey: string | null
}) {
  const { state, pending, form } = useForm<ActionState>(savePlaceAction, {})
  const [area, setArea] = useState(shop.area_id ?? '')
  const here = areas.find((a) => a.id === area)
  const at = (f: string) => (state.field === f ? state.error : undefined)
  return (
    <form {...form} noValidate className="space-y-5">
      <AreaSelect
        areas={areas}
        label="Area"
        name="areaId"
        required
        value={area}
        onChange={(e) => setArea(e.target.value)}
        error={at('areaId')}
      />
      <Input
        label="Address where orders are collected"
        name="pickup"
        autoComplete="street-address"
        maxLength={200}
        required
        defaultValue={shop.pickup_location_text ?? ''}
        hint="Street, number and something a rider can see, like a bank or a filling station."
        error={at('pickup')}
      />
      <PinPicker
        key={area}
        saved={
          area === (shop.area_id ?? '') && shop.lat !== null && shop.lng !== null
            ? { lat: shop.lat, lng: shop.lng }
            : null
        }
        around={here ? { lat: here.lat, lng: here.lng } : null}
        place="your shop"
        title="Your shop on the map"
        hint="Delivery prices are counted from here, and riders come straight to your door."
        mapKey={mapKey}
      />
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Save pending={pending} />
    </form>
  )
}

export function DeliveryForm({ shop }: { shop: ShopSettings }) {
  const { state, pending, form } = useForm<ActionState>(saveDeliveryAction, {})
  const [by, setBy] = useState(shop.delivery_by)
  const at = (f: string) => (state.field === f ? state.error : undefined)
  const naira = (k: number | null) => (k === null ? '' : String(k / 100))
  return (
    <form {...form} noValidate className="space-y-5">
      <ChoiceGroup
        legend="Who takes your orders to customers?"
        field="deliveryBy"
        error={at('deliveryBy')}
      >
        <div className="space-y-2.5">
          <ChoiceCard
            name="deliveryBy"
            value="creed"
            title="Creed riders"
            checked={by === 'creed'}
            onChange={() => setBy('creed')}
          >
            A rider collects from your shop. The customer pays for the trip by distance, and we pay
            the rider.
          </ChoiceCard>
          <ChoiceCard
            name="deliveryBy"
            value="shop"
            title="My own riders"
            checked={by === 'shop'}
            onChange={() => setBy('shop')}
          >
            Your people deliver. You set the delivery fee and it is paid to you.
          </ChoiceCard>
        </div>
      </ChoiceGroup>
      {by === 'shop' && (
        <Input
          label="Your delivery fee (₦)"
          name="fee"
          inputMode="decimal"
          autoComplete="off"
          required
          defaultValue={naira(shop.delivery_fee_kobo)}
          hint="Write 0 if you bring it for free."
          error={at('fee')}
        />
      )}
      <Input
        label="Free delivery on orders from (₦, optional)"
        name="freeOver"
        inputMode="decimal"
        autoComplete="off"
        defaultValue={naira(shop.free_delivery_over_kobo)}
        placeholder="20000"
        hint={
          by === 'creed'
            ? 'People add one more thing to reach it. You pay the rider’s trip on those orders.'
            : 'People add one more thing to reach it.'
        }
        error={at('freeOver')}
      />
      <Input
        label="How far do you deliver? (km, optional)"
        name="maxKm"
        inputMode="numeric"
        autoComplete="off"
        defaultValue={shop.max_delivery_km ?? ''}
        hint="Leave it empty to reach everyone we can."
        error={at('maxKm')}
      />
      <FormNote error={state.field ? undefined : state.error} message={state.message} />
      <Save pending={pending} />
    </form>
  )
}

type DayHours = { open: boolean; from: string; to: string; from2: string; to2: string }
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0]
const closed: DayHours = { open: false, from: '08:00', to: '18:00', from2: '', to2: '' }

/** Monday to Sunday, with a break in the middle of the day for who needs one. */
export function HoursForm({
  hours,
}: {
  /** by weekday, Sunday is 0 */
  hours: Record<number, { from: string; to: string }[]>
}) {
  const { state, pending, form } = useForm<ActionState>(saveHoursAction, {})
  const [days, setDays] = useState<DayHours[]>(() =>
    WEEKDAYS.map((_, d) => {
      const [a, b] = hours[d] ?? []
      return a
        ? { open: true, from: a.from, to: a.to, from2: b?.from ?? '', to2: b?.to ?? '' }
        : closed
    }),
  )
  const set = (d: number, next: Partial<DayHours>) =>
    setDays((all) => all.map((x, i) => (i === d ? { ...x, ...next } : x)))
  const fill = (from: string, to: string, off: number[]) =>
    setDays(WEEKDAYS.map((_, d) => ({ ...closed, open: !off.includes(d), from, to })))
  const time = cn(control, 'min-h-12 w-32 flex-none px-3 py-2')
  return (
    <form {...form} noValidate className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => fill('08:00', '20:00', [])}
        >
          Every day, 8 to 8
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => fill('08:00', '18:00', [0])}
        >
          Monday to Saturday, 8 to 6
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => fill('00:00', '23:59', [])}
        >
          Day and night
        </Button>
      </div>
      <ul className="divide-y divide-line">
        {MONDAY_FIRST.map((d) => {
          const x = days[d]!
          const name = WEEKDAYS[d]!
          return (
            <li key={d} className="py-1">
              <Switch
                label={name}
                hint={x.open ? undefined : 'Closed'}
                name={`d${d}_open`}
                checked={x.open}
                onChange={(e) => set(d, { open: e.target.checked })}
              />
              {x.open && (
                <div className="space-y-2 pb-3">
                  <p className="flex flex-wrap items-center gap-2">
                    <input
                      type="time"
                      name={`d${d}_from`}
                      aria-label={`${name}, opens at`}
                      value={x.from}
                      onChange={(e) => set(d, { from: e.target.value })}
                      className={time}
                    />
                    to
                    <input
                      type="time"
                      name={`d${d}_to`}
                      aria-label={`${name}, closes at`}
                      value={x.to}
                      onChange={(e) => set(d, { to: e.target.value })}
                      className={time}
                    />
                  </p>
                  {x.from2 || x.to2 ? (
                    <p className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        name={`d${d}_from2`}
                        aria-label={`${name}, opens again at`}
                        value={x.from2}
                        onChange={(e) => set(d, { from2: e.target.value })}
                        className={time}
                      />
                      to
                      <input
                        type="time"
                        name={`d${d}_to2`}
                        aria-label={`${name}, closes for the day at`}
                        value={x.to2}
                        onChange={(e) => set(d, { to2: e.target.value })}
                        className={time}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => set(d, { from2: '', to2: '' })}
                      >
                        No break
                      </Button>
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={() => set(d, { to: '13:00', from2: '14:30', to2: x.to })}
                      className="touch-target inline-flex items-center text-sm font-semibold text-brand-700 hover:underline"
                    >
                      Add a break
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <p className="text-sm text-muted">
        A closing time that is earlier than the opening time means after midnight.
      </p>
      <FormNote error={state.error} message={state.message} />
      <Save pending={pending}>Save the hours</Save>
    </form>
  )
}

export function AutoReadyForm({ enabled, minutes }: { enabled: boolean; minutes: number | null }) {
  const { state, pending, form } = useForm<ActionState>(saveAutoReadyAction, {})
  const [on, setOn] = useState(enabled)
  return (
    <form {...form} className="space-y-4">
      <Switch
        label="Mark my orders ready by themselves"
        hint="For shops where everything is packed already. You still accept every order."
        name="autoReady"
        checked={on}
        onChange={(e) => setOn(e.target.checked)}
      />
      {on && (
        <Select
          label="Ready after"
          name="autoReadyMinutes"
          defaultValue={String(minutes ?? 60)}
          hint="Counted from the moment the customer paid. A rider is called when the time is up."
        >
          {AUTO_READY_CHOICES.map((c) => (
            <option key={c.minutes} value={c.minutes}>
              {c.label}
            </option>
          ))}
        </Select>
      )}
      <FormNote error={state.error} message={state.message} />
      <Save pending={pending} />
    </form>
  )
}

export function Team({ people }: { people: TeamMember[] }) {
  return (
    <div className="space-y-6">
      <ul className="divide-y divide-line">
        {people.map((p) => (
          <li key={p.user_id} className="flex flex-wrap items-center gap-3 py-3">
            <span className="min-w-0 flex-1 basis-48">
              <span className="flex flex-wrap items-center gap-2 font-bold">
                {p.name ?? 'No name yet'}
                {p.role === 'owner' ? <Badge tone="brand">Owner</Badge> : <Badge>Helper</Badge>}
                {p.me && <span className="text-sm font-normal text-muted">you</span>}
              </span>
              <span className="block text-sm text-muted [overflow-wrap:anywhere]">{p.email}</span>
            </span>
            {p.role !== 'owner' && (
              <ConfirmAction
                action={removeStaffAction}
                fields={{ userId: p.user_id }}
                label="Remove"
                title={`Remove ${p.name ?? p.email}?`}
                description="They can no longer open your shop. You can ask them again later."
                confirmLabel="Remove them"
                danger
                variant="secondary"
              />
            )}
          </li>
        ))}
      </ul>
      <div>
        <p className="font-bold">Ask someone to help you</p>
        <p className="mb-3 text-muted">
          They see orders and items, and can hand parcels over. They cannot see your bank account or
          change your shop. They need a Creed account first, and they have to say yes.
        </p>
        <ActionForm action={addStaffAction} submitLabel="Ask them" pendingLabel="Asking…">
          <Input
            label="Their email address"
            name="email"
            type="email"
            autoComplete="off"
            required
          />
        </ActionForm>
      </div>
    </div>
  )
}
