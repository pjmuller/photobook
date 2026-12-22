// Folder scan (JPEG headers only), thumbnails and previews with a bounded cache.
import exifr from 'exifr'
import { idbGet, idbSet } from './idb'

export interface PhotoInfo {
  name: string
  handle: FileSystemFileHandle
  size: number
  mtime: number
  date: number // ms; EXIF DateTimeOriginal, else file mtime
  w: number // upright pixel size
  h: number
}

export interface ScanResult { photos: PhotoInfo[]; unsupported: string[] }

const JPEG = /\.jpe?g$/i
const OTHER_IMAGE = /\.(heic|heif|png|tiff?|webp|gif|raw|cr2|nef|arw|dng)$/i

/** Walk JPEG markers to the SOF segment: [width, height] as stored (before EXIF rotation). */
export function jpegSize(buf: ArrayBuffer): [number, number] | null {
  const d = new DataView(buf)
  if (d.byteLength < 4 || d.getUint16(0) !== 0xffd8) return null
  let i = 2
  while (i + 9 < d.byteLength) {
    if (d.getUint8(i) !== 0xff) return null
    const m = d.getUint8(i + 1)
    if (m === 0xff) { i++; continue }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [d.getUint16(i + 7), d.getUint16(i + 5)]
    i += 2 + d.getUint16(i + 2)
  }
  return null
}

async function readSize(file: File): Promise<[number, number] | null> {
  for (const len of [256 * 1024, 4 * 1024 * 1024]) {
    const s = jpegSize(await file.slice(0, len).arrayBuffer())
    if (s) return s
    if (file.size <= len) break
  }
  return null
}

async function inspect(name: string, handle: FileSystemFileHandle): Promise<PhotoInfo | null> {
  const file = await handle.getFile()
  const size = await readSize(file)
  if (!size) return null
  let orientation = 1
  let date = file.lastModified
  try {
    const head = await file.slice(0, 256 * 1024).arrayBuffer()
    const meta = await exifr.parse(head, { pick: ['DateTimeOriginal', 'Orientation'], translateValues: false })
    if (meta?.Orientation) orientation = meta.Orientation
    if (meta?.DateTimeOriginal instanceof Date && !isNaN(+meta.DateTimeOriginal)) date = +meta.DateTimeOriginal
  } catch { /* no EXIF: keep defaults */ }
  const [w, h] = orientation >= 5 && orientation <= 8 ? [size[1], size[0]] : size
  return { name, handle, size: file.size, mtime: file.lastModified, date, w, h }
}

export async function scanFolder(dir: FileSystemDirectoryHandle, onProgress?: (n: number) => void): Promise<ScanResult> {
  const entries: [string, FileSystemFileHandle][] = []
  const unsupported: string[] = []
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'file' || name.startsWith('.')) continue
    if (JPEG.test(name)) entries.push([name, h as FileSystemFileHandle])
    else if (OTHER_IMAGE.test(name)) unsupported.push(name)
  }
  const photos: PhotoInfo[] = []
  let i = 0
  await pool(entries, 6, async ([name, h]) => {
    const info = await inspect(name, h).catch(() => null)
    if (info) photos.push(info)
    else unsupported.push(name)
    onProgress?.(++i)
  })
  photos.sort((a, b) => a.date - b.date || a.name.localeCompare(b.name))
  unsupported.sort()
  return { photos, unsupported }
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++])
  }))
}

// ---------- thumbnails and previews ----------

export type Tier = 'thumb' | 'preview'
const EDGE: Record<Tier, number> = { thumb: 320, preview: 2000 }

let active = 0
const queue: { key: string; go: () => void }[] = []
/** Newest request first: after a fast scroll, what is on screen now loads before what went past. */
async function slot<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (active >= 2) await new Promise<void>((r) => queue.push({ key, go: r }))
  active++
  try { return await fn() } finally { active--; queue.pop()?.go() }
}

async function render(info: PhotoInfo, tier: Tier): Promise<Blob> {
  const file = await info.handle.getFile()
  const edge = EDGE[tier]
  const opts: ImageBitmapOptions = { imageOrientation: 'from-image', resizeQuality: tier === 'thumb' ? 'medium' : 'high' }
  if (Math.max(info.w, info.h) > edge) {
    if (info.w >= info.h) opts.resizeWidth = edge
    else opts.resizeHeight = edge
  }
  const bmp = await createImageBitmap(file, opts)
  try {
    const canvas = new OffscreenCanvas(bmp.width, bmp.height)
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: false })!
    ctx.drawImage(bmp, 0, 0)
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: tier === 'thumb' ? 0.8 : 0.88 })
  } finally {
    bmp.close()
  }
}

/** Bounded object-URL LRU per tier; URLs are revoked on eviction. */
class UrlCache {
  private map = new Map<string, string>()
  constructor(private max: number) {}
  get(k: string) {
    const v = this.map.get(k)
    if (v) { this.map.delete(k); this.map.set(k, v) }
    return v
  }
  set(k: string, v: string) {
    this.map.set(k, v)
    while (this.map.size > this.max) {
      const [old, url] = this.map.entries().next().value as [string, string]
      this.map.delete(old)
      URL.revokeObjectURL(url)
    }
  }
}

const caches: Record<Tier, UrlCache> = { thumb: new UrlCache(3000), preview: new UrlCache(40) }
const inflight = new Map<string, Promise<string>>()

/** Object URL for a photo at a tier. Cached in IndexedDB by name+size+mtime. */
export function photoUrl(info: PhotoInfo, tier: Tier): Promise<string> {
  const key = `${tier}:${info.name}:${info.size}:${info.mtime}`
  const hit = caches[tier].get(key)
  if (hit) return Promise.resolve(hit)
  let p = inflight.get(key)
  if (!p) {
    p = (async () => {
      let blob = await idbGet<Blob>('cache', key).catch(() => undefined)
      if (!blob) {
        blob = await slot(key, () => render(info, tier))
        void idbSet('cache', key, blob).catch(() => {})
      }
      const url = URL.createObjectURL(blob)
      caches[tier].set(key, url)
      return url
    })().finally(() => inflight.delete(key))
    inflight.set(key, p)
  } else {
    const i = queue.findIndex((q) => q.key === key)
    if (i >= 0) queue.push(...queue.splice(i, 1)) // asked for again: back on screen
  }
  return p
}

/** Peek without loading. */
export function cachedUrl(info: PhotoInfo, tier: Tier): string | undefined {
  return caches[tier].get(`${tier}:${info.name}:${info.size}:${info.mtime}`)
}
