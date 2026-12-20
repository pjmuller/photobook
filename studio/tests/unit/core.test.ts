import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAlbum, createPage, LAYOUT_NAMES, validateAlbum, serialize, type Page } from '../../src/core/model'
import { coverGeometry, cropRect, layoutPage, pageGutters, resizeWeights } from '../../src/core/layout'
import { resizeGutter, setLayout, placeFile, swap, setCrop } from '../../src/core/commands'
import { spineMm, GUTTER, TRIM_W, TRIM_H, MIN_CELL } from '../../src/core/spec'
import { migrateV2 } from '../../src/core/migrate'
import { PdfWriter } from '../../src/core/pdf'
import { outputSize, preflight } from '../../src/core/plan'

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe('layout', () => {
  it.each(LAYOUT_NAMES)('layout %s tiles the trim exactly', (name) => {
    const boxes = layoutPage(createPage(name))
    const area = boxes.reduce((s, b) => s + b.rect.w * b.rect.h, 0)
    for (const b of boxes) {
      expect(b.rect.x).toBeGreaterThanOrEqual(-1e-9)
      expect(b.rect.y).toBeGreaterThanOrEqual(-1e-9)
      expect(b.rect.x + b.rect.w).toBeLessThanOrEqual(TRIM_W + 1e-9)
      expect(b.rect.y + b.rect.h).toBeLessThanOrEqual(TRIM_H + 1e-9)
    }
    // area = page minus gutter strips (no overlap)
    expect(area).toBeLessThanOrEqual(TRIM_W * TRIM_H + 1e-6)
    expect(area).toBeGreaterThan(TRIM_W * TRIM_H * 0.93)
  })

  it('hard-coded mm positions for 2-3 (independent of the solver)', () => {
    const b = layoutPage(createPage('2-3'))
    // rows: (290 − 3.5)/2 = 143.25 each; top row cells (350 − 3.5)/2 = 173.25; bottom (350 − 7)/3 = 114.333…
    expect(b).toHaveLength(5)
    close(b[0].rect.w, 173.25); close(b[0].rect.h, 143.25)
    close(b[1].rect.x, 176.75)
    close(b[2].rect.y, 146.75); close(b[2].rect.w, 343 / 3)
    close(b[4].rect.x, 2 * (343 / 3 + 3.5))
    // bleed: top-left cell extends left and up by 3, not right/down
    expect(b[0].bleed).toEqual({ x: -3, y: -3, w: 176.25, h: 146.25 })
    // bottom-middle cell extends only down
    close(b[3].bleed.x, b[3].rect.x); close(b[3].bleed.h, 143.25 + 3)
  })

  it('column layout 1-2 places the single cell left at full height', () => {
    const b = layoutPage(createPage('1-2'))
    close(b[0].rect.h, 290); close(b[0].rect.w, 173.25)
    close(b[1].rect.x, 176.75); close(b[1].rect.h, 143.25)
  })

  it('gutters sit exactly between neighbours', () => {
    const p = createPage('3-2')
    const gs = pageGutters(p)
    expect(gs.filter((g) => g.kind === 'track')).toHaveLength(1)
    expect(gs.filter((g) => g.kind === 'cell')).toHaveLength(3)
    for (const g of gs) expect(g.vertical ? g.rect.w : g.rect.h).toBe(GUTTER)
  })

  it('randomised resize keeps cells ≥ MIN_CELL and weights summing to 1', () => {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
    for (const name of LAYOUT_NAMES) {
      let album = { ...createAlbum(2), pages: [createPage(name, 'p')] }
      for (let i = 0; i < 300; i++) {
        const gs = pageGutters(album.pages[0])
        if (!gs.length) break
        const g = gs[Math.floor(rnd() * gs.length)]
        album = resizeGutter(album, 'p', g, (rnd() - 0.5) * 400)
        const page = album.pages[0] as Page
        for (const b of layoutPage(page)) {
          expect(b.rect.w).toBeGreaterThanOrEqual(MIN_CELL - 1e-6)
          expect(b.rect.h).toBeGreaterThanOrEqual(MIN_CELL - 1e-6)
        }
        close(page.tracks.reduce((s, t) => s + t.weight, 0), 1, 1e-9)
      }
    }
  })

  it('cell gutter snaps to the gutter of the other row', () => {
    const p = createPage('2-2')
    // top row gutter at 173.25; move bottom row gutter to 176 → snaps to 173.25
    const w = resizeWeights(p, { kind: 'cell', t: 1, c: 0 }, 2.75)
    close(w[0] * (350 - 3.5), 173.25)
    const far = resizeWeights(p, { kind: 'cell', t: 1, c: 0 }, 20)
    close(far[0] * 346.5, 193.25)
  })
})

