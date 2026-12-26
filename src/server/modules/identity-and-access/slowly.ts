/**
 * Waits until at least `ms` have passed since `started`. A wrong password and an address nobody has take the same time, and so do a new
 * account and one that is there already: the clock tells a stranger nothing.
 */
export async function atLeast(started: number, ms: number): Promise<void> {
  const left = started + ms - Date.now()
  if (left > 0) await new Promise((r) => setTimeout(r, left))
}
