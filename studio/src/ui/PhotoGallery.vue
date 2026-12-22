<script setup lang="ts">
// Every photo at once, over the pages. Dragging one gets the overview out of the way; a missed or cancelled drop brings it back.
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { usedFiles } from '../core/model'
import { DAY_GAP, LABEL, ROW_H, galleryLayout } from '../core/gallery'
import { bankPhotos, jumpToPhoto, photoPlaced, ui, view } from './store'
import { drag, startPhotoDrag } from './drag'
import { useThumbs } from './thumbs'

const scroller = ref<HTMLElement | null>(null)
const top = ref(0)
const size = ref({ w: 1200, h: 600 })

const used = computed(() => (view.value ? usedFiles(view.value) : new Map<string, number>()))
const layout = computed(() => galleryLayout(bankPhotos.value, size.value.w - 32))
const visible = computed(() => layout.value.items.filter((i) => i.y + i.h > top.value - 400 && i.y < top.value + size.value.h + 400))
const urls = useThumbs(visible)
/** Out of the way while its photo is dragged; stays mounted because the dragged thumbnail holds the pointer. */
const away = computed(() => drag.value !== null)

let ro: ResizeObserver | null = null
onMounted(async () => {
  const el = scroller.value!
  ro = new ResizeObserver(() => (size.value = { w: el.clientWidth, h: el.clientHeight }))
  ro.observe(el)
  size.value = { w: el.clientWidth, h: el.clientHeight }
  await nextTick() // the track has its height now
  const at = ui.findPlaced ? layout.value.items.find((i) => i.p.name === ui.placed) : undefined
  const seen = at && at.y >= ui.galleryTop && at.y + at.h <= ui.galleryTop + el.clientHeight
  el.scrollTop = at && !seen ? at.y - (el.clientHeight - at.h) / 2 : ui.galleryTop
  ui.findPlaced = false
})
onBeforeUnmount(() => ro?.disconnect())

function onScroll(e: Event) {
  top.value = ui.galleryTop = (e.target as HTMLElement).scrollTop
}
function onDown(e: PointerEvent, file: string) {
  if (ui.readonly) return
  startPhotoDrag(e, file, null, {
    click: () => used.value.has(file) && (ui.gallery = false, jumpToPhoto(file)),
    placed: () => { ui.gallery = false; photoPlaced(file); ui.reveal = file },
  })
}
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
</script>

<template>
  <div class="gallery" :class="{ away }" data-gallery>
    <div ref="scroller" class="scroll" @scroll="onScroll">
      <div class="track" :style="{ height: `${layout.height}px` }">
        <template v-for="i in visible" :key="i.p.name">
          <span v-if="i.day" class="day" :style="{ left: `${i.x}px`, top: `${i.y - LABEL}px` }">{{ fmtDay(i.p.date) }}</span>
          <span v-if="i.day && i.x" class="line" :style="{ left: `${i.x - DAY_GAP / 2}px`, top: `${i.y - LABEL}px`, height: `${LABEL + ROW_H}px` }" />
          <div class="thumb" :class="{ used: used.has(i.p.name), last: i.p.name === ui.placed }" :data-gallery-photo="i.p.name" :title="i.p.name"
            :style="{ left: `${i.x}px`, top: `${i.y}px`, width: `${i.w}px`, height: `${i.h}px` }" @pointerdown="onDown($event, i.p.name)">
            <img v-if="urls.get(i.p.name)" :src="urls.get(i.p.name)" alt="" draggable="false" />
            <span v-if="used.has(i.p.name)" class="count">{{ used.get(i.p.name) }}</span>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.gallery { position: absolute; inset: 0; z-index: 30; background: var(--panel); }
.gallery.away { opacity: 0; pointer-events: none; }
.scroll { position: absolute; inset: 0; overflow-y: auto; padding: 8px 16px 16px; }
.track { position: relative; }
.day { position: absolute; font-size: 13px; line-height: 20px; font-weight: 700; white-space: nowrap; }
.line { position: absolute; width: 1px; background: var(--muted); opacity: 0.5; }
.thumb { position: absolute; border-radius: 6px; background: var(--cell-empty); cursor: grab; touch-action: none; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.thumb:hover { outline: 2px solid var(--accent-soft); }
.thumb.used img { opacity: 0.5; }
.thumb.last { outline: 3px solid var(--accent); }
.thumb.used { cursor: pointer; }
.count { position: absolute; top: 4px; right: 4px; background: var(--accent); color: #fff; border-radius: 9px; font-size: 11px; min-width: 18px; height: 18px; display: grid; place-items: center; padding: 0 4px; }
</style>
