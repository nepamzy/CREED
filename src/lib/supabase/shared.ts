/**
 * The session cookie. Supabase's own name for it contains the address of the database project; this one says nothing. With `__Host-`
 * a browser takes it over https only, from exactly this site and for the whole site, so no other address can plant or replace it.
 */
export const SESSION_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-creed-session' : 'creed-session'

/** The browser never talks to Supabase directly, so the session cookies are HttpOnly: no script on a page can read them. */
export const SESSION_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
}

/**
 * Creed's own key to its database, next to the project's keys. Once its fingerprint is stored in the database
 * (`app_private.door_keys`), a question without it is refused, so a leaked project key alone opens nothing.
 */
export const doorHeaders = (): Record<string, string> => {
  const key = process.env.SUPABASE_DOOR_KEY
  return key ? { 'x-creed-door': key } : {}
}
