import { expect, test, type Page } from '@playwright/test'
import { album, dragTo, listDir, openFresh, readText, seed, waitSaved } from './helpers'

const firstCell = '.spread [data-cell]'
const FILES = ['IMG_9000.JPG', 'IMG_8993.jpg', 'IMG_8986.jpg']

/** What the next pick returns; null = the user cancels. A path, so two folders can share a name. */
const nextPick = (page: Page, path: string | null) => page.evaluate((path) => {
  ;(window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () => {
    if (path === null) throw new DOMException('The user aborted a request.', 'AbortError')
    let d = await navigator.storage.getDirectory()
    for (const p of path.split('/')) d = await d.getDirectoryHandle(p, { create: true })
    return d
  }
}, path)
async function switchTo(page: Page, path: string | null) {
  await nextPick(page, path)
  await page.click('[data-display]')
  await page.click('[data-switch-folder]')
}
const other = (page: Page) => readText(page, 'photobook.json', 'other').then((t) => (t ? JSON.parse(t) : null))
const placed = (a: { pages: { tracks: { cells: { photo?: { file: string } }[] }[] }[] }) => a.pages.flatMap((p) => p.tracks.flatMap((t) => t.cells.flatMap((c) => c.photo?.file ?? [])))

test('switch folders and back: last edit saved, nothing mixed, cancel and same folder change nothing', async ({ page }) => {
  await openFresh(page, {}, FILES)
  await waitSaved(page)
  await seed(page, FILES.slice(1), 'other')
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await waitSaved(page)

  for (const pick of [null, 'album']) {
    await switchTo(page, pick)
    await expect(page.locator('[data-display-menu]')).toHaveCount(0)
    await expect(page.locator('.folder')).toHaveText('album')
    await expect(page.locator('[data-spread-select]')).toHaveValue('2') // did not reopen
    await expect(page.locator('[aria-label="Undo"]')).toBeEnabled()
  }

  // switch straight after an edit, before its delayed write
  await nextPick(page, 'other')
  await dragTo(page, '[data-photo="IMG_8986.jpg"]', `${firstCell} >> nth=1`)
  await page.click('[data-display]')
  await page.click('[data-switch-folder]')
  await expect(page.locator('.folder')).toHaveText('other')
  await waitSaved(page)
  const kept = await album(page)
  expect(placed(kept)).toEqual(['IMG_9000.JPG', 'IMG_8986.jpg'])
  await expect(page.locator('[data-photo]')).toHaveCount(2)

  // undo cannot reach back into the first album, edits go to the new folder only
  await expect(page.locator('[aria-label="Undo"]')).toBeDisabled()
  await page.keyboard.press('Meta+z')
  await dragTo(page, '[data-photo="IMG_8993.jpg"]', `${firstCell} >> nth=0`)
  await expect.poll(async () => placed(await other(page))).toEqual(['IMG_8993.jpg'])
  expect((await other(page)).albumId).not.toBe(kept.albumId)
  expect(await album(page)).toEqual(kept)

  // a reload opens the folder last used; switching back finds everything
  await page.reload()
  await expect(page.locator('.folder')).toHaveText('other')
  await switchTo(page, 'album')
  await expect(page.locator('.folder')).toHaveText('album')
  await waitSaved(page)
  expect(await album(page)).toEqual(kept)
  expect((await listDir(page)).filter((f) => !f.startsWith('photobook'))).toEqual([...FILES].sort())
})

test('two folders with one name: the second is not taken for a second tab', async ({ page }) => {
  await openFresh(page, {}, FILES)
  await waitSaved(page)
  await switchTo(page, 'elsewhere/album')
  await expect(page.locator('[data-photo]')).toHaveCount(0)
  await waitSaved(page)
  await expect(page.locator('.banner.err')).toHaveCount(0)
})

test('stays in the folder while its last edits cannot be saved', async ({ page }) => {
  await openFresh(page, {}, FILES)
  await waitSaved(page)
  await seed(page, FILES, 'other')
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = { write: true }))
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await switchTo(page, 'other')
  await expect(page.locator('.banner.info')).toContainText('not saved to the folder yet')
  await expect(page.locator('.folder')).toHaveText('album')
  await page.evaluate(() => ((window as unknown as { __pbFaults: object }).__pbFaults = {}))
  await page.getByRole('button', { name: 'Retry' }).click()
  await waitSaved(page)
  expect(placed(await album(page))).toEqual(['IMG_9000.JPG'])
  await switchTo(page, 'other')
  await expect(page.locator('.folder')).toHaveText('other')
})

