<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { usedFiles } from '../core/model'
import { enlarged } from '../core/gallery'
import type { PhotoInfo } from '../io/photos'
import { bankPhotos as items, photoList, ui, view } from './store'
import { drag } from './drag'
import { focusCurrent, useEnlarge } from './enlarge'
import { useThumbs } from './thumbs'
import EnlargedPhoto from './EnlargedPhoto.vue'

const W = 180 // .thumb
const H = 136
const ITEM = W + 8
const PAD = { x: 16, y: 8 } // .strip
const bank = ref<HTMLElement | null>(null)
const scroller = ref<HTMLElement | null>(null)
const scrollLeft = ref(0)
const width = ref(1200)

const used = computed(() => (view.value ? usedFiles(view.value) : new Map<string, number>()))
const range = computed(() => {
  const first = Math.max(0, Math.floor(scrollLeft.value / ITEM) - 4)
  const last = Math.min(items.value.length, Math.ceil((scrollLeft.value + width.value) / ITEM) + 4)
  return { first, last }
})
const visible = computed(() => items.value.slice(range.value.first, range.value.last).map((p, i) => ({ p, x: (range.value.first + i) * ITEM })))

const urls = useThumbs(visible)

// After a drop from the overview the strip shows that photo's neighbours, usually the next ones to place.
watch(() => ui.reveal, (file) => {
  if (!file) return
  // with "Hide used" on the photo itself has just left the list: take the next one, else the last
  const order = new Map(photoList.value.map((p, n) => [p.name, n]))
  const at = order.get(file) ?? 0
  const next = items.value.findIndex((p) => order.get(p.name)! >= at)
  const i = next < 0 ? items.value.length - 1 : next
  if (scroller.value) scroller.value.scrollLeft = (i + 0.5) * ITEM - width.value / 2
  ui.reveal = ''
})

const { shown, url: large, mark, hide, on } = useEnlarge<{ p: PhotoInfo; x: number }>()
/** Above the strip, over the pages. */
const box = computed(() => {
  const i = shown.value
  const el = bank.value
  if (!i || !el) return null
  const w = Math.min(W, (H * i.p.w) / i.p.h)
  const b = enlarged({ x: PAD.x + i.x - scrollLeft.value + (W - w) / 2, y: el.offsetTop + PAD.y, w, h: (w * i.p.h) / i.p.w }, { w: el.clientWidth, h: el.offsetTop + el.offsetHeight })
  return { ...b, y: b.y - el.offsetTop }
})
function onScroll(e: Event) {
  scrollLeft.value = (e.target as HTMLElement).scrollLeft
  hide() // other photos slide under a pointer that did not move
}
// back from the large photo: its thumbnail is on screen, also after walking on with the arrows
watch(() => ui.viewing, (now, before) => {
  if (now || ui.gallery) return // opened from the overview: that one goes back, the strip stays where it was
  const el = scroller.value
  const x = items.value.findIndex((p) => p.name === before) * ITEM
  if (el && x >= 0 && (x < el.scrollLeft || x + ITEM > el.scrollLeft + width.value)) el.scrollLeft = x - (width.value - ITEM) / 2
  focusCurrent(el)
})

let ro: ResizeObserver | null = null
onMounted(() => {
  ro = new ResizeObserver(() => (width.value = scroller.value?.clientWidth ?? 1200))
  if (scroller.value) ro.observe(scroller.value)
})
onBeforeUnmount(() => ro?.disconnect())

function onWheel(e: WheelEvent) {
  if (!scroller.value || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
  scroller.value.scrollLeft += e.deltaY
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
</script>

<template>
  <div ref="bank" class="bank" :class="{ target: drag?.from && drag.over === 'bank' }" data-drop="bank">
    <div v-if="drag?.from" class="drop-hint">Drop here to remove from the page</div>
    <div ref="scroller" class="strip" @scroll="onScroll" @wheel.passive="onWheel">
      <div class="track" :style="{ width: `${items.length * ITEM}px` }">
        <div
          v-for="i in visible" :key="i.p.name" class="thumb" :class="[mark(i.p.name), { used: used.has(i.p.name) }]" :style="{ left: `${i.x}px` }"
          :data-photo="i.p.name" tabindex="0" role="button" :aria-label="i.p.name" v-on="on(i)"
        >
          <img v-if="urls.get(i.p.name)" :src="urls.get(i.p.name)" alt="" draggable="false" />
          <span v-if="used.has(i.p.name)" class="count">{{ used.get(i.p.name) }}</span>
        </div>
      </div>
    </div>
    <button class="all" data-gallery-open title="See all photos at once (G)" @click="ui.gallery = true">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M2 3h7v6H2zM11 3h7v6h-7zM2 11h7v6H2zM11 11h7v6h-7z" fill="currentColor" /></svg>
      All photos
    </button>
    <EnlargedPhoto v-if="box && shown" :box="box" :url="large" :caption="fmtDate(shown.p.date)" />
  </div>
</template>

<style scoped>
.bank { position: relative; display: flex; border-top: 1px solid var(--line); background: var(--panel); padding-bottom: 8px; }
.bank.target { background: var(--danger-bg); }
.drop-hint { position: absolute; inset: 0; z-index: 2; display: grid; place-items: center; font-size: 15px; font-weight: 600; color: var(--danger); background: color-mix(in srgb, var(--danger-bg) 80%, transparent); pointer-events: none; }
/* beside the strip, so it costs the pages no height */
.all { flex: none; width: 76px; height: 136px; margin: 8px 16px 0 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--accent); background: var(--accent-bg); }
.strip { flex: 1; min-width: 0; overflow-x: auto; overflow-y: hidden; height: 156px; padding: 8px 0 0 16px; } /* the marker of the current photo needs the 8px */
.track { position: relative; height: 140px; }
.thumb { position: absolute; top: 0; width: 180px; height: 136px; }
.thumb img { object-fit: contain; }
</style>
