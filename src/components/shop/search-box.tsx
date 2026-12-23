'use client'
import Form from 'next/form'
import { useRouter } from 'next/navigation'
import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { formatNaira } from '@/lib/money'
import type { Suggestions } from '@/server/modules/shop/types'
import { ProductImage } from './photo'

type Row = {
  key: string
  href: string
  label: string
  note?: string
  photo?: number | null
  id?: string
}
const rows = (s: Suggestions): Row[] => [
  ...s.categories.map((c) => ({
    key: `c${c.slug}`,
    href: `/products?category=${c.slug}`,
    label: c.name,
    note: 'Category',
  })),
  ...s.products.map((p) => ({
    key: `p${p.id}`,
    href: `/products/${p.id}`,
    label: p.name,
    note: `${formatNaira(p.price_kobo)}, ${p.shop}`,
    photo: p.photo,
    id: p.id,
  })),
  ...s.shops.map((v) => ({
    key: `s${v.slug}`,
    href: `/vendors/${v.slug}`,
    label: v.name,
    note: 'Shop',
  })),
]

/** Search with suggestions while typing. Without scripts it is still an ordinary search form. */
export function SearchBox({
  value = '',
  placeholder = 'Search rice, shoes, gas cooker',
  className,
}: {
  value?: string
  placeholder?: string
  className?: string
}) {
  const [q, setQ] = useState(value)
  const [found, setFound] = useState<{ for: string; rows: Row[] } | null>(null)
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const box = useRef<HTMLFormElement>(null)
  const id = useId()
  const router = useRouter()
  const words = q.trim()

  useEffect(() => {
    if (words.length < 2) return
    const stop = new AbortController()
    const wait = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(words)}`, { signal: stop.signal })
        if (r.ok) setFound({ for: words, rows: rows((await r.json()) as Suggestions) })
      } catch {
        /* typing went on, or the network is slow: the search button still works */
      }
    }, 180)
    return () => {
      clearTimeout(wait)
      stop.abort()
    }
  }, [words])
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [])

  const list = words.length >= 2 && found ? found.rows : []
  const shown = open && list.length > 0
  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }
  return (
    <Form
      ref={box}
      action="/products"
      role="search"
      className={cn('relative', className)}
      onSubmit={() => {
        setOpen(false)
        // puts the phone's keyboard away, so the results are visible
        box.current?.querySelector('input')?.blur()
      }}
    >
      <div className="flex h-[3.25rem] items-center gap-2.5 rounded-2xl bg-[#f8f0f4] pl-4 pr-1.5 focus-within:outline focus-within:outline-3 focus-within:outline-brand-600">
        <Icon name="search" size={22} strokeWidth={2.1} className="shrink-0 text-muted" />
        <input
          name="q"
          type="search"
          value={q}
          maxLength={80}
          placeholder={placeholder}
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="search"
          role="combobox"
          aria-label="Search Creed"
          aria-expanded={shown}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={shown && at >= 0 ? `${id}-${at}` : undefined}
          onChange={(e) => {
            setQ(e.target.value)
            setOpen(true)
            setAt(-1)
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            if (!shown) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              // from the box (-1) through every row and back to the box
              const step = e.key === 'ArrowDown' ? 1 : -1
              setAt((i) => ((i + 1 + step + list.length + 1) % (list.length + 1)) - 1)
            }
            if (e.key === 'Enter' && at >= 0 && list[at]) {
              e.preventDefault()
              go(list[at].href)
            }
          }}
          className="bare-input h-full w-full min-w-0 bg-transparent text-[1.03rem] placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQ('')
              setAt(-1)
              box.current?.querySelector('input')?.focus()
            }}
            className="touch-target grid shrink-0 place-items-center rounded-full text-muted hover:text-ink"
          >
            <Icon name="close" size={18} />
          </button>
        )}
        <button type="submit" className="sr-only">
          Search
        </button>
      </div>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label="Suggestions"
        hidden={!shown}
        className="absolute inset-x-0 top-[calc(100%+0.4rem)] z-50 max-h-[70dvh] overflow-y-auto rounded-2xl bg-card p-1.5 shadow-[var(--shadow-pop)]"
      >
        {list.map((r, i) => (
          <li
            key={r.key}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === at}
            onPointerEnter={() => setAt(i)}
            onClick={() => go(r.href)}
            className={cn(
              'flex min-h-12 cursor-pointer items-center gap-3 rounded-xl px-2.5 py-1.5',
              i === at && 'bg-surface',
            )}
          >
            <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-xl bg-surface text-muted">
              {r.id ? (
                <ProductImage id={r.id} photo={r.photo} sizes="44px" />
              ) : (
                <Icon name={r.note === 'Shop' ? 'store' : 'grid'} size={20} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold">{r.label}</span>
              {r.note && <span className="block truncate text-sm text-muted">{r.note}</span>}
            </span>
          </li>
        ))}
      </ul>
    </Form>
  )
}
