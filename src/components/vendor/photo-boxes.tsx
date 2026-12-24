'use client'
import { useEffect, useRef, useState } from 'react'
import { photoUrl } from '@/components/shop/photo'
import { cn } from '@/components/ui/cn'
import { Icon } from '@/components/ui/icons'
import { ITEM_PHOTO, shrinkPhoto } from '@/lib/shrink-photo'

type Box = { src: string | null; data: string; drop: boolean }
const PLACES = [0, 1, 2, 3, 4]

/**
 * Five places for photos: the big one is what customers see first. Several pictures can be chosen at once; they fill the empty places
 * in order. They are shrunk on the phone and sent with the rest of the form.
 */
export function PhotoBoxes({
  itemId,
  photos = {},
  starter,
}: {
  itemId?: string
  /** place to version, for photos that are already saved */
  photos?: Record<string, number>
  /** a ready-made picture to start with */
  starter?: string | null
}) {
  const [boxes, setBoxes] = useState<Box[]>(() =>
    PLACES.map((n) => ({
      src: itemId && photos[n] ? photoUrl(itemId, photos[n], 600, n) : null,
      data: '',
      drop: false,
    })),
  )
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const at = useRef(0)
  const put = (n: number, box: Box) => setBoxes((all) => all.map((b, i) => (i === n ? box : b)))

  useEffect(() => {
    if (!starter) return
    let gone = false
    void fetch(starter)
      .then((r) => r.blob())
      .then((b) => shrinkPhoto(b, ITEM_PHOTO))
      .then((data) => !gone && put(0, { src: data, data, drop: false }))
      .catch(() => undefined)
    return () => {
      gone = true
    }
  }, [starter])

  const choose = async (files: FileList | null) => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/'))
    if (input.current) input.current.value = ''
    if (!list.length) return setNote('Choose a picture (JPG, PNG or WebP).')
    setNote('')
    setBusy(true)
    // the tapped place first, then every empty place after it
    const free = [at.current, ...PLACES.filter((n) => n !== at.current && !boxes[n]!.src)]
    let failed = 0
    for (const [k, file] of list.slice(0, free.length).entries()) {
      try {
        const data = await shrinkPhoto(file, ITEM_PHOTO)
        put(free[k]!, { src: data, data, drop: false })
      } catch {
        failed += 1
      }
    }
    setBusy(false)
    if (failed) setNote('One picture could not be read. Try another one.')
    else if (list.length > free.length) setNote('An item can have five photos.')
  }
  const open = (n: number) => {
    at.current = n
    input.current?.click()
  }
  return (
    <div>
      <p className="font-semibold">Photos</p>
      <p className="mt-0.5 text-sm text-muted">
        Show the real thing in daylight. Wide or tall, every picture is fitted so all of it shows.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        aria-label="Choose photos of the item"
        tabIndex={-1}
        onChange={(e) => void choose(e.target.files)}
      />
      <div className="mt-3 grid max-w-xs grid-cols-4 gap-2">
        {boxes.map((b, n) => (
          <div
            key={n}
            className={cn('relative', n === 0 ? 'col-span-4 aspect-square' : 'aspect-square')}
          >
            <button
              type="button"
              onClick={() => open(n)}
              aria-label={
                b.src
                  ? `Change ${n === 0 ? 'the main photo' : `photo ${n + 1}`}`
                  : `Add ${n === 0 ? 'the main photo' : `photo ${n + 1}`}`
              }
              className={cn(
                'grid size-full place-items-center overflow-hidden rounded-[1.1rem]',
                b.src
                  ? 'bg-surface'
                  : 'border-2 border-dashed border-brand-200 bg-brand-50 text-brand-700 hover:border-brand-700',
              )}
            >
              {b.src ? (
                // eslint-disable-next-line @next/next/no-img-element -- a picture that is still on the phone
                <img src={b.src} alt="" className="size-full object-contain" />
              ) : (
                <span className="grid justify-items-center gap-1.5 font-semibold">
                  <Icon name={n === 0 ? 'camera' : 'plus'} size={n === 0 ? 38 : 24} />
                  {n === 0 && (busy ? 'Working…' : 'Add photos')}
                </span>
              )}
            </button>
            {b.src && (
              <button
                type="button"
                onClick={() => put(n, { src: null, data: '', drop: Boolean(photos[n]) })}
                aria-label={`Remove ${n === 0 ? 'the main photo' : `photo ${n + 1}`}`}
                className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-full bg-white/95 text-ink hover:text-danger-700"
              >
                <Icon name="close" size={18} />
              </button>
            )}
            <input type="hidden" name={`photo${n}`} value={b.data} />
            <input type="hidden" name={`drop${n}`} value={b.drop ? '1' : ''} />
          </div>
        ))}
      </div>
      <p role="status" className="mt-2 min-h-5 text-sm font-semibold text-danger-700">
        {note}
      </p>
    </div>
  )
}
