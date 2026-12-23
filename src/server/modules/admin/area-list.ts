/** Reads lists that were pasted: one place on each line, with its spot on the map. */
export const MOST_LINES = 300
type Bad = { line: number; text: string }

const number = (v: string | undefined) => {
  const s = (v ?? '').trim()
  return /^-?\d{1,3}(\.\d+)?$/.test(s) ? Number(s) : null
}

/** The words and the two numbers on every line that is not empty. The numbers may stand anywhere, and none when they are not two. */
function* lines(raw: string) {
  for (const [i, text] of raw.split(/\r?\n/).entries()) {
    const parts = text
      // brackets around the numbers come along when a place is copied from a map
      .replace(/["]|[(]\s*(?=-?\d+[.,])|(?<=[.,]\s*\d+)\s*[)]/g, ' ')
      .split(/[,;\t]/)
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    if (parts.length === 0) continue
    if (/^(name|area|place|spot)$/i.test(parts[0]!)) continue // the titles of a sheet
    const [lat, lng, more] = parts.map(number).filter((n) => n !== null)
    const at = lat !== undefined && lng !== undefined && more === undefined ? { lat, lng } : null
    const words = parts.filter((p) => number(p) === null)
    yield { line: i + 1, text: text.trim().slice(0, 80), words, at }
  }
}

export type AreaLine = { line: number; name: string; zone: string; lat: number; lng: number }
/** Areas: the first words are the name, the next ones the part of Kaduna (or the one chosen for the whole list). */
export function readAreaList(raw: string, zone = ''): { rows: AreaLine[]; bad: Bad[] } {
  const rows: AreaLine[] = []
  const bad: Bad[] = []
  for (const { line, text, words, at } of lines(raw)) {
    const name = words[0] ?? ''
    const z = (words.slice(1).join(' ') || zone).trim()
    if (!at || name.length < 2 || z.length < 2) bad.push({ line, text })
    else rows.push({ line, name: name.slice(0, 60), zone: z.slice(0, 40), ...at })
  }
  return { rows, bad }
}

export type SpotLine = { line: number; name: string; how: string | null; lat: number; lng: number }
/** Pickup spots of one area: the first words are the name, the others say how to find it. */
export function readSpotList(raw: string): { rows: SpotLine[]; bad: Bad[] } {
  const rows: SpotLine[] = []
  const bad: Bad[] = []
  for (const { line, text, words, at } of lines(raw)) {
    const name = words[0] ?? ''
    const how = words.slice(1).join(', ')
    if (!at || name.length < 3) bad.push({ line, text })
    else rows.push({ line, name: name.slice(0, 80), how: how.slice(0, 200) || null, ...at })
  }
  return { rows, bad }
}
