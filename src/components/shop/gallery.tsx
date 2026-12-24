'use client'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/components/ui/cn'
import { useChoice } from './choice'
import { ProductImage } from './photo'

export type Shot = { slot: number; photo: number; name?: string }

/** An item's photos. Swipe on a phone; on a computer the small ones below open the big one. */
export function Gallery({ id, name, shots }: { id: string; name: string; shots: Shot[] }) {
  const row = useRef<HTMLUListElement>(null)
  const [at, setAt] = useState(0)
  const show = (i: number) => {
    const el = row.current
    el?.scrollTo({ left: el.clientWidth * i, behavior: 'smooth' })
  }
  const many = shots.length > 1
  // the photo of the flavour or colour that is chosen comes forward
  const { groups, chosen } = useChoice()
  const slot = groups[0]?.options.find((o) => o.id === chosen[0])?.photo?.slot
  useEffect(() => {
    const el = row.current
    const i = shots.findIndex((s) => s.slot === slot)
    if (el && slot !== undefined && i >= 0)
      el.scrollTo({ left: el.clientWidth * i, behavior: 'smooth' })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new choice moves the photos, not the visitor's own swipe
  }, [slot])
  return (
    <div>
      <div className="relative overflow-hidden bg-brand-50 md:rounded-[1.75rem]">
        <ul
          ref={row}
          onScroll={(e) =>
            setAt(Math.round(e.currentTarget.scrollLeft / Math.max(e.currentTarget.clientWidth, 1)))
          }
          tabIndex={many ? 0 : undefined}
          aria-label={many ? `Photos of ${name}` : undefined}
          className="slide-row auto-cols-[100%] [scroll-snap-type:x_mandatory]"
        >
          {(shots.length ? shots : [{ slot: 0, photo: null, name: undefined }]).map((s, i) => (
            <li key={s.slot} className="aspect-square">
              <ProductImage
                id={id}
                photo={s.photo}
                slot={s.slot}
                alt={
                  many
                    ? `${name}, ${s.name ? `${s.name}, ` : ''}photo ${i + 1} of ${shots.length}`
                    : name
                }
                sizes="(min-width: 1152px) 560px, (min-width: 768px) 48vw, 100vw"
                eager={i === 0}
              />
            </li>
          ))}
        </ul>
        {many && (
          <span
            aria-hidden="true"
            className="nums absolute bottom-3 left-3 rounded-full bg-ink/80 px-3 py-1 text-sm font-bold text-white md:hidden"
          >
            {at + 1} / {shots.length}
          </span>
        )}
      </div>
      {many && (
        <div className="mt-3 hidden flex-wrap gap-2.5 md:flex">
          {shots.map((s, i) => (
            <button
              key={s.slot}
              type="button"
              onClick={() => show(i)}
              aria-label={`Show photo ${i + 1}`}
              aria-pressed={i === at}
              className={cn(
                'size-20 overflow-hidden rounded-2xl',
                i === at
                  ? 'outline-3 outline-offset-2 outline-ink'
                  : 'opacity-75 hover:opacity-100',
              )}
            >
              <ProductImage id={id} photo={s.photo} slot={s.slot} sizes="80px" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
