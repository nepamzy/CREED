/** A birthday, asked for when somebody opens an account: Creed is for people of 18 and older. */
export const MIN_AGE = 18
export const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const pad = (n: number) => String(n).padStart(2, '0')

/** Today in Nigeria, as 2026-12-31. */
export const lagosToday = (now = new Date()) =>
  new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10)

/** How many birthdays somebody has had on a day. */
export function ageOn(birthday: string, today = lagosToday()): number {
  const years = Number(today.slice(0, 4)) - Number(birthday.slice(0, 4))
  return today.slice(5) < birthday.slice(5) ? years - 1 : years
}

/** Turns the three boxes into one date, or says what is wrong with them. */
export function parseBirthday(
  box: { day: string; month: string; year: string },
  today = lagosToday(),
): { ok: true; birthday: string } | { ok: false; error: string } {
  const [d, m, y] = [box.day, box.month, box.year].map((v) =>
    /^\s*\d+\s*$/.test(v) ? Number(v) : 0,
  ) as [number, number, number]
  if (!d || !m || !y) return { ok: false, error: 'Enter the day, month and year you were born.' }
  if (y < 1900 || y > Number(today.slice(0, 4)))
    return { ok: false, error: 'Check the year. Write all four numbers, for example 1998.' }
  const date = new Date(Date.UTC(y, m - 1, d))
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d)
    return { ok: false, error: 'That day does not exist. Check the day and the month.' }
  const birthday = `${y}-${pad(m)}-${pad(d)}`
  if (ageOn(birthday, today) < MIN_AGE)
    return { ok: false, error: `You have to be ${MIN_AGE} or older to use Creed.` }
  return { ok: true, birthday }
}

/** 14 March 1998 */
export const showBirthday = (birthday: string) =>
  `${Number(birthday.slice(8, 10))} ${MONTHS[Number(birthday.slice(5, 7)) - 1]} ${birthday.slice(0, 4)}`
