/** A Nigerian mobile number, typed as 0803 123 4567 or +234 803 123 4567. Returns the number as +234XXXXXXXXXX, or null. */
export function normalizePhone(v: string): string | null {
  const d = v.replace(/[\s()-]/g, '')
  const m = /^(?:\+234|234|0)([789][01]\d{8})$/.exec(d)
  return m ? `+234${m[1]}` : null
}

/** +2348031234567 as people here write it: 0803 123 4567. */
export function showPhone(v: string): string {
  const m = /^\+234(\d{3})(\d{3})(\d{4})$/.exec(v)
  return m ? `0${m[1]} ${m[2]} ${m[3]}` : v
}
