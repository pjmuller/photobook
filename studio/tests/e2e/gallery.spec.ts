import { expect, test, type Page } from '@playwright/test'
import { album, dragTo, openFresh, waitSaved } from './helpers'

const cell = '.spread [data-cell]'
const top = (page: Page) => page.locator('[data-gallery] .scroll').evaluate((e) => e.scrollTop)
/** A photo that is fully on screen in the overview, from the last visible row. */
const lastSeen = (page: Page) => page.evaluate(() => {
  const box = document.querySelector('[data-gallery] .scroll')!.getBoundingClientRect()
  const on = [...document.querySelectorAll<HTMLElement>('[data-gallery-photo]')].filter((e) => {
    const r = e.getBoundingClientRect()
    return r.top >= box.top && r.bottom <= box.bottom && !e.classList.contains('used')
  })
  return on[on.length - 1].dataset.galleryPhoto!
})

for (const [width, height] of [[1280, 640], [1024, 480]]) {
  test(`photo overview at ${width}×${height}: cancel, miss, drop and reopen keep place and work`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await openFresh(page)
    await waitSaved(page)
    await page.click('[aria-label="Next spread"]')
    const before = await album(page)

    await page.click('[data-gallery-open]')
    await expect(page.locator('[data-gallery-photo]').first()).toBeVisible()
    await page.locator('[data-gallery] .scroll').evaluate((e) => (e.scrollTop = 90))
    await page.waitForTimeout(100)
    const y = await top(page)
    if (height === 480) expect(y).toBe(90)
    const file = await lastSeen(page)
    const photo = `[data-gallery-photo="${file}"]`

    // the overview is out of the way as soon as the drag starts
    const b = (await page.locator(photo).boundingBox())!
    await page.mouse.move(b.x + 20, b.y + 20)
    await page.mouse.down()
    await page.mouse.move(b.x + 30, b.y + 20, { steps: 3 })
    await expect(page.locator('[data-gallery]')).toHaveCSS('opacity', '0')
    await expect(page.locator('[data-gallery-close]')).toHaveCount(0)
    // Escape while dragging: back in the overview, nothing placed
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await expect(page.locator('[data-gallery]')).toHaveCSS('opacity', '1')
    expect(await top(page)).toBe(y)

    // dropped beside a page: same
    await dragTo(page, photo, '.strip')
    await expect(page.locator('[data-gallery]')).toHaveCSS('opacity', '1')
    expect(await top(page)).toBe(y)
    expect(await album(page)).toEqual(before)

    // the dragged thumbnail disappears (a resize can do that): the drag ends, nothing stuck, nothing placed
    const c = (await page.locator(photo).boundingBox())!
    await page.mouse.move(c.x + 20, c.y + 20)
    await page.mouse.down()
    await page.mouse.move(c.x + 40, c.y + 20, { steps: 3 })
    await page.locator(photo).evaluate((e) => e.remove())
    await expect(page.locator('[data-gallery]')).toHaveCSS('opacity', '1')
    await page.mouse.up()
    expect(await album(page)).toEqual(before)
    await page.keyboard.press('Escape')
    await page.keyboard.press('g')
    await expect(page.locator(photo)).toBeVisible()
    expect(await top(page)).toBe(y)

    // the pages behind the overview cannot be reached with the keyboard
    await expect(page.locator('.stage')).toHaveAttribute('inert', '')

    // dropped on a cell: placed, pages stay, the strip shows the photo and its neighbours
    await dragTo(page, photo, `${cell} >> nth=1`)
    await expect(page.locator('[data-gallery]')).toHaveCount(0)
    await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[1].photo?.file).toBe(file)
    await expect(page.locator(`[data-photo="${file}"]`)).toBeInViewport()

    // reopened where it was, with the placed photo marked
    await page.keyboard.press('g')
    await expect(page.locator(`${photo}.current.used`)).toBeInViewport()
    expect(await top(page)).toBe(y)

    // arrow keys do not turn the hidden pages; Escape closes
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-gallery]')).toHaveCount(0)
    await expect(page.locator('[data-spread-select]')).toHaveValue('2')

    // with used photos hidden, the strip still lands next to the placed photo
    await page.click('[data-display]')
    await page.check('[data-hide-used]')
    await page.keyboard.press('Escape')
    await page.click('[data-gallery-open]')
    await expect(page.locator(photo)).toHaveCount(0)
    const second = await lastSeen(page)
    await dragTo(page, `[data-gallery-photo="${second}"]`, `${cell} >> nth=0`)
    await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[0].photo?.file).toBe(second)
    expect(await page.locator('.strip').evaluate((e) => e.scrollLeft)).toBeGreaterThan(0)

    // undo works as for any drop, and all of it survives a reload
    await page.keyboard.press('Meta+z')
    await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[0].photo).toBeUndefined()
    await waitSaved(page)
    const done = await album(page)
    await page.reload()
    await waitSaved(page)
    expect(await album(page)).toEqual(done)
  })
}

