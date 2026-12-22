import type { Refused } from '@/server/modules/identity-and-access/signup-details'

export const VEHICLES = [
  { value: 'motorcycle', label: 'Motorcycle' },
  { value: 'tricycle', label: 'Keke' },
  { value: 'car', label: 'Car' },
  { value: 'van', label: 'Van' },
  { value: 'bicycle', label: 'Bicycle' },
  { value: 'on_foot', label: 'On foot' },
] as const
export type VehicleType = (typeof VEHICLES)[number]['value']

/** Anything with an engine has a plate number. */
export const needsPlate = (v: string) => ['motorcycle', 'tricycle', 'car', 'van'].includes(v)
export const vehicleLabel = (v: string | null | undefined) =>
  VEHICLES.find((x) => x.value === v)?.label ?? null

/** What a rider tells us about how and where they ride. */
export type RiderDetails = { vehicle: VehicleType; plate: string | null; areaId: string }

/** Reads and checks the rider part of a form. Pure: the caller supplies the live areas. */
export function parseRiderDetails(
  fd: FormData,
  areas: { id: string }[],
): { ok: true; rider: RiderDetails } | Refused {
  const vehicle = VEHICLES.find((v) => v.value === fd.get('vehicle'))?.value
  if (!vehicle) return { ok: false, field: 'vehicle', error: 'Choose what you ride.' }
  let plate: string | null = null
  if (needsPlate(vehicle)) {
    plate = String(fd.get('plate') ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9 -]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    if (plate.length < 3 || plate.length > 15 || !/\d/.test(plate))
      return { ok: false, field: 'plate', error: 'Enter the plate number, for example KTN 123 QA.' }
  }
  const areaId = String(fd.get('areaId') ?? '')
  if (!areas.some((a) => a.id === areaId))
    return { ok: false, field: 'areaId', error: 'Choose the area you usually ride in.' }
  return { ok: true, rider: { vehicle, plate, areaId } }
}

/** A shop's six-digit rider code: null when none was typed, false when it cannot be one. */
export function parseShopCode(raw: FormDataEntryValue | null): string | null | false {
  const code = String(raw ?? '').replace(/\s+/g, '')
  if (!code) return null
  return /^\d{6}$/.test(code) ? code : false
}
