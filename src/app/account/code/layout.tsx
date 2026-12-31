import type { ReactNode } from 'react'
import { enforceRoutePolicy } from '@/server/modules/identity-and-access/guard'

/** For customers and shops: a rider is sent back to their own area. */
export default async function Layout({ children }: { children: ReactNode }) {
  await enforceRoutePolicy('/account/code')
  return children
}
