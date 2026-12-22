<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { usedFiles } from '../core/model'
import { bankPhotos as items, jumpToPhoto, photoList, photoPlaced, ui, view } from './store'
import { drag, startPhotoDrag } from './drag'
import { useThumbs } from './thumbs'

const ITEM = 188 // px per item: .thumb width 180 + 8 gap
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

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
</script>

<template>
  <div class="bank" :class="{ target: drag?.from && drag.over === 'bank' }" data-drop="bank">
    <div v-if="drag?.from" class="drop-hint">Drop here to remove from the page</div>
    <div ref="scroller" class="strip" @scroll="scrollLeft = ($event.target as HTMLElement).scrollLeft" @wheel.passive="onWheel">
      <div class="track" :style="{ width: `${items.length * ITEM}px` }">
        <div
          v-for="{ p, x } in visible" :key="p.name" class="thumb" :class="{ used: used.has(p.name) }" :style="{ left: `${x}px` }"
          :data-photo="p.name" :title="`${p.name}\n${fmtDate(p.date)}\n${p.w}×${p.h}`"
          @pointerdown="!ui.readonly && startPhotoDrag($event, p.name, null, { click: () => used.has(p.name) && jumpToPhoto(p.name), placed: () => photoPlaced(p.name) })"
        >
          <img v-if="urls.get(p.name)" :src="urls.get(p.name)" alt="" draggable="false" />
          <span v-if="used.has(p.name)" class="count">{{ used.get(p.name) }}</span>
        </div>
      </div>
    </div>
    <button class="all" data-gallery-open title="See all photos at once (G)" @click="ui.gallery = true">
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M2 3h7v6H2zM11 3h7v6h-7zM2 11h7v6H2zM11 11h7v6h-7z" fill="currentColor" /></svg>
      All photos
    </button>
  </div>
</template>

<style scoped>
.bank { position: relative; display: flex; border-top: 1px solid var(--line); background: var(--panel); padding: 8px 0; }
.bank.target { background: var(--danger-bg); }
.drop-hint { position: absolute; inset: 0; z-index: 2; display: grid; place-items: center; font-size: 15px; font-weight: 600; color: var(--danger); background: color-mix(in srgb, var(--danger-bg) 80%, transparent); pointer-events: none; }
/* beside the strip, so it costs the pages no height */
.all { flex: none; width: 76px; height: 136px; margin: 0 16px 0 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; font-size: 12px; font-weight: 600; color: var(--accent); background: var(--accent-bg); }
.strip { flex: 1; min-width: 0; overflow-x: auto; overflow-y: hidden; height: 148px; padding: 0 0 0 16px; }
.track { position: relative; height: 140px; }
.thumb { position: absolute; top: 0; width: 180px; height: 136px; border-radius: 6px; background: var(--cell-empty); display: grid; place-items: center; cursor: grab; touch-action: none; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.thumb:hover { outline: 2px solid var(--accent-soft); }
.thumb.used img { opacity: 0.72; }
.thumb.used { cursor: pointer; }
.count { position: absolute; top: 4px; right: 4px; background: var(--accent); color: #fff; border-radius: 9px; font-size: 11px; min-width: 18px; height: 18px; display: grid; place-items: center; padding: 0 4px; }
</style>
