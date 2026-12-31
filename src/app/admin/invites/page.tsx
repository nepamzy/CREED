import type { Metadata } from 'next'
import {
  CreatorInviteForm,
  InviteForm,
  InviteLine,
  UnusedLinks,
} from '@/components/admin/invite-forms'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { EmptyState } from '@/components/ui/states'
import { siteUrl } from '@/lib/site'
import { lagosDate } from '@/lib/time'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import type { InviteRow } from '@/server/modules/vendor-invites/invites'

export const metadata: Metadata = { title: 'Shop invitations' }

export default async function Invites() {
  const sb = await createSupabaseServerClient()
  const { data } = await sb.rpc('admin_list_vendor_invites')
  const rows = (data as InviteRow[] | null) ?? []
  const { data: deals } = await sb.rpc('admin_creator_invites')
  const creators = new Set((deals as string[] | null) ?? [])
  const url = (token: string) => `${siteUrl()}/join/${token}`
  const open = rows.filter((r) => !r.used_at && !r.revoked_at)
  const past = rows.filter((r) => r.used_at || r.revoked_at)
  return (
    <>
      <PageHeader
        title="Shop invitations"
        subtitle="A personal link for a shop you want on Creed. It opens the sign-up page with a welcome, and it works once."
      />
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <Section id="open" title="Not used yet" className="lg:order-1">
          {open.length === 0 ? (
            <EmptyState title="No open links" icon="mail">
              Make one and send it to a shop on WhatsApp.
            </EmptyState>
          ) : (
            <div className="space-y-4">
              <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
                {open.map((r) => (
                  <InviteLine
                    key={r.id}
                    id={r.id}
                    label={r.label}
                    url={url(r.token)}
                    creator={creators.has(r.id)}
                  />
                ))}
              </ul>
              {open.length > 1 && (
                <UnusedLinks
                  text={open
                    .map((r) => (r.label ? `${r.label}: ${url(r.token)}` : url(r.token)))
                    .join('\n')}
                />
              )}
            </div>
          )}
        </Section>
        <Section id="new" title="Make new links" className="lg:order-2">
          <Card>
            <InviteForm />
          </Card>
          <h3 className="mt-6 mb-2 text-lg font-bold">For a creator</h3>
          <p className="mb-3 text-sm text-muted">
            No Creed fee for 3 months and a month among the top shops, from the day shopping opens.
          </p>
          <Card>
            <CreatorInviteForm />
          </Card>
        </Section>
      </div>
      {past.length > 0 && (
        <Section id="past" title="Used or stopped">
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {past.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 border-line px-4 py-3 not-first:border-t sm:px-5"
              >
                <span className="font-semibold">{r.label ?? 'Link without a name'}</span>
                <span className="text-sm text-muted">
                  {r.used_at
                    ? `Used by ${r.used_by_name ?? 'a shop'} on ${lagosDate(r.used_at)}`
                    : `Stopped on ${lagosDate(r.revoked_at!)}`}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  )
}