test('photo overview: pointing enlarges, moving on follows, pressing shrinks; a click shows it large', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openFresh(page)
  await waitSaved(page)
  await page.click('[aria-label="Next spread"]')
  await page.click('[data-gallery-open]')
  const tile = (n: number) => page.locator('[data-gallery-photo]').nth(n)
  const big = page.locator('[data-enlarged]')
  const over = async (n: number) => {
    const b = (await tile(n).boundingBox())!
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 })
    return b
  }

  // passing over quickly shows nothing; resting does, three times as big or as large as the window allows
  await expect(tile(3)).toBeVisible()
  const a = await over(3)
  await expect(big).toHaveCount(0)
  await expect(big.locator('img')).toBeVisible()
  const e = (await big.boundingBox())!
  expect(e.height / a.height).toBeGreaterThan(1.8)
  expect(e.width / e.height).toBeCloseTo(a.width / a.height, 1)
  // its row stays free, so the next photo can be pointed at, and follows at once
  expect(e.y >= a.y + a.height || e.y + e.height <= a.y).toBe(true)
  const src = await big.locator('img').getAttribute('src')
  await over(4)
  await expect(big.locator('img')).not.toHaveAttribute('src', src!, { timeout: 150 })
  await expect(page.locator('[data-gallery-photo].current')).toHaveAttribute('data-gallery-photo', (await tile(4).getAttribute('data-gallery-photo'))!)

  // pressing removes it, dragging works as always
  await page.mouse.down()
  await expect(big).toHaveCount(0)
  await page.mouse.move(640, 300, { steps: 5 })
  await expect(page.locator('[data-gallery]')).toHaveCSS('opacity', '0')
  await expect(page.locator('.drag-ghost')).toHaveCSS('width', '110px')
  await page.keyboard.press('Escape')
  await page.mouse.up()

  // a click: large, arrows walk through the photos, Escape goes back one step at a time
  const names = await page.locator('[data-gallery-photo]').evaluateAll((els) => els.map((x) => (x as HTMLElement).dataset.galleryPhoto!))
  await tile(5).click()
  const large = page.locator('[data-large]')
  await expect(large).toContainText(names[5])
  await expect(page.locator('[data-gallery-close]')).toContainText('All photos')
  await page.keyboard.press('ArrowRight')
  await expect(large).toContainText(names[6])
  await page.keyboard.press('Escape')
  await expect(large).toHaveCount(0)
  await expect(page.locator(`[data-gallery-photo="${names[6]}"].current`)).toBeInViewport() // where the parent was looking last

  // the keyboard opens it too
  await tile(5).focus()
  await page.keyboard.press('Enter')
  await expect(large).toContainText(names[5])
  await page.keyboard.press('Escape')

  // clicking the large photo also goes back
  await tile(5).click()
  await large.locator('img').click()
  await expect(large).toHaveCount(0)

  // beside the photo too
  await tile(5).click()
  await page.mouse.click(120, 200)
  await expect(large).toHaveCount(0)

  // the large photo drags onto a page; a miss keeps it large, also when it ends beside the photo
  await tile(5).click()
  const photoBox = (await large.locator('img').boundingBox())!
  expect(photoBox.height).toBeGreaterThan(450)
  await page.mouse.move(640, 300)
  await page.mouse.down()
  await page.mouse.move(12, 300, { steps: 5 }) // no page there
  await page.mouse.up()
  await expect(large).toBeVisible()
  await dragTo(page, '[data-large] img', '.strip')
  await expect(large).toBeVisible()
  await dragTo(page, '[data-large] img', `${cell} >> nth=0`)
  await expect(page.locator('[data-gallery]')).toHaveCount(0)
  await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[0].photo?.file).toBe(names[5])

  // a used photo says where it is and goes there
  await page.click('[aria-label="Next spread"]')
  await page.keyboard.press('g')
  await page.locator(`[data-gallery-photo="${names[5]}"]`).click()
  await page.click('[data-show-page]')
  await expect(page.locator('[data-gallery]')).toHaveCount(0)
  await expect(page.locator('[data-spread-select]')).toHaveValue('2')
})

