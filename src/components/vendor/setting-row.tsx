import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/ui/icons'

/** One thing that can be set, with what it is now. It opens in place. */
export function SettingRow({
  id,
  icon,
  title,
  value,
  children,
}: {
  id: string
  icon: IconName
  title: string
  value: ReactNode
  children: ReactNode
}) {
  return (
    <details id={id} className="group scroll-mt-20 border-line not-first:border-t">
      <summary className="flex min-h-17 cursor-pointer list-none items-center gap-3.5 px-4 py-3 hover:bg-surface sm:px-5 [&::-webkit-details-marker]:hidden">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
          <Icon name={icon} size={21} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-bold">{title}</span>
          <span className="line-clamp-2 text-muted [overflow-wrap:anywhere] group-open:hidden">
            {value}
          </span>
        </span>
        <Icon
          name="chevron-down"
          size={22}
          className="shrink-0 text-muted transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="px-4 pb-6 pt-2 sm:pl-19 sm:pr-6">{children}</div>
    </details>
  )
}
