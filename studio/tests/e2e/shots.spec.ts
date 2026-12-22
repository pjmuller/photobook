// Screenshots for the report (not assertions). Run: SHOTS=1 pnpm e2e shots
import { expect, test } from '@playwright/test'
import { serialize } from '../../src/core/model'
import { openFresh, waitSaved } from './helpers'
import { testAlbum } from './album-fixture'

test.skip(!process.env.SHOTS, 'screenshots only on demand')
test('screens', async ({ page }) => {
  await openFresh(page, { 'photobook.json': serialize(testAlbum()) })
  await waitSaved(page)
  await page.click('[aria-label="Next spread"]')
  await expect(page.locator('.spread .clip img').first()).toBeVisible()
  await page.waitForTimeout(2500)
  await page.screenshot({ path: 'test-results/shots/editor.png' })
  // crop a bottom-row cell: nothing may hang below it and get clipped
  await page.locator('.spread .page-wrap.right [data-cell]').last().dblclick()
  await page.waitForTimeout(800)
  await page.screenshot({ path: 'test-results/shots/crop.png' })
  await page.keyboard.press('Escape')
  await page.click('[data-display]')
  await page.check('[data-bleed-toggle]')
  await page.screenshot({ path: 'test-results/shots/bleed.png' })
  await page.uncheck('[data-bleed-toggle]')
  await page.keyboard.press('Escape')
  await page.selectOption('[data-spread-select]', '0')
  await page.waitForTimeout(1500)
  await page.screenshot({ path: 'test-results/shots/cover.png' })

  for (const [w, h] of [[1440, 790], [1280, 640]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.selectOption('[data-spread-select]', '2')
    await page.click('[data-gallery-open]')
    await page.waitForTimeout(6000)
    await page.screenshot({ path: `test-results/shots/gallery-${w}.png` })
    const b = (await page.locator('[data-gallery-photo]').nth(14).boundingBox())!
    await page.mouse.move(b.x + 30, b.y + 30)
    await page.mouse.down()
    await page.mouse.move(w * 0.3, h * 0.4, { steps: 8 })
    await page.screenshot({ path: `test-results/shots/gallery-drag-${w}.png` })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.keyboard.press('Escape')
  }
})
