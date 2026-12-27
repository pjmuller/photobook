// One way in for every photo format: what kind a file is (by content, not name), its upright size, its pixels.
// JPEG, PNG, WebP and AVIF go to the browser. TIFF and HEIC are decoded here, on this computer; the decoders load on
// first use. Runs in a worker for those two (decode.worker.ts, export.worker.ts).
import { toPng, type Colour, type Pixels } from '../core/png'

export type Kind = 'jpeg' | 'native' | 'tiff' | 'heic'

export async function sniff(file: Blob): Promise<Kind | null> {
  return kindOf(new Uint8Array(await file.slice(0, 64).arrayBuffer()))
}

export function kindOf(b: Uint8Array): Kind | null {
  const s = String.fromCharCode(...b)
  if (s.startsWith('\xff\xd8\xff')) return 'jpeg'
  if (s.startsWith('\x89PNG') || s.startsWith('GIF8') || (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP')) return 'native'
  if (s.startsWith('II*\0') || s.startsWith('MM\0*') || s.startsWith('II+\0') || s.startsWith('MM\0+')) return 'tiff'
  if (s.slice(4, 8) === 'ftyp') {
    const size = new DataView(b.buffer, b.byteOffset).getUint32(0)
    const brands = s.slice(8, Math.min(size, s.length)) // major brand, version, compatible brands
    if (/avif|avis/.test(brands)) return 'native'
    if (/hei[cxms]|hev[cx]|mif1|msf1/.test(brands)) return 'heic'
  }
  return null
}

/** Upright pixel size; throws when the file cannot be used. */
export async function measure(file: Blob, kind: Kind): Promise<{ w: number; h: number }> {
  if (kind === 'tiff') {
    const { w, h, orientation } = await tiffPage(file)
    return orientation >= 5 ? { w: h, h: w } : { w, h }
  }
  if (kind === 'heic') return withHeic(file, async (_, img) => ({ w: img.get_width(), h: img.get_height() }))
  const bmp = await createImageBitmap(file)
  try { return { w: bmp.width, h: bmp.height } } finally { bmp.close() }
}

/** The whole photo, upright, colours tagged so that drawing on an sRGB canvas converts them. */
export async function decode(file: Blob, kind?: Kind | null, opts: ImageBitmapOptions = {}): Promise<ImageBitmap> {
  kind ??= await sniff(file)
  if (kind === 'tiff') {
    const t = await readTiff(file)
    return turn(await bitmap(t.pixels, t.colour, t.orientation === 1 ? opts : {}), t.orientation)
  }
  if (kind === 'heic') {
    const { pixels, colour } = await withHeic(file, readHeic)
    return bitmap(pixels, colour, opts)
  }
  return createImageBitmap(file, { imageOrientation: 'from-image', ...opts })
}

const bitmap = (p: Pixels, c: Colour, opts: ImageBitmapOptions) =>
  createImageBitmap(new Blob(toPng(p, c) as Uint8Array<ArrayBuffer>[], { type: 'image/png' }), opts)

/** Apply an EXIF orientation (2–8). */
function turn(bmp: ImageBitmap, o: number): ImageBitmap {
  if (o < 2 || o > 8) return bmp
  const { width: w, height: h } = bmp
  const canvas = o >= 5 ? new OffscreenCanvas(h, w) : new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: false })!
  const m = [[-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]][o - 2]
  ctx.setTransform(...(m as [number, number, number, number, number, number]))
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return canvas.transferToImageBitmap()
}

// ---------- TIFF ----------

// by number: geotiff says "no such tag" for a name it does not know
const TAG = { subfile: 254, bits: 258, compression: 259, photometric: 262, orientation: 274, predictor: 317, extra: 338, format: 339, subsampling: 530, icc: 34675 }
const PHOTOMETRIC = [0, 1, 2, 3, 6] // white-is-zero, black-is-zero, RGB, palette, YCbCr. Not CMYK, Lab or camera raw.
const COMPRESSION = [1, 5, 7, 8, 32773, 32946, 50000] // none, LZW, JPEG, deflate, PackBits, old deflate, zstd

