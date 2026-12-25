import { expect, type Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const FIX = resolve(process.env.FIXTURES ?? 'fixtures-out/basic')
/** All but cut-*, which only show their damage once decoded. */
export const fixtureFiles = () => readdirSync(FIX).filter((f) => !/^(\.|cut-)/.test(f))

/** Same wrapper the app uses: window.showDirectoryPicker, here returning an OPFS directory. */
export async function injectPicker(page: Page, dirName = 'album') {
  await page.addInitScript((name) => {
    ;(window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })
  }, dirName)
}

/** Fill an OPFS folder with the generated photos (served through a routed fake host). */
export async function seed(page: Page, files = fixtureFiles(), dirName = 'album', extra: Record<string, string> = {}) {
  await page.route('https://fixtures.test/**', (route) =>
    route.fulfill({ path: join(FIX, decodeURIComponent(new URL(route.request().url()).pathname.slice(1))), headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.evaluate(
    async ({ files, dirName, extra }) => {
      const root = await navigator.storage.getDirectory()
      await root.removeEntry(dirName, { recursive: true }).catch(() => {})
      const dir = await root.getDirectoryHandle(dirName, { create: true })
      for (const f of files) {
        const b = await (await fetch(`https://fixtures.test/${encodeURIComponent(f)}`)).blob()
        const w = await (await dir.getFileHandle(f, { create: true })).createWritable()
        await w.write(b)
        await w.close()
      }
      for (const [name, text] of Object.entries(extra)) {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable()
        await w.write(text)
        await w.close()
      }
    },
    { files, dirName, extra },
  )
}

export async function readText(page: Page, path: string, dirName = 'album'): Promise<string | null> {
  return page.evaluate(
    async ({ path, dirName }) => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dirName)
      const parts = path.split('/')
      try {
        for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p)
        return await (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text()
      } catch { return null }
    },
    { path, dirName },
  )
}

export async function listDir(page: Page, path = '', dirName = 'album'): Promise<string[]> {
  return page.evaluate(
    async ({ path, dirName }) => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(dirName)
      for (const p of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(p)
      const out: string[] = []
      for await (const [n] of (d as unknown as { entries(): AsyncIterable<[string]> }).entries()) out.push(n)
      return out.sort()
    },
    { path, dirName },
  )
}

export async function album(page: Page) {
  const t = await readText(page, 'photobook.json')
  return t ? JSON.parse(t) : null
}

export async function openFresh(page: Page, extra: Record<string, string> = {}, files?: string[]) {
  await injectPicker(page)
  await page.goto('/')
  await page.evaluate(async () => {
    indexedDB.deleteDatabase('photobook-studio')
  })
  await seed(page, files, 'album', extra)
  await page.reload()
  await page.click('[data-pick]')
  await expect(page.locator('[data-save-pill], .card .err').first()).toBeVisible()
}

export async function waitSaved(page: Page) {
  await expect(page.locator("[data-save-pill]")).toHaveText(/Saved/, { timeout: 15_000 })
}

/** Real pointer drag with intermediate moves. */
export async function dragTo(page: Page, from: string, to: string, opts: { cancel?: boolean } = {}) {
  const a = (await page.locator(from).first().boundingBox())!
  const b = (await page.locator(to).first().boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  if (opts.cancel) await page.keyboard.press('Escape')
  await page.mouse.up()
}

export async function fetchFile(page: Page, path: string): Promise<Buffer> {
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
