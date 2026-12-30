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
      We are signing up shops and riders. Shopping opens when there are enough, and everyone with an
      account gets an alert.
    </p>
  )
}
