// Pure commands: (album, args) → album. Never mutate the input.
import { createPage, LAYOUTS, type Album, type CellRef, type Layout, type Page, type Photo } from './model'
import { resizeWeights, type Gutter } from './layout'

function mapPage(album: Album, pageId: string, fn: (p: Page) => Page): Album {
  return { ...album, pages: album.pages.map((p) => (p.id === pageId ? fn(p) : p)) }
}

export function setPhoto(album: Album, ref: CellRef, photo: Photo | undefined): Album {
  if (ref.kind === 'cover') {
    const cover = { ...album.cover }
    if (photo) cover[ref.side] = photo
    else delete cover[ref.side]
    return { ...album, cover }
  }
  return mapPage(album, ref.pageId, (p) => ({
    ...p,
    tracks: p.tracks.map((tr, t) =>
      t !== ref.t ? tr : {
        ...tr,
        cells: tr.cells.map((cell, c) => (c !== ref.c ? cell : photo ? { weight: cell.weight, photo } : { weight: cell.weight })),
      }),
  }))
}

function get(album: Album, ref: CellRef): Photo | undefined {
  if (ref.kind === 'cover') return album.cover[ref.side]
  return album.pages.find((p) => p.id === ref.pageId)?.tracks[ref.t]?.cells[ref.c]?.photo
}

/** Place a file from the bank: fresh centred crop. */
export function placeFile(album: Album, ref: CellRef, file: string): Album {
  return setPhoto(album, ref, { file, fx: 0.5, fy: 0.5, zoom: 1 })
}

/** Swap two cells; each photo keeps its focal point and zoom. */
export function swap(album: Album, a: CellRef, b: CellRef): Album {
  const pa = get(album, a)
  const pb = get(album, b)
  return setPhoto(setPhoto(album, a, pb), b, pa)
}

export function setCrop(album: Album, ref: CellRef, fx: number, fy: number, zoom: number): Album {
  const p = get(album, ref)
  if (!p) return album
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
  return setPhoto(album, ref, { ...p, fx: clamp(fx, 0, 1), fy: clamp(fy, 0, 1), zoom: clamp(zoom, 1, 3) })
}

export function resizeGutter(album: Album, pageId: string, g: Pick<Gutter, 'kind' | 't' | 'c'>, delta: number): Album {
  return mapPage(album, pageId, (p) => {
    const w = resizeWeights(p, g, delta)
    if (g.kind === 'track') return { ...p, tracks: p.tracks.map((tr, i) => ({ ...tr, weight: w[i] })) }
    return {
      ...p,
      tracks: p.tracks.map((tr, t) => (t !== g.t ? tr : { ...tr, cells: tr.cells.map((c, i) => ({ ...c, weight: w[i] })) })),
    }
  })
}

/** Change a page's layout; photos refill the new cells in reading order, keeping their crop intent. Extra photos fall back to the bank. */
export function setLayout(album: Album, pageId: string, layout: Layout): Album {
  return mapPage(album, pageId, (p) => {
    if (p.layout === layout) return p
    const photos = p.tracks.flatMap((tr) => tr.cells.map((c) => c.photo)).filter((x): x is Photo => !!x)
    const next = createPage(layout, p.id)
    let i = 0
    for (const tr of next.tracks) for (const cell of tr.cells) if (i < photos.length) cell.photo = photos[i++]
    return next
  })
}

/** Insert two pages after index `afterIndex` (−1 = at the start). */
export function addPages(album: Album, afterIndex: number): Album {
  const pages = [...album.pages]
  pages.splice(afterIndex + 1, 0, createPage('2-2'), createPage('2-2'))
  return { ...album, pages }
}

/** Insert one page (only offered to make an odd, imported page count even). */
export function addPage(album: Album, afterIndex: number): Album {
  const pages = [...album.pages]
  pages.splice(afterIndex + 1, 0, createPage('2-2'))
  return { ...album, pages }
}

export function deletePages(album: Album, ids: string[]): Album {
  return { ...album, pages: album.pages.filter((p) => !ids.includes(p.id)) }
}

/** Swap the page pair starting at index `a` with the pair starting at `b`. */
export function swapPagePairs(album: Album, a: number, b: number): Album {
  const pages = [...album.pages]
  ;[pages[a], pages[a + 1], pages[b], pages[b + 1]] = [pages[b], pages[b + 1], pages[a], pages[a + 1]]
  return { ...album, pages }
}

export function setSpineText(album: Album, spineText: string): Album {
  return { ...album, cover: { ...album.cover, spineText } }
}

export { LAYOUTS }
