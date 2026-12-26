'use server'
import { crowdLimit } from '@/server/modules/identity-and-access/security'
import { getProduct } from './queries'
import type { ProductPage } from './types'

/** What somebody can choose on an item, for the panel that opens on its card. The same as its public page shows, and kept the same way. */
export async function quickLook(id: string): Promise<ProductPage['product'] | null> {
  if (!(await crowdLimit('quick-look', 60, 3000))) return null
  return (await getProduct(String(id), null))?.product ?? null
}
