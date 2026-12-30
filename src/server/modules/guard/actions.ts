'use server'

import { refresh } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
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
const MONEY: AccessRequirement = { roles: ['platform_admin', 'finance_admin'], aal: 'aal2' }
const isId = (v: string) => z.uuid().safeParse(v).success

/** Asks the database, which checks once more who is asking and how old their authenticator code is. */
async function ask(name: string, args: Record<string, unknown>, said: string) {
  const { error } = await (await createSupabaseServerClient()).rpc(name, args)
  if (error) return dbFailed(error, 'That did not work. Please try again.')
  refresh()
  return done(said)
}

export async function settleIncidentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 18)
  if (!/^\d+$/.test(id)) return failed('That was not found.')
  return ask('guard_handle', { p_incident: Number(id), p_note: text(fd, 'note', 300) }, 'Settled.')
}

/** Every open one of a kind at once, but only those that were on the page when it was made. */
export async function settleAlikeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const seen = text(fd, 'seen', 40)
  if (Number.isNaN(Date.parse(seen))) return failed('That was not found.')
  return ask(
    'guard_handle_alike',
    {
      p_kind: text(fd, 'kind', 60),
      p_level: text(fd, 'level', 10),
      p_seen: seen,
      p_note: text(fd, 'note', 300),
    },
    'Settled.',
  )
}

export async function liftBlockAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!isId(id)) return failed('That block has ended already.')
  return ask('guard_lift_block', { p_block: id }, 'The block is lifted.')
}

export async function freeMoneyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!isId(id)) return failed('That money is free already.')
  return ask('guard_lift_hold', { p_hold: id }, 'The money is free again.')
}

/** Nothing is paid out to this shop or rider until somebody sets the money free on the Guard page. */
export async function holdMoneyAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(MONEY)
  if ('state' in g) return g.state
  const vendor = text(fd, 'vendorId', 40)
  const rider = text(fd, 'riderId', 40)
  if (!isId(vendor || rider)) return failed('That account was not found.')
  return ask(
    'guard_hold',
    { p_vendor: vendor || null, p_rider: rider || null, p_reason: text(fd, 'reason', 300) },
    'Held back. Nothing can be paid to them until somebody sets the money free.',
  )
}

/** One order's money stays with Creed until somebody frees it, whatever else the shop is paid. */
export async function holdOrderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(MONEY)
  if ('state' in g) return g.state
  const order = text(fd, 'orderId', 40)
  if (!isId(order)) return failed('That order was not found.')
  return ask(
    'admin_hold_order',
    { p_order: order, p_reason: text(fd, 'reason', 300) },
    'Held. The shop will not be paid for this order.',
  )
}

export async function freeOrderAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(MONEY)
  if ('state' in g) return g.state
  const order = text(fd, 'orderId', 40)
  if (!isId(order)) return failed('That order was not found.')
  return ask('admin_free_order', { p_order: order }, 'Freed. The shop can be paid for this order.')
}

const STOPS = ['accounts', 'payouts', 'refunds']
export async function pullBrakeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const what = text(fd, 'what', 10)
  if (!STOPS.includes(what)) return failed('Choose what to stop.')
  return ask('guard_stop', { p_what: what, p_reason: text(fd, 'reason', 300) }, 'Stopped.')
}

export async function releaseBrakeAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  const what = text(fd, 'what', 10)
  if (![...STOPS, 'alarm'].includes(what)) return failed('That is running already.')
  return ask('guard_start', { p_what: what }, 'Started again.')
}

export async function lookNowAction(): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  return ask('guard_check_now', {}, 'The guard has looked at everything.')
}

/** The rules of the database were changed by an update of ours. From now on these are the ones the guard compares with. */
export async function rulesWereOursAction(): Promise<ActionState> {
  const g = await gate(ADMIN)
  if ('state' in g) return g.state
  return ask('guard_accept_rules', {}, 'Good. The guard watches these rules from now on.')
}
