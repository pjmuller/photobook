// Read-only import of the old app's album.json (photobook_version 2.0). The source file is never written.
import { LAYOUTS, SCHEMA, newId, type Album, type Cell, type Layout, type Page, type Photo } from './model'

interface V2Cell { width?: number; height?: number; path?: string; focalPoint?: { x: number; y: number }; zoom?: number }
interface V2Page { id?: string; layout: Layout; rows?: { height: number; cells: V2Cell[] }[]; columns?: { width: number; cells: V2Cell[] }[] }

function norm(values: number[]): number[] {
  const safe = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 1))
  const sum = safe.reduce((a, b) => a + b, 0)
  return safe.map((v) => v / sum)
}

function photoOf(c: V2Cell): Photo | undefined {
  if (!c.path) return undefined
  const clamp = (v: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v! : d))
  return { file: c.path, fx: clamp(c.focalPoint?.x, 0, 1, 0.5), fy: clamp(c.focalPoint?.y, 0, 1, 0.5), zoom: clamp(c.zoom, 1, 3, 1) }
}

function convertPage(p: V2Page): Page {
  if (!(p.layout in LAYOUTS)) throw new Error(`Unknown layout ${p.layout}`)
  const rows = LAYOUTS[p.layout].axis === 'rows'
  const src = rows ? p.rows : p.columns
  if (!src || src.length !== LAYOUTS[p.layout].counts.length) throw new Error(`Page ${p.id}: tracks do not match layout ${p.layout}`)
  const tw = norm(src.map((t) => (rows ? (t as { height: number }).height : (t as { width: number }).width)))
  return {
    id: p.id ?? newId(),
    layout: p.layout,
    tracks: src.map((t, i) => {
      const cw = norm(t.cells.map((c) => (rows ? c.width : c.height) ?? 1))
      return {
        weight: tw[i],
        cells: t.cells.map((c, j): Cell => {
          const photo = photoOf(c)
          return photo ? { weight: cw[j], photo } : { weight: cw[j] }
        }),
      }
    }),
  }
}

const singlePhoto = (p: Page) => p.layout === '1' && p.tracks[0].cells[0].photo

export function isV2(data: unknown): boolean {
  return !!data && typeof data === 'object' && (data as Record<string, unknown>).photobook_version === '2.0'
}

/**
 * Old first/last page become the cover only when both are single-photo layout-1 pages.
 * Odd page counts are kept (preflight flags them); nothing is trimmed.
 */
export function migrateV2(data: unknown): Album {
  const o = data as { pages?: V2Page[] }
  if (!Array.isArray(o.pages)) throw new Error('album.json has no pages')
  let pages = o.pages.map(convertPage)
  const cover: Album['cover'] = { spineText: '' }
  if (pages.length >= 2 && singlePhoto(pages[0]) && singlePhoto(pages[pages.length - 1])) {
    cover.front = pages[0].tracks[0].cells[0].photo
    cover.back = pages[pages.length - 1].tracks[0].cells[0].photo
    pages = pages.slice(1, -1)
  }
  return { schema: SCHEMA, albumId: newId(), revision: 0, savedAt: new Date().toISOString(), cover, pages }
}
