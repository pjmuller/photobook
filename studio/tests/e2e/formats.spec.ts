import { expect, test, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createAlbum, createPage, serialize } from '../../src/core/model'
import { FIX, album, dragTo, fetchFile, fixtureFiles, listDir, openFresh, waitSaved } from './helpers'

const OUT = resolve('test-results/formats')
const FILES = fixtureFiles().filter((f) => f.startsWith('fmt-'))
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { maxBuffer: 64 << 20 }).toString()
const meanRgb = (file: string, geom: string) =>
  sh('magick', [file, '-crop', geom, '+repage', '-scale', '1x1!', '-format', '%[fx:int(255*r)] %[fx:int(255*g)] %[fx:int(255*b)]', 'info:']).split(' ').map(Number)
const isRed = ([r, g, b]: number[]) => r > 240 && g < 20 && b < 20

/** Mean colour of a spot (fractions of the image) in a rendered <img>. */
const spot = (page: Page, selector: string, x: number, y: number) => page.locator(selector).evaluate(async (el, [x, y]) => {
  const img = el as HTMLImageElement
  await img.decode()
  const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight)
  const ctx = c.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  return [...ctx.getImageData(Math.round(x * c.width), Math.round(y * c.height), 1, 1).data.slice(0, 3)]
}, [x, y])

test('TIFF, HEIC, PNG and WebP: right colours and way up in strip, page and PDF; originals untouched', async ({ page }) => {
  test.setTimeout(240_000)
  mkdirSync(OUT, { recursive: true })
  expect(FILES.length).toBe(10)
  const book = createAlbum(24)
  FILES.forEach((file, i) => {
    const p = createPage('1')
    p.tracks[0].cells[0].photo = { file, fx: 0.5, fy: 0.5, zoom: 1 }
    book.pages[i] = p
  })
  await openFresh(page, { 'photobook.json': serialize(book) })
  await waitSaved(page)

  await page.click('[data-gallery-open]')
  await page.locator('[data-gallery] .scroll').evaluate((e) => (e.scrollTop = e.scrollHeight))
  for (const f of FILES.filter((f) => f !== 'fmt-heic-inside.tiff')) {
    const img = `[data-gallery-photo="${f}"] img`
    await expect(page.locator(img)).toBeVisible({ timeout: 30_000 })
    const box = await page.locator(img).evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight])
    expect(box[0], f).toBe(320)
    expect(Math.abs(box[1] - 240), f).toBeLessThanOrEqual(1)
    const red = await spot(page, img, 0.15, 0.15)
    if (f.includes('grey')) expect(Math.max(...red) - Math.min(...red), f).toBeLessThan(4)
    else expect(isRed(red), `${f} ${red}`).toBe(true)
    const [dark, light] = [await spot(page, img, 0.9, 0.03), await spot(page, img, 0.9, 0.97)]
    expect(dark[0], f).toBeLessThan(70)
    expect(light[0], f).toBeGreaterThan(210)
    for (const x of [0.05, 0.15, 0.25]) expect(Math.abs((await spot(page, img, x, 0.85))[1] - x * 3 * 255), `${f} ramp at ${x}`).toBeLessThan(10)
  }
  await page.keyboard.press('Escape')

  await page.click('[data-export]')
  await page.click('[data-export-start]')
  await expect(page.locator('[data-export-result]')).toContainText('Saved in the photo folder', { timeout: 180_000 })
  const name = (await listDir(page, 'photobook-export')).find((f) => f.startsWith('interior'))!
  const pdf = join(OUT, 'interior.pdf')
  writeFileSync(pdf, await fetchFile(page, `photobook-export/${name}`))
  sh('qpdf', ['--check', pdf])
  sh('pdftoppm', ['-r', '40', '-l', String(FILES.length), '-png', pdf, join(OUT, 'p')])
  const list = sh('pdfimages', ['-list', pdf]).trim().split('\n').slice(2).map((l) => l.trim().split(/\s+/))
  expect(list.length).toBe(FILES.length)
  FILES.forEach((f, i) => {
    const png = join(OUT, `p-${String(i + 1).padStart(2, '0')}.png`)
    const red = meanRgb(png, '40x40+60+60')
    if (f.includes('grey')) expect(Math.max(...red) - Math.min(...red), f).toBeLessThan(4)
    else expect(isRed(red), `${f} ${red}`).toBe(true)
    expect(meanRgb(png, '40x8+480+6')[0], f).toBeLessThan(75)
    expect(meanRgb(png, '40x8+480+450')[0], f).toBeGreaterThan(210)
    expect(Number(list[i][4]), `${f} keeps its full resolution`).toBe(1800)
  })

  // every photo file is still exactly what it was
  for (const f of FILES) {
    const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
    expect(hash(await fetchFile(page, f)), f).toBe(hash(readFileSync(join(FIX, f))))
  }

  // a TIFF dragged onto a page survives a reload
  await page.reload()
  await waitSaved(page)
  await page.selectOption('[data-spread-select]', '8')
  await page.click('[data-gallery-open]')
  await page.locator('[data-gallery] .scroll').evaluate((e) => (e.scrollTop = e.scrollHeight))
  await dragTo(page, '[data-gallery-photo="fmt-turned.tiff"]', '.spread [data-cell] >> nth=0')
  await expect.poll(async () => JSON.stringify((await album(page)).pages[13])).toContain('fmt-turned.tiff')
  await page.reload()
  await waitSaved(page)
  await page.selectOption('[data-spread-select]', '8')
  await expect(page.locator('.spread .clip img').first()).toBeVisible({ timeout: 20_000 })
})

test('damaged photos with a readable header are taken out and listed as unusable', async ({ page }) => {
  await openFresh(page, {}, ['cut-short.heic', 'cut-hole.tiff', 'fmt-phone.heic'])
  await waitSaved(page)
  await expect(page.locator('[data-photo="fmt-phone.heic"] img')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-photo^="cut-"]')).toHaveCount(0)
  await page.click('[data-display]')
  await expect(page.locator('[data-unsupported]')).toContainText('cut-short.heic')
  await expect(page.locator('[data-unsupported]')).toContainText('cut-hole.tiff')
})

test('decoder does not load: says so instead of calling good photos unusable, and works once it does', async ({ page, context }) => {
  await context.route(/geotiff/, (r) => r.abort())
  await openFresh(page, {}, ['fmt-turned.tiff', 'orient-1.jpg'])
  await expect(page.locator('.card .err')).toContainText('could not be loaded')
  expect(await album(page)).toBeNull()
  await context.unroute(/geotiff/)
  await page.reload()
  if (await page.locator('[data-reopen]').isVisible().catch(() => false)) await page.click('[data-reopen]')
  await expect(page.locator('[data-photo="fmt-turned.tiff"] img')).toBeVisible({ timeout: 20_000 })
})
