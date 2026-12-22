'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listAddresses, saveAddress, type Address } from './addresses'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import {
  dbFailed,
  done,
  failed,
  gate,
  text,
  type ActionState,
} from '@/server/modules/shared/action-helpers'

const uuid = z.uuid()
const CUSTOMER: AccessRequirement = { roles: ['customer'], aal: 'aal2' }

export type AddressState = ActionState & { id?: string; addresses?: Address[] }

/** Saves an address (new or changed) and hands back the whole list, so checkout can use it without loading the page again. */
export async function saveAddressAction(_p: AddressState, fd: FormData): Promise<AddressState> {
  const g = await gate(CUSTOMER)
  if ('state' in g) return g.state
  if (!(await rateLimit(`place:${g.who.userId}`, 600, 30)))
    return failed('Too many changes. Please wait a moment.')
  const saved = await saveAddress(fd)
  if ('error' in saved) return failed(saved.error)
  revalidatePath('/account/addresses')
  return { ok: true, message: 'Address saved.', id: saved.id, addresses: await listAddresses() }
}

export async function deleteAddressAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate(CUSTOMER)
  if ('state' in g) return g.state
  const id = text(fd, 'id', 40)
  if (!uuid.safeParse(id).success) return failed('That address was not found.')
  const { error } = await (
    await createSupabaseServerClient()
  ).rpc('address_delete', { p_id: id })
  if (error) return dbFailed(error, 'Could not remove this address.')
  revalidatePath('/account/addresses')
  return done('Address removed.')
}

export type Spot = { id: string; label: string; instructions: string | null }
/** Known places in an area (a hostel, a gate, an estate), which a rider finds without explanation. */
export async function areaSpotsAction(area: string): Promise<Spot[]> {
  if (!uuid.safeParse(area).success) return []
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('list_area_spots', { p_area: area })
  return error ? [] : (data as Spot[])
}

export async function updateProfileAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ aal: 'aal2' })
  if ('state' in g) return g.state
  const name = text(fd, 'displayName', 80)
  if (name.length < 1) return failed('Enter the name you want us to use.')
  if (!(await rateLimit(`profile:${g.who.userId}`, 600, 20)))
    return failed('Too many changes. Please wait a moment.')
  const sb = await createSupabaseServerClient()
  const { data, error } = await sb
    .from('profiles')
    .update({ display_name: name })
    .eq('id', g.who.userId!)
    .select('id')
  if (error || !data || data.length === 0)
    return failed('Could not save your name. Please try again.')
  revalidatePath('/account')
  return done('Saved.')
}
