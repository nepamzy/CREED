import type { Metadata } from 'next'
import { FaqList } from '@/components/domain/faq-list'
import { HelpBody, HelpHero, StillStuck } from '@/components/shells/help-page'
import { JsonLd } from '@/components/shop/json-ld'
import { questions } from '@/lib/questions'
import { facts } from '@/server/modules/shop/queries'

export const metadata: Metadata = {
  title: 'Questions and answers',
  description:
    'Ordering, paying, delivery, returns, your account, selling and riding: short answers to what people ask Creed.',
  alternates: { canonical: '/faq' },
}

export default async function Faq() {
  const groups = questions(await facts())
  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: groups
            .flatMap((g) => g.items)
            .map((i) => ({
              '@type': 'Question',
              name: i.q,
              acceptedAnswer: { '@type': 'Answer', text: i.a },
            })),
        }}
      />
      <HelpHero
        here="/faq"
        title="Ask away."
        lead={<p>Short answers to what people ask us. Type a word and only those stay.</p>}
      />
      <HelpBody>
        <FaqList groups={groups} />
        <StillStuck />
      </HelpBody>
    </>
  )
}
