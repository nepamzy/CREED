import { policyFor, type AppRole } from '@/server/modules/identity-and-access/policy'
import type { NavItem } from './nav-config'

/** Whether somebody with these roles may open a page. The page still checks for itself. */
export function mayOpen(href: string, roles: readonly AppRole[]): boolean {
  const need = policyFor(href.replace(/[?#].*$/, ''))?.requirement.roles
  return !need || need.some((r) => roles.includes(r))
}

/** The entries of a menu that somebody with these roles may open. */
export const navFor = (items: NavItem[], roles: readonly AppRole[]): NavItem[] =>
  items.filter((i) => mayOpen(i.href, roles))