test('the recovery screen lets you pick another folder', async ({ page }) => {
  await openFresh(page, { 'photobook.json': '{ broken' }, FILES)
  await expect(page.locator('.card .err')).toContainText('could not be read')
  await nextPick(page, null)
  await page.click('[data-pick]')
  await expect(page.locator('.card .err')).toContainText('could not be read')
  await nextPick(page, 'other')
  await page.click('[data-pick]')
  await expect(page.locator('.folder')).toHaveText('other')
  expect(await readText(page, 'photobook.json')).toBe('{ broken')
})

test('same name, size and file date in both folders: each shows its own photo', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(File.prototype, 'lastModified', { get: () => 1_600_000_000_000 }))
  await openFresh(page, {}, [])
  await waitSaved(page)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    for (const [dir, colour] of [['red', '#f00'], ['blue', '#00f']]) {
      const c = new OffscreenCanvas(400, 300)
      const ctx = c.getContext('2d')!
      ctx.fillStyle = colour
      ctx.fillRect(0, 0, 400, 300)
      const png = await c.convertToBlob()
      const w = await (await (await root.getDirectoryHandle(dir, { create: true })).getFileHandle('same.png', { create: true })).createWritable()
      await w.write(new Blob([png, new Uint8Array(20_000 - png.size)]))
      await w.close()
    }
  })
  const pixel = () => page.locator('[data-photo="same.png"] img').evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!
    ctx.drawImage(img, 0, 0, 1, 1)
    return [...ctx.getImageData(0, 0, 1, 1).data].map((v) => Math.round(v / 255))
  })
  await switchTo(page, 'red')
  await expect(page.locator('.folder')).toHaveText('red')
  await expect.poll(pixel).toEqual([1, 0, 0, 1])
  await switchTo(page, 'blue')
  await expect(page.locator('.folder')).toHaveText('blue')
  await expect.poll(pixel).toEqual([0, 0, 1, 1])
})

test('nothing can start while the last save before a switch is slow', async ({ page }) => {
  await openFresh(page, {}, FILES)
  await waitSaved(page)
  await page.evaluate(() => {
    const real = FileSystemFileHandle.prototype.createWritable
    FileSystemFileHandle.prototype.createWritable = async function (...a) { await new Promise((r) => setTimeout(r, 1500)); return real.apply(this, a) }
  })
  await page.click('[aria-label="Next spread"]')
  await dragTo(page, '[data-photo="IMG_9000.JPG"]', `${firstCell} >> nth=0`)
  await switchTo(page, 'other')
  await expect(page.locator('.card')).toContainText('Saving…')
  await expect(page.locator('[data-export]')).toHaveCount(0)
  await expect(page.locator('.folder')).toHaveText('other')
  expect(placed(await album(page))).toEqual(['IMG_9000.JPG'])
})

test('a long XMP block does not hide the camera date', async ({ page }) => {
  await openFresh(page, {}, FILES)
  await waitSaved(page)
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory()
    const src = new Uint8Array(await (await (await (await root.getDirectoryHandle('album')).getFileHandle('IMG_9000.JPG')).getFile()).arrayBuffer())
    let at = 2 // behind the segments at the start, EXIF among them
    while (src[at + 1] >= 0xe0 && src[at + 1] <= 0xef) at += 2 + src[at + 2] * 256 + src[at + 3]
    const segment = (marker: number, text: string) => {
      const s = new Uint8Array(65_000).fill(32)
      s.set([0xff, marker, (64_998 >> 8) & 255, 64_998 & 255])
      s.set(new TextEncoder().encode(text), 4)
      return s
    }
    const xmp = segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>')
    const dir = await root.getDirectoryHandle('long', { create: true })
    for (const [name, data] of [['zz.jpg', new Blob([src.slice(0, at), ...[1, 2, 3, 4].map(() => segment(0xef, 'x')), xmp, src.slice(at)])], ['IMG_8993.jpg', await (await (await root.getDirectoryHandle('album')).getFileHandle('IMG_8993.jpg')).getFile()]] as const) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await w.write(data)
      await w.close()
    }
  })
  await switchTo(page, 'long')
  await expect(page.locator('.folder')).toHaveText('long')
  expect(await page.locator('[data-photo]').evaluateAll((l) => l.map((e) => e.getAttribute('data-photo')))).toEqual(['zz.jpg', 'IMG_8993.jpg'])
})
