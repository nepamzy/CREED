import type { Metadata } from 'next'
import { ProfileForm } from '@/components/domain/customer-forms'
import { PageHeader } from '@/components/ui/card'
import { showBirthday } from '@/lib/birthday'
import { showPhone } from '@/lib/phone'
import { lagosDate } from '@/lib/time'
import { myProfile } from '@/server/modules/customer/queries'

export const metadata: Metadata = { title: 'Name, phone and birthday' }

export default async function ProfilePage() {
  const p = await myProfile()
  return (
    <div className="mx-auto max-w-lg">
      <PageHeader
        title="Name, phone and birthday"
        breadcrumbs={[{ label: 'Account', href: '/account' }, { label: 'Profile' }]}
      />
      <ProfileForm
        name={p.displayName ?? ''}
        phone={p.phone ? showPhone(p.phone) : ''}
        birthday={p.birthday ? showBirthday(p.birthday) : null}
      />
      <p className="mt-8 border-t border-line pt-5 text-muted">
        You sign in with <b className="text-ink">{p.email}</b>. An email address cannot be changed
        here yet.{p.createdAt ? ` You have been with us since ${lagosDate(p.createdAt)}.` : ''}
      </p>
    </div>
  )
}
