<script setup lang="ts">
// Every photo at once, over the pages. Dragging one gets the overview out of the way; a missed or cancelled drop brings it back.
// The photo under the pointer is shown three times as big; a click shows it as large as the window allows (PhotoLarge).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { usedFiles } from '../core/model'
import { DAY_GAP, LABEL, enlarged, fitGallery, type GalleryItem } from '../core/gallery'
import type { PhotoInfo } from '../io/photos'
import { bankPhotos, ui, view } from './store'
import { drag } from './drag'
import { focusCurrent, useEnlarge } from './enlarge'
import { useThumbs } from './thumbs'
import EnlargedPhoto from './EnlargedPhoto.vue'

const PAD_X = 16
const PAD_Y = 12
const scroller = ref<HTMLElement | null>(null)
const top = ref(0)
const size = ref({ w: 1200, h: 600 })

const used = computed(() => (view.value ? usedFiles(view.value) : new Map<string, number>()))
const layout = computed(() => fitGallery(bankPhotos.value, size.value.w - 2 * PAD_X, size.value.h - 2 * PAD_Y))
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
  const at = ui.findPlaced ? layout.value.items.find((i) => i.p.name === ui.current) : undefined
  const seen = at && at.y >= ui.galleryTop && at.y + at.h <= ui.galleryTop + el.clientHeight
  el.scrollTop = at && !seen ? at.y - (el.clientHeight - at.h) / 2 : ui.galleryTop
  ui.findPlaced = false
})
onBeforeUnmount(() => ro?.disconnect())

const { shown, url: large, mark, hide, on } = useEnlarge<GalleryItem<PhotoInfo>>()
const box = computed(() => {
  const i = shown.value
  return i && enlarged({ x: i.x + PAD_X, y: i.y + PAD_Y - top.value, w: i.w, h: i.h }, size.value)
})

// back from the large photo: its thumbnail is on screen, also after walking on with the arrows
watch(() => ui.viewing, (now, before) => {
  const i = !now && layout.value.items.find((i) => i.p.name === before)
  const el = scroller.value
  if (i && el && (i.y < el.scrollTop || i.y + i.h + 2 * PAD_Y > el.scrollTop + el.clientHeight)) el.scrollTop = i.y - (el.clientHeight - i.h) / 2
  if (i) focusCurrent(el)
})

function onScroll(e: Event) {
  top.value = ui.galleryTop = (e.target as HTMLElement).scrollTop
  hide() // other photos slide under a pointer that did not move
}
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
</script>

<template>
  <div class="gallery" :class="{ away }" data-gallery>
    <div ref="scroller" class="scroll" :inert="!!ui.viewing" @scroll="onScroll">
      <div class="track" :style="{ height: `${layout.height}px` }">
        <template v-for="i in visible" :key="i.p.name">
          <span v-if="i.day" class="day" :style="{ left: `${i.x}px`, top: `${i.y - LABEL}px` }">{{ fmtDay(i.p.date) }}</span>
          <span v-if="i.day && i.x" class="line" :style="{ left: `${i.x - DAY_GAP / 2}px`, top: `${i.y - LABEL}px`, height: `${LABEL + i.h}px` }" />
          <div class="thumb" :class="[mark(i.p.name), { used: used.has(i.p.name) }]" :data-gallery-photo="i.p.name" tabindex="0" role="button" :aria-label="i.p.name"
            :style="{ left: `${i.x}px`, top: `${i.y}px`, width: `${i.w}px`, height: `${i.h}px` }" v-on="on(i)">
            <img v-if="urls.get(i.p.name)" :src="urls.get(i.p.name)" alt="" draggable="false" />
            <span v-if="used.has(i.p.name)" class="count">{{ used.get(i.p.name) }}</span>
          </div>
        </template>
      </div>
    </div>
    <EnlargedPhoto v-if="box" :box="box" :url="large" />
  </div>
</template>

<style scoped>
.gallery { position: absolute; inset: 0; z-index: 30; background: var(--panel); }
.gallery.away { opacity: 0; pointer-events: none; }
.scroll { position: absolute; inset: 0; overflow-y: auto; padding: 12px 16px; }
.track { position: relative; }
.day { position: absolute; font-size: 13px; line-height: 20px; font-weight: 700; white-space: nowrap; }
.line { position: absolute; width: 1px; background: var(--muted); opacity: 0.5; }
.thumb { position: absolute; }
.thumb img { object-fit: cover; }
</style>
