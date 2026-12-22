import type { ReactNode } from 'react'
import { StoreShell } from '@/components/shells/store-shell'

export default function PublicLayout({ children }: { children: ReactNode }) {
  return <StoreShell>{children}</StoreShell>
}
