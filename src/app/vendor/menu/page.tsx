import type { Metadata } from 'next'
import { VENDOR_NAV } from '@/components/shells/nav-config'
import { NavMenu } from '@/components/shells/nav-menu'

export const metadata: Metadata = { title: 'More' }

export default function ShopMenu() {
  return <NavMenu title="More" items={VENDOR_NAV} />
}
