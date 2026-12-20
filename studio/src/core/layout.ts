import { BLEED, COVER_H, GUTTER, MIN_CELL, SNAP_MM, TRIM_H, TRIM_W, coverWidth, spineMm } from './spec'
import { LAYOUTS, type CellRef, type Page, type Photo } from './model'

/** Rectangle in mm. Page rects use trim coordinates (0,0 = top-left of the 350×290 trim). */
export interface Rect { x: number; y: number; w: number; h: number }

export interface CellBox {
  t: number
  c: number
  /** visible part inside the trim */
  rect: Rect
  /** rect extended 3 mm into the bleed where it touches a page edge; the crop is solved for this */
  bleed: Rect
}

const EPS = 1e-6

/** Split `total` minus gutters into sizes proportional to weights. */
export function splitSizes(total: number, weights: number[]): number[] {
  const avail = total - (weights.length - 1) * GUTTER
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map((w) => (avail * w) / sum)
}

export function extendToBleed(r: Rect): Rect {
  let { x, y, w, h } = r
  if (x < EPS) { x -= BLEED; w += BLEED }
  if (y < EPS) { y -= BLEED; h += BLEED }
  if (x + w > TRIM_W - EPS) w += BLEED
  if (y + h > TRIM_H - EPS) h += BLEED
  return { x, y, w, h }
}

/** The one layout function: page → cell rects in mm. Editor and PDF both use it. */
export function layoutPage(page: Page): CellBox[] {
  const rows = LAYOUTS[page.layout].axis === 'rows'
  const across = rows ? TRIM_H : TRIM_W // dimension the tracks divide
  const along = rows ? TRIM_W : TRIM_H // dimension the cells divide
  const trackSizes = splitSizes(across, page.tracks.map((t) => t.weight))
  const out: CellBox[] = []
  let a = 0
  page.tracks.forEach((track, t) => {
    const cellSizes = splitSizes(along, track.cells.map((c) => c.weight))
    let b = 0
    cellSizes.forEach((size, c) => {
      const rect = rows ? { x: b, y: a, w: size, h: trackSizes[t] } : { x: a, y: b, w: trackSizes[t], h: size }
      out.push({ t, c, rect, bleed: extendToBleed(rect) })
      b += size + GUTTER
    })
    a += trackSizes[t] + GUTTER
  })
  return out
}

/** Gutter handles for a page: between tracks, and between cells inside a track. Positions in trim mm. */
export interface Gutter {
  kind: 'track' | 'cell'
  t: number // track index (for 'track': gutter after track t)
  c: number // cell index (for 'cell': gutter after cell c in track t), -1 for track gutters
  vertical: boolean // true = the gutter line runs vertically (drag horizontally)
  rect: Rect
}

export function pageGutters(page: Page): Gutter[] {
  const rows = LAYOUTS[page.layout].axis === 'rows'
  const boxes = layoutPage(page)
  const out: Gutter[] = []
  for (let t = 0; t < page.tracks.length - 1; t++) {
    const r = boxes.find((b) => b.t === t)!.rect
    const pos = rows ? r.y + r.h : r.x + r.w
    out.push({
      kind: 'track', t, c: -1, vertical: !rows,
      rect: rows ? { x: 0, y: pos, w: TRIM_W, h: GUTTER } : { x: pos, y: 0, w: GUTTER, h: TRIM_H },
    })
  }
  for (const b of boxes) {
    if (b.c >= page.tracks[b.t].cells.length - 1) continue
    const r = b.rect
    out.push({
      kind: 'cell', t: b.t, c: b.c, vertical: rows,
      rect: rows ? { x: r.x + r.w, y: r.y, w: GUTTER, h: r.h } : { x: r.x, y: r.y + r.h, w: r.w, h: GUTTER },
    })
  }
  return out
}

/**
 * Move one gutter by `delta` mm (positive = right/down) from the page's current state.
 * Keeps both neighbours ≥ MIN_CELL; cell gutters snap to the matching gutters of other tracks.
 * Returns new weights for the affected list (normalised to sum 1).
 */
