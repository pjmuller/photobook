// Overview layout: every photo uncropped in rows of one height. Days get a label and a wide gap, moments within a
// day (a pause in the shooting) a smaller one. Pure, so the view can draw only the rows on screen.
export interface GalleryPhoto { name: string; date: number; w: number; h: number }
export interface GalleryItem<P> { p: P; x: number; y: number; w: number; h: number; /** first photo of a day */ day: boolean }

export const ROW_H = 96
export const GAP = 6
export const MOMENT_GAP = 22
export const DAY_GAP = 40
export const LABEL = 24
export const MOMENT_MS = 60 * 60_000

const dayKey = (ms: number) => new Date(ms).toDateString()

/** `photos` in date order. A row leaves room for a label only when a day starts in it. */
export function galleryLayout<P extends GalleryPhoto>(photos: P[], width: number): { items: GalleryItem<P>[]; height: number } {
  const items: GalleryItem<P>[] = []
  const widthOf = (p: P) => Math.min(width, Math.round((ROW_H * p.w) / p.h))
  let row: GalleryItem<P>[] = []
  let x = 0
  let y = 0
  const endRow = () => {
    if (!row.length) return
    const top = row.some((i) => i.day) ? LABEL : 0
    for (const i of row) i.y = y + top
    items.push(...row)
    y += top + ROW_H + GAP
    row = []
    x = 0
  }
  photos.forEach((p, n) => {
    const prev = photos[n - 1]
    const next = photos[n + 1]
    const w = widthOf(p)
    const day = !prev || dayKey(prev.date) !== dayKey(p.date)
    const moment = !day && p.date - prev.date > MOMENT_MS
    const gap = !row.length ? 0 : day ? DAY_GAP : moment ? MOMENT_GAP : GAP
    // a day never starts with a single photo at the end of a row
    const need = day && next && dayKey(next.date) === dayKey(p.date) ? w + GAP + widthOf(next) : w
    if (row.length && x + gap + need > width) endRow()
    else x += gap
    if (!row.length && moment) y += MOMENT_GAP - GAP // the pause falls between two rows
    row.push({ p, x, y: 0, w, h: ROW_H, day })
    x += w
  })
  endRow()
  return { items, height: Math.max(0, y - GAP) }
}
