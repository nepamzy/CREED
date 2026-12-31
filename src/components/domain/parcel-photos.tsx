import { createSupabaseServerClient } from '@/lib/supabase/server'
import { lagosDateTime } from '@/lib/time'
import { PhotoTake } from './photo-take'

const NAME = { packed: 'As packed', pickup: 'Leaving the shop', handover: 'At handover' }
const ASK = {
  packed: 'Photograph the packed order',
  pickup: 'Photograph the parcel you are taking',
  handover: 'Photograph the handover',
}
type Stage = keyof typeof NAME

/** The photos of one parcel, and a button for the one this person is due to take. */
export async function ParcelPhotos({ orderId, only }: { orderId: string; only?: Stage[] }) {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('delivery_photo_list', { p_order: orderId })
  const d = data as null | { taken: { stage: Stage; at: string }[]; may: Stage[] }
  if (!d) return null
  const may = d.may.filter((s) => !only || only.includes(s))
  if (may.length === 0 && d.taken.length === 0) return null
  const order = Object.keys(NAME)
  const taken = [...d.taken].sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage))
  return (
    <div className="space-y-3" data-testid="parcel-photos">
      {taken.length > 0 && (
        <ul className="grid grid-cols-3 gap-2">
          {taken.map((p) => {
            const src = `/api/orders/${orderId}/photo/${p.stage}?v=${Date.parse(p.at)}`
            return (
              <li key={p.stage}>
                <a href={src} target="_blank" rel="noopener">
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, never optimised or cached */}
                  <img
                    src={src}
                    alt={`${NAME[p.stage]}, ${lagosDateTime(p.at)}`}
                    className="aspect-square w-full rounded-xl bg-neutral-100 object-cover"
                  />
                </a>
                <p className="mt-1 text-sm font-semibold">{NAME[p.stage]}</p>
                <p className="text-sm text-muted">{lagosDateTime(p.at)}</p>
              </li>
            )
          })}
        </ul>
      )}
      {may.map((s) => (
        <PhotoTake
          key={s}
          orderId={orderId}
          stage={s}
          label={taken.some((p) => p.stage === s) ? `Take it again: ${NAME[s]}` : ASK[s]}
        />
      ))}
    </div>
  )
}
