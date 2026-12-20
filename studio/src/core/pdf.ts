// Minimal streaming PDF 1.4 writer: DCT (JPEG) image XObjects on pages, classic xref.
// Every chunk is awaited on the sink so memory stays flat for large books.
import { PT_PER_MM } from './spec'

export interface Sink { write(chunk: Uint8Array): Promise<void> }

export interface PlacedImage {
  jpeg: Uint8Array
  pxW: number
  pxH: number
  /** placement in mm, top-left origin on the page's MediaBox */
  x: number; y: number; w: number; h: number
}

const enc = new TextEncoder()
const f = (n: number) => (Math.round(n * 1000) / 1000).toString()

export class PdfWriter {
  private offset = 0
  private offsets: number[] = [] // index = object number
  private nextObj = 3 // 1 = catalog, 2 = page tree
  private kids: number[] = []

  constructor(private sink: Sink) {}

  private async raw(data: string | Uint8Array) {
    const bytes = typeof data === 'string' ? enc.encode(data) : data
    await this.sink.write(bytes)
    this.offset += bytes.length
  }

  private async obj(num: number, body: string, stream?: Uint8Array) {
    this.offsets[num] = this.offset
    await this.raw(`${num} 0 obj\n${body}\n`)
    if (stream) {
      await this.raw('stream\n')
      await this.raw(stream)
      await this.raw('\nendstream\n')
    }
    await this.raw('endobj\n')
  }

  async begin() {
    await this.raw('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')
  }

  /** Image placement comes in one at a time so only one JPEG is in memory. */
  async addImage(img: Omit<PlacedImage, 'x' | 'y' | 'w' | 'h'>): Promise<number> {
    const n = this.nextObj++
    await this.obj(
      n,
      `<< /Type /XObject /Subtype /Image /Width ${img.pxW} /Height ${img.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>`,
      img.jpeg,
    )
    return n
  }

  /** Page of `w`×`h` mm. `trimInset` mm sets the TrimBox. Images given as already-written XObject numbers. */
  async addPage(w: number, h: number, trimInset: number, images: { obj: number; x: number; y: number; w: number; h: number }[]) {
    const W = w * PT_PER_MM
    const H = h * PT_PER_MM
    const t = trimInset * PT_PER_MM
    const ops = images
      .map((im, i) => {
        // top-left mm → PDF points, Y flipped only here
        const x = im.x * PT_PER_MM
        const y = H - (im.y + im.h) * PT_PER_MM
        return `q ${f(im.w * PT_PER_MM)} 0 0 ${f(im.h * PT_PER_MM)} ${f(x)} ${f(y)} cm /Im${i} Do Q`
      })
      .join('\n')
    const content = enc.encode(ops)
    const contentObj = this.nextObj++
    await this.obj(contentObj, `<< /Length ${content.length} >>`, content)
    const xobjs = images.map((im, i) => `/Im${i} ${im.obj} 0 R`).join(' ')
    const pageObj = this.nextObj++
    await this.obj(
      pageObj,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(W)} ${f(H)}] /TrimBox [${f(t)} ${f(t)} ${f(W - t)} ${f(H - t)}] /BleedBox [0 0 ${f(W)} ${f(H)}] /Resources << /XObject << ${xobjs} >> >> /Contents ${contentObj} 0 R >>`,
    )
    this.kids.push(pageObj)
  }

  async end() {
    await this.obj(2, `<< /Type /Pages /Kids [${this.kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${this.kids.length} >>`)
    await this.obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
    const xref = this.offset
    const n = this.nextObj
    let table = `xref\n0 ${n}\n0000000000 65535 f \n`
    for (let i = 1; i < n; i++) table += `${String(this.offsets[i] ?? 0).padStart(10, '0')} 00000 n \n`
    await this.raw(table)
    await this.raw(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  }
}
