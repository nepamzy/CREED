import { ConfirmAction } from '@/components/ui/confirm-action'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Icon } from '@/components/ui/icons'
import { lagosDate } from '@/lib/time'
import { signOutOthersAction } from '@/server/modules/identity-and-access/actions'
import type { MyDevice } from '@/server/modules/identity-and-access/my-devices'

/** Where this account was opened. A phone that nobody knows here is the first sign that somebody else has the password. */
export function Devices({ rows }: { rows: MyDevice[] }) {
  return (
    <Card>
      <h2 className="text-lg font-bold">Your phones and computers</h2>
      <p className="mt-1 text-muted">
        Your account was opened on these. Is there one you do not know? Sign the others out, then
        choose a new password.
      </p>
      {rows.length > 0 && (
        <ul className="my-4 divide-y divide-line border-y border-line">
          {rows.map((d) => (
            <li key={d.first_at + d.name} className="flex items-center gap-3 py-3">
              <Icon
                name={/Android|iPhone|iPad/.test(d.name) ? 'phone' : 'database'}
                size={22}
                className="shrink-0 text-brand-700"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{d.name}</span>
                <span className="block text-sm text-muted">Last on {lagosDate(d.last_at)}</span>
              </span>
              {d.this && <Badge tone="success">This one</Badge>}
            </li>
          ))}
        </ul>
      )}
      <ConfirmAction
        action={signOutOthersAction}
        label="Sign out everywhere else"
        title="Sign out everywhere else?"
        description="Only the phone or computer you hold now stays signed in. The others need your password again."
        confirmLabel="Sign them out"
        size="md"
      />
    </Card>
  )
}
