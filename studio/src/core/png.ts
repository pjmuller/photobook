// Wraps decoded pixels in an uncompressed PNG with their colour profile, so the browser does the colour conversion
// (a TIFF or HEIC decoder returns raw numbers in the photo's own colour space). Pure.
export interface Pixels {
  w: number
  h: number
  channels: 1 | 3 | 4
  data: Uint8Array | Uint8ClampedArray | Uint16Array
}
/** An ICC profile, or CICP codes (colour primaries, transfer). Neither = sRGB. */
export interface Colour { icc?: Uint8Array; cicp?: [primaries: number, transfer: number] }

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0))

function chunk(type: string, body: Uint8Array): Uint8Array[] {
  const head = new Uint8Array(8)
  new DataView(head.buffer).setUint32(0, body.length)
  head.set(ascii(type), 4)
  let c = 0xffffffff
  for (let i = 4; i < 8; i++) c = CRC[(c ^ head[i]) & 255] ^ (c >>> 8)
  for (let i = 0; i < body.length; i++) c = CRC[(c ^ body[i]) & 255] ^ (c >>> 8)
  const tail = new Uint8Array(4)
  new DataView(tail.buffer).setUint32(0, ~c >>> 0)
  return [head, body, tail]
}

/** zlib stream of stored blocks: no compression work, the PNG is read back at once. */
function stored(raw: Uint8Array): Uint8Array {
  const blocks = Math.ceil(raw.length / 65535) || 1
  const out = new Uint8Array(raw.length + blocks * 5 + 6)
  out[0] = 0x78; out[1] = 0x01
  let o = 2
  let a = 1
  let b = 0
  for (let i = 0; i < blocks; i++) {
    const part = raw.subarray(i * 65535, (i + 1) * 65535)
    const n = part.length
    out.set([i === blocks - 1 ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255], o)
    out.set(part, o + 5)
    o += 5 + n
    for (let k = 0; k < n;) {
      const end = Math.min(n, k + 3800) // largest run that cannot overflow before the modulo
      for (; k < end; k++) { a += part[k]; b += a }
      a %= 65521; b %= 65521
    }
  }
  new DataView(out.buffer).setUint32(o, ((b << 16) | a) >>> 0)
  return out
}

export function toPng({ w, h, channels, data }: Pixels, colour: Colour = {}): Uint8Array[] {
  const deep = data instanceof Uint16Array
  const samples = w * channels
  const stride = 1 + samples * (deep ? 2 : 1)
  const raw = new Uint8Array(stride * h)
  for (let y = 0; y < h; y++) {
    const from = y * samples
    let o = y * stride + 1 // filter byte 0
    if (!deep) raw.set(data.subarray(from, from + samples), o)
    else for (let i = from; i < from + samples; i++) { raw[o++] = data[i] >> 8; raw[o++] = data[i] & 255 }
  }
  const ihdr = new Uint8Array(13)
  const d = new DataView(ihdr.buffer)
  d.setUint32(0, w)
  d.setUint32(4, h)
  ihdr[8] = deep ? 16 : 8
  ihdr[9] = { 1: 0, 3: 2, 4: 6 }[channels]
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunk('IHDR', ihdr)]
  if (colour.icc) {
    const z = stored(colour.icc)
    const body = new Uint8Array(5 + z.length)
    body.set(ascii('icc')) // name, 0, method 0
    body.set(z, 5)
    parts.push(...chunk('iCCP', body))
  } else if (colour.cicp) parts.push(...chunk('cICP', new Uint8Array([...colour.cicp, 0, 1])))
  parts.push(...chunk('IDAT', stored(raw)), ...chunk('IEND', new Uint8Array()))
  return parts
}