export function resizeWeights(page: Page, g: Pick<Gutter, 'kind' | 't' | 'c'>, delta: number, snap = true): number[] {
  const rows = LAYOUTS[page.layout].axis === 'rows'
  const total = g.kind === 'track' ? (rows ? TRIM_H : TRIM_W) : rows ? TRIM_W : TRIM_H
  const weights = g.kind === 'track' ? page.tracks.map((t) => t.weight) : page.tracks[g.t].cells.map((c) => c.weight)
  const i = g.kind === 'track' ? g.t : g.c
  const sizes = splitSizes(total, weights)
  const pair = sizes[i] + sizes[i + 1]
  const before = sizes.slice(0, i).reduce((s, v) => s + v + GUTTER, 0)
  let pos = before + sizes[i] + delta // left/top edge of the gutter
  if (snap && g.kind === 'cell') {
    let best = Infinity
    page.tracks.forEach((tr, t) => {
      if (t === g.t) return
      const s = splitSizes(total, tr.cells.map((c) => c.weight))
      let acc = 0
      for (let k = 0; k < s.length - 1; k++) {
        acc += s[k]
        if (Math.abs(acc - pos) < Math.abs(best - pos)) best = acc
        acc += GUTTER
      }
    })
    if (Math.abs(best - pos) <= SNAP_MM) pos = best
  }
  let first = pos - before
  first = Math.min(pair - MIN_CELL, Math.max(MIN_CELL, first))
  const next = [...sizes]
  next[i] = first
  next[i + 1] = pair - first
  const sum = next.reduce((a, b) => a + b, 0)
  return next.map((v) => v / sum)
}

// ---------- cover ----------

export interface CoverGeometry {
  w: number
  h: number
  spine: number
  /** spine strip in cover mm */
  spineRect: Rect
  back: Rect
  front: Rect
}

/** Back image spans (W − spine)/2, front image spans (W + spine)/2: the spine belongs to the front. */
export function coverGeometry(pageCount: number): CoverGeometry {
  const w = coverWidth(pageCount)
  const spine = spineMm(pageCount)
  const split = (w - spine) / 2
  return {
    w, h: COVER_H, spine,
    spineRect: { x: split, y: 0, w: spine, h: COVER_H },
    back: { x: 0, y: 0, w: split, h: COVER_H },
    front: { x: split, y: 0, w: w - split, h: COVER_H },
  }
}

/** mm size of the area the photo for `ref` is cropped to (bleed included). */
export function cellSize(pages: Page[], ref: CellRef): Rect | null {
  if (ref.kind === 'cover') return coverGeometry(pages.length)[ref.side]
  const page = pages.find((p) => p.id === ref.pageId)
  if (!page) return null
  return layoutPage(page).find((b) => b.t === ref.t && b.c === ref.c)?.bleed ?? null
}

// ---------- crop ----------

export interface Size { w: number; h: number }
export interface Crop { sx: number; sy: number; sw: number; sh: number }

/** The only crop function: upright image px, target rect (any unit), photo intent → source rect in image px. */
export function cropRect(img: Size, target: Size, photo: Pick<Photo, 'fx' | 'fy' | 'zoom'>): Crop {
  const ar = target.w / target.h
  let bw: number, bh: number
  if (img.w / img.h > ar) { bh = img.h; bw = img.h * ar } else { bw = img.w; bh = img.w / ar }
  const zoom = Math.min(3, Math.max(1, photo.zoom))
  const sw = bw / zoom
  const sh = bh / zoom
  const sx = Math.min(img.w - sw, Math.max(0, photo.fx * img.w - sw / 2))
  const sy = Math.min(img.h - sh, Math.max(0, photo.fy * img.h - sh / 2))
  return { sx, sy, sw, sh }
}

/** Effective print resolution of a placement. */
export function effectivePpi(img: Size, target: Size, photo: Pick<Photo, 'fx' | 'fy' | 'zoom'>): number {
  return cropRect(img, target, photo).sw / (target.w / 25.4)
}

/** Clamp the focal point so the crop centred on it lies inside the image (keeps stored intent honest). */
export function clampFocal(img: Size, target: Size, photo: Photo): Photo {
  const c = cropRect(img, target, photo)
  return { ...photo, fx: (c.sx + c.sw / 2) / img.w, fy: (c.sy + c.sh / 2) / img.h }
}