async function tiffPage(file: Blob) {
  const { fromBlob } = await import('geotiff')
  const tiff = await fromBlob(file)
  tiff.parser!.eager = true // read later, geotiff takes long tables for little-endian: every strip of a big-endian photo at a wrong place
  // the photo is the first page that is not marked as a small preview
  let image = await tiff.getImage(0)
  const pages = await tiff.getImageCount()
  for (let i = 1; i < pages && image.fileDirectory.hasTag(TAG.subfile) && Number(await image.fileDirectory.loadValue(TAG.subfile)) & 1; i++) image = await tiff.getImage(i)
  const dir = image.fileDirectory
  const tag = async (id: number) => (dir.hasTag(id) ? await dir.loadValue(id) : undefined) as unknown
  const list = async (id: number, def: number[]) => { const v = await tag(id); return v === undefined ? def : typeof v === 'number' ? [v] : [...(v as Iterable<number>)] }
  const photometric = (await list(TAG.photometric, [-1]))[0]
  const bits = await list(TAG.bits, [1])
  const compression = (await list(TAG.compression, [1]))[0]
  const format = await list(TAG.format, [1])
  if (!PHOTOMETRIC.includes(photometric)) throw new Error('TIFF colours not supported')
  if (!COMPRESSION.includes(compression)) throw new Error('TIFF compression not supported')
  if (bits.some((b) => b !== bits[0]) || ![8, 16].includes(bits[0]) || (bits[0] === 16 && (photometric === 3 || photometric === 6)) || format.some((f) => f !== 1)) throw new Error('TIFF bit depth not supported')
  if (photometric === 6 && compression !== 7 && (await list(TAG.subsampling, [2, 2])).some((v) => v !== 1)) throw new Error('TIFF colours not supported')
  const orientation = (await list(TAG.orientation, [1]))[0]
  return {
    image, photometric, w: image.getWidth(), h: image.getHeight(),
    orientation: orientation >= 1 && orientation <= 8 ? orientation : 1,
    // geotiff undoes this step in the wrong byte order for these files, silently: wrong colours. See readTiff.
    swapped: bits[0] === 16 && !image.littleEndian && (await list(TAG.predictor, [1]))[0] === 2,
    alpha: (await list(TAG.extra, []))[0],
    icc: await tag(TAG.icc) as Uint8Array | undefined,
  }
}

async function readTiff(file: Blob): Promise<{ pixels: Pixels; colour: Colour; orientation: number }> {
  const t = await tiffPage(file)
  const { w, h, orientation } = t
  const icc = t.icc?.length ? new Uint8Array(t.icc) : undefined
  const colour: Colour = icc ? { icc } : {}
  if (t.photometric === 3 || t.photometric === 6) {
    const data = (await t.image.readRGB({ interleave: true })) as unknown as ArrayLike<number>
    return { pixels: { w, h, channels: 3, data: Uint8Array.from(data) }, colour, orientation }
  }
  const n = t.image.getSamplesPerPixel()
  const { getDecoder } = await import('geotiff')
  const asStored = { bindParameters: (c: number, p: object) => ({ decode: async (b: ArrayBuffer) => (await getDecoder(c, { ...p, predictor: 1 } as never)).decode(b) }) }
  const src = (await t.image.readRasters({ interleave: true, ...(t.swapped ? { pool: asStored as never } : {}) })) as unknown as Uint8Array | Uint16Array
  if (t.swapped) {
    // each value is stored as the difference with its left neighbour, starting afresh in every tile
    const tile = t.image.getTileWidth()
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x % tile) for (let i = (y * w + x) * n, e = i + n; i < e; i++) src[i] += src[i - n]
  }
  const inks = t.photometric === 2 ? 3 : 1
  const max = src instanceof Uint16Array ? 65535 : 255
  // a grey photo with an RGB profile: spell it out as RGB, a PNG needs the two to match
  const channels = inks === 3 || (icc && String.fromCharCode(...icc.subarray(16, 20)) === 'RGB ') ? 3 : 1
  const data = src instanceof Uint16Array ? new Uint16Array(w * h * channels) : new Uint8Array(w * h * channels)
  const alpha = n > inks && (t.alpha === 1 || t.alpha === 2) ? t.alpha : 0 // 1 = colours already multiplied by alpha
  for (let i = 0, o = 0; i < w * h * n; i += n) {
    const a = alpha ? src[i + inks] : max
    for (let c = 0; c < channels; c++) {
      let v = src[i + (inks === 3 ? c : 0)]
      if (t.photometric === 0) v = max - v
      if (a !== max) v = alpha === 1 ? Math.min(max, v + max - a) : Math.round((v * a) / max + max - a) // on white paper
      data[o++] = v
    }
  }
  return { pixels: { w, h, channels, data }, colour, orientation }
}

// ---------- HEIC (iPhone, Samsung). The still of a Live or Motion Photo; the video part is not read. ----------

