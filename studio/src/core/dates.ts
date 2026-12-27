// When a photo was taken. Downloading or copying a folder resets the file dates, and messaging apps strip the embedded
// date, so the file date comes last. All dates are wall-clock time where the photo was taken; time zones are ignored.

/** How `date` is known: to the second, only the day, the day it was last edited, or just the date of the file. */
export type Dated = 'time' | 'day' | 'edited' | 'file'
export interface PhotoDate { date: number; dated: Dated }

/** Embedded date strings, EXIF ("2022:08:27 21:02:11") or XMP ("2022-08-27T21:02:11+02:00"). */
export interface EmbeddedDates { taken?: unknown; digitized?: unknown; dateCreated?: unknown; fileCreated?: unknown; edited?: unknown[] }

/** Local ms, or null when the parts are no real date (31 February, 0000:00:00). */
function local(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number | null {
  const t = new Date(y, mo - 1, d, h, mi, s)
  const real = y >= 1800 && t.getMonth() === mo - 1 && t.getDate() === d && h < 24 && mi < 60 && s < 60
  return real ? +t : null
}
const endOfDay = (ms: number) => new Date(ms).setHours(23, 59, 59, 0)

function parseTag(v: unknown): PhotoDate | null {
  const m = typeof v === 'string' && /^(\d{4})[:-](\d\d)[:-](\d\d)(?:[ T](\d\d):(\d\d)(?::(\d\d))?)?/.exec(v)
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0))
  const ms = local(y, mo, d, h, mi, s)
  if (ms === null) return null
  return m[4] === undefined ? { date: endOfDay(ms), dated: 'day' } : { date: ms, dated: 'time' }
}

// IMG_20220104_120957, 2022-01-04 12.09.57, IMG-20220305-WA0001 (WhatsApp: only the day it was sent)
const NAMED = /(?<!\d)((?:19|20)\d\d)([-_.]?)(\d\d)\2(\d\d)(?:(?:[ _T-]*|\s+at\s+)([01]\d|2[0-3])([-_.:]?)([0-5]\d)\6([0-5]\d)(?!\s*[ap]m)|(?!\d))/gi
const EPOCH = /(?<!\d)(1\d{12})(?!\d)/ // 1662475526858.jpg: ms since 1970, from messaging apps

export function dateFromName(name: string, now = Date.now()): PhotoDate | null {
  for (const m of name.matchAll(NAMED)) {
    const day = local(+m[1], +m[3], +m[4])
    if (day === null || day > now) continue
    return m[5] ? { date: local(+m[1], +m[3], +m[4], +m[5], +m[7], +m[8])!, dated: 'time' } : { date: endOfDay(day), dated: 'day' }
  }
  const e = EPOCH.exec(name)
  return e && +e[1] <= now ? { date: +e[1], dated: 'time' } : null
}

export function photoDate(name: string, tags: EmbeddedDates, mtime: number, now = Date.now()): PhotoDate {
  const taken = parseTag(tags.taken) ?? parseTag(tags.digitized) ?? parseTag(tags.dateCreated) ?? dateFromName(name, now) ?? parseTag(tags.fileCreated)
  if (taken) return taken
  // Not when it was taken, but never before it: a photographer's batch lands near its day, in the order of its names.
  const edits = (tags.edited ?? []).map(parseTag).filter((e) => e !== null).map((e) => endOfDay(e.date))
  const edited = Math.min(...edits)
  return edits.length && edited < mtime ? { date: edited, dated: 'edited' } : { date: mtime, dated: 'file' }
}

export const byDate = (a: { date: number; name: string }, b: { date: number; name: string }) =>
  a.date - b.date || a.name.localeCompare(b.name, undefined, { numeric: true })

/** For captions; says so when the date is not the day the photo was taken. */
export function dateText({ date, dated }: PhotoDate, withTime = false): string {
  const day = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' } as const
  const text = new Date(date).toLocaleString(undefined, withTime && dated === 'time' ? { ...day, hour: '2-digit', minute: '2-digit' } : day)
  return dated === 'edited' ? `Date unknown, edited ${text}` : dated === 'file' ? `Date unknown, file from ${text}` : text
}
