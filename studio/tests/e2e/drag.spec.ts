// Dragging the way people do: a photo from the strip into a cell and back out, over and over, slow and quick, with a
// shaky hand, releasing at once or after holding. Every single one must land and be saved.
// `early`: the last small movement already says "no button" and the release follows. Chrome lets go of the pointer
// (lostpointercapture) before pointerup then. Playwright's own mouse never does that, a real one can.
import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { album, openFresh, waitSaved } from './helpers'

const ROUNDS = Number(process.env.ROUNDS ?? 12)
type Why = { type: string; target: string; selected: string }

/** Seeded, so a failure can be replayed. */
function random(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
}

async function gesture(page: Page, cdp: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }, g: { ms: number; press: number; hold: number }, early: boolean, rnd: () => number) {
  await page.mouse.move(from.x - 25, from.y - 8)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  if (g.press) await page.waitForTimeout(g.press)
  const n = Math.max(3, Math.round(g.ms / 16))
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const k = t * t * (3 - 2 * t) // speeds up, slows down
    const shake = i === n ? 0 : 3
    await page.mouse.move(from.x + (to.x - from.x) * k + (rnd() - 0.5) * 2 * shake, from.y + (to.y - from.y) * k + (rnd() - 0.5) * 2 * shake)
    await page.waitForTimeout(8)
  }
  if (g.hold) await page.waitForTimeout(g.hold)
  if (early) await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to.x + 1, y: to.y, button: 'none', buttons: 0 })
  await page.mouse.up()
}

test('photos dragged in and out of a cell again and again always land', async ({ page }) => {
  test.setTimeout(180_000)
  await page.addInitScript(() => {
    const log: Why[] = ((window as unknown as { __why: Why[] }).__why = [])
    for (const type of ['dragstart', 'pointercancel', 'selectstart', 'blur', 'lostpointercapture']) {
      window.addEventListener(type, (e) => {
        const el = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement
        log.push({ type, target: el?.closest?.('[data-photo],[data-cell]')?.className ?? String(e.target), selected: String(getSelection()?.type) })
      }, true)
    }
  })
  const cdp = await page.context().newCDPSession(page)
  await openFresh(page)
  await waitSaved(page)
  await page.click('[aria-label="Next spread"]')
  await page.locator('.strip').evaluate((e) => (e.scrollLeft = e.scrollWidth))
  await page.waitForTimeout(300)
  const cell = page.locator('.spread .page-wrap.right [data-cell]').nth(1)
  const c = (await cell.boundingBox())!
  const rnd = random(7)
  const pick = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width * (0.2 + 0.6 * rnd()), y: b.y + b.height * (0.2 + 0.6 * rnd()) })
  const kinds = [
    { name: 'quick', ms: 90, press: 0, hold: 0 },
    { name: 'normal', ms: 300, press: 60, hold: 0 },
    { name: 'held at the end', ms: 300, press: 0, hold: 700 },
    { name: 'held before moving', ms: 200, press: 400, hold: 100 },
  ]
  const score: Record<string, string[]> = {}
  const file = async () => (await album(page)).pages[2].tracks[0].cells[1].photo?.file
  const failures: string[] = []
  const thumbs = await page.locator('[data-photo]').evaluateAll((els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.left > 20 && r.right < innerWidth - 110 }).map((e) => (e as HTMLElement).dataset.photo!))

  for (let i = 0; i < ROUNDS; i++) {
    const g = kinds[i % kinds.length]
    const early = (i >> 2) % 2 === 1
    const name = thumbs[Math.floor(i / 3) % thumbs.length] // the same photo a few times in a row
    for (const dir of ['in', 'out'] as const) {
      const t = (await page.locator(`[data-photo="${name}"]`).boundingBox())!
      const [a, b] = dir === 'in' ? [t, c] : [c, t]
      await page.evaluate(() => { (window as unknown as { __why: Why[] }).__why.length = 0 })
      await gesture(page, cdp, pick(a), pick(b), g, early, rnd)
      const shown = await cell.evaluate((e) => !e.classList.contains('empty'))
      const ok = shown === (dir === 'in')
      ;(score[`${dir}, ${early ? 'early no-button move' : 'plain release'}, ${g.name}`] ??= []).push(ok ? '✓' : '✗')
      if (ok) {
        // the file in the folder says the same (not every time: a save takes a second)
        if (i % 6 === 0) await expect.poll(file).toBe(dir === 'in' ? name : undefined)
        continue
      }
      const why = await page.evaluate(() => (window as unknown as { __why: Why[] }).__why.map((w) => `${w.type}@${w.target}[${w.selected}]`).join(' '))
      failures.push(`round ${i} ${dir} ${early ? 'early' : 'plain'} ${g.name}: ${why}`)
      if (failures.length === 1 && process.env.PROOF) await page.screenshot({ path: `${process.env.PROOF}` })
      if (await page.locator('[data-large]').count()) await page.keyboard.press('Escape')
      // set it right, so the next trial starts from the expected state
      await page.keyboard.press('Escape')
      await page.evaluate(() => getSelection()?.empty())
      const want = dir === 'in'
      for (let n = 0; n < 5 && want === await cell.evaluate((e) => e.classList.contains('empty')); n++) {
        await page.evaluate(() => getSelection()?.empty())
        await gesture(page, cdp, pick(a), pick(b), kinds[1], false, rnd)
      }
    }
  }
  const all = Object.values(score).flat()
  console.log(`landed ${all.filter((x) => x === '✓').length}/${all.length}`, JSON.stringify(Object.fromEntries(Object.entries(score).map(([k, v]) => [k, v.join('')])), null, 1), '\n' + failures.slice(0, 8).join('\n'))
  await waitSaved(page)
  expect(await file()).toBeUndefined()
  expect(failures).toEqual([])
})

test('losing the window for a moment does not drop the drag; letting go elsewhere places nothing', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await openFresh(page)
  await waitSaved(page)
  await page.click('[aria-label="Next spread"]')
  const cell = page.locator('.spread .page-wrap.right [data-cell]').nth(1)
  const c = (await cell.boundingBox())!
  const t = (await page.locator('[data-photo]').nth(3).boundingBox())!
  const start = async () => {
    await page.mouse.move(t.x + 60, t.y + 60)
    await page.mouse.down()
    await page.mouse.move(c.x + 60, c.y + 60, { steps: 8 })
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  }
  // the button came up while another app had the pointer
  await start()
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x + 70, y: c.y + 70, button: 'none', buttons: 0 })
  await expect(page.locator('.drag-ghost')).toHaveCount(0)
  await page.mouse.up()
  await expect(cell).toHaveClass(/empty/)
  // still pressed: the drag goes on
  await start()
  await page.mouse.move(c.x + 80, c.y + 80, { steps: 3 })
  await page.mouse.up()
  await expect(cell).not.toHaveClass(/empty/)
})
