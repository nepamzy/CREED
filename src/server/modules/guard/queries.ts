import 'server-only'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { answer } from '@/server/modules/shared/answer'

export type Level = 'note' | 'warning' | 'danger'
export type Incident = {
  id: number
  kind: string
  level: Level
  title: string
  story: string
  /** what the guard did about it by itself */
  did: string | null
  link: string | null
  times: number
  first_at: string
  last_at: string
  /** how many open ones there are of this kind; at most twelve of them are here */
  alike: number
}
export type Stop = 'accounts' | 'payouts' | 'refunds'
export type Mode = {
  what: Stop | 'alarm'
  reason: string
  since: string
  until: string | null
  /** nobody: the guard did it itself */
  by: string | null
}
export type Hold = {
  id: string
  whose: 'shop' | 'rider'
  who_id: string
  name: string | null
  order_id: string | null
  /** nothing: all of it */
  amount_kobo: number | null
  reason: string
  since: string
  by_guard: boolean
}
export type GuardOverview = {
  watched_at: string | null
  modes: Mode[]
  open_count: number
  open: Incident[]
  handled: {
    id: number
    level: Level
    title: string
    story: string
    link: string | null
    handled_at: string
    note: string | null
    by: string | null
  }[]
  blocks: { id: string; reason: string; since: string; until: string }[]
  locks: {
    user_id: string
    name: string | null
    reason: string
    at: string
    until: string | null
    by_guard: boolean
  }[]
  holds: Hold[]
  checks: { name: string; ok: boolean; said: string; at: string }[]
  week: {
    signed_in: number
    wrong_passwords: number
    wrong_codes: number
    forged_payments: number
    blocks: number
    locks: number
    holds: number
  }
  /** It looks every five minutes. After half an hour of silence something is wrong with the timers. */
  asleep: boolean
}

export async function guardOverview(): Promise<GuardOverview | null> {
  const sb = await createSupabaseServerClient()
  const g = answer<Omit<GuardOverview, 'asleep'>>(await sb.rpc('guard_overview'), 'guard_overview')
  if (!g) return null
  const asleep = !g.watched_at || Date.now() - Date.parse(g.watched_at) > 30 * 60_000
  return { ...g, asleep }
}
