import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { notFound } from 'next/navigation'
import { headingsOf, MarkdownLite } from '@/components/domain/markdown-lite'
import { Wrap } from '@/components/shells/store-shell'
import { Alert } from '@/components/ui/alert'
import { Breadcrumbs } from '@/components/ui/breadcrumbs'
import { LEGAL_PUBLIC } from '@/content/legal-public.generated'

type Props = { params: Promise<{ slug: string }> }
const find = async (params: Props['params']) => {
  const { slug } = await params
  return LEGAL_PUBLIC.find((d) => d.slug === slug)
}

export function generateStaticParams() {
  return LEGAL_PUBLIC.map((d) => ({ slug: d.slug }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = await find(params)
  if (!doc) return { title: 'Terms, privacy and rules' }
  return {
    title: doc.title,
    description: doc.short,
    alternates: { canonical: `/legal/${doc.slug}` },
  }
}

export default async function LegalDocument({ params }: Props) {
  const doc = await find(params)
  if (!doc) notFound()
  const contents = headingsOf(doc.markdown)
  return (
    <Wrap className="pt-5 lg:pt-8">
      <Breadcrumbs
        items={[
          { label: 'Home', href: '/' },
          { label: 'Rules', href: '/legal' },
          { label: doc.title },
        ]}
      />
      <h1 className="mt-4 max-w-[22ch] text-[1.8rem] font-extrabold leading-[1.1] sm:text-[2.6rem]">
        {doc.title}
      </h1>
      <p className="mt-2 text-muted">Last changed on {doc.updated}</p>
      <div className="mt-7 grid grid-cols-1 items-start gap-x-14 gap-y-8 lg:grid-cols-[1fr_17rem]">
        <article className="min-w-0 max-w-[70ch]">
          <p className="mb-8 rounded-[1.35rem] bg-cuke-100 px-6 py-5 text-[1.1rem] leading-relaxed">
            <b className="block">In short</b>
            {doc.short}
          </p>
          {doc.draft && (
            <Alert plain tone="warning" title="This text is a draft" className="mb-8">
              A lawyer still has to check it. The marked places are open.
            </Alert>
          )}
          <MarkdownLite source={doc.markdown} />
        </article>
        <nav
          aria-label="Contents"
          className="max-lg:order-first max-lg:hidden lg:sticky lg:top-28 lg:border-l lg:border-line lg:pl-5"
        >
          <p className="mb-1 font-bold">On this page</p>
          <ul>
            {contents.map((h) => (
              <li key={h.id}>
                <a
                  href={`#${h.id}`}
                  className="inline-flex min-h-9 items-center text-muted hover:text-ink hover:underline"
                >
                  {h.text}
                </a>
              </li>
            ))}
          </ul>
          <Link
            href="/legal"
            className="touch-target mt-3 inline-flex items-center font-semibold text-brand-700 underline"
          >
            All texts
          </Link>
        </nav>
      </div>
    </Wrap>
  )
}
