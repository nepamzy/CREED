/** How many, the way people say it: 2.5 is "2½". What is sold by the half is counted in half pieces, so every number stays a whole one. */
export function amount(n: number): string {
  const whole = Math.floor(n)
  if (n - whole < 0.5) return String(whole)
  return whole === 0 ? '½' : `${whole}½`
}
/** The same for a count of half pieces, or of whole ones. */
export const pieces = (count: number, halves = false) => amount(halves ? count / 2 : count)
