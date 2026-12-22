'use client'
import { useMemo, useState, useTransition } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { Sheet } from '@/components/ui/sheet'
import { chooseAreaAction } from '@/server/modules/shop/actions'

export type AreaChoice = { id: string; name: string; zone: string; lat: number; lng: number }

/** Rough distance in km, good enough to find the nearest area. */
const km = (a: { lat: number; lng: number }, lat: number, lng: number) =>
  Math.hypot((a.lat - lat) * 111, (a.lng - lng) * 111 * Math.cos((lat * Math.PI) / 180))

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .toLowerCase()

/** The list of areas, with a search and "use my location". Also used by the address form. */
export function AreaList({
  areas,
  current,
  busy,
  onPick,
}: {
  areas: AreaChoice[]
  current: string | null
  busy?: boolean
  onPick: (a: AreaChoice) => void
}) {
  const [q, setQ] = useState('')
  const [note, setNote] = useState('')
  const zones = useMemo(() => {
    const want = plain(q.trim())
    const out = new Map<string, AreaChoice[]>()
    for (const a of areas)
      if (!want || plain(a.name).includes(want) || plain(a.zone).includes(want))
        out.set(a.zone, [...(out.get(a.zone) ?? []), a])
    return [...out]
  }, [areas, q])
  const locate = () => {
    setNote('Finding you…')
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => {
        const near = [...areas].sort(
          (a, b) =>
            km(a, coords.latitude, coords.longitude) - km(b, coords.latitude, coords.longitude),
        )[0]
        if (near && km(near, coords.latitude, coords.longitude) < 12) {
          setNote('')
          onPick(near)
        } else setNote('We do not deliver where you are yet. Choose an area below.')
      },
      () => setNote('We could not find you. Choose your area below.'),
      { timeout: 10_000, maximumAge: 300_000 },
    )
  }
  return (
    <div>
      <div className="sticky top-0 z-10 bg-card pb-3">
        <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-surface px-4 focus-within:outline focus-within:outline-3 focus-within:outline-brand-600">
          <Icon name="search" size={20} className="shrink-0 text-muted" />
          <span className="sr-only">Find your area</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find your area"
            autoComplete="off"
            className="bare-input h-full w-full bg-transparent text-base placeholder:text-muted"
          />
        </label>
        <button
          type="button"
          onClick={locate}
          className="touch-target mt-1 inline-flex items-center gap-2 font-semibold text-brand-700"
        >
          <Icon name="pin" size={20} /> Use my location
        </button>
        {note && (
          <p role="status" className="text-sm text-muted">
            {note}
          </p>
        )}
      </div>
      {zones.map(([zone, list]) => (
        <section key={zone} aria-label={zone} className="mb-5">
          <h3 className="mb-1 text-sm font-semibold text-muted">{zone}</h3>
          <ul className="grid grid-cols-2 gap-x-4">
            {list.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onPick(a)}
                  aria-pressed={a.id === current}
                  className={cn(
                    'touch-target flex w-full items-center justify-between gap-2 border-b border-line py-2 text-left text-[0.97rem]',
                    a.id === current ? 'font-bold text-brand-700' : 'hover:text-brand-700',
                  )}
                >
                  {a.name}
                  {a.id === current && <Icon name="check" size={18} />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {zones.length === 0 && (
        <p className="py-6 text-muted">
          No area called “{q}” yet. Choose the one closest to you; you can write your exact street at
          checkout.
        </p>
      )}
    </div>
  )
}

/** The area this visitor shops from. Choosing one puts the delivery price on every item. */
export function AreaPicker({
  areas,
  current,
  look = 'chip',
  className,
}: {
  areas: AreaChoice[]
  current: AreaChoice | null
  look?: 'chip' | 'link' | 'button'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [busy, start] = useTransition()
  if (areas.length === 0) return null
  const pick = (a: AreaChoice) =>
    start(async () => {
      await chooseAreaAction(a.id)
      setOpen(false)
    })
  const name = current?.name ?? 'Choose area'
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={current ? `Your area: ${name}. Change it` : 'Choose your area'}
        className={cn(
          'touch-target inline-flex min-w-0 items-center font-semibold',
          look === 'chip' && 'gap-1 text-[0.92rem]',
          look === 'link' && 'text-brand-700 underline underline-offset-4',
          look === 'button' &&
            'justify-center rounded-[var(--radius-control)] bg-brand-700 px-5 font-bold text-white hover:bg-brand-800',
          className,
        )}
      >
        {look === 'chip' ? (
          <>
            <Icon name="pin" size={19} className="shrink-0 text-brand-700" />
            <span className="truncate">{name}</span>
            <Icon name="chevron-down" size={18} className="shrink-0" />
          </>
        ) : current ? (
          'Change area'
        ) : (
          'Choose your area'
        )}
      </button>
      <Sheet open={open} title="Where are you in Kaduna?" onClose={() => setOpen(false)}>
        {open && <AreaList areas={areas} current={current?.id ?? null} busy={busy} onPick={pick} />}
      </Sheet>
    </>
  )
}
