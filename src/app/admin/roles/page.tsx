import type { Metadata } from 'next'
import Link from '@/components/ui/link'
import { GiveRoleForm, TakeRole } from '@/components/admin/people-forms'
import { Badge } from '@/components/ui/badge'
import { Card, PageHeader } from '@/components/ui/card'
import { Section } from '@/components/ui/section'
import { STAFF_ROLES } from '@/lib/staff-words'
import { lagosDateTime } from '@/lib/time'
import { listStaff } from '@/server/modules/admin/queries'

export const metadata: Metadata = { title: 'Roles' }

export default async function Roles() {
  const staff = await listStaff()
  return (
    <>
      <PageHeader title="Roles" subtitle="Who helps you run Creed, and what each of them may do." />
      <div className="grid grid-cols-1 gap-x-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Section id="staff" title="The team">
          <ul className="overflow-hidden rounded-[1.35rem] border border-line bg-card">
            {staff.map((p) => {
              const name = p.name || p.email
              const roles = STAFF_ROLES.filter((r) => p.roles.includes(r.role))
              return (
                <li
                  key={p.id}
                  className="space-y-3 border-line px-4 py-4 not-first:border-t sm:px-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        href={`/admin/users/${p.id}`}
                        className="font-bold text-brand-700 hover:underline"
                      >
                        {name}
                      </Link>
                      {p.me && <span className="text-muted"> (you)</span>}
                      <p className="text-sm text-muted [overflow-wrap:anywhere]">
                        {p.name ? `${p.email}, ` : ''}
                        {p.last_sign_in_at
                          ? `signed in last on ${lagosDateTime(p.last_sign_in_at)}`
                          : 'has not signed in yet'}
                      </p>
                    </div>
                    <span className="flex flex-wrap gap-1.5">
                      {roles.map((r) => (
                        <Badge key={r.role} tone="brand">
                          {r.name}
                        </Badge>
                      ))}
                      {!p.has_authenticator && (
                        <Badge tone="warning">No authenticator app yet</Badge>
                      )}
                    </span>
                  </div>
                  {!p.me && (
                    <div className="flex flex-wrap gap-2">
                      {roles.map((r) => (
                        <TakeRole
                          key={r.role}
                          userId={p.id}
                          role={r.role}
                          name={r.name}
                          who={name}
                        />
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </Section>
        <Section id="give" title="Add someone">
          <Card>
            <GiveRoleForm key={staff.length} />
          </Card>
        </Section>
      </div>
    </>
  )
}
