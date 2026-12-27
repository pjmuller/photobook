// Folder scan (headers where possible), thumbnails and previews with a bounded cache.
import exifr from 'exifr'
import { byDate, photoDate, type Dated, type EmbeddedDates } from '../core/dates'
import { sniff, measure, type Kind } from './decode'
import type { DecodeReply, DecodeRequest } from './decode.worker'
import { idbGet, idbSet } from './idb'
import { toJpeg } from './jpeg'

export interface PhotoInfo {
  name: string
  kind: Kind
  handle: FileSystemFileHandle
  size: number
  mtime: number
  date: number // ms; see core/dates.ts
  dated: Dated
  w: number // upright pixel size
  h: number
}

export interface ScanResult { photos: PhotoInfo[]; unsupported: string[] }

const IMAGE = /\.(jpe?g|png|webp|gif|avif|tiff?|hei[cf]|hif)$/i
const RAW = /\.(raw|cr[23]|nef|arw|dng|raf|orf|rw2)$/i // camera raw: listed as unusable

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

const TAGS = { ifd0: { pick: ['Orientation', 'ModifyDate'] }, exif: { pick: ['DateTimeOriginal', 'CreateDate'] } } as unknown as object // exifr's types miss `pick` on ifd0

/** A long XMP block can run past the part that is read; exifr then reports an error and leaves out the EXIF too: read more, else skip XMP. */
async function readTags(file: File, kind: Kind) {
  for (const len of [256 * 1024, 4 * 1024 * 1024]) {
    const meta = await parseTags(file, kind, len, true).catch(() => ({ errors: true }))
    if (!meta?.errors) return meta
  }
  return parseTags(file, kind, 256 * 1024, false)
}
const parseTags = async (file: File, kind: Kind, len: number, xmp: boolean) =>
  exifr.parse(kind === 'jpeg' ? await file.slice(0, len).arrayBuffer() : file, { ...TAGS, xmp, mergeOutput: false, translateValues: false, reviveValues: false })

async function inspect(name: string, handle: FileSystemFileHandle): Promise<PhotoInfo | null> {
  const file = await handle.getFile()
  const kind = await sniff(file) // the name can lie: a .tiff can hold a HEIC
  if (!kind) return null
  const size = kind === 'jpeg' ? await readSize(file) : null
  if (kind === 'jpeg' && !size) return null
  let { w, h } = size ? { w: size[0], h: size[1] } : kind === 'native' ? await measure(file, kind) : (await ask({ op: 'measure', file, kind })).size!
  let tags: EmbeddedDates = {}
  try {
    const meta = await readTags(file, kind)
    const turn = meta?.ifd0?.Orientation
    if (kind === 'jpeg' && turn >= 5 && turn <= 8) [w, h] = [h, w] // the others are measured upright
    tags = {
      taken: meta?.exif?.DateTimeOriginal, digitized: meta?.exif?.CreateDate, dateCreated: meta?.photoshop?.DateCreated,
      fileCreated: meta?.xmp?.CreateDate, edited: [meta?.ifd0?.ModifyDate, meta?.xmp?.ModifyDate, meta?.xmp?.MetadataDate],
    }
  } catch { /* no metadata: the name or the file date */ }
  return { name, kind, handle, size: file.size, mtime: file.lastModified, ...photoDate(name, tags, file.lastModified), w, h }
}

export async function scanFolder(dir: FileSystemDirectoryHandle, onProgress?: (n: number) => void): Promise<ScanResult> {
  const entries: [string, FileSystemFileHandle][] = []
  const unsupported: string[] = []
  for await (const [name, h] of dir.entries()) {
    if (h.kind !== 'file' || name.startsWith('.')) continue
    if (IMAGE.test(name)) entries.push([name, h as FileSystemFileHandle])
    else if (RAW.test(name)) unsupported.push(name)
  }
  const photos: PhotoInfo[] = []
  let i = 0
  await pool(entries, 6, async ([name, h]) => {
    const info = await inspect(name, h).catch((e) => {
      if (e instanceof NoDecoder) throw e
      return null
    })
    if (info) photos.push(info)
    else unsupported.push(name)
    onProgress?.(++i)
  })
  photos.sort(byDate)
  unsupported.sort()
  return { photos, unsupported }
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) await fn(items[next++])
  }))
}

