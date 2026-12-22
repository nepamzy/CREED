'use client'
import Form from 'next/form'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { Sheet } from '@/components/ui/sheet'
import { CONDITIONS } from '@/lib/shop-text'
import { filterQuery, SORTS, type Filters } from '@/server/modules/shop/filters'

const RANGES: [string, number | undefined, number | undefined][] = [
  ['Under ₦5,000', undefined, 500_000],
  ['₦5,000 to ₦20,000', 500_000, 2_000_000],
  ['₦20,000 to ₦100,000', 2_000_000, 10_000_000],
  ['Over ₦100,000', 10_000_000, undefined],
]
const naira = (kobo?: number) => (kobo ? String(Math.round(kobo / 100)) : '')

function Tick({
  name,
  label,
  hint,
  on,
}: {
  name: string
  label: string
  hint?: string
  on: boolean
}) {
  return (
    <label className="touch-target flex cursor-pointer items-start gap-3 py-2">
      <input
        type="checkbox"
        name={name}
        value="1"
        defaultChecked={on}
        className="mt-0.5 size-5 shrink-0 accent-[var(--color-brand-700)]"
      />
      <span>
        {label}
        {hint && <span className="block text-sm text-muted">{hint}</span>}
      </span>
    </label>
  )
}

/** The filters as an ordinary form that opens /products again with the choices in the address. */
export function FilterForm({ f, onDone }: { f: Filters; onDone?: () => void }) {
  const id = useId()
  const field =
    'h-12 w-full min-w-0 rounded-[var(--radius-control)] border border-line-strong bg-card px-3 text-base'
  return (
    <Form action="/products" className="space-y-6" onSubmit={onDone}>
      {f.q && <input type="hidden" name="q" value={f.q} />}
      {f.category && <input type="hidden" name="category" value={f.category} />}
      {f.sort !== 'recommended' && <input type="hidden" name="sort" value={f.sort} />}
      <fieldset>
        <legend className="mb-1 font-bold">Show</legend>
        <Tick name="deals" label="Deals only" on={f.deals === '1'} />
        <Tick
          name="open"
          label="Shops open now"
          hint="Food is only cooked while the shop is open."
          on={f.open === '1'}
        />
      </fieldset>
      <fieldset>
        <legend className="mb-2 font-bold">Price in naira</legend>
        <div className="flex items-center gap-2">
          <label htmlFor={`${id}-min`} className="sr-only">
            Lowest price
          </label>
          <input
            id={`${id}-min`}
            name="min"
            inputMode="numeric"
            placeholder="From"
            defaultValue={naira(f.min)}
            className={field}
          />
          <span aria-hidden="true">–</span>
          <label htmlFor={`${id}-max`} className="sr-only">
            Highest price
          </label>
          <input
            id={`${id}-max`}
            name="max"
            inputMode="numeric"
            placeholder="To"
            defaultValue={naira(f.max)}
            className={field}
          />
        </div>
        <ul className="mt-3 flex flex-wrap gap-2">
          {RANGES.map(([label, min, max]) => {
            const on = f.min === min && f.max === max
            return (
              <li key={label}>
                <Link
                  href={`/products${filterQuery(f, on ? { min: undefined, max: undefined } : { min, max })}`}
                  onClick={onDone}
                  aria-current={on ? 'true' : undefined}
                  className={cn(
                    'inline-flex min-h-10 items-center rounded-full px-3.5 text-sm font-semibold',
                    on ? 'bg-ink text-white' : 'bg-surface hover:bg-neutral-100',
                  )}
                >
                  {label}
                </Link>
              </li>
            )
          })}
        </ul>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-bold">Condition</legend>
        {[['', 'Any'] as const, ...(Object.entries(CONDITIONS) as [string, string][])].map(
          ([value, label]) => (
            <label key={value} className="touch-target flex cursor-pointer items-center gap-3">
              <input
                type="radio"
                name="condition"
                value={value}
                defaultChecked={(f.condition ?? '') === value}
                className="size-5 accent-[var(--color-brand-700)]"
              />
              {label}
            </label>
          ),
        )}
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" className="flex-1">
          Show items
        </Button>
        <Link
          href={`/products${filterQuery({ q: f.q, category: f.category, sort: f.sort, page: 1 })}`}
          onClick={onDone}
          className="touch-target inline-flex items-center rounded-[var(--radius-control)] px-4 font-bold hover:bg-surface"
        >
          Clear
        </Link>
      </div>
    </Form>
  )
}

/** On phones the filters open over the page. */
export function FilterButton({ f, count }: { f: Filters; count: number }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className="touch-target inline-flex items-center gap-2 rounded-[var(--radius-control)] px-4 font-bold inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface"
      >
        <Icon name="sliders" size={19} /> Filter
        {count > 0 && (
          <span className="grid size-5.5 place-items-center rounded-full bg-cuke-400 text-xs font-extrabold">
            {count}
            <span className="sr-only"> on</span>
          </span>
        )}
      </button>
      <Sheet open={open} title="Filter items" onClose={() => setOpen(false)}>
        {open && <FilterForm f={f} onDone={() => setOpen(false)} />}
      </Sheet>
    </>
  )
}

export function SortSelect({ f, base = '/products' }: { f: Filters; base?: string }) {
  const router = useRouter()
  return (
    <label className="relative inline-flex">
      <span className="sr-only">Order of the items</span>
      <select
        value={f.sort}
        onChange={(e) => router.push(`${base}${filterQuery(f, { sort: e.target.value })}`)}
        className="touch-target cursor-pointer appearance-none rounded-[var(--radius-control)] bg-card pl-4 pr-10 font-bold inset-ring-[1.5px] inset-ring-line-strong/60 hover:bg-surface"
      >
        {Object.entries(SORTS).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </select>
      <Icon
        name="chevron-down"
        size={18}
        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
      />
    </label>
  )
}

/** One row of links that slides sideways, the chosen one first. */
export function Chips({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className="slide-row -mx-4 auto-cols-max gap-2 px-4 lg:mx-0 lg:px-0">
      {children}
    </nav>
  )
}
export function Chip({ href, on, children }: { href: string; on?: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={on ? 'true' : undefined}
      className={cn(
        'touch-target inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-[0.95rem] font-semibold',
        on ? 'bg-ink text-white' : 'bg-surface hover:bg-neutral-100',
      )}
    >
      {children}
    </Link>
  )
}
