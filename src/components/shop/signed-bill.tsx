import { cn } from '@/components/ui/cn'
import { SignatureArt } from './signature-art'

const BILL: [string, string][] = [
  ['Atamfa, 6 yards', '₦15,500'],
  ['Zobo, 1 litre', '₦2,000'],
  ['Delivery to Barnawa', '₦900'],
  ['Payment charge', '₦381.73'],
]

/** Creed in one picture: a bill with every naira on it, signed at the door. Decoration, so it is hidden from screen readers. */
export function SignedBill({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'relative w-[21rem] text-ink drop-shadow-[0_16px_24px_rgb(42_15_28/0.22)]',
        className,
      )}
    >
      <div className="zig-bottom zig-sm rounded-t-2xl bg-white px-7 pb-12 pt-7">
        <p className="display text-lg">Your order</p>
        <ul className="mt-3 divide-y divide-line">
          {BILL.map(([what, price]) => (
            <li key={what} className="flex justify-between gap-4 py-2">
              <span>{what}</span>
              <span className="nums font-semibold">{price}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 flex items-baseline justify-between border-t-2 border-ink pt-3">
          <span className="font-bold">You pay</span>
          <span className="display text-2xl font-extrabold">₦18,781.73</span>
        </p>
        <SignatureArt className="mt-5 h-16 w-52 text-brand-700" />
        <p className="border-t border-line-strong pt-1.5 text-sm text-muted">Signed at the door</p>
      </div>
    </div>
  )
}
