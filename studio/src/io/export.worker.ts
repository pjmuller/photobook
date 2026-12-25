/// <reference lib="webworker" />
// Export in a worker: one photo decoded at a time, each JPEG streamed straight into the PDF file in the folder.
import { PdfWriter } from '../core/pdf'
import { coverPlan, interiorPlan, type DrawOp, type SheetPlan } from '../core/plan'
import type { Album } from '../core/model'
import { decode } from './decode'

export interface ExportRequest {
  dir: FileSystemDirectoryHandle
  album: Album
  dims: Record<string, { w: number; h: number }>
  quality: number
}
export type ExportMessage =
  | { type: 'progress'; done: number; total: number; label: string }
  | { type: 'done'; files: string[]; ms: number }
  | { type: 'error'; message: string }

let cancelled = false

self.onmessage = (e: MessageEvent<ExportRequest | 'cancel'>) => {
  if (e.data === 'cancel') { cancelled = true; return }
  cancelled = false
  void run(e.data)
}

const post = (m: ExportMessage) => (self as unknown as Worker).postMessage(m)

async function encode(dir: FileSystemDirectoryHandle, op: DrawOp, quality: number, spine?: { text: string; x: number; w: number }) {
  const file = await (await dir.getFileHandle(op.file)).getFile()
  const full = await decode(file).catch((e) => { throw new Error(`${op.file} cannot be read (${(e as Error).message})`) })
  let crop: ImageBitmap | null = null
  try {
    const { sx, sy, sw, sh } = op.crop
    crop = await createImageBitmap(full, Math.round(sx), Math.round(sy), Math.max(1, Math.round(sw)), Math.max(1, Math.round(sh)), {
      resizeWidth: op.outW, resizeHeight: op.outH, resizeQuality: 'high',
    })
    full.close()
    const canvas = new OffscreenCanvas(op.outW, op.outH)
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: false })!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, op.outW, op.outH)
    ctx.drawImage(crop, 0, 0)
    if (spine) drawSpine(ctx, op, spine)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    full.close()
    crop?.close()
  }
}

/** White spine text, bottom-to-top, height (font size) = spine − 2 mm, rasterised into the front image. */
function drawSpine(ctx: OffscreenCanvasRenderingContext2D, op: DrawOp, spine: { text: string; x: number; w: number }) {
  const pxPerMm = op.outW / op.dest.w
  const cx = (spine.x - op.dest.x + spine.w / 2) * pxPerMm
  const cy = (op.dest.h / 2) * pxPerMm
  const size = Math.max(1, (spine.w - 2) * pxPerMm)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-Math.PI / 2)
  ctx.fillStyle = '#fff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `600 ${size * 0.8}px -apple-system, "Helvetica Neue", Arial, sans-serif`
  ctx.fillText(spine.text, 0, 0, (op.dest.h - 60) * pxPerMm)
  ctx.restore()
}

async function writePdf(dir: FileSystemDirectoryHandle, outDir: FileSystemDirectoryHandle, name: string, sheets: SheetPlan[], quality: number, tick: (label: string) => void) {
  let existed = true
  try { await outDir.getFileHandle(name) } catch { existed = false }
  const fh = await outDir.getFileHandle(name, { create: true })
  const stream = await fh.createWritable() // writes go to a swap file; abort() leaves any previous PDF intact
  try {
    const pdf = new PdfWriter({ write: (c) => stream.write(c as Uint8Array<ArrayBuffer>) })
    await pdf.begin()
    for (const sheet of sheets) {
      const placed: { obj: number; x: number; y: number; w: number; h: number }[] = []
      for (const op of sheet.ops) {
        if (cancelled) throw new Error('Cancelled')
        const spine = sheet.spine && op.ref.kind === 'cover' && op.ref.side === 'front' ? { text: sheet.spine.text, x: sheet.spine.rect.x, w: sheet.spine.rect.w } : undefined
        const jpeg = await encode(dir, op, quality, spine)
        const obj = await pdf.addImage({ jpeg, pxW: op.outW, pxH: op.outH })
        placed.push({ obj, ...op.dest })
        tick(op.file)
      }
      await pdf.addPage(sheet.w, sheet.h, sheet.trimInset, placed)
    }
    await pdf.end()
    await stream.close()
  } catch (e) {
    await stream.abort().catch(() => {})
    if (!existed) await outDir.removeEntry(name).catch(() => {})
    throw e
  }
}

async function run(req: ExportRequest) {
  const t0 = performance.now()
  try {
    const dims = (f: string) => req.dims[f]
    const interior = interiorPlan(req.album, dims)
    const cover = coverPlan(req.album, dims)
    const total = interior.reduce((s, p) => s + p.ops.length, 0) + cover.ops.length
    let done = 0
    const tick = (label: string) => post({ type: 'progress', done: ++done, total, label })
    const outDir = await req.dir.getDirectoryHandle('photobook-export', { create: true })
    const rev = req.album.revision
    const files = [`cover-r${rev}.pdf`, `interior-r${rev}.pdf`]
    await writePdf(req.dir, outDir, files[0], [cover], req.quality, tick)
    await writePdf(req.dir, outDir, files[1], interior, req.quality, tick)
    post({ type: 'done', files, ms: performance.now() - t0 })
  } catch (e) {
    post({ type: 'error', message: (e as Error)?.message || String(e) })
  }
}
