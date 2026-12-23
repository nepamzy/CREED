'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { notifyApplicationDecision } from '@/server/modules/engagement/dispatch'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const ADMIN: AccessRequirement = { roles: ['platform_admin'], aal: 'aal2' }
const OPS: AccessRequirement = { roles: ['platform_admin', 'support_agent'], aal: 'aal2' }
const uuid = z.uuid()

export async function decideRiderApplicationAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const id = text(fd, 'applicationId', 40)
  const decision = text(fd, 'decision', 10)
  if (!uuid.safeParse(id).success || !['approve', 'reject'].includes(decision))
    return failed('That application was not found.')
  if (decision === 'reject' && text(fd, 'reason', 500).length < 5)
    return failed('Say why in a few words. The rider gets this by email.', 'reason')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('decide_rider_application', {
    p_application: id,
    p_decision: decision,
    p_reason: text(fd, 'reason', 500) || null,
  })
  if (error) return dbFailed(error)
  notifyApplicationDecision('rider_applications', id, {
    kind: 'rider',
    approved: decision === 'approve',
    reason: text(fd, 'reason', 500) || null,
  })
  refresh()
  return done(
    decision === 'approve'
      ? 'The rider can start. We told them by email.'
      : 'Declined. We told them by email.',
  )
}

export async function setRiderStatusAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'riderId', 40)
  const status = text(fd, 'status', 12)
  if (!uuid.safeParse(id).success || !['approved', 'suspended'].includes(status))
    return failed('That rider was not found.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('set_rider_status', {
    p_rider: id,
    p_status: status,
    p_reason: text(fd, 'reason', 500),
  })
  if (error) return dbFailed(error)
  refresh()
  return done(
    status === 'suspended'
      ? 'The rider gets no more deliveries. Parcels not yet collected went back on the list.'
      : 'The rider can work again.',
  )
}

/** Rides for Creed (gets offers from every shop) or only for the shop that brought them. */
export async function setRiderPoolAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'riderId', 40)
  if (!uuid.safeParse(id).success) return failed('That rider was not found.')
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const join = text(fd, 'pool', 5) === '1'
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('admin_set_rider_pool', { p_rider: id, p_in_pool: join })
  if (error) return dbFailed(error)
  refresh()
  return done(
    join
      ? 'The rider gets Creed deliveries now.'
      : 'The rider only gets the shop’s own deliveries now.',
  )
}

export async function resolveRiderIssueAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const id = text(fd, 'issueId', 40)
  if (!uuid.safeParse(id).success) return failed('That report was not found.')
  const g = await gate(OPS)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('resolve_rider_issue', {
    p_issue: id,
    p_note: text(fd, 'note', 300),
  })
  if (error) return dbFailed(error, 'Write what you did in a few words.')
  refresh()
  return done('Settled.')
}

export async function opsReleaseAssignmentAction(
  _p: ActionState,
  fd: FormData,
): Promise<ActionState> {
  const id = text(fd, 'assignmentId', 40)
  if (!uuid.safeParse(id).success) return failed('That delivery was not found.')
  const g = await gate(OPS)
  if ('state' in g) return g.state
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('ops_release_assignment', {
    p_assignment: id,
    p_reason: text(fd, 'reason', 300),
  })
  if (error) return dbFailed(error, 'The rider has collected it already.')
  refresh()
  return done('The delivery is on the list again for another rider.')
}
