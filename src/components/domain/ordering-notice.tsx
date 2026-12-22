import { facts } from '@/server/modules/shop/queries'

/** A strip across the top while the owner has switched ordering off. */
export async function OrderingNotice() {
  const f = await facts()
  if (!f || f.ordering_open) return null
  return (
    <p
      role="status"
      data-testid="ordering-notice"
      className="bg-cuke-400 px-4 py-2.5 text-center text-[0.95rem] font-semibold text-ink"
    >
      Orders are paused for now. You can look around and fill your cart; it will be kept for you.
    </p>
  )
}
