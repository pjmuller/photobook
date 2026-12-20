// Large-session soak: 300 photos (several 48 MP), 120 pages, repeated edits, full export. On demand:
// node scripts/gen-fixtures.mjs fixtures-out/soak 300 --big 6 && SOAK=1 FIXTURES=fixtures-out/soak pnpm e2e soak
import { expect, test } from '@playwright/test'
import { execSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createAlbum, createPage, serialize, type Layout } from '../../src/core/model'
import { dragTo, fixtureFiles, openFresh, waitSaved, album } from './helpers'

test.skip(!process.env.SOAK, 'soak only on demand')

/** Sum of resident memory (MB) of all Chromium-for-testing processes. */
const chromeRssMb = () => {
  try {
    const out = execSync(`ps -A -o rss=,command= | grep "ms-playwright" | grep -v grep`).toString()
    return Math.round(out.trim().split('\n').reduce((s, l) => s + Number(l.trim().split(/\s+/)[0] || 0), 0) / 1024)
  } catch { return 0 }
}

test('300 photos, 120 pages: edit, reload, export with flat memory', async ({ page }) => {
  test.setTimeout(30 * 60_000)
  const files = fixtureFiles().filter((f) => /\.jpe?g$/i.test(f) && f !== 'broken.jpg')
  const a = createAlbum(120)
  const layouts: Layout[] = ['2-3', '3-2', '2-2', '1-2', '2-1', '1', '1-1']
  let k = 0
  a.pages = a.pages.map((_, i) => {
    const p = createPage(layouts[i % layouts.length])
    for (const t of p.tracks) for (const c of t.cells) c.photo = { file: files[k++ % files.length], fx: 0.5, fy: 0.45, zoom: 1 + (k % 3) * 0.3 }
    return p
  })
  a.cover = { front: { file: files[0], fx: 0.5, fy: 0.5, zoom: 1 }, back: { file: files[1], fx: 0.5, fy: 0.5, zoom: 1 }, spineText: '2026' }

  let peak = 0
  const timer = setInterval(() => (peak = Math.max(peak, chromeRssMb())), 500)
  const t0 = Date.now()
  await openFresh(page, { 'photobook.json': serialize(a) })
  await waitSaved(page)
  const openMs = Date.now() - t0

  // repeated editing across spreads
  for (let i = 0; i < 25; i++) {
    await page.selectOption('[data-spread-select]', String(2 + ((i * 7) % 58)))
    await dragTo(page, `[data-photo] >> nth=${i % 8}`, '.spread [data-cell] >> nth=0')
  }
  await waitSaved(page)
  const edited = await album(page)
  await page.reload()
  await waitSaved(page)
  expect((await album(page)).revision).toBe(edited.revision)
  const editPeak = peak

  await page.click('[data-export]')
  const t1 = Date.now()
  await page.click('[data-export-start]')
  await expect(page.locator('[data-export-result]')).toContainText('Saved in the photo folder', { timeout: 25 * 60_000 })
  const exportMs = Date.now() - t1
  clearInterval(timer)
  const sizes = await page.evaluate(async () => {
    const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('album')).getDirectoryHandle('photobook-export')
    const out: Record<string, number> = {}
    for await (const [n, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) out[n] = Math.round((await h.getFile()).size / 1e6)
    return out
  })
  const result = { sizesMb: sizes, photos: files.length, pages: 120, openMs, editPeakRssMb: editPeak, exportMs, overallPeakRssMb: peak }
  mkdirSync('test-results/soak', { recursive: true })
  writeFileSync('test-results/soak/result.json', JSON.stringify(result, null, 2))
  console.log(result)
  expect(peak).toBeLessThan(4000)
})
