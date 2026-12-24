import 'server-only'
import { createHash } from 'node:crypto'
import { logger } from '@/lib/logger'
import { createSupabaseServiceClient } from '@/lib/supabase/service'
import type { Here } from './device'

/**
 * The questions Creed asks its database at the door. The rules themselves live there (`…_doors.sql`), where nobody can walk around them.
 * No answer means closed: `null`.
 */
async function ask<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  const { data, error } = await createSupabaseServiceClient().rpc(name, args)
  if (error) {
    logger.error('the door did not answer', { what: name, sqlstate: error.code })
    return null
  }
  return data as T
}

/** Before every try. `careful`: say the same whether the password is right or wrong. */
export const knock = (email: string, h: Here) =>
  ask<{ go: boolean; user: string | null; known: boolean; careful: boolean }>('door_knock', {
    p_email: email,
    p_place: h.place,
    p_device: h.device,
  })

export const wrongPassword = (email: string, user: string | null, h: Here) =>
  ask<void>('door_wrong', {
    p_email: email,
    p_user: user,
    p_place: h.place,
    p_device: h.device,
  })

export type Verdict =
  'go' | 'new' | 'code' | 'code_wait' | 'code_many' | 'code_wrong' | 'code_over' | 'locked'
/** The password was right. `typed` and `fresh` are fingerprints of codes, never the codes. */
export const rightPassword = (
  user: string,
  h: Here,
  o: { mail: boolean; typed?: string | null; fresh?: string | null },
) =>
  ask<Verdict>('door_right', {
    p_user: user,
    p_place: h.place,
    p_device: h.device,
    p_name: h.name,
    p_mail: o.mail,
    p_typed: o.typed ?? null,
    p_code: o.fresh ?? null,
  })

/** This phone has proved more than a password. True when it is new to the account. */
export const rememberDevice = (user: string, h: Here) =>
  ask<boolean>('door_remember', { p_user: user, p_device: h.device, p_name: h.name })

export const wrongAuthenticator = (user: string, h: Here) =>
  ask<void>('door_wrong_authenticator', {
    p_user: user,
    p_place: h.place,
    p_device: h.device,
  })

export type Waiting = {
  id: string
  waiting: boolean
  join: string | null
  /** No new accounts at the moment; `crowded`: only from this internet address. */
  closed?: boolean
  crowded?: boolean
}
/** Who has this address. `null`: nobody. `'?'`: the database did not answer. `h`: somebody wants to open an account here. */
export async function accountOf(email: string, h?: Here): Promise<Waiting | null | '?'> {
  const { data, error } = await createSupabaseServiceClient().rpc('door_account', {
    p_email: email,
    p_place: h?.place ?? null,
  })
  if (error) {
    logger.error('the door did not answer', { what: 'door_account', sqlstate: error.code })
    return '?'
  }
  return (data as Waiting | null) ?? null
}

type Owner = { id: string; email: string; join: string | null }
/** Whose unconfirmed account a confirmation link belongs to. Looking does not use it up. */
export const ownerOfLink = (token: string) => ask<Owner>('door_link', { p_token: token })
/** The same for the code in that email. The sign-in service keeps it as the fingerprint of address and code together. */
export async function ownerOfCode(email: string, code: string): Promise<Owner | null> {
  const mark = createHash('sha224')
    .update(email + code)
    .digest('hex')
  const owner = await ownerOfLink(mark)
  return owner?.email === email ? owner : null
}

export const accountOpened = (user: string, h: Here) =>
  ask<void>('door_opened', { p_user: user, p_place: h.place, p_device: h.device })
export const wrongConfirmCode = (h: Here) =>
  ask<void>('door_wrong_code', { p_place: h.place, p_device: h.device })
export const takeOver = async (user: string) =>
  !(await createSupabaseServiceClient().rpc('door_take_over', { p_user: user })).error

/** After a new password everybody else is out, and only the phone in the hand is known. */
export const newPasswordSet = (user: string, h: Here) =>
  ask<void>('door_new_password', { p_user: user, p_device: h.device, p_name: h.name })
