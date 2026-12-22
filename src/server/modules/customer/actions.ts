'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import type { AccessRequirement } from '@/server/modules/identity-and-access/policy'
import { parseBirthday } from '@/lib/birthday'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { listAddresses, saveAddress, type Address } from './addresses'
import { profileDetails, saveProfileDetails } from '@/server/modules/identity-and-access/identity'
import { rateLimit } from '@/server/modules/identity-and-access/security'
import { parseContact } from '@/server/modules/identity-and-access/signup-details'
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
  const { error } = await (await createSupabaseServerClient()).rpc('address_delete', { p_id: id })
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

/** Name, phone number and, when it was never given, the birthday. */
export async function updateProfileAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  const g = await gate({ aal: 'aal2' })
  if ('state' in g) return g.state
  const me = g.who.userId!
  const contact = parseContact({ fullName: text(fd, 'fullName', 80), phone: text(fd, 'phone', 30) })
  if (!contact.ok) return failed(contact.error, contact.field)
  const known = (await profileDetails(me))?.birthday ?? null
  const born = known
    ? null
    : parseBirthday({
        day: text(fd, 'birthDay', 4),
        month: text(fd, 'birthMonth', 4),
        year: text(fd, 'birthYear', 6),
      })
  if (born && !born.ok) return failed(born.error, 'birthday')
  if (!(await rateLimit(`profile:${me}`, 600, 20)))
    return failed('Too many changes. Please wait a moment.')
  const saved = await saveProfileDetails(me, {
    ...contact,
    birthday: born?.ok ? born.birthday : undefined,
  })
  if (!saved) return failed('We could not save that. Please try again.')
  revalidatePath('/account', 'layout')
  return done('Saved.')
}
