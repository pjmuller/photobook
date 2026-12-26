// The photo under the pointer, enlarged: shared by the strip and the overview.
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { PhotoInfo } from '../io/photos'
import { drag, startPhotoDrag } from './drag'
import { photoPlaced, ui } from './store'
import { useLarge } from './thumbs'

const SHOW_MS = 180 // rest this long on a first photo; from then on the next one follows at once
const HIDE_MS = 120 // bridges the gap between two photos

/** Back from the large view the keyboard continues at the marked photo, once a scroll has drawn it. */
export function focusCurrent(picker: HTMLElement | null) {
  setTimeout(() => { if (!ui.viewing) picker?.querySelector<HTMLElement>('.thumb.current')?.focus({ preventScroll: true }) }, 60)
}

export function useEnlarge<T extends { p: PhotoInfo }>() {
  const hover = shallowRef<T | null>(null)
  const shown = computed(() => (drag.value || ui.viewing ? null : hover.value))
  const url = useLarge(() => shown.value?.p, 120)
  let timer: ReturnType<typeof setTimeout> | undefined
  function point(i: T | null, now = false) {
    clearTimeout(timer)
    if (now || (i && hover.value)) hover.value = i
    else timer = setTimeout(() => (hover.value = i), i ? SHOW_MS : HIDE_MS)
  }
  const back = ref(false) // just out of the large view: the marker draws the eye once
  watch(() => ui.viewing, (now) => (back.value = !now))
  onBeforeUnmount(() => clearTimeout(timer))
  return {
    shown,
    url,
    /** Classes of the one marked photo: under the pointer, else the last one viewed or placed. */
    mark: (name: string) => {
      const current = (shown.value ? shown.value.p.name : ui.current) === name
      return { current, back: current && back.value && !shown.value }
    },
    hide: () => point(null, true),
    /** Listeners for a thumbnail: point to enlarge, click or Enter for the large view, drag onto a page. */
    on: (i: T) => ({
      pointermove: (e: PointerEvent) => { if (e.pointerType === 'mouse' && !e.buttons && hover.value?.p !== i.p) point(i) },
      pointerleave: () => point(null),
      pointerdown: (e: PointerEvent) => {
        point(null, true)
        if (!ui.readonly) startPhotoDrag(e, i.p.name, null, { click: () => (ui.viewing = i.p.name), placed: () => { if (ui.gallery) ui.reveal = i.p.name; photoPlaced(i.p.name) } })
      },
      click: () => { if (ui.readonly) ui.viewing = i.p.name },
      keydown: (e: KeyboardEvent) => { if (e.key === 'Enter') ui.viewing = i.p.name },
    }),
  }
}
