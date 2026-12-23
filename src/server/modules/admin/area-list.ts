/** Reads a list of areas that was pasted: one place on each line, with its zone (or the zone chosen for the whole list) and its spot on the map. */
export type AreaLine = { line: number; name: string; zone: string; lat: number; lng: number }
export type AreaList = { rows: AreaLine[]; bad: { line: number; text: string }[] }
export const MOST_AREAS = 300

const number = (v: string | undefined) => {
  const s = (v ?? '').trim()
  return /^-?\d{1,3}(\.\d+)?$/.test(s) ? Number(s) : null
}

export function readAreaList(raw: string, zone = ''): AreaList {
  const out: AreaList = { rows: [], bad: [] }
  raw.split(/\r?\n/).forEach((text, i) => {
    const line = i + 1
    // brackets come along when a place is copied from a map
    const parts = text
      .replace(/[()"]/g, ' ')
      .split(/[,;\t]/)
      .map((p) => p.trim())
      .filter(Boolean)
    if (parts.length === 0) return
    if (/^(name|area|place)$/i.test(parts[0]!)) return // the titles of a sheet
    const lng = number(parts.at(-1))
    const lat = number(parts.at(-2))
    const name = parts[0]!
    const own = parts.slice(1, -2).join(' ')
    const z = (own || zone).trim()
    if (parts.length < 3 || lat === null || lng === null || name.length < 2 || z.length < 2)
      out.bad.push({ line, text: text.trim().slice(0, 80) })
    else out.rows.push({ line, name: name.slice(0, 60), zone: z.slice(0, 40), lat, lng })
  })
  return out
}
