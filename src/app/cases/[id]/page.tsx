import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { StatementForm } from '@/components/domain/support-forms'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/ui/card'
import { cn } from '@/components/ui/cn'
import { caseDecision, caseStatus, caseStep, caseTone, caseType } from '@/lib/case-words'
import { lagosDateTime } from '@/lib/time'
import { getCase } from '@/server/modules/support/queries'

export const metadata: Metadata = { title: 'Report' }

const PARTY: Record<string, string> = {
  support: 'Creed',
  customer: 'The customer',
  vendor: 'The shop',
  rider: 'The rider',
}

export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const c = await getCase((await params).id)
  if (!c) notFound()
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title={caseType(c.case_type)}
        subtitle={`Order ${c.order_number}, report ${c.case_no}`}
        breadcrumbs={[{ label: 'Problems reported', href: '/cases' }, { label: c.case_no }]}
        actions={<Badge tone={caseTone(c.status)}>{caseStatus(c.status)}</Badge>}
      />
      {c.decision && (
        <section className="mb-6 rounded-[1.35rem] bg-leaf-50 px-5 py-4">
          <h2 className="text-lg font-bold">{caseDecision(c.decision)}</h2>
          {c.decision_reason && <p className="mt-1">{c.decision_reason}</p>}
        </section>
      )}
      <ul aria-label="What was said" className="space-y-3">
        {c.description && (
          <li className="max-w-[85%] rounded-[1.35rem] rounded-bl-md bg-surface px-4 py-3">
            <p>{c.description}</p>
          </li>
        )}
        {c.statements.map((s, i) => {
          const mine = s.party === c.viewer
          return (
            <li
              key={i}
              className={cn(
                'max-w-[85%] rounded-[1.35rem] px-4 py-3',
                mine ? 'ml-auto rounded-br-md bg-brand-50' : 'rounded-bl-md bg-surface',
              )}
            >
              <p className="text-sm font-bold">{mine ? 'You' : (PARTY[s.party] ?? s.party)}</p>
              <p>{s.body}</p>
              <p className="mt-0.5 text-sm text-muted">{lagosDateTime(s.at)}</p>
            </li>
          )
        })}
      </ul>
      {c.status === 'closed' ? (
        <p className="mt-6 text-muted">This report is closed.</p>
      ) : (
        <div className="mt-6">
          <StatementForm caseId={c.id} />
        </div>
      )}
      <details className="mt-8 rounded-[1.35rem] border border-line px-5 py-4">
        <summary className="cursor-pointer font-bold">Every step so far</summary>
        <ol className="mt-3 space-y-2">
          {c.timeline.map((t, i) => (
            <li key={i} className="flex justify-between gap-4">
              <span>{caseStep(t.action)}</span>
              <time className="shrink-0 text-sm text-muted">{lagosDateTime(t.at)}</time>
            </li>
          ))}
        </ol>
      </details>
    </div>
  )
}