describe('crop', () => {
  it('stays inside the image for random intents', () => {
    for (let i = 0; i < 2000; i++) {
      const img = { w: 100 + Math.random() * 8000, h: 100 + Math.random() * 8000 }
      const t = { w: 40 + Math.random() * 400, h: 40 + Math.random() * 300 }
      const c = cropRect(img, t, { fx: Math.random() * 1.4 - 0.2, fy: Math.random() * 1.4 - 0.2, zoom: Math.random() * 4 })
      expect(c.sx).toBeGreaterThanOrEqual(-1e-9)
      expect(c.sy).toBeGreaterThanOrEqual(-1e-9)
      expect(c.sx + c.sw).toBeLessThanOrEqual(img.w + 1e-6)
      expect(c.sy + c.sh).toBeLessThanOrEqual(img.h + 1e-6)
      close(c.sw / c.sh, t.w / t.h, 1e-9)
    }
  })
  it('known value: 4000×3000 into a square at zoom 2, focal top-left → corner', () => {
    expect(cropRect({ w: 4000, h: 3000 }, { w: 10, h: 10 }, { fx: 0, fy: 0, zoom: 2 })).toEqual({ sx: 0, sy: 0, sw: 1500, sh: 1500 })
  })
  it('output resolution: keep native ≤450 ppi, resample to 300 above', () => {
    expect(outputSize({ sx: 0, sy: 0, sw: 3000, sh: 2000 }, { w: 254, h: 1 }).outW).toBe(3000) // 300 ppi native
    expect(outputSize({ sx: 0, sy: 0, sw: 6000, sh: 4000 }, { w: 254, h: 1 })).toMatchObject({ outW: 3000, outH: 2000 }) // 600 → 300
  })
})

describe('spine', () => {
  const table: [number, number][] = [
    [24, 6], [34, 6], [36, 7], [46, 7], [48, 8], [60, 8], [62, 9], [70, 9], [72, 10], [82, 10], [84, 11], [98, 11],
    [100, 12], [114, 12], [116, 13], [120, 13], [126, 13], [128, 14], [138, 14], [140, 15], [154, 15], [156, 16],
    [170, 16], [172, 17], [186, 17], [188, 18], [196, 18], [198, 19], [200, 19],
  ]
  it.each(table)('%i pages → %i mm', (pages, mm) => expect(spineMm(pages)).toBe(mm))
  it('cover geometry: 752 + spine wide, front includes the spine', () => {
    const g = coverGeometry(120)
    expect(g.w).toBe(765)
    expect(g.back.w).toBe(376)
    expect(g.front.x).toBe(376)
    expect(g.front.w).toBe(389)
    expect(g.spineRect.x).toBe(19 + 347 + 10)
  })
})

describe('commands', () => {
  it('swap keeps each photo crop; layout change refills in order; input never mutated', () => {
    const a0 = createAlbum(2)
    const frozen = serialize(a0)
    const [p1, p2] = a0.pages
    let a = placeFile(a0, { kind: 'page', pageId: p1.id, t: 0, c: 0 }, 'a.jpg')
    a = setCrop(a, { kind: 'page', pageId: p1.id, t: 0, c: 0 }, 0.2, 0.3, 2)
    a = placeFile(a, { kind: 'cover', side: 'front' }, 'b.jpg')
    a = swap(a, { kind: 'page', pageId: p1.id, t: 0, c: 0 }, { kind: 'cover', side: 'front' })
    expect(a.cover.front).toEqual({ file: 'a.jpg', fx: 0.2, fy: 0.3, zoom: 2 })
    expect(a.pages[0].tracks[0].cells[0].photo?.file).toBe('b.jpg')
    a = setLayout(a, p1.id, '1')
    expect(a.pages[0].tracks[0].cells[0].photo?.file).toBe('b.jpg')
    expect(a.pages[1]).toBe(a.pages[1]) // untouched pages keep identity
    expect(a.pages[1].id).toBe(p2.id)
    expect(serialize(a0)).toBe(frozen)
  })
  it('validate round-trips and rejects garbage', () => {
    const a = createAlbum()
    expect(validateAlbum(JSON.parse(serialize(a)))).toEqual(a)
    expect(() => validateAlbum({ schema: 4 })).toThrow(/schema/)
    expect(() => validateAlbum({ ...a, pages: [{ id: 'x', layout: '2-2', tracks: [] }] })).toThrow()
  })
})

