'use client'
import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { control } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { SwitchKnob } from '@/components/ui/switch'
import {
  addFirst,
  addNames,
  cellOf,
  filled,
  newGroup,
  newOption,
  NO_KINDS,
  NO_PHOTO,
  pairs,
  priceIn,
  setCell,
  setPrice,
  startSizes,
  type KindGroup,
  type KindOption,
  type KindsState,
} from '@/lib/kinds-form'
import { formatNaira } from '@/lib/money'
import { KIND_PHOTO, shrinkPhoto } from '@/lib/shrink-photo'
import { nairaToKobo } from '@/server/modules/shared/money-input'
import { MAX_CHOICES, MAX_KINDS } from '@/server/modules/vendors-and-catalogue/kinds'

/** Two things to choose. An item that only has sizes gets the plain list instead. */
const READY: { label: string; groups: [string, string[]][] }[] = [
  {
    label: 'Flavour and size',
    groups: [
      ['Flavour', []],
      ['Size', []],
    ],
  },
  {
    label: 'Colour and size',
    groups: [
      ['Colour', []],
      ['Size', ['S', 'M', 'L', 'XL', 'XXL']],
    ],
  },
  {
    label: 'Shoe colour and size',
    groups: [
      ['Colour', []],
      ['Size', ['38', '39', '40', '41', '42', '43', '44', '45']],
    ],
  },
  {
    label: 'Colour and storage',
    groups: [
      ['Colour', []],
      ['Storage', ['64 GB', '128 GB', '256 GB']],
    ],
  },
  {
    label: 'Type and measure',
    groups: [
      ['Type', []],
      ['Measure', ['Mudu', 'Half bag', 'Full bag']],
    ],
  },
]
const LIKE: Record<string, string> = {
  flavour: 'Full cream, Light, Sugar free',
  size: '1 litre, 50 cl, 35 cl',
  colour: 'Black, White, Wine',
  storage: '64 GB, 128 GB',
  type: 'Long grain, Ofada',
  measure: 'Mudu, Half bag',
}
const small = 'min-h-11 px-3 py-2'

