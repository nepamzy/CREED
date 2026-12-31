import { z } from 'zod'

const publicish = z.object({
  SITE_URL: z.url(),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(10),
  /** Creed's own key to its database, see `doorHeaders`. Empty until its fingerprint is stored there. */
  SUPABASE_DOOR_KEY: z.string().min(32).optional(),
})
const privileged = z.object({ SUPABASE_SERVICE_ROLE_KEY: z.string().min(10) })
/** Unset or unrecognised means `production`: features that must never run in production fail closed. */
const appEnvSchema = z.enum(['local', 'staging', 'production']).catch('production')

function parse<T extends z.ZodType>(schema: T, label: string): z.infer<T> {
  const r = schema.safeParse(process.env)
  if (!r.success) {
    // Names of the offending variables only - never values.
    const names = r.error.issues.map((i) => i.path.join('.')).join(', ')
    throw new Error(`Invalid ${label} environment configuration. Check: ${names}`)
  }
  return r.data
}

/** Variables needed for normal server-side requests. Fails fast, never prints values. */
export const serverEnv = () => parse(publicish, 'server')
/** Service-role key. Only call from server-only modules. */
export const serviceEnv = () => parse(privileged, 'service-role')

export type AppEnv = z.infer<typeof appEnvSchema>
export const appEnv = (): AppEnv => appEnvSchema.parse(process.env.APP_ENV)
/** The mock payment button/action exists ONLY when APP_ENV=local (the database flag is a second guard). */
export const mockPaymentsAllowed = () => appEnv() === 'local'

const PAYSTACK_DEFAULT_URL = 'https://api.paystack.co'
const PAYSTACK_KEY = /^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,}$/
/**
 * Paystack config. Fails closed (returns null, payments unavailable) unless PAYSTACK_SECRET_KEY is a well-formed key: the full key (`sk_…`)
 * or, better, a restricted one (`rk_…`) that can take payments and send them back but cannot transfer the balance to anybody.
 * A test key works everywhere; a LIVE key is accepted only when APP_ENV=production, so a live key pasted into a local or preview
 * environment can never move real money. A custom base URL (the local fake provider) is honoured only when APP_ENV=local.
 */
export function paystackConfig(): {
  secretKey: string
  /** `whsec_…`, if there is one: Paystack signs its messages with it as well, with the time in them. */
  webhookSecret: string | null
  /** Can we check who sends a message? Paystack never signs with a restricted key, so with one of those it takes the webhook secret. */
  hears: boolean
  baseUrl: string
  mode: 'test' | 'live'
} | null {
  const secretKey = process.env.PAYSTACK_SECRET_KEY ?? ''
  const [, kind, mode] = PAYSTACK_KEY.exec(secretKey) ?? []
  if (!mode || (mode === 'live' && appEnv() !== 'production')) return null
  const custom = process.env.PAYSTACK_BASE_URL
  const baseUrl = custom && appEnv() === 'local' ? custom.replace(/\/+$/, '') : PAYSTACK_DEFAULT_URL
  const webhook = process.env.PAYSTACK_WEBHOOK_SECRET ?? ''
  const webhookSecret = /^whsec_[A-Za-z0-9_-]{16,}$/.test(webhook) ? webhook : null
  return {
    secretKey,
    webhookSecret,
    hears: kind === 'sk' || webhookSecret !== null,
    baseUrl,
    mode: mode as 'test' | 'live',
  }
}

/**
 * The map service that knows the roads (openrouteservice, key OPENROUTESERVICE_API_KEY). Null without a key: maps then show a straight line
 * and prices count 1.3 times the straight line. Another address (the local stand-in) is honoured only when APP_ENV=local.
 */
export function roadsConfig(): { key: string; baseUrl: string; placesUrl: string } | null {
  const key = (process.env.OPENROUTESERVICE_API_KEY ?? '').trim()
  if (!/^[\x21-\x7e]{20,}$/.test(key)) return null
  const custom = appEnv() === 'local' ? process.env.ROADS_BASE_URL : undefined
  const at = (url: string) => url.replace(/\/+$/, '')
  return {
    key,
    baseUrl: at(custom || 'https://api.heigit.org/openrouteservice'),
    // names of places are a service of their own at the same company, not a part of the roads one
    placesUrl: custom ? `${at(custom)}/photon/v1` : 'https://api.heigit.org/photon/v1',
  }
}

/** 'live' only when a real-money key is configured in production; otherwise 'test'. Used to word the screens. */
export const paystackIsLive = () => paystackConfig()?.mode === 'live'

/**
 * Server-only secret from which pickup codes are derived (HMAC). Never stored in the database, never sent to the
 * browser. Missing, short or placeholder values throw: there is no fallback, so a misconfigured deployment cannot
 * silently use a predictable secret.
 */
export function pickupCodeSecret(): string {
  const v = process.env.PICKUP_CODE_SECRET ?? ''
  if (v.length < 32 || !/^[A-Za-z0-9+/=_-]+$/.test(v) || /replace-with|changeme|example/i.test(v)) {
    throw new Error('PICKUP_CODE_SECRET is missing or invalid (use at least 32 random characters)')
  }
  return v
}