// ---------- TIFF and HEIC worker ----------

class Undecodable extends Error {}
/** No network, or a tab from before an update: the photos are fine, so never report them as unusable. */
class NoDecoder extends Error {
  constructor() { super('part of the app could not be loaded. Check the internet connection, then reload this page.') }
}

let worker: Worker | null = null
let idle: ReturnType<typeof setTimeout> | undefined
let lastId = 0
const waiting = new Map<number, { ok(r: DecodeReply): void; fail(e: Error): void }>()
type Ask = DecodeRequest extends infer R ? (R extends DecodeRequest ? Omit<R, 'id'> : never) : never

function ask(req: Ask): Promise<DecodeReply> {
  clearTimeout(idle)
  if (!worker) {
    worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<DecodeReply>) => {
      const w = waiting.get(e.data.id)
      waiting.delete(e.data.id)
      if (!waiting.size) idle = setTimeout(stop, 20_000) // gives its memory back
      if (e.data.error) w?.fail(e.data.offline ? new NoDecoder() : new Undecodable(e.data.error))
      else w?.ok(e.data)
    }
    worker.onerror = () => {
      stop()
      for (const w of waiting.values()) w.fail(new NoDecoder())
      waiting.clear()
    }
  }
  const id = ++lastId
  return new Promise((ok, fail) => {
    waiting.set(id, { ok, fail })
    worker!.postMessage({ ...req, id })
  })
}
function stop() { worker?.terminate(); worker = null }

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

/** Told when a TIFF or HEIC turns out to be damaged: its header was fine, so the scan let it through. */
export const onDamaged = { call: (_photo: PhotoInfo) => {} }
const inBrowser = (info: PhotoInfo) => info.kind === 'jpeg' || info.kind === 'native'

async function render(info: PhotoInfo, tier: Tier): Promise<Blob> {
  const file = await info.handle.getFile()
  const edge = EDGE[tier]
  if (!inBrowser(info)) {
    // decoding is the slow part: make both sizes in one go
    const otherKey = cacheKey(info, tier === 'thumb' ? 'preview' : 'thumb') // now: the folder can change meanwhile
    const [thumb, preview] = (await ask({ op: 'render', file, kind: info.kind, edges: [EDGE.thumb, EDGE.preview] }).catch((e) => {
      if (e instanceof Undecodable) onDamaged.call(info)
      throw e
    })).blobs!
    void idbSet('cache', otherKey, tier === 'thumb' ? preview : thumb).catch(() => {})
    return tier === 'thumb' ? thumb : preview
  }
  const opts: ImageBitmapOptions = { imageOrientation: 'from-image', resizeQuality: tier === 'thumb' ? 'medium' : 'high' }
  if (Math.max(info.w, info.h) > edge) {
    if (info.w >= info.h) opts.resizeWidth = edge
    else opts.resizeHeight = edge
  }
  const bmp = await createImageBitmap(file, opts)
  try { return await toJpeg(bmp, edge) } finally { bmp.close() }
}

/** Every pixel, as something an <img> can show. The caller revokes the URL. */
export async function originalUrl(info: PhotoInfo): Promise<string> {
  const file = await info.handle.getFile()
  return URL.createObjectURL(inBrowser(info) ? file : (await ask({ op: 'render', file, kind: info.kind, edges: [Infinity] })).blobs![0])
}

/** Set per album: another folder can have a photo with the same name, size and file date. */
export const cacheScope = { albumId: '' }
const cacheKey = (info: PhotoInfo, tier: Tier) => `${cacheScope.albumId}:${tier}:${info.name}:${info.size}:${info.mtime}`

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

const caches: Record<Tier, UrlCache> = { thumb: new UrlCache(3000), preview: new UrlCache(120) }
const inflight = new Map<string, Promise<string>>()

/** Object URL for a photo at a tier. Cached in IndexedDB by album+name+size+mtime. */
export function photoUrl(info: PhotoInfo, tier: Tier): Promise<string> {
  const key = cacheKey(info, tier)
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
  return caches[tier].get(cacheKey(info, tier))
}
