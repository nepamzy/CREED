import 'server-only'
import { cache } from 'react'
import { headers } from 'next/headers'
import { forbidden, redirect } from 'next/navigation'
import { logger } from '@/lib/logger'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import {
  ANONYMOUS,
  experienceOf,
  homeFor,
  isPrivilegedRole,
  ROUTE_POLICIES,
  decideAccess,
  safeNextPath,
  type AccessRequirement,
  type AppRole,
  type Decision,
  type Principal,
} from './policy'
import { sha256Hex } from './security'
import { loadSession, sessionIsOver } from './session'

/** Who is asking, and what the frame of every page shows about them. */
export type Me = {
  who: Principal
  email: string | null
  /** An opaque tag for who is signed in on this device (not the id itself). */
  viewer: string | null
  /** The newest unread message, and how many there are (at most 100). */
  bell: string | null
  unread: number
  /** Pieces in the cart. */
  cart: number
  saved: string[]
  follows: string[]
  /** The database did not answer. Pages that need a person say so; public pages carry on without the numbers. */
  failed: boolean
}
const NOBODY: Me = {
  who: ANONYMOUS,
  email: null,
  viewer: null,
  bell: null,
  unread: 0,
  cart: 0,
  saved: [],
  follows: [],
  failed: false,
}

/** Creed's own team types the code from the authenticator again after half a day. The database says the same (`is_aal2`). */
const TEAM_CODE_LASTS = 12 * 60 * 60

/** One question to the database for each page, for everybody who needs to know who is there. */
export const loadMe = cache(async (): Promise<Me> => {
  const s = await loadSession()
  if (!s) return NOBODY
  const { data, error } = await (await createSupabaseServerClient()).rpc('who_am_i')
  if (sessionIsOver(error)) return NOBODY
  if (error) logger.error('who_am_i failed', { sqlstate: error.code })
  const me = (data ?? {}) as Partial<Me> & { roles?: AppRole[]; factor?: boolean }
  const roles = me.roles ?? []
  const tooOld =
    roles.some(isPrivilegedRole) &&
    (s.codeAt ?? 0) < Math.floor(Date.now() / 1000) - TEAM_CODE_LASTS
  return {
    who: {
      authenticated: true,
      userId: s.userId,
      roles,
      aal: tooOld ? 'aal1' : s.aal,
      hasVerifiedFactor: me.factor === true || s.aal === 'aal2',
    },
    email: s.email,
    viewer: sha256Hex(`creed-viewer:${s.userId}`).slice(0, 16),
    bell: me.bell ?? null,
    unread: me.unread ?? 0,
    cart: me.cart ?? 0,
    saved: me.saved ?? [],
    follows: me.follows ?? [],
    failed: error !== null,
  }
})
export const loadPrincipal = async (): Promise<Principal> => (await loadMe()).who
/** The signed-in person's e-mail address, for the account menu. */
export const signedInEmail = async () => (await loadMe()).email ?? undefined

async function currentPath(): Promise<string> {
  return safeNextPath((await headers()).get('x-pathname'))
}

/** For pages/layouts: redirects to login / MFA, or renders the 403 page. */
async function requireAuth(req: AccessRequirement): Promise<Principal> {
  const { who, failed } = await loadMe()
  // "not allowed" would be wrong: we do not know who this is. The error page offers to try again.
  if (failed) throw new Error('the database did not say who this is')
  const d = decideAccess(req, who)
  if (d.allow) return who
  const next = encodeURIComponent(await currentPath())
  switch (d.action) {
    case 'login':
      redirect(`/login?next=${next}`)
    case 'mfa-enroll':
      redirect(`/mfa/enroll?next=${next}`)
    case 'mfa-challenge':
      redirect(`/mfa/challenge?next=${next}`)
    case 'go-home':
      redirect(homeFor(experienceOf(who)))
    case 'forbidden':
      forbidden()
  }
}

/** For server actions/handlers: returns a decision instead of redirecting. */
export async function checkAccess(
  req: AccessRequirement,
): Promise<{ who: Principal; decision: Decision }> {
  const who = await loadPrincipal()
  return { who, decision: decideAccess(req, who) }
}

/** Enforce the central route policy for a prefix; every protected segment layout must call this. */
export async function enforceRoutePolicy(prefix: string): Promise<Principal> {
  const policy = ROUTE_POLICIES.find((p) => p.prefix === prefix)
  if (!policy) throw new Error(`No route policy registered for ${prefix}`)
  return requireAuth(policy.requirement)
}
