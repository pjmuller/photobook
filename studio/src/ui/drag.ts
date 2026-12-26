// Pointer-event gestures. A gesture commits once, on release.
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

/**
 * Follows one press until the button is released, whatever the browser does in between; cleans up after itself.
 * Listens on the window, not on the pressed element: Chrome can let go of a captured pointer while the button is still
 * down, or just before `pointerup` (the last small movement then already says "no button"). That is a release, not a
 * cancel. Cancelled only by Escape, a pointercancel, the pressed element disappearing, or a release we did not see
 * because another window had the pointer.
 */
export function capture(e: PointerEvent, t: Track) {
  const el = e.currentTarget as HTMLElement
  const id = e.pointerId
  const hold = () => { try { el.setPointerCapture(id) } catch { /* released, or synthetic events in tests */ } }
  let elsewhere = false
  const stop = new AbortController()
  const finish = (ev?: PointerEvent) => {
    if (stop.signal.aborted) return
    stop.abort()
    try { el.releasePointerCapture(id) } catch { /* already released */ }
    if (ev) t.end(ev)
    else t.cancel()
  }
  const on = <K extends keyof WindowEventMap>(type: K, fn: (ev: WindowEventMap[K]) => void) =>
    window.addEventListener(type, fn, { capture: true, signal: stop.signal })
  on('pointermove', (ev) => {
    if (ev.pointerId !== id) return
    if (!(ev.buttons & 1)) return finish(elsewhere ? undefined : ev)
    elsewhere = false
    t.move(ev)
  })
  on('pointerup', (ev) => ev.pointerId === id && finish(ev))
  on('pointercancel', (ev) => ev.pointerId === id && finish())
  document.addEventListener('lostpointercapture', (ev) => { // on document: also fires when the element itself is removed
    if (ev.pointerId !== id) return
    if (el.isConnected) hold()
    else finish()
  }, { signal: stop.signal })
  on('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); finish() }
  })
  on('blur', (ev) => { if (ev.target === window) elsewhere = true })
  hold()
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
  const moved = (ev: PointerEvent) => (started ||= Math.hypot(ev.clientX - x0, ev.clientY - y0) >= 5)
  capture(e, {
    move(ev) {
      if (!moved(ev)) return
      drag.value = { file, x: ev.clientX, y: ev.clientY, over: dropTarget(ev.clientX, ev.clientY), from }
    },
    end(ev) {
      drag.value = null
      if (!moved(ev)) return on.click?.()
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
