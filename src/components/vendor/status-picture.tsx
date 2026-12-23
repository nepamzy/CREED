'use client'
import QRCode from 'qrcode'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/fields'
import { Icon } from '@/components/ui/icons'
import { useToast } from '@/components/ui/toast'
import { drawStatus, type StatusItem } from '@/lib/status-picture'

/** A picture for a WhatsApp Status, ready to post: the whole shop or one item. It is drawn on the phone itself. */
export function StatusPicture({
  shop,
  items,
}: {
  shop: { name: string; area: string | null; url: string }
  items: StatusItem[]
}) {
  const toast = useToast()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pick, setPick] = useState('')
  const [ready, setReady] = useState(false)
  const one = items.find((i) => i.id === pick)
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    let gone = false
    void (async () => {
      const qr = await QRCode.toDataURL(shop.url, { margin: 1, width: 500 })
      if (gone) return
      await drawStatus(el, { ...shop, qr }, one ? [one] : items.slice(0, 4))
      if (!gone) setReady(true)
    })()
    return () => {
      gone = true
    }
  }, [shop, items, one])

  const file = () =>
    new Promise<File | null>((resolve) =>
      canvas.current?.toBlob(
        (b) => resolve(b && new File([b], 'my-shop-on-creed.jpg', { type: 'image/jpeg' })),
        'image/jpeg',
        0.92,
      ),
    )
  const share = async () => {
    const f = await file()
    if (!f) return
    if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer: coarse)').matches) {
      try {
        await navigator.share({ files: [f], text: shop.url })
        return
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return
      }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(f)
    a.download = f.name
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    toast('Picture saved. Post it on your Status.', 'success')
  }
  return (
    <div className="grid grid-cols-1 items-start gap-6 sm:grid-cols-[15rem_1fr]">
      <canvas
        ref={canvas}
        role="img"
        aria-label={`A picture for your Status with ${one ? one.name : 'things from your shop'} and a code to scan`}
        className="aspect-[9/16] w-full max-w-60 rounded-[1.35rem] bg-brand-700"
      />
      <div className="space-y-4">
        <p className="text-muted">
          People who know you see your Status every day. Post this, and put your shop link in the
          words under it.
        </p>
        <Select label="What is on it?" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">My shop</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
        </Select>
        <Button type="button" onClick={() => void share()} disabled={!ready}>
          <Icon name="share" size={20} /> Share the picture
        </Button>
      </div>
    </div>
  )
}
