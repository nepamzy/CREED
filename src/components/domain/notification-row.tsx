'use client'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { cn } from '@/components/ui/cn'
import { Icon, type IconName } from '@/components/ui/icons'
import { markNotificationsReadAction } from '@/server/modules/engagement/actions'

const LOOK: Record<string, IconName> = {
  offer: 'gift',
  case: 'help',
  refund: 'refund',
  return: 'return',
  payment: 'naira',
  vendor: 'store',
  rider: 'bike',
  system: 'shield',
}

/** One notification. Opening it also marks it as read. */
export function NotificationRow({
  n,
  when,
}: {
  n: {
    id: string
    kind: string
    title: string
    body: string
    link: string | null
    read: boolean
    created_at: string
  }
  when: string
}) {
  const router = useRouter()
  const [busy, start] = useTransition()
  const open = () =>
    start(async () => {
      if (!n.read) {
        const fd = new FormData()
        fd.set('id', n.id)
        await markNotificationsReadAction({}, fd)
      }
      if (n.link) router.push(n.link)
    })
  const Body = (
    <>
      <span
        className={cn(
          'grid size-11 shrink-0 place-items-center rounded-full',
          n.read ? 'bg-neutral-100 text-muted' : 'bg-brand-700 text-white',
        )}
      >
        <Icon name={LOOK[n.kind] ?? 'package'} size={22} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block', n.read ? 'font-semibold' : 'font-bold')}>
          {n.title}
          {!n.read && <span className="sr-only"> (new)</span>}
        </span>
        <span className="block">{n.body}</span>
        <time dateTime={n.created_at} className="mt-0.5 block text-sm text-muted">
          {when}
        </time>
      </span>
      {n.link && (
        <Icon name="chevron-right" size={20} className="shrink-0 self-center text-muted" />
      )}
    </>
  )
  return n.link || !n.read ? (
    <button
      type="button"
      onClick={open}
      disabled={busy}
      className="flex w-full gap-3.5 px-1 py-4 text-left hover:bg-surface"
    >
      {Body}
    </button>
  ) : (
    <div className="flex gap-3.5 px-1 py-4">{Body}</div>
  )
}
