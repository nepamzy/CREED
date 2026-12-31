import type { Metadata } from 'next'
import { PageHeader } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/states'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

export const metadata: Metadata = { title: 'Creators' }

type Row = { code: string; name: string; total: number; open: number }

export default async function Creators() {
  const sb = await createSupabaseServerClient()
  const rows = answer<Row[]>(await sb.rpc('admin_creator_ranking'), 'creators') ?? []
  return (
    <>
      <PageHeader
        title="Creators"
        subtitle="Everyone with an invite code, ranked by the shops they brought that are now open."
      />
      {rows.length === 0 ? (
        <EmptyState title="No codes yet" icon="star">
          A person chooses a code under Account, then “Your code for shops”.
        </EmptyState>
      ) : (
        <ol className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
          {rows.map((r, i) => (
            <li
              key={r.code}
              className="flex flex-wrap items-baseline justify-between gap-x-4 border-line px-4 py-3 not-first:border-t"
            >
              <span className="font-bold [overflow-wrap:anywhere]">
                {i + 1}. {r.name} <span className="font-normal text-muted">{r.code}</span>
              </span>
              <span className="text-sm">
                {r.open} open, {r.total} signed up
              </span>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}
