// Pointer-event gestures with pointer capture. A gesture commits once on release; Escape or lost capture cancels.
import { shallowRef } from 'vue'
import { parseRef, refKey, type CellRef } from '../core/model'
import { placeFile, setPhoto, swap } from '../core/commands'
import { commit, doc, preview } from './store'

export interface DragState { file: string; x: number; y: number; over: string | null; from: CellRef | null }
export const drag = shallowRef<DragState | null>(null)

interface Track {
  move(e: PointerEvent): void
  end(e: PointerEvent): void
  cancel(): void
}

/** Generic capture loop: calls back until release; cleans up on Escape / pointercancel / lost capture. */
export function capture(e: PointerEvent, t: Track) {
  const el = e.currentTarget as HTMLElement
  const id = e.pointerId
  try { el.setPointerCapture(id) } catch { /* synthetic events in tests */ }
  let done = false
  const finish = (ok: boolean, ev?: PointerEvent) => {
    if (done) return
    done = true
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerup', up)
    el.removeEventListener('pointercancel', cancel)
    document.removeEventListener('lostpointercapture', lost)
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('blur', cancel)
    try { el.releasePointerCapture(id) } catch { /* already released */ }
    if (ok && ev) t.end(ev)
    else t.cancel()
  }
  const move = (ev: PointerEvent) => ev.pointerId === id && t.move(ev)
  const up = (ev: PointerEvent) => ev.pointerId === id && finish(true, ev)
  const cancel = () => finish(false)
  const lost = (ev: PointerEvent) => ev.pointerId === id && finish(false)
  const key = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); finish(false) }
  }
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerup', up)
  el.addEventListener('pointercancel', cancel)
  document.addEventListener('lostpointercapture', lost) // on document: also fires when the element itself is removed
  window.addEventListener('keydown', key, true)
  window.addEventListener('blur', cancel)
}

function dropTarget(x: number, y: number): string | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const d = (el as HTMLElement).dataset?.drop
    if (d) return d
  }
  return null
}

/** Photo drag from the bank (`from` = null) or from a cell. `click` runs when the pointer did not move, `placed` after a drop on a page. */
export function startPhotoDrag(e: PointerEvent, file: string, from: CellRef | null, on: { click?(): void; placed?(): void } = {}) {
  if (e.button !== 0) return
  const x0 = e.clientX
  const y0 = e.clientY
  let started = false
  capture(e, {
    move(ev) {
      if (!started && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
      started = true
      drag.value = { file, x: ev.clientX, y: ev.clientY, over: dropTarget(ev.clientX, ev.clientY), from }
    },
    end(ev) {
      drag.value = null
      if (!started) return on.click?.()
      const target = dropTarget(ev.clientX, ev.clientY)
      const album = doc.value
      if (!target || !album) return
      if (target === 'bank') {
        if (from) commit(setPhoto(album, from, undefined))
        return
      }
      const to = parseRef(target)
      if (!to) return
      if (from) {
        if (refKey(from) !== target) commit(swap(album, from, to))
      } else {
        commit(placeFile(album, to, file))
        on.placed?.()
      }
    },
    cancel() {
      drag.value = null
      preview.value = null
    },
  })
}
