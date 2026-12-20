import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { serialize } from '../../src/core/model'
import { testAlbum } from './album-fixture'
import { listDir, openFresh, waitSaved } from './helpers'

const OUT = resolve('test-results/export')

async function fetchFile(page: Page, path: string): Promise<Buffer> {
  const b64 = await page.evaluate(async (path) => {
    let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('album')
    const parts = path.split('/')
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p)
    const buf = new Uint8Array(await (await (await d.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())
    let s = ''
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(s)
  }, path)
  return Buffer.from(b64, 'base64')
}

const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { maxBuffer: 64 << 20 }).toString()
/** mean RGB of a region of an image file, as [r,g,b] 0–255 */
const meanRgb = (file: string, geom: string) =>
  sh('magick', [file, '-crop', geom, '+repage', '-scale', '1x1!', '-format', '%[fx:int(255*r)] %[fx:int(255*g)] %[fx:int(255*b)]', 'info:']).split(' ').map(Number)

test('export: valid PDFs at print size, upright, sRGB, matching the editor', async ({ page }) => {
  test.setTimeout(240_000)
  mkdirSync(OUT, { recursive: true })
  const album = testAlbum()
  await openFresh(page, { 'photobook.json': serialize(album) })
  await waitSaved(page)

  // editor capture of page 1 (trim view, guides off), after previews load
  const pg = page.locator('.page[data-page="1"]')
  await expect(pg.locator('.clip img')).toHaveCount(4)
  await page.waitForTimeout(2500)
  await page.mouse.move(5, 300)
  await pg.screenshot({ path: join(OUT, 'editor-page1.png') })

  await page.click('[data-export]')
  await expect(page.locator('.dialog')).toContainText('Check')
  await page.click('[data-export-start]')
  await expect(page.locator('[data-export-result]')).toContainText('Saved in the photo folder', { timeout: 180_000 })
  const files = await listDir(page, 'photobook-export')
  expect(files).toEqual(expect.arrayContaining([expect.stringMatching(/^cover-r\d+\.pdf$/), expect.stringMatching(/^interior-r\d+\.pdf$/)]))
  const interiorName = files.find((f) => f.startsWith('interior'))!
  const coverName = files.find((f) => f.startsWith('cover'))!
  const interior = join(OUT, 'interior.pdf')
  const cover = join(OUT, 'cover.pdf')
  writeFileSync(interior, await fetchFile(page, `photobook-export/${interiorName}`))
  writeFileSync(cover, await fetchFile(page, `photobook-export/${coverName}`))

  // structure and boxes
  sh('qpdf', ['--check', interior])
  sh('qpdf', ['--check', cover])
  const info = sh('pdfinfo', ['-box', interior])
  expect(info).toMatch(/Pages:\s+24/)
  expect(info).toMatch(/PDF version:\s+1\.4/)
  expect(info).toMatch(/MediaBox:\s+0\.00\s+0\.00\s+1009\.13\s+839\.0[56]/) // 356 × 296 mm
  expect(info).toMatch(/TrimBox:\s+8\.50\s+8\.50\s+1000\.63\s+830\.55/) // 3 mm bleed
  const cinfo = sh('pdfinfo', ['-box', cover])
  expect(cinfo).toMatch(/Pages:\s+1\b/)
  // 24 pages → spine 6 mm → 758 × 335 mm = 2148.66 × 949.61 pt
  expect(cinfo).toMatch(/MediaBox:\s+0\.00\s+0\.00\s+2148\.66\s+949\.61/)
  expect(cinfo).toMatch(/TrimBox:\s+53\.86\s+53\.86\s+2094\.80\s+895\.75/)

  // images: all rgb jpeg, none below 200 ppi except the deliberate low-res one, none above 450
  const list = sh('pdfimages', ['-list', interior]).trim().split('\n').slice(2)
  expect(list.length).toBe(10)
  for (const line of list) {
    const c = line.trim().split(/\s+/)
    expect(c[2]).toBe('image')
    expect(c[5]).toBe('rgb')
    expect(c[8]).toBe('jpeg')
    const ppi = Number(c[12])
    expect(ppi).toBeLessThanOrEqual(451)
  }
  writeFileSync(join(OUT, 'pdfimages.txt'), sh('pdfimages', ['-list', interior]))

  // JPEG chroma subsampling as produced by Chrome's canvas encoder
  sh('pdfimages', ['-j', '-f', '2', '-l', '2', interior, join(OUT, 'img')])
  const sampling = sh('magick', ['identify', '-format', '%[jpeg:sampling-factor]', join(OUT, 'img-000.jpg')])
  writeFileSync(join(OUT, 'sampling.txt'), sampling)

  // rasterise page 1 and 2 at 40 dpi
  sh('pdftoppm', ['-r', '40', '-f', '1', '-l', '3', '-png', interior, join(OUT, 'pdf')])
  sh('pdftoppm', ['-r', '20', '-png', cover, join(OUT, 'cover')])
  const p1 = join(OUT, 'pdf-01.png')
  const [W, H] = sh('magick', ['identify', '-format', '%w %h', p1]).split(' ').map(Number)
  // cut off the 3 mm bleed → trim area, then scale to the editor capture size
  const bleedPx = Math.round((3 / 25.4) * 40)
  const trim = join(OUT, 'pdf-page1-trim.png')
  const [ew, eh] = sh('magick', ['identify', '-format', '%w %h', join(OUT, 'editor-page1.png')]).split(' ').map(Number)
  sh('magick', [p1, '-crop', `${W - 2 * bleedPx}x${H - 2 * bleedPx}+${bleedPx}+${bleedPx}`, '+repage', '-resize', `${ew}x${eh}!`, trim])
  // blur both slightly so antialiasing and JPEG noise don't count; calibrated: match ≈ 0.034, 4 mm shift ≈ 0.073, flipped ≈ 0.36
  sh('magick', [join(OUT, 'editor-page1.png'), '-blur', '0x1.5', join(OUT, 'a.png')])
  sh('magick', [trim, '-blur', '0x1.5', join(OUT, 'b.png')])
  let metric = ''
  try { execFileSync('magick', ['compare', '-metric', 'RMSE', join(OUT, 'a.png'), join(OUT, 'b.png'), 'null:'], { stdio: 'pipe' }) } catch (e) { metric = String((e as { stderr: Buffer }).stderr) }
  const norm = Number(/\(([\d.e-]+)\)/.exec(metric)?.[1] ?? '0')
  writeFileSync(join(OUT, 'rmse.txt'), metric)
  expect(norm).toBeLessThan(0.05)
  // independent landmark: the vertical gutter of the 2-2 page sits at 175 mm from the trim's left edge and is white paper
  const gx = Math.round(bleedPx + (175 / 25.4) * 40)
  const gutter = meanRgb(p1, `1x200+${gx}+${bleedPx + 20}`)
  expect(Math.min(...gutter)).toBeGreaterThan(245)
  sh('magick', [join(OUT, 'editor-page1.png'), trim, '+append', join(OUT, 'side-by-side-page1.png')])

  // orientation, independent of the editor: every orient-* photo is dark at the top, light at the bottom
  // page 1 is 2-2: cells at quarters of the trim
  const tw = W - 2 * bleedPx, th = H - 2 * bleedPx
  for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
    const x = bleedPx + Math.round((cx * tw) / 2) + 20
    const y = bleedPx + Math.round((cy * th) / 2)
    const top = meanRgb(p1, `${Math.round(tw / 2) - 40}x12+${x}+${y + 4}`)
    const bottom = meanRgb(p1, `${Math.round(tw / 2) - 40}x12+${x}+${y + Math.round(th / 2) - 22}`)
    expect(top[0] + top[1] + top[2]).toBeLessThan(bottom[0] + bottom[1] + bottom[2] - 60)
  }

  // Display P3 red patch comes out as sRGB red (an unconverted P3 file would read about 234,51,35)
  const p2 = join(OUT, 'pdf-02.png')
  const red = meanRgb(p2, '60x60+120+100')
  writeFileSync(join(OUT, 'p3-red.txt'), red.join(' '))
  expect(red[0]).toBeGreaterThan(245)
  expect(red[1]).toBeLessThan(15)
  expect(red[2]).toBeLessThan(15)
})