/** The names of one choice as pills that can be changed on the spot, and a box that takes several names at once. */
function Names({
  group,
  change,
  remove,
}: {
  group: KindGroup
  change: (to: (g: KindGroup) => KindGroup) => void
  remove: () => void
}) {
  const [typed, setTyped] = useState('')
  const what = group.name.trim().toLowerCase() || 'choice'
  const add = (text: string) => {
    if (text.trim()) change((g) => addNames(g, text, MAX_CHOICES))
    setTyped('')
  }
  return (
    <div>
      <div className="flex items-center gap-1">
        <input
          aria-label="What do they choose?"
          value={group.name}
          maxLength={40}
          placeholder="What do they choose? Flavour"
          onChange={(e) => change((g) => ({ ...g, name: e.target.value }))}
          className="min-h-11 min-w-0 flex-1 rounded-lg bg-transparent font-bold placeholder:font-normal placeholder:text-muted"
        />
        <button
          type="button"
          aria-label={`Remove ${group.name || 'this choice'}`}
          onClick={remove}
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-danger-700"
        >
          <Icon name="trash" size={20} />
        </button>
      </div>
      {group.options.length > 0 && (
        <ul className="mb-2.5 flex flex-wrap gap-2">
          {group.options.map((o) => (
            <li
              key={o.key}
              className="inline-flex max-w-full items-center rounded-full bg-brand-50 pl-4 has-[input:focus-visible]:outline-3 has-[input:focus-visible]:outline-brand-600"
            >
              <input
                aria-label={`Name of ${o.name || what}`}
                value={o.name}
                maxLength={40}
                size={Math.max(o.name.length, 2)}
                onChange={(e) =>
                  change((g) => ({
                    ...g,
                    options: g.options.map((x) =>
                      x.key === o.key ? { ...x, name: e.target.value } : x,
                    ),
                  }))
                }
                className="field-sizing-content min-h-11 min-w-6 max-w-full bg-transparent font-semibold text-brand-800 outline-none!"
              />
              <button
                type="button"
                aria-label={`Remove ${o.name || what}`}
                onClick={() =>
                  change((g) => ({ ...g, options: g.options.filter((x) => x.key !== o.key) }))
                }
                className="grid size-11 shrink-0 place-items-center text-brand-700 hover:text-danger-700"
              >
                <Icon name="close" size={16} strokeWidth={2.4} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {group.options.length < MAX_CHOICES && (
        <div className="flex gap-2">
          <input
            aria-label={`Add a ${what}`}
            value={typed}
            maxLength={300}
            autoComplete="off"
            enterKeyHint="done"
            placeholder={LIKE[what] ?? 'Type the names, with commas'}
            onChange={(e) =>
              /[,;\n]$/.test(e.target.value) ? add(e.target.value) : setTyped(e.target.value)
            }
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              add(typed)
            }}
            onBlur={() => add(typed)}
            className={cn(control, small)}
          />
          <Button type="button" variant="secondary" size="sm" onClick={() => add(typed)}>
            Add
          </Button>
        </div>
      )}
    </div>
  )
}

/** The photo of one flavour or colour, as a small square to tap. */
function KindPhotoButton({
  option,
  place,
  change,
}: {
  option: KindOption
  place: number
  change: (photo: KindOption['photo']) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [wrong, setWrong] = useState(false)
  const { photo } = option
  const choose = async (file: File | undefined) => {
    if (input.current) input.current.value = ''
    if (!file) return
    try {
      const data = await shrinkPhoto(file, KIND_PHOTO)
      setWrong(false)
      change({ ...photo, src: data, data, drop: false })
    } catch {
      setWrong(true)
    }
  }
  return (
    <div className="relative shrink-0">
      <input
        ref={input}
        type="file"
        accept="image/*"
        tabIndex={-1}
        className="sr-only"
        aria-label={`Choose a photo of ${option.name}`}
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        aria-label={`${photo.src ? 'Change' : 'Add'} the photo of ${option.name}`}
        className={cn(
          'grid size-16 place-items-center overflow-hidden rounded-2xl',
          photo.src
            ? 'bg-surface'
            : cn(
                'border-2 border-dashed bg-brand-50',
                wrong ? 'border-danger-700 text-danger-700' : 'border-brand-200 text-brand-700',
              ),
        )}
      >
        {photo.src ? (
          // eslint-disable-next-line @next/next/no-img-element -- a picture that is still on the phone
          <img src={photo.src} alt="" className="size-full object-contain" />
        ) : (
          <Icon name="camera" size={26} />
        )}
      </button>
      {photo.src && (
        <button
          type="button"
          aria-label={`Remove the photo of ${option.name}`}
          onClick={() => change({ ...NO_PHOTO, v: photo.v, drop: photo.v !== null })}
          className="absolute -right-2.5 -top-2.5 grid size-8 place-items-center rounded-full bg-white text-ink inset-ring-1 inset-ring-line hover:text-danger-700"
        >
          <Icon name="close" size={14} strokeWidth={2.4} />
        </button>
      )}
      <input type="hidden" name={`kindPhoto${place}`} value={photo.data} />
      <input type="hidden" name={`kindDrop${place}`} value={photo.drop ? '1' : ''} />
    </div>
  )
}

/** Price, how many there are, and on sale or not, for one kind. */
function Row({
  s,
  set,
  a,
  b,
}: {
  s: KindsState
  set: Dispatch<SetStateAction<KindsState>>
  a: KindOption
  b?: KindOption
}) {
  const c = cellOf(s, a, b)
  const name = b ? `${a.name}, ${b.name}` : a.name
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_6rem_4.25rem_3rem] items-center gap-2 py-1.5">
      <span
        className={cn('leading-tight [overflow-wrap:anywhere]', !c.on && 'text-muted line-through')}
      >
        {b ? b.name : <span className="sr-only">{a.name}</span>}
      </span>
      <input
        aria-label={`Price of ${name}, in naira`}
        value={priceIn(s, a, b)}
        inputMode="decimal"
        autoComplete="off"
        placeholder="₦"
        onChange={(e) => set((x) => setPrice(x, a, b, e.target.value))}
        className={cn(control, small, 'nums', !c.on && 'bg-surface! text-muted')}
      />
      <input
        aria-label={`How many of ${name}`}
        value={c.stock}
        inputMode="decimal"
        autoComplete="off"
        placeholder="Any"
        onChange={(e) => set((x) => setCell(x, a, b, { stock: e.target.value }))}
        className={cn(control, small, 'nums', !c.on && 'bg-surface! text-muted')}
      />
      <button
        type="button"
        role="switch"
        aria-checked={c.on}
        aria-label={`${name} is on sale`}
        onClick={() => set((x) => setCell(x, a, b, { on: !c.on }))}
        className="grid h-11 place-items-center rounded-xl"
      >
        <SwitchKnob on={c.on} />
      </button>
    </div>
  )
}

/** How many pieces come in one of this size. It is saved by the size's name. */
function PackBox({ option, saved }: { option: KindOption; saved?: number }) {
  return (
    <label className="block min-w-0">
      <input type="hidden" name={`packName.${option.key}`} value={option.name} />
      <span className="mb-1 block truncate text-sm font-semibold">
        How many in one {option.name || 'of these'}
      </span>
      <input
        name={`pack.${option.key}`}
        defaultValue={saved ?? ''}
        inputMode="numeric"
        autoComplete="off"
        maxLength={5}
        placeholder="Like 12"
        className={cn(control, small, 'nums')}
      />
    </label>
  )
}

/** One size: its name, its price, how many there are, and its own photo when it looks different. */
function SizeCard({
  s,
  set,
  group,
  option: o,
  place,
  first,
  typed,
  change,
  pack,
}: {
  s: KindsState
  set: Dispatch<SetStateAction<KindsState>>
  group: KindGroup
  option: KindOption
  place: number
  first: boolean
  /** the price typed for the item before there were sizes */
  typed: string
  change: (to: (g: KindGroup) => KindGroup) => void
  pack?: number
}) {
  const what = group.name.trim() || 'Name'
  const c = cellOf(s, o)
  const mine = (to: Partial<KindOption>) =>
    change((g) => ({
      ...g,
      options: g.options.map((x) => (x.key === o.key ? { ...x, ...to } : x)),
    }))
  const label = 'mb-1 block text-sm font-semibold'
  // What was typed before “Add other sizes” is a size already. Only its name is asked, so nobody types another size over its price.
  const [opened, setOpened] = useState(false)
  const kobo = nairaToKobo(c.price)
  const kept = first && !o.id && !opened && c.price === typed && kobo !== null && kobo > 0
  return (
    <li className="rounded-[1.35rem] border border-line p-4">
      {kept && (
        <p className="mb-3 rounded-xl bg-cuke-100 px-3 py-2 text-sm">
          <b>Your {formatNaira(kobo)} one is saved as a size.</b> Just say what size it is, then put
          your other sizes below.
        </p>
      )}
      <div className="flex items-end gap-3">
        <KindPhotoButton
          option={o.name ? o : { ...o, name: `this ${what.toLowerCase()}` }}
          place={place}
          change={(photo) => mine({ photo })}
        />
        <label className="min-w-0 flex-1">
          <span className={label}>{what}</span>
          <input
            value={o.name}
            maxLength={40}
            autoComplete="off"
            placeholder={first ? 'Like 1 litre' : 'Like 50 cl'}
            onChange={(e) => mine({ name: e.target.value })}
            className={cn(control, small)}
          />
        </label>
        <button
          type="button"
          aria-label={`Remove ${o.name || 'this one'}`}
          onClick={() =>
            change((g) => ({ ...g, options: g.options.filter((x) => x.key !== o.key) }))
          }
          className="-mr-2 grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-danger-700"
        >
          <Icon name="trash" size={20} />
        </button>
      </div>
      {kept ? (
        <button
          type="button"
          onClick={() => setOpened(true)}
          className="mt-1 min-h-11 text-sm font-semibold text-muted underline"
        >
          Change its price or count
        </button>
      ) : (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_3.5rem] items-end gap-3">
          <label className="min-w-0">
            <span className={label}>Price (₦)</span>
            <input
              value={c.price}
              inputMode="decimal"
              autoComplete="off"
              placeholder="1500"
              onChange={(e) => set((x) => setPrice(x, o, undefined, e.target.value))}
              className={cn(control, small, 'nums', !c.on && 'bg-surface! text-muted')}
            />
          </label>
          <label className="min-w-0">
            <span className={label}>How many</span>
            <input
              value={c.stock}
              inputMode="decimal"
              autoComplete="off"
              placeholder="Never runs out"
              onChange={(e) => set((x) => setCell(x, o, undefined, { stock: e.target.value }))}
              className={cn(control, small, 'nums', !c.on && 'bg-surface! text-muted')}
            />
          </label>
          <div className="grid justify-items-center">
            <span aria-hidden="true" className="mb-1 text-sm font-semibold">
              On sale
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={c.on}
              aria-label={`${o.name || 'This one'} is on sale`}
              onClick={() => set((x) => setCell(x, o, undefined, { on: !c.on }))}
              className="grid h-11 place-items-center rounded-xl"
            >
              <SwitchKnob on={c.on} />
            </button>
          </div>
        </div>
      )}
      <div className="mt-3">
        <PackBox option={o} saved={pack} />
      </div>
    </li>
  )
}

/**
 * One item in several kinds. The shop types its flavours and sizes once; Creed lays out every pair with a price, a count and a switch, and
 * every flavour takes a photo. A price for a whole size fills the column, and an odd one is changed in its own box.
 */
export function KindsEditor({
  s,
  set,
  commissionBps,
  price,
  stock,
  error,
  packs,
}: {
  s: KindsState
  set: Dispatch<SetStateAction<KindsState>>
  commissionBps: number
  /** what is typed for the item itself; it becomes the first size */
  price: string
  stock: string
  error?: string
  /** saved pack counts, by the id of the size */
  packs?: Record<string, number>
}) {
  const [first, second] = s.groups
  const change = (key: number, to: (g: KindGroup) => KindGroup) =>
    set((x) => ({ ...x, groups: x.groups.map((g) => (g.key === key ? to(g) : g)) }))
  const many = pairs(s)
  const prices = many
    .filter(([a, b]) => cellOf(s, a, b).on)
    .map(([a, b]) => nairaToKobo(priceIn(s, a, b)))
    .filter((k): k is number => k !== null && k > 0)
  const [low, high] = [Math.min(...prices), Math.max(...prices)]
  const ready = Boolean(second && first?.options.length && second.options.length)
  const kept = filled(s)[0]?.options ?? []
  const seen = prices.length > 0 && (
    <b className="text-ink">
      Customers see {high > low ? `“from ${formatNaira(low)}”` : formatNaira(low)}.{' '}
    </b>
  )
  return (
    <section aria-labelledby="kinds-h" data-field="kinds">
      <div className="flex items-start justify-between gap-3">
        <h2 id="kinds-h" className="text-lg font-bold">
          {!first ? 'Other sizes' : second ? 'Kinds and prices' : 'Sizes and prices'}
        </h2>
        {first && (
          <button
            type="button"
            onClick={() => set(NO_KINDS)}
            className="min-h-11 shrink-0 font-semibold text-muted underline"
          >
            Only one kind
          </button>
        )}
      </div>
      {!first ? (
        <>
          <p className="mt-0.5 text-sm text-muted">
            Do you sell it in more than one size? Each size gets its own price and count.
          </p>
          <Button
            type="button"
            variant="secondary"
            className="mt-3 w-full sm:w-auto"
            onClick={() => set(startSizes(price, stock))}
          >
            <Icon name="plus" size={20} /> Add other sizes
          </Button>
          <p className="mb-2 mt-5 text-sm text-muted">Or does it come in kinds and sizes?</p>
          <div className="flex flex-wrap gap-2">
            {READY.map((r) => (
              <Button
                key={r.label}
                type="button"
                variant="secondary"
                size="sm"
                onClick={() =>
                  set({ ...NO_KINDS, groups: r.groups.map(([name, o]) => newGroup(name, o)) })
                }
              >
                {r.label}
              </Button>
            ))}
          </div>
        </>
      ) : !second ? (
        <>
          <ul className="mt-2 space-y-3">
            {first.options.map((o, i) => (
              <SizeCard
                key={o.key}
                s={s}
                set={set}
                group={first}
                option={o}
                place={kept.includes(o) ? kept.indexOf(o) : MAX_CHOICES + i}
                first={i === 0}
                typed={price}
                pack={o.id ? packs?.[o.id] : undefined}
                change={(to) => change(first.key, to)}
              />
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            {first.options.length < MAX_CHOICES && (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  change(first.key, (g) => ({ ...g, options: [...g.options, newOption('')] }))
                }
              >
                <Icon name="plus" size={20} /> Add another {first.name.toLowerCase() || 'one'}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => set((x) => addFirst(x, first.name === 'Size' ? 'Flavour' : 'Type'))}
            >
              It also comes in flavours or colours
            </Button>
          </div>
          <p className="mt-3 text-sm text-muted">
            {seen}
            Leave “How many” empty if you never run out. Creed keeps {commissionBps / 100}% of each
            sale.
          </p>
        </>
      ) : (
        <div className="mt-2 space-y-4">
          <p className="text-sm text-muted">
            Type the names once. Every kind gets its own price and its own count below.
          </p>
          <div className="space-y-3 rounded-[1.35rem] border border-line p-4 pt-2">
            {s.groups.map((g) => (
              <Names
                key={g.key}
                group={g}
                change={(to) => change(g.key, to)}
                remove={() =>
                  set((x) => ({ ...x, groups: x.groups.filter((y) => y.key !== g.key) }))
                }
              />
            ))}
          </div>

          {ready && many.length > MAX_KINDS && (
            <p role="alert" className="font-semibold text-danger-700">
              That makes {many.length} kinds. One item can have {MAX_KINDS}; split it in two.
            </p>
          )}
          {ready && second && many.length <= MAX_KINDS && (
            <>
              {(first.options.length > 1 || second.options.length > 1) && (
                <div className="rounded-[1.35rem] bg-cuke-100 p-4">
                  <p className="font-bold">Price for each {second.name.toLowerCase() || 'one'}</p>
                  <p className="text-sm">It goes into every box below. Then change the odd ones.</p>
                  <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-3">
                    {second.options.map((b) => (
                      <label key={b.key} className="min-w-0">
                        <span className="mb-1 block truncate text-sm font-semibold">{b.name}</span>
                        <input
                          value={s.column[b.key] ?? ''}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="₦"
                          aria-label={`Price of every ${b.name}, in naira`}
                          onChange={(e) =>
                            set((x) => ({
                              ...x,
                              column: { ...x.column, [b.key]: e.target.value },
                            }))
                          }
                          className={cn(control, small, 'nums')}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-[1.35rem] border border-line p-4 sm:grid-cols-3">
                {second.options.map((b) => (
                  <PackBox key={b.key} option={b} saved={b.id ? packs?.[b.id] : undefined} />
                ))}
              </div>
              <ul className="overflow-hidden rounded-[1.35rem] border border-line">
                {first.options.map((a, place) => (
                  <li key={a.key} className="border-line p-4 not-first:border-t">
                    <div className="flex items-center gap-3.5">
                      <KindPhotoButton
                        option={a}
                        place={place}
                        change={(photo) =>
                          change(first.key, (g) => ({
                            ...g,
                            options: g.options.map((x) => (x.key === a.key ? { ...x, photo } : x)),
                          }))
                        }
                      />
                      <h3 className="min-w-0 font-sans text-base font-bold tracking-normal [overflow-wrap:anywhere]">
                        {a.name}
                      </h3>
                    </div>
                    <div className="mt-2">
                      <div
                        aria-hidden="true"
                        className="grid grid-cols-[minmax(0,1fr)_6rem_4.25rem_3rem] gap-2 text-[0.8rem] text-muted"
                      >
                        <span />
                        <span>Price ₦</span>
                        <span>How many</span>
                        <span className="text-center">On sale</span>
                      </div>
                      {second.options.map((b) => (
                        <Row key={b.key} s={s} set={set} a={a} b={b} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted">
                {seen}
                Leave “How many” empty if you never run out. Creed keeps {commissionBps / 100}% of
                each sale.
              </p>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-danger-700">
          {error}
        </p>
      )}
    </section>
  )
}
