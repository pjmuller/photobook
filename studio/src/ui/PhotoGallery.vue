<script setup lang="ts">
// Every photo at once, over the pages. Dragging one gets the overview out of the way; a missed or cancelled drop brings it back.
// The photo under the pointer is shown three times as big; a click shows it as large as the window allows (PhotoLarge).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { usedFiles } from '../core/model'
import { DAY_GAP, LABEL, enlarged, fitGallery, type GalleryItem } from '../core/gallery'
import type { PhotoInfo } from '../io/photos'
import { bankPhotos, photoPlaced, ui, view } from './store'
import { drag, startPhotoDrag } from './drag'
import { useLarge, useThumbs } from './thumbs'
import PhotoLarge from './PhotoLarge.vue'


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
  const at = ui.findPlaced ? layout.value.items.find((i) => i.p.name === ui.placed) : undefined
  const seen = at && at.y >= ui.galleryTop && at.y + at.h <= ui.galleryTop + el.clientHeight
  el.scrollTop = at && !seen ? at.y - (el.clientHeight - at.h) / 2 : ui.galleryTop
  ui.findPlaced = false
})
onBeforeUnmount(() => ro?.disconnect())

// ---------- enlarged photo under the pointer ----------
const SHOW_MS = 180 // rest this long on a first photo; from then on the next one follows at once
const HIDE_MS = 120 // bridges the gap between two photos
const hover = shallowRef<GalleryItem<PhotoInfo> | null>(null)
const shown = computed(() => (drag.value || ui.viewing ? null : hover.value))
const large = useLarge(() => shown.value?.p, 120)
let timer: ReturnType<typeof setTimeout> | undefined
function point(i: GalleryItem<PhotoInfo> | null, now = false) {
  clearTimeout(timer)
  if (now || (i && hover.value)) hover.value = i
  else timer = setTimeout(() => (hover.value = i), i ? SHOW_MS : HIDE_MS)
}
onBeforeUnmount(() => clearTimeout(timer))
const box = computed(() => {
  const i = shown.value
  return i && enlarged({ x: i.x + PAD_X, y: i.y + PAD_Y - top.value, w: i.w, h: i.h }, size.value)
})

// back from the large photo: its thumbnail is on screen and outlined, also after walking on with the arrows
const seen = ref('')
watch(() => ui.viewing, (now, before) => {
  seen.value = now || before
  const i = !now && layout.value.items.find((i) => i.p.name === before)
  const el = scroller.value
  if (i && el && (i.y < el.scrollTop || i.y + i.h + 2 * PAD_Y > el.scrollTop + el.clientHeight)) el.scrollTop = i.y - (el.clientHeight - i.h) / 2
})

function onScroll(e: Event) {
  top.value = ui.galleryTop = (e.target as HTMLElement).scrollTop
  point(null, true) // other photos slide under a pointer that did not move
}
function onDown(e: PointerEvent, file: string) {
  point(null, true)
  if (ui.readonly) return
  startPhotoDrag(e, file, null, {
    click: () => (ui.viewing = file),
    placed: () => { ui.gallery = false; photoPlaced(file); ui.reveal = file },
  })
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
          <div class="thumb" :class="{ used: used.has(i.p.name), last: i.p.name === ui.placed, on: i.p === shown?.p || (!shown && i.p.name === seen) }" :data-gallery-photo="i.p.name"
            tabindex="0" role="button" :aria-label="i.p.name" @keydown.enter="ui.viewing = i.p.name"
            :style="{ left: `${i.x}px`, top: `${i.y}px`, width: `${i.w}px`, height: `${i.h}px` }" @pointerdown="onDown($event, i.p.name)" @click="ui.readonly && (ui.viewing = i.p.name)"
            @pointermove="$event.pointerType === 'mouse' && !$event.buttons && hover !== i && point(i)" @pointerleave="point(null)">
            <img v-if="urls.get(i.p.name)" :src="urls.get(i.p.name)" alt="" draggable="false" />
            <span v-if="used.has(i.p.name)" class="count">{{ used.get(i.p.name) }}</span>
          </div>
        </template>
      </div>
    </div>
    <div v-if="box && shown" class="enlarged" data-enlarged :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }">
      <img v-if="large" :src="large" alt="" />
    </div>
    <PhotoLarge v-if="ui.viewing" />
  </div>
</template>

<style scoped>
.gallery { position: absolute; inset: 0; z-index: 30; background: var(--panel); }
.gallery.away { opacity: 0; pointer-events: none; }
.scroll { position: absolute; inset: 0; overflow-y: auto; padding: 12px 16px; }
.track { position: relative; }
.day { position: absolute; font-size: 13px; line-height: 20px; font-weight: 700; white-space: nowrap; }
.line { position: absolute; width: 1px; background: var(--muted); opacity: 0.5; }
.thumb { position: absolute; border-radius: 6px; background: var(--cell-empty); cursor: zoom-in; touch-action: none; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: cover; pointer-events: none; }
.thumb:hover { outline: 2px solid var(--accent-soft); }
.thumb.used img { opacity: 0.5; }
.thumb:focus-visible, .thumb.on { outline: 4px solid var(--text); }
.thumb.last { outline: 3px solid var(--accent); }
.count { position: absolute; top: 4px; right: 4px; background: var(--accent); color: #fff; border-radius: 9px; font-size: 11px; min-width: 18px; height: 18px; display: grid; place-items: center; padding: 0 4px; }
.enlarged { position: absolute; z-index: 2; pointer-events: none; border-radius: 8px; overflow: hidden; background: var(--cell-empty); outline: 4px solid var(--text); box-shadow: 0 10px 40px rgba(0, 0, 0, 0.45); }
.enlarged img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
