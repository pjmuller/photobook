/// <reference lib="webworker" />
// TIFF and HEIC off the main thread, one at a time: a decoded photo takes a few hundred MB.
import { decode, measure, type Kind } from './decode'
import { toJpeg } from './jpeg'

export type DecodeRequest = { id: number; file: File; kind: Kind } & ({ op: 'measure' } | { op: 'render'; edges: number[] })
export type DecodeReply = { id: number; error?: string; /** the decoder did not load: says nothing about the photo */ offline?: boolean; size?: { w: number; h: number }; blobs?: Blob[] }

let last: Promise<unknown> = Promise.resolve()
self.onmessage = (e: MessageEvent<DecodeRequest>) => {
  const m = e.data
  last = last.then(async () => {
    const reply: DecodeReply = { id: m.id }
    try {
      if (m.op === 'measure') reply.size = await measure(m.file, m.kind)
      else {
        const bmp = await decode(m.file, m.kind)
        try {
          reply.blobs = []
          for (const edge of m.edges) reply.blobs.push(await toJpeg(bmp, edge))
        } finally { bmp.close() }
      }
    } catch (err) {
      reply.error = (err as Error)?.message || String(err)
      reply.offline = err instanceof TypeError && /fetch|import|module script/i.test(reply.error)
    }
    ;(self as unknown as Worker).postMessage(reply)
  })
}
