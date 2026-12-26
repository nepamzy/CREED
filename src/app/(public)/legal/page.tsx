import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { HelpBody, HelpHero, StillStuck } from '@/components/shells/help-page'
import { Icon } from '@/components/ui/icons'
import { LEGAL_PUBLIC } from '@/content/legal-public.generated'

export const metadata: Metadata = {
  title: 'Terms, privacy and rules',
  description: 'The terms and policies of Creed, each with a short version in plain words.',
  alternates: { canonical: '/legal' },
}

export default function LegalIndex() {
  return (
    <>
      <HelpHero
        title="The rules, in plain words."
        lead={<p>Every text starts with a short version. The long version is what counts.</p>}
      />
      <HelpBody>
        <ul className="divide-y divide-line border-y border-line">
          {LEGAL_PUBLIC.map((d) => (
            <li key={d.slug}>
              <Link
                href={`/legal/${d.slug}`}
                className="group grid grid-cols-1 items-start gap-x-10 gap-y-1 py-5 md:grid-cols-[17rem_1fr_auto]"
              >
                <span className="text-[1.05rem] font-bold group-hover:text-brand-700 group-hover:underline">
                  {d.title}
                </span>
                <span className="max-w-[64ch] text-muted">{d.short}</span>
                <Icon name="chevron-right" className="mt-0.5 text-muted max-md:hidden" />
              </Link>
            </li>
          ))}
        </ul>
        <StillStuck />
      </HelpBody>
    </>
  )
}
