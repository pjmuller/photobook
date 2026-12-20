// What to draw where, for export and preflight. Pure; the worker executes it.
import { BLEED, COVER_WRAP, MAX_PAGES, MAX_PPI, MIN_PAGES, MIN_PPI, SHEET_H, SHEET_W, TARGET_PPI } from './spec'
import { coverGeometry, cropRect, layoutPage, type Crop, type Rect, type Size } from './layout'
import type { Album, CellRef, Photo } from './model'

export interface DrawOp {
  ref: CellRef
  file: string
  crop: Crop
  /** placement on the sheet, mm, top-left origin */
  dest: Rect
  /** output pixel size of the embedded JPEG */
  outW: number
  outH: number
  ppi: number
}

export interface SheetPlan { w: number; h: number; trimInset: number; ops: DrawOp[]; spine?: { text: string; rect: Rect } }

/** Keep native crop pixels up to 450 ppi; above that resample to 300 ppi. */
export function outputSize(crop: Crop, dest: Size): { outW: number; outH: number; ppi: number } {
  const ppi = crop.sw / (dest.w / 25.4)
  if (ppi <= MAX_PPI) return { outW: Math.max(1, Math.round(crop.sw)), outH: Math.max(1, Math.round(crop.sh)), ppi }
  const outW = Math.round((dest.w / 25.4) * TARGET_PPI)
  return { outW, outH: Math.max(1, Math.round((outW * crop.sh) / crop.sw)), ppi }
}

function op(ref: CellRef, photo: Photo, img: Size, dest: Rect): DrawOp {
  const crop = cropRect(img, dest, photo)
  return { ref, file: photo.file, crop, dest, ...outputSize(crop, dest) }
}

export type Dims = (file: string) => Size | undefined

export function interiorPlan(album: Album, dims: Dims): SheetPlan[] {
  return album.pages.map((page) => ({
    w: SHEET_W, h: SHEET_H, trimInset: BLEED,
    ops: layoutPage(page).flatMap((b) => {
      const photo = page.tracks[b.t].cells[b.c].photo
      const img = photo && dims(photo.file)
      if (!photo || !img) return []
      const dest = { ...b.bleed, x: b.bleed.x + BLEED, y: b.bleed.y + BLEED } // trim → sheet coords
      return [op({ kind: 'page', pageId: page.id, t: b.t, c: b.c }, photo, img, dest)]
    }),
  }))
}

export function coverPlan(album: Album, dims: Dims): SheetPlan {
  const g = coverGeometry(album.pages.length)
  const ops: DrawOp[] = []
  for (const side of ['back', 'front'] as const) {
    const photo = album.cover[side]
    const img = photo && dims(photo.file)
    if (photo && img) ops.push(op({ kind: 'cover', side }, photo, img, g[side]))
  }
  return { w: g.w, h: g.h, trimInset: COVER_WRAP, ops, spine: album.cover.spineText ? { text: album.cover.spineText, rect: g.spineRect } : undefined }
}

export interface Issue { level: 'block' | 'warn'; message: string; ref?: CellRef; pageIndex?: number }

/** Preflight before export. `exists` = file present in the folder. */
export function preflight(album: Album, dims: Dims, exists: (file: string) => boolean): Issue[] {
  const issues: Issue[] = []
  const n = album.pages.length
  if (n % 2 !== 0) issues.push({ level: 'block', message: `Page count ${n} is odd; the book needs an even number of pages.` })
  if (n < MIN_PAGES || n > MAX_PAGES) issues.push({ level: 'block', message: `Page count ${n} is outside ${MIN_PAGES}–${MAX_PAGES}.` })
  if (!album.cover.front) issues.push({ level: 'warn', message: 'Front cover has no photo.', ref: { kind: 'cover', side: 'front' } })
  if (!album.cover.back) issues.push({ level: 'warn', message: 'Back cover has no photo.', ref: { kind: 'cover', side: 'back' } })
  if (!album.cover.spineText.trim()) issues.push({ level: 'warn', message: 'Spine text is empty.' })
  const check = (ref: CellRef, photo: Photo | undefined, size: Size, label: string, pageIndex?: number) => {
    if (!photo) return void issues.push({ level: 'warn', message: `${label}: empty cell.`, ref, pageIndex })
    if (!exists(photo.file)) return void issues.push({ level: 'block', message: `${label}: missing file ${photo.file}.`, ref, pageIndex })
    const img = dims(photo.file)
    if (!img) return
    const ppi = cropRect(img, size, photo).sw / (size.w / 25.4)
    if (ppi < MIN_PPI) issues.push({ level: 'warn', message: `${label}: ${photo.file} prints at ${Math.round(ppi)} ppi (under ${MIN_PPI}).`, ref, pageIndex })
  }
  const g = coverGeometry(n)
  if (album.cover.front) check({ kind: 'cover', side: 'front' }, album.cover.front, g.front, 'Front cover')
  if (album.cover.back) check({ kind: 'cover', side: 'back' }, album.cover.back, g.back, 'Back cover')
  album.pages.forEach((page, i) =>
    layoutPage(page).forEach((b) => check({ kind: 'page', pageId: page.id, t: b.t, c: b.c }, page.tracks[b.t].cells[b.c].photo, b.bleed, `Page ${i + 1}`, i)),
  )
  return issues
}
