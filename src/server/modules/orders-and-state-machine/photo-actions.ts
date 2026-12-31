'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { loadPrincipal } from '@/server/modules/identity-and-access/guard'
import { dbFailed, failed, text, type ActionState } from '@/server/modules/shared/action-helpers'
import { jpegFrom } from '@/server/modules/vendors-and-catalogue/my-shop'

const PHOTO_BYTES = 150_000

/** Saves a photo of a parcel. Who may take which, and when, is for the database to say. */
export async function saveParcelPhotoAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  if (!(await loadPrincipal())) return failed('Sign in again, then take the photo.')
  const order = text(fd, 'orderId', 40)
  const stage = text(fd, 'stage', 10)
  const jpeg = jpegFrom(fd.get('photo'), PHOTO_BYTES)
  if (!z.uuid().safeParse(order).success || !jpeg)
    return failed('That photo did not arrive. Take it again.')
  const sb = await createSupabaseServerClient()
  const { error } = await sb.rpc('delivery_photo_save', {
    p_order: order,
    p_stage: stage,
    p_jpeg: jpeg,
  })
  if (error) return dbFailed(error, 'We could not save the photo. Try again.')
  revalidatePath(`/orders/${order}`)
  revalidatePath('/rider')
  revalidatePath('/vendor', 'layout')
  return { ok: true, message: 'Photo saved.' }
}
