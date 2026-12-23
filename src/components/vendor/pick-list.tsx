'use client'
import { startTransition, useActionState, useRef, useState, type FormEvent } from 'react'
import { FormNote } from '@/components/forms/form-note'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { control } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { sectionsOf, starterPhotoUrl, type StarterItem } from '@/lib/starter-catalogue'
import type { ActionState } from '@/server/modules/shared/action-helpers'
import { addFromListAction } from '@/server/modules/vendors-and-catalogue/item-actions'

const MOST = 20
const photoData = async (url: string): Promise<string> => {
  const blob = await (await fetch(url)).blob()
  return await new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** Our ready-made items for this kind of shop. Typing a price is all it takes: the name, the words and the photo are filled in. */
export function PickList({ items, onSale }: { items: StarterItem[]; onSale: string[] }) {
  const [prices, setPrices] = useState<Record<string, string>>({})
  // a photo starts loading when its price is typed, so it is usually there when the button is tapped
  const photos = useRef(new Map<string, Promise<string | null>>())
  const photoOf = (item: StarterItem) => {
    if (!item.photo) return Promise.resolve(null)
    const known = photos.current.get(item.slug)
    if (known) return known
    const loading = photoData(starterPhotoUrl(item)).catch(() => {
      photos.current.delete(item.slug)
      return null
    })
    photos.current.set(item.slug, loading)
    return loading
  }
  const [state, run, pending] = useActionState(
    async (prev: ActionState, chosen: { item: StarterItem; price: string }[]) => {
      const fd = new FormData()
      for (const { item, price } of chosen) {
        fd.append('pick', item.slug)
        fd.set(`price:${item.slug}`, price)
        const photo = await photoOf(item)
        if (photo) fd.set(`image:${item.slug}`, photo)
      }
      const r = await addFromListAction(prev, fd)
      if (r.ok) setPrices({})
      return r
    },
    {} as ActionState,
  )
  const have = new Set(onSale)
  const picked = items.filter((i) => prices[i.slug]?.trim())
  const type = (item: StarterItem, v: string) => {
    setPrices((p) => ({ ...p, [item.slug]: v }))
    void photoOf(item)
  }
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    startTransition(() => run(picked.map((item) => ({ item, price: prices[item.slug]! }))))
  }
  return (
    <form onSubmit={send} className="space-y-8 pb-28 md:pb-24">
      {sectionsOf(items).map((section) => (
        <section key={section} aria-label={section}>
          <h2 className="mb-3 text-lg font-bold">{section}</h2>
          <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
            {items
              .filter((i) => i.section === section)
              .map((i) => {
                const there = have.has(i.name.toLowerCase())
                const wrong = state.field === `price:${i.slug}`
                return (
                  <li key={i.slug} className="flex items-center gap-3 border-b border-line py-2.5">
                    <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-brand-50 text-brand-200">
                      {i.photo ? (
                        // eslint-disable-next-line @next/next/no-img-element -- small, fixed pictures of our own
                        <img
                          src={starterPhotoUrl(i)}
                          alt=""
                          loading="lazy"
                          className="size-full object-cover"
                        />
                      ) : (
                        <Icon name="bag" size={28} strokeWidth={1.5} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold leading-snug">{i.name}</span>
                      <span className="block truncate text-sm text-muted">{i.description}</span>
                    </span>
                    {there ? (
                      <span className="inline-flex items-center gap-1 text-sm font-semibold text-leaf-600">
                        <Icon name="check" size={18} /> On sale
                      </span>
                    ) : (
                      <span className="w-28 flex-none">
                        <input
                          name={`price:${i.slug}`}
                          aria-label={`Price of ${i.name} in naira`}
                          aria-invalid={wrong}
                          value={prices[i.slug] ?? ''}
                          onChange={(e) => type(i, e.target.value)}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="₦ price"
                          className={cn(
                            control,
                            'min-h-12 px-3 py-2',
                            prices[i.slug]?.trim() && 'border-2 border-leaf-600 font-bold',
                          )}
                        />
                      </span>
                    )}
                  </li>
                )
              })}
          </ul>
        </section>
      ))}
      <div className="buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-card px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 md:left-64">
        <div className="mx-auto max-w-6xl space-y-2">
          <FormNote
            error={
              picked.length > MOST ? `Add up to ${MOST} at a time, then the rest.` : state.error
            }
            message={picked.length ? undefined : state.message}
          />
          <Button
            type="submit"
            variant="fresh"
            size="lg"
            className="w-full"
            disabled={pending || picked.length === 0 || picked.length > MOST}
          >
            {pending
              ? 'Putting them on sale…'
              : picked.length === 0
                ? 'Type a price next to what you sell'
                : `Put ${picked.length} ${picked.length === 1 ? 'item' : 'items'} on sale`}
          </Button>
        </div>
      </div>
    </form>
  )
}
