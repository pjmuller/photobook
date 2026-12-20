export const SCHEMA = 3
export const FILE_NAME = 'photobook.json'

export type Layout = '1' | '2-2' | '2-3' | '3-2' | '1-1' | '1-2' | '2-1'

/** Cells per track. Row layouts stack rows top→bottom; column layouts place columns left→right. */
export const LAYOUTS: Record<Layout, { axis: 'rows' | 'columns'; counts: number[] }> = {
  '1': { axis: 'rows', counts: [1] },
  '2-2': { axis: 'rows', counts: [2, 2] },
  '2-3': { axis: 'rows', counts: [2, 3] },
  '3-2': { axis: 'rows', counts: [3, 2] },
  '1-1': { axis: 'columns', counts: [1, 1] },
  '1-2': { axis: 'columns', counts: [1, 2] },
  '2-1': { axis: 'columns', counts: [2, 1] },
}
export const LAYOUT_NAMES = Object.keys(LAYOUTS) as Layout[]

/** focal point 0..1 in upright image space; zoom 1–3 (1 = cover). */
export interface Photo { file: string; fx: number; fy: number; zoom: number }
export interface Cell { weight: number; photo?: Photo }
export interface Track { weight: number; cells: Cell[] }
export interface Page { id: string; layout: Layout; tracks: Track[] }
export interface Cover { front?: Photo; back?: Photo; spineText: string }

export interface Album {
  schema: number
  albumId: string
  revision: number
  savedAt: string
  cover: Cover
  pages: Page[]
}

export type CellRef =
  | { kind: 'page'; pageId: string; t: number; c: number }
  | { kind: 'cover'; side: 'front' | 'back' }

export function refKey(r: CellRef): string {
  return r.kind === 'cover' ? `cover:${r.side}` : `${r.pageId}:${r.t}:${r.c}`
}

export function parseRef(key: string): CellRef | null {
  const parts = key.split(':')
  if (parts[0] === 'cover' && (parts[1] === 'front' || parts[1] === 'back')) return { kind: 'cover', side: parts[1] }
  if (parts.length === 3) return { kind: 'page', pageId: parts[0], t: Number(parts[1]), c: Number(parts[2]) }
  return null
}

export function newId(): string {
  return crypto.randomUUID()
}

export function createPage(layout: Layout, id = newId()): Page {
  const { counts } = LAYOUTS[layout]
  return {
    id,
    layout,
    tracks: counts.map((n) => ({ weight: 1 / counts.length, cells: Array.from({ length: n }, () => ({ weight: 1 / n })) })),
  }
}

export function createAlbum(pageCount = 24): Album {
  return {
    schema: SCHEMA,
    albumId: newId(),
    revision: 0,
    savedAt: new Date(0).toISOString(),
    cover: { spineText: '' },
    pages: Array.from({ length: pageCount }, (_, i) => createPage(i % 2 === 0 ? '3-2' : '2-3')),
  }
}

export function getPhoto(album: Album, ref: CellRef): Photo | undefined {
  if (ref.kind === 'cover') return album.cover[ref.side]
  return album.pages.find((p) => p.id === ref.pageId)?.tracks[ref.t]?.cells[ref.c]?.photo
}

export function* allPlacements(album: Album): Generator<{ ref: CellRef; photo: Photo }> {
  for (const side of ['front', 'back'] as const) {
    const photo = album.cover[side]
    if (photo) yield { ref: { kind: 'cover', side }, photo }
  }
  for (const page of album.pages)
    for (let t = 0; t < page.tracks.length; t++)
      for (let c = 0; c < page.tracks[t].cells.length; c++) {
        const photo = page.tracks[t].cells[c].photo
        if (photo) yield { ref: { kind: 'page', pageId: page.id, t, c }, photo }
      }
}

export function usedFiles(album: Album): Map<string, number> {
  const used = new Map<string, number>()
  for (const { photo } of allPlacements(album)) used.set(photo.file, (used.get(photo.file) ?? 0) + 1)
  return used
}

// ---------- validation ----------

export class AlbumError extends Error {}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function checkPhoto(p: unknown, where: string): Photo | undefined {
  if (p === undefined || p === null) return undefined
  const o = p as Record<string, unknown>
  if (typeof o.file !== 'string' || !isNum(o.fx) || !isNum(o.fy) || !isNum(o.zoom))
    throw new AlbumError(`Invalid photo at ${where}`)
  return { file: o.file, fx: clamp01(o.fx), fy: clamp01(o.fy), zoom: Math.min(3, Math.max(1, o.zoom)) }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Parse and validate a schema-3 document. Throws AlbumError with a readable message. */
export function validateAlbum(data: unknown): Album {
  if (!data || typeof data !== 'object') throw new AlbumError('Not a JSON object')
  const o = data as Record<string, unknown>
  if (o.schema !== SCHEMA) throw new AlbumError(`Unsupported schema ${String(o.schema)}`)
  if (typeof o.albumId !== 'string' || !isNum(o.revision) || !Array.isArray(o.pages))
    throw new AlbumError('Missing albumId, revision or pages')
  const cov = (o.cover ?? {}) as Record<string, unknown>
  const pages = o.pages.map((pg: unknown, i: number): Page => {
    const p = pg as Record<string, unknown>
    const layout = p.layout as Layout
    if (typeof p.id !== 'string' || !(layout in LAYOUTS) || !Array.isArray(p.tracks))
      throw new AlbumError(`Invalid page ${i + 1}`)
    const counts = LAYOUTS[layout].counts
    if (p.tracks.length !== counts.length) throw new AlbumError(`Page ${i + 1}: track count does not match layout`)
    return {
      id: p.id,
      layout,
      tracks: (p.tracks as Record<string, unknown>[]).map((tr, t) => {
        if (!isNum(tr.weight) || tr.weight <= 0 || !Array.isArray(tr.cells) || tr.cells.length !== counts[t])
          throw new AlbumError(`Page ${i + 1}: invalid track ${t + 1}`)
        return {
          weight: tr.weight,
          cells: (tr.cells as Record<string, unknown>[]).map((cell, c) => {
            if (!isNum(cell.weight) || cell.weight <= 0) throw new AlbumError(`Page ${i + 1}: invalid cell`)
            const photo = checkPhoto(cell.photo, `page ${i + 1} cell ${t + 1}.${c + 1}`)
            return photo ? { weight: cell.weight, photo } : { weight: cell.weight }
          }),
        }
      }),
    }
  })
  return {
    schema: SCHEMA,
    albumId: o.albumId,
    revision: o.revision,
    savedAt: typeof o.savedAt === 'string' ? o.savedAt : new Date(0).toISOString(),
    cover: {
      front: checkPhoto(cov.front, 'front cover'),
      back: checkPhoto(cov.back, 'back cover'),
      spineText: typeof cov.spineText === 'string' ? cov.spineText : '',
    },
    pages,
  }
}

export function serialize(album: Album): string {
  return JSON.stringify(album, null, 2)
}
