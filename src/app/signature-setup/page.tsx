import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { SignatureSetupForm } from '@/components/auth/signature-setup-form'
import { Icon } from '@/components/ui/icons'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { hasSignature } from '@/server/modules/identity-and-access/identity'
import { safeNextPath } from '@/server/modules/identity-and-access/policy'

export const metadata: Metadata = { title: 'Your signature' }

export default async function SignatureSetup({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const next = safeNextPath((await searchParams).next)
  const who = await loadPrincipal()
  if (who.userId && (await hasSignature(who.userId))) redirect(next)
  const why = who.roles.includes('rider')
    ? 'You sign when you collect an order from a shop, so everybody knows who has it.'
    : who.roles.includes('vendor_owner')
      ? 'You sign when a rider collects an order, so everybody knows it left your shop.'
      : 'You sign when your order arrives. Nobody else can sign for it, unless you name them.'
  return (
    <div className="grid grid-cols-1 gap-8 md:grid-cols-[1fr_1.1fr] md:gap-14 md:pt-6">
      <div>
        <h1 className="max-w-[12ch] text-[2rem] font-extrabold leading-[1.08] sm:text-5xl">
          Sign your name once.
        </h1>
        <p className="mt-4 max-w-[42ch] text-[1.05rem] leading-relaxed lg:text-xl">{why}</p>
        <ul className="mt-6 space-y-3 max-md:hidden">
          <Tip icon="pen">Sign the way you sign at the bank.</Tip>
          <Tip icon="check-circle">
            It will never look exactly the same. A close match is enough.
          </Tip>
          <Tip icon="lock">Only Creed’s team can open it, with a reason that is written down.</Tip>
        </ul>
      </div>
      <SignatureSetupForm next={next} />
      <ul className="space-y-3 md:hidden">
        <Tip icon="check-circle">It will never look exactly the same. A close match is enough.</Tip>
        <Tip icon="lock">Only Creed’s team can open it, with a reason that is written down.</Tip>
      </ul>
    </div>
  )
}

function Tip({ icon, children }: { icon: 'pen' | 'check-circle' | 'lock'; children: string }) {
  return (
    <li className="flex gap-3">
      <Icon name={icon} size={22} className="mt-0.5 shrink-0 text-brand-700" />
      <span className="max-w-[38ch]">{children}</span>
    </li>
  )
}
