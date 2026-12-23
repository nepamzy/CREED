import 'server-only'
import { z } from 'zod'
import { friendlyDbError } from '@/lib/db-errors'
import { normalizePhone } from '@/lib/phone'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { currentArea, guessArea } from '@/server/modules/location/areas'
import { decryptField, encryptField } from '@/server/security/field-crypto'
import { text } from '@/server/modules/shared/action-helpers'

export type Address = {
  id: string
  label: string
  area_id: string
  area: string
  zone: string
  area_active: boolean
  spot_id: string | null
  spot: string | null
  street: string
  landmark: string | null
  receiver_name: string | null
  receiver_phone: string | null
  lat: number | null
  lng: number | null
  is_default: boolean
}
type Row = Omit<Address, 'receiver_phone'> & { receiver_phone_cipher: string | null }

const uuid = z.uuid()
const open = (cipher: string | null) => {
  try {
    return cipher ? decryptField(cipher) : null
  } catch {
    return null
  }
}

/** The addresses this customer saved, the usual one first. A receiver's phone number is stored encrypted and opened here. */
export async function listAddresses(): Promise<Address[]> {
  const { data, error } = await (await createSupabaseServerClient()).rpc('address_list')
  if (error) return []
  return (data as Row[]).map(({ receiver_phone_cipher, ...a }) => ({
    ...a,
    receiver_phone: open(receiver_phone_cipher),
  }))
}

/** After signing in on another phone: the usual address knows the area, so every item shows what its delivery costs. */
export async function areaFromMyAddress(): Promise<void> {
  if (await currentArea()) return
  const { data } = await (await createSupabaseServerClient()).rpc('address_list')
  const usual = (data as Row[] | null)?.find((a) => a.area_active)
  if (usual) await guessArea(usual.area_id)
}

const degrees = (v: string) => (/^-?\d{1,3}(\.\d{1,12})?$/.test(v) ? Number(v) : null)

/** Reads the address form (`area`, `street`, …) and saves it. Used by the address book and by the first checkout. */
export async function saveAddress(fd: FormData): Promise<{ id: string } | { error: string }> {
  const id = text(fd, 'addressId', 40)
  const area = text(fd, 'area', 40)
  const spot = text(fd, 'spot', 40)
  const known = uuid.safeParse(spot).success
  const street = text(fd, 'street', 160)
  if (!uuid.safeParse(area).success) return { error: 'Choose your area.' }
  // a place the riders know needs no street
  if (street.length < 3 && !known)
    return { error: 'Write the street or the house, so the rider can find you.' }
  const rawPhone = text(fd, 'receiverPhone', 30)
  const phone = rawPhone ? normalizePhone(rawPhone) : null
  if (rawPhone && !phone)
    return { error: 'Enter a valid Nigerian phone number, for example 0803 123 4567.' }
  const lat = degrees(text(fd, 'lat', 20))
  const lng = degrees(text(fd, 'lng', 20))
  const { data, error } = await (
    await createSupabaseServerClient()
  ).rpc('address_save', {
    p_id: uuid.safeParse(id).success ? id : null,
    p_label: text(fd, 'label', 40) || 'Home',
    p_area: area,
    p_spot: known ? spot : null,
    p_street: street,
    p_landmark: text(fd, 'landmark', 120) || null,
    p_receiver_name: text(fd, 'receiverName', 80) || null,
    p_receiver_phone_cipher: phone ? encryptField(phone) : null,
    p_lat: lat !== null && lng !== null ? lat : null,
    p_lng: lat !== null && lng !== null ? lng : null,
    p_default: text(fd, 'default', 5) === 'on',
  })
  if (error) return { error: friendlyDbError(error, 'Could not save this address.') }
  await guessArea(area)
  return { id: String(data) }
}
