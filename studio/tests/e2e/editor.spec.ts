import { expect, test } from '@playwright/test'
import { album, dragTo, listDir, openFresh, readText, waitSaved } from './helpers'

const firstCell = '.spread [data-cell]'

test('open, place, swap, remove, resize, crop, undo — survives reload', async ({ page }) => {
  await openFresh(page)
  await waitSaved(page)
  let a = await album(page)
  expect(a.schema).toBe(3)
  expect(a.pages).toHaveLength(24)
  await page.click('[data-display]')
  await expect(page.locator('[data-display-menu]')).toContainText('30 photos')
  await expect(page.locator('[data-display-menu]')).toContainText("2 file(s) can't be used")
  await page.check('[data-hide-used]')
  await page.uncheck('[data-hide-used]')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-display-menu]')).toHaveCount(0)

  // bank is sorted by EXIF date, not by name: #1 first
  const firstName = await page.locator('[data-photo]').first().getAttribute('data-photo')
  expect(firstName).toBe('IMG_9000.JPG')

  // go to pages 2–3 and place two photos
  await page.click('[aria-label="Next spread"]')
  const cells = page.locator(firstCell)
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await dragTo(page, '[data-photo="IMG_8993.jpg"]', `${firstCell} >> nth=1`)
  await waitSaved(page)
  a = await album(page)
  expect(a.pages[1].tracks[0].cells[0].photo.file).toBe('IMG_9000.JPG')
  expect(a.pages[1].tracks[0].cells[1].photo.file).toBe('IMG_8993.jpg')
  await expect(cells.nth(0).locator('.clip img')).toBeVisible({ timeout: 20_000 })

  // cancelled drag (Escape) changes nothing
  const rev = a.revision
  await dragTo(page, '[data-photo="IMG_8986.jpg"]', `${firstCell} >> nth=0`, { cancel: true })
  await page.waitForTimeout(1200)
  expect((await album(page)).revision).toBe(rev)

  // swap
  await dragTo(page, `${firstCell} >> nth=0`, `${firstCell} >> nth=1`)
  await waitSaved(page)
  a = await album(page)
  expect(a.pages[1].tracks[0].cells[0].photo.file).toBe('IMG_8993.jpg')
  expect(a.pages[1].tracks[0].cells[1].photo.file).toBe('IMG_9000.JPG')

  // gutter resize (cell gutter in the top row of page 2), then undo/redo
  const g = page.locator('.spread .page-wrap.left [data-gutter^="cell-0-0"]')
  const gb = (await g.boundingBox())!
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2)
  await page.mouse.down()
  await page.mouse.move(gb.x + 80, gb.y + gb.height / 2, { steps: 8 })
  await page.mouse.up()
  await waitSaved(page)
  a = await album(page)
  const w0 = a.pages[1].tracks[0].cells[0].weight
  expect(w0).toBeGreaterThan(0.55)
  await page.keyboard.press('Meta+z')
  await waitSaved(page)
  expect((await album(page)).pages[1].tracks[0].cells[0].weight).toBeCloseTo(0.5, 6)
  await page.keyboard.press('Meta+Shift+z')
  await waitSaved(page)
  expect((await album(page)).pages[1].tracks[0].cells[0].weight).toBeCloseTo(w0, 6)

  // crop: double-click, wheel zoom (×2), pan, Escape; no toolbar
  await cells.nth(0).dblclick()
  await expect(page.locator('.cell.cropping')).toBeVisible()
  const cb = (await cells.nth(0).boundingBox())!
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 3)
  await page.mouse.wheel(0, -Math.log(2) / 0.002)
  await page.mouse.down()
  await page.mouse.move(cb.x + cb.width / 2 - 60, cb.y + cb.height / 3 - 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.press('Escape')
  await expect(page.locator('.cell.cropping')).toHaveCount(0)
  await waitSaved(page)
  const ph = (await album(page)).pages[1].tracks[0].cells[0].photo
  expect(ph.zoom).toBeCloseTo(2, 1)
  expect(ph.fx).toBeGreaterThan(0.5)
  expect(ph.fy).toBeGreaterThan(0.5)

  // remove by dragging back to the bank
  await dragTo(page, `${firstCell} >> nth=1`, '.strip')
  await waitSaved(page)
  expect((await album(page)).pages[1].tracks[0].cells[1].photo).toBeUndefined()

  // layout change keeps the photo
  await page.locator('.spread .page-wrap.left [data-layout="1"]').click()
  await waitSaved(page)
  a = await album(page)
  expect(a.pages[1].layout).toBe('1')
  expect(a.pages[1].tracks[0].cells[0].photo.file).toBe('IMG_8993.jpg')

  // reload → remembered folder reopens, same state
  const before = await album(page)
  await page.reload()
  await waitSaved(page)
  expect(await album(page)).toEqual(before)
  await expect(page.locator('[data-spread-select]')).toBeVisible()

  // a backup was taken at session start
  expect((await listDir(page, 'photobook-backups')).length).toBeGreaterThan(0)
})

