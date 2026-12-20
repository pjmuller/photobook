// Fotofabriek hardcover 35×29 cm landscape. All lengths in millimetres.
export const TRIM_W = 350
export const TRIM_H = 290
export const BLEED = 3
export const SHEET_W = TRIM_W + 2 * BLEED // 356
export const SHEET_H = TRIM_H + 2 * BLEED // 296
export const GUTTER = 3.5
export const MIN_CELL = 40
export const SNAP_MM = 5

export const MIN_PAGES = 24
export const MAX_PAGES = 200

// Cover sheet: 19 wrap | 347 back | 10 hinge | spine | 10 hinge | 347 front | 19 wrap; height 335.
export const COVER_H = 335
export const COVER_WRAP = 19
export const COVER_PANEL = 347
export const COVER_HINGE = 10
export const COVER_BASE_W = 2 * COVER_WRAP + 2 * COVER_PANEL + 2 * COVER_HINGE // 752

export const MIN_PPI = 200
export const MAX_PPI = 450
export const TARGET_PPI = 300
export const MIN_ZOOM = 1
export const MAX_ZOOM = 3

// Spine width (mm) keyed by interior page count (pages, not sheets).
const SPINE_TABLE: [number, number, number][] = [
  [24, 34, 6], [36, 46, 7], [48, 60, 8], [62, 70, 9], [72, 82, 10], [84, 98, 11],
  [100, 114, 12], [116, 126, 13], [128, 138, 14], [140, 154, 15], [156, 170, 16],
  [172, 186, 17], [188, 196, 18], [198, 200, 19],
]

/** Spine in mm for an interior page count; clamps outside 24–200, rounds odd counts up. */
export function spineMm(pages: number): number {
  const p = Math.min(MAX_PAGES, Math.max(MIN_PAGES, pages + (pages % 2)))
  for (const [lo, hi, mm] of SPINE_TABLE) if (p >= lo && p <= hi) return mm
  return SPINE_TABLE[SPINE_TABLE.length - 1][2]
}

export function coverWidth(pages: number): number {
  return COVER_BASE_W + spineMm(pages)
}

export const MM_PER_INCH = 25.4
export const PT_PER_MM = 72 / MM_PER_INCH