interface HeicImage {
  handle: { $$: { ptr: number } }
  get_width(): number
  get_height(): number
  is_primary(): boolean
  display(target: { data: Uint8ClampedArray }, done: (r: unknown) => void): void
  free(): void
}
interface Heif {
  onRuntimeInitialized?: () => void
  calledRun?: boolean
  HEAPU8: Uint8Array
  HEAPU32: Uint32Array
  _malloc(n: number): number
  _free(p: number): void
  _heif_image_handle_get_raw_color_profile_size(h: number): number
  _heif_image_handle_get_raw_color_profile(err: number, h: number, out: number): void
  _heif_image_handle_get_nclx_color_profile(err: number, h: number, out: number): void
  _heif_nclx_color_profile_free(p: number): void
  heif_context_free(c: unknown): void
  HeifDecoder: new () => { decoder: unknown; decode(b: Uint8Array): HeicImage[] }
}

let heif: Promise<Heif> | null = null
const loadHeif = () => (heif ??= (async () => {
  const [{ default: init }, { default: wasm }] = await Promise.all([import('libheif-js/libheif-wasm/libheif.js'), import('libheif-js/libheif-wasm/libheif.wasm?url')])
  const res = await fetch(wasm)
  if (!res.ok || res.headers.get('content-type')?.includes('html')) throw new TypeError('Failed to fetch the HEIC decoder')
  const wasmBinary = await res.arrayBuffer()
  const lib = await new Promise<Heif>((resolve) => { const m: Heif = init({ wasmBinary, onRuntimeInitialized: () => setTimeout(() => resolve(m)) }) })
  return lib
})().catch((e) => { heif = null; throw e }))

/** A half-copied file: libheif would show the missing part as green without complaint. */
export function cutShort(b: Uint8Array): boolean {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let at = 0; at + 16 <= b.length;) {
    const type = String.fromCharCode(...b.subarray(at + 4, at + 8))
    let size = d.getUint32(at)
    if (size === 1) size = Number(d.getBigUint64(at + 8))
    if (size === 0) return false // runs to the end of the file
    if (at + size > b.length) return type === 'mdat' || type === 'meta' // a phone may add its own data behind the photo
    if (size < 8) return false
    at += size
  }
  return false
}

async function withHeic<T>(file: Blob, fn: (lib: Heif, img: HeicImage) => Promise<T>): Promise<T> {
  const lib = await loadHeif()
  const decoder = new lib.HeifDecoder()
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (cutShort(bytes)) throw new Error('HEIC file is incomplete')
  const images = decoder.decode(bytes)
  try {
    const main = images.find((i) => i.is_primary()) ?? images[0]
    if (!main) throw new Error('HEIC file cannot be read')
    return await fn(lib, main)
  } finally {
    for (const i of images) i.free()
    if (decoder.decoder) lib.heif_context_free(decoder.decoder)
  }
}

async function readHeic(lib: Heif, img: HeicImage): Promise<{ pixels: Pixels; colour: Colour }> {
  const w = img.get_width() // the file's own rotation is already applied; its EXIF orientation only repeats it
  const h = img.get_height()
  const data = new Uint8ClampedArray(w * h * 4)
  if (!(await new Promise((done) => img.display({ data }, done)))) throw new Error('HEIC photo cannot be decoded')
  return { pixels: { w, h, channels: 4, data }, colour: heicColour(lib, img.handle.$$.ptr) }
}

function heicColour(lib: Heif, handle: number): Colour {
  const n = lib._heif_image_handle_get_raw_color_profile_size(handle)
  const err = lib._malloc(16)
  const out = lib._malloc(Math.max(4, n))
  try {
    if (n) {
      lib._heif_image_handle_get_raw_color_profile(err, handle, out)
      return { icc: lib.HEAPU8.slice(out, out + n) }
    }
    lib.HEAPU32[out >> 2] = 0
    lib._heif_image_handle_get_nclx_color_profile(err, handle, out)
    const p = lib.HEAPU32[out >> 2]
    if (lib.HEAPU32[err >> 2] !== 0 || !p) return {}
    const [primaries, transfer] = lib.HEAPU32.subarray((p >> 2) + 1, (p >> 2) + 3) // after `version`
    lib._heif_nclx_color_profile_free(p)
    // 2 = unspecified; the BT.709/601 curves are what phones write for ordinary sRGB-like photos
    return { cicp: [primaries === 2 ? 1 : primaries, [1, 2, 6].includes(transfer) ? 13 : transfer] }
  } finally {
    lib._free(err)
    lib._free(out)
  }
}