test('second tab opens read-only', async ({ page, context }) => {
  await openFresh(page)
  await waitSaved(page)
  const p2 = await context.newPage()
  await p2.goto('/')
  await expect(p2.locator('.banner.err')).toContainText('another tab')
  await expect(p2.locator('[data-save-pill]')).toHaveText('Read-only')
})

test('failed write: red pill, edits continue, retry recovers to the latest state', async ({ page }) => {
  await openFresh(page)
  await waitSaved(page)
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = { write: true }))
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await expect(page.locator('[data-save-pill]')).toHaveText('Not saved to folder', { timeout: 10_000 })
  await expect(page.locator('.banner.err')).toBeVisible()
  await dragTo(page, '[data-photo="IMG_8993.jpg"]', `${firstCell} >> nth=1`)
  expect((await album(page)).pages[1].tracks[0].cells[0].photo).toBeUndefined()
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = {}))
  await page.getByRole('button', { name: 'Retry' }).click()
  await waitSaved(page)
  const a = await album(page)
  expect(a.pages[1].tracks[0].cells[0].photo.file).toBe('IMG_9000.JPG')
  expect(a.pages[1].tracks[0].cells[1].photo.file).toBe('IMG_8993.jpg')
})

test('newer browser copy is restored when the folder write never happened', async ({ page }) => {
  await openFresh(page)
  await waitSaved(page)
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = { write: true }))
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await expect(page.locator('[data-save-pill]')).toHaveText('Not saved to folder', { timeout: 10_000 })
  page.on('dialog', (d) => d.accept())
  await page.reload() // fault hook is gone after reload
  await waitSaved(page)
  await expect(page.locator('.banner.info')).toContainText('Restored changes')
  expect((await album(page)).pages[1].tracks[0].cells[0].photo.file).toBe('IMG_9000.JPG')
})

test('corrupt photobook.json is kept aside, never overwritten', async ({ page }) => {
  await openFresh(page, { 'photobook.json': '{"schema":3, "albumId": "x", "pages": [ broken' })
  await expect(page.getByText('could not be read')).toBeVisible()
  expect(await readText(page, 'photobook.json')).toContain('broken')
  const names = await listDir(page)
  expect(names.some((n) => n.startsWith('photobook.corrupt-'))).toBe(true)
  await page.getByRole('button', { name: 'Start a new, empty album' }).click()
  await waitSaved(page)
  expect((await album(page)).schema).toBe(3)
})

test('old album.json is imported read-only and left untouched', async ({ page }) => {
  const v2 = JSON.stringify({
    photobook_version: '2.0',
    pages: [
      { id: 'f', layout: '1', rows: [{ height: 598, cells: [{ width: 730, path: 'IMG_9000.JPG', focalPoint: { x: 0.5, y: 0.5 }, zoom: 1 }] }] },
      { id: 'a', layout: '2-2', rows: [{ height: 295, cells: [{ width: 361, path: 'IMG_8993.jpg', focalPoint: { x: 0.2, y: 0.5 }, zoom: 1.4, crop_x: 1 }, { width: 362 }] }, { height: 296, cells: [{ width: 361 }, { width: 362 }] }] },
      { id: 'b', layout: '2-2', rows: [{ height: 295, cells: [{ width: 361 }, { width: 362 }] }, { height: 296, cells: [{ width: 361 }, { width: 362 }] }] },
      { id: 'l', layout: '1', rows: [{ height: 598, cells: [{ width: 730, path: 'IMG_8986.jpg', focalPoint: { x: 0.5, y: 0.5 }, zoom: 1 }] }] },
    ],
  })
  await openFresh(page, { 'album.json': v2 })
  await waitSaved(page)
  await expect(page.locator('.banner.info')).toContainText('Imported album.json')
  expect(await readText(page, 'album.json')).toBe(v2)
  const a = await album(page)
  expect(a.cover.front.file).toBe('IMG_9000.JPG')
  expect(a.cover.back.file).toBe('IMG_8986.jpg')
  expect(a.pages.map((p: { id: string }) => p.id)).toEqual(['a', 'b'])
  expect(a.pages[0].tracks[0].cells[0].photo).toEqual({ file: 'IMG_8993.jpg', fx: 0.2, fy: 0.5, zoom: 1.4 })
})

test('first write never reached the folder: reopening offers the browser copy, not a blank album', async ({ page }) => {
  await injectPickerAndSeed(page)
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = { write: true }))
  await page.click('[data-pick]')
  await expect(page.locator('[data-save-pill]')).toHaveText('Not saved to folder', { timeout: 10_000 })
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await page.waitForTimeout(1500)
  expect(await readText(page, 'photobook.json')).toBeNull()
  page.on('dialog', (d) => d.accept())
  await page.reload()
  await expect(page.getByText('earlier version of this album')).toBeVisible()
  await page.getByRole('button', { name: /Copy in this browser/ }).click()
  await waitSaved(page)
  expect((await album(page)).pages[1].tracks[0].cells[0].photo.file).toBe('IMG_9000.JPG')
})

async function injectPickerAndSeed(page: import('@playwright/test').Page) {
  const { injectPicker, seed } = await import('./helpers')
  await injectPicker(page)
  await page.goto('/')
  await page.evaluate(() => indexedDB.deleteDatabase('photobook-studio'))
  await seed(page)
  await page.reload()
}