test('photo strip: pointing enlarges over the pages, a click shows it large, arrows walk on, both drag onto a page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await openFresh(page)
  await waitSaved(page)
  await page.click('[aria-label="Next spread"]')
  const tile = (n: number) => page.locator('[data-photo]').nth(n)
  const names = await page.locator('[data-photo]').evaluateAll((els) => els.map((x) => (x as HTMLElement).dataset.photo!))
  const big = page.locator('[data-enlarged]')
  const large = page.locator('[data-large]')
  const a = (await tile(2).boundingBox())!
  await page.mouse.move(a.x + 90, a.y + 60, { steps: 3 })
  await expect(big.locator('img')).toBeVisible()
  const e = (await big.boundingBox())!
  expect(e.height).toBeGreaterThan(300)
  expect(e.y).toBeGreaterThanOrEqual(0)
  expect(e.y + e.height).toBeLessThanOrEqual(a.y)
  await expect(page.locator(`[data-photo="${names[2]}"].current`)).toBeVisible()
  await expect(page.locator('.strip .current')).toHaveCount(1)
  // away from the strip: gone, the pages are free again
  await page.mouse.move(640, 200)
  await expect(big).toHaveCount(0)

  // dragging from an enlarged photo
  await page.mouse.move(a.x + 90, a.y + 60, { steps: 3 })
  await expect(big).toBeVisible()
  await dragTo(page, `[data-photo="${names[2]}"]`, `${cell} >> nth=0`)
  await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[0].photo?.file).toBe(names[2])

  // a click, also on a used photo: large over the pages; the arrows walk on without turning pages
  await page.click(`[data-photo="${names[2]}"]`)
  await expect(large).toContainText(names[2])
  await expect(page.locator('[data-show-page]')).toBeVisible()
  await expect(page.locator('[data-gallery-close]')).toContainText('Back to pages')
  for (let i = 0; i < 9; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(large).toHaveCount(0)
  await expect(page.locator('[data-spread-select]')).toHaveValue('2')
  // back in the strip, scrolled to and marked where the parent was
  await expect(page.locator('.strip .current')).toHaveCount(1)
  await expect(page.locator('.strip .current')).toBeInViewport({ ratio: 1 })
  const now = (await page.locator('.strip .current').getAttribute('data-photo'))!
  expect(names.indexOf(now) === 11 || !names.includes(now)).toBe(true)

  await expect(page.locator('.strip .current')).toBeFocused()

  // used photos hidden while one is open: the arrows go to its neighbours, not to the start
  await page.locator('.strip').evaluate((e) => (e.scrollLeft = 0))
  await page.click(`[data-photo="${names[2]}"]`)
  await expect(large).toContainText(names[2])
  await page.click('[data-display]')
  await page.check('[data-hide-used]')
  await page.click('[data-display]')
  await page.locator('[data-large]').getByLabel('Next photo').click()
  await expect(large).toContainText(names[3])
  await page.keyboard.press('Escape')
  await page.click('[data-display]')
  await page.uncheck('[data-hide-used]')
  await page.click('[data-display]')

  // viewing far away in the overview leaves the strip where it was
  await page.locator('.strip').evaluate((e) => (e.scrollLeft = 0))
  await page.click('[data-gallery-open]')
  await page.locator('[data-gallery-photo]').last().click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-gallery]')).toHaveCount(0)
  expect(await page.locator('.strip').evaluate((e) => e.scrollLeft)).toBe(0)
  await page.locator('.strip').evaluate((e) => (e.scrollLeft = 1700))
  await page.locator(`[data-photo="${now}"]`).click()
  await page.keyboard.press('Escape')

  // from the large view onto a page; a miss keeps it large
  await page.locator('.strip .current').click()
  await dragTo(page, '[data-large] img', 'header')
  await expect(large).toBeVisible()
  await dragTo(page, '[data-large] img', `${cell} >> nth=1`)
  await expect(large).toHaveCount(0)
  await expect.poll(async () => (await album(page)).pages[1].tracks[0].cells[1].photo?.file).toBe(now)
})
