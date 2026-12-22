import type { ReactNode } from 'react'
import { CustomerLayout } from '@/components/shells/customer-layout'

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <CustomerLayout prefix="/account">{children}</CustomerLayout>
}