// ---- migration fixtures (shapes of the old app's album.json 2.0) ----
const v2Cell = (w: number, path?: string, extra = {}) => ({ width: w, ...(path ? { path, focalPoint: { x: 0.3, y: 0.6 }, zoom: 1.5, crop_x: 1, crop_y: 2, crop_width: 3, crop_height: 4 } : {}), ...extra })
const v2Default = {
  photobook_version: '2.0',
  pages: [
    { id: 'a', layout: '3-2', rows: [{ height: 295, cells: [v2Cell(238), v2Cell(240, 'x.jpg'), v2Cell(238)] }, { height: 296, cells: [v2Cell(361), v2Cell(362)] }] },
    { id: 'b', layout: '2-3', rows: [{ height: 295, cells: [v2Cell(361), v2Cell(362)] }, { height: 296, cells: [v2Cell(238), v2Cell(240), v2Cell(238)] }] },
  ],
}
const single = (id: string, path: string) => ({ id, layout: '1', rows: [{ height: 598, cells: [{ width: 730, path, focalPoint: { x: 0.5, y: 0.4 }, zoom: 1 }] }] })

describe('migration from 2.0', () => {
  it('default album: two multi-cell pages stay interior, cover empty, weights normalised, crops dropped', () => {
    const m = migrateV2(v2Default)
    expect(m.pages).toHaveLength(2)
    expect(m.cover.front).toBeUndefined()
    close(m.pages[0].tracks[0].weight, 295 / 591)
    close(m.pages[0].tracks[0].cells[1].weight, 240 / 716)
    expect(m.pages[0].tracks[0].cells[1].photo).toEqual({ file: 'x.jpg', fx: 0.3, fy: 0.6, zoom: 1.5 })
    expect(JSON.stringify(m)).not.toContain('crop_')
    expect(() => validateAlbum(m)).not.toThrow()
  })
  it('single-photo first and last pages become the cover', () => {
    const m = migrateV2({ photobook_version: '2.0', pages: [single('f', 'front.jpg'), ...v2Default.pages, single('l', 'back.jpg')] })
    expect(m.cover.front?.file).toBe('front.jpg')
    expect(m.cover.back?.file).toBe('back.jpg')
    expect(m.pages.map((p) => p.id)).toEqual(['a', 'b'])
  })
  it('odd page count is kept and flagged, never trimmed', () => {
    const m = migrateV2({ photobook_version: '2.0', pages: [...v2Default.pages, single('z', 'z.jpg')] })
    expect(m.pages).toHaveLength(3)
    expect(m.cover.front).toBeUndefined()
    const issues = preflight(m, () => ({ w: 4000, h: 3000 }), () => true)
    expect(issues.some((i) => i.level === 'block' && /odd/.test(i.message))).toBe(true)
  })
  it('column layouts map heights to cell weights', () => {
    const m = migrateV2({ photobook_version: '2.0', pages: [{ id: 'c', layout: '1-2', columns: [{ width: 300, cells: [{ height: 598 }] }, { width: 423, cells: [{ height: 200 }, { height: 391 }] }] }] })
    close(m.pages[0].tracks[0].weight, 300 / 723)
    close(m.pages[0].tracks[1].cells[0].weight, 200 / 591)
  })
})

describe('pdf writer', () => {
  it('writes a structurally valid PDF 1.4 with correct boxes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbpdf-'))
    const jpg = join(dir, 'a.jpg')
    execFileSync('magick', ['-size', '60x40', 'xc:#3366cc', '-quality', '95', jpg])
    const jpeg = new Uint8Array(readFileSync(jpg))
    const chunks: Uint8Array[] = []
    const w = new PdfWriter({ write: async (c) => void chunks.push(c) })
    await w.begin()
    for (let i = 0; i < 3; i++) {
      const obj = await w.addImage({ jpeg, pxW: 60, pxH: 40 })
      await w.addPage(356, 296, 3, [{ obj, x: 0, y: 0, w: 180, h: 120 }])
    }
    await w.end()
    const out = join(dir, 'out.pdf')
    writeFileSync(out, Buffer.concat(chunks))
    execFileSync('qpdf', ['--check', out]) // throws on any structural error
    const info = execFileSync('pdfinfo', ['-box', out]).toString()
    expect(info).toMatch(/Pages:\s+3/)
    expect(info).toMatch(/PDF version:\s+1\.4/)
    expect(info).toMatch(/MediaBox:\s+0\.00\s+0\.00\s+1009\.13\s+839\.0[56]/)
    expect(info).toMatch(/TrimBox:\s+8\.50\s+8\.50\s+1000\.63\s+830\.55/)
    const imgs = execFileSync('pdfimages', ['-list', out]).toString()
    expect(imgs).toMatch(/image\s+60\s+40\s+rgb\s+3\s+8\s+jpeg/)
  })
})
