<script setup lang="ts">
// One photo large, opened from the strip or the overview; the arrows walk through the photos. Click, Escape or the header button makes it small again; it drags onto a page like its thumbnail.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { bankPhotos, galleryBack, jumpToPhoto, photoList, photoPlaced, photos, placeOf, ui } from './store'
import { drag, startPhotoDrag } from './drag'
import { useLarge } from './thumbs'

const photo = computed(() => photos.value.get(ui.viewing))
const url = useLarge(() => photo.value)
/** Neighbours among the listed photos, also when this one was just hidden as used. */
const beside = computed(() => {
  const order = new Map(photoList.value.map((p, n) => [p.name, n]))
  const at = order.get(ui.viewing) ?? 0
  return { '-1': bankPhotos.value.findLast((p) => order.get(p.name)! < at), 1: bankPhotos.value.find((p) => order.get(p.name)! > at) }
})
watch(() => ui.viewing, (file) => { if (file) ui.current = file }, { immediate: true })
const place = computed(() => placeOf(ui.viewing))

function step(d: -1 | 1) {
  const p = beside.value[d]
  if (p) ui.viewing = p.name
}
function onKey(e: KeyboardEvent) {
  if (drag.value) return
  if (e.key === 'ArrowLeft') step(-1)
  if (e.key === 'ArrowRight') step(1)
}
const root = ref<HTMLElement | null>(null)
onMounted(() => { window.addEventListener('keydown', onKey); root.value?.focus() }) // what had the focus is out of reach now
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))

// A drag that ends outside the photo can end in a click on the background: only a press that began there goes back.
let pressedBeside = false
function clickBeside() { if (pressedBeside) galleryBack() }

function onDown(e: PointerEvent) {
  pressedBeside = false
  if (ui.readonly) return
  const file = ui.viewing
  startPhotoDrag(e, file, null, {
    click: galleryBack,
    placed: () => { photoPlaced(file); ui.reveal = file },
  })
}
function showPage() {
  const file = ui.viewing
  ui.gallery = false
  ui.viewing = ''
  jumpToPhoto(file)
}
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
</script>

<template>
  <div v-if="photo" class="large" :class="{ away: drag }" data-large ref="root" tabindex="-1" @pointerdown.self="pressedBeside = true" @click.self="clickBeside">
    <button class="step" :disabled="!beside[-1]" aria-label="Previous photo" @click="step(-1)">‹</button>
    <div class="frame" @pointerdown.self="pressedBeside = true" @click.self="clickBeside">
      <img v-if="url" :src="url" :style="{ width: `min(100cqw, ${(100 * photo.w) / photo.h}cqh)`, aspectRatio: `${photo.w} / ${photo.h}` }" :alt="photo.name" draggable="false"
        @pointerdown="onDown" @click="ui.readonly && galleryBack()" />
    </div>
    <button class="step" :disabled="!beside[1]" aria-label="Next photo" @click="step(1)">›</button>
    <div class="info">
      <strong>{{ when(photo.date) }}</strong><span class="muted">{{ photo.name }}</span>
      <button v-if="place" class="small" data-show-page @click="showPage">Go to {{ place }}</button>
      <span class="muted">Click the photo or press Esc to go back · drag it onto a page to place it</span>
    </div>
  </div>
</template>

<style scoped>
.large { position: absolute; inset: 0; z-index: 40; background: var(--panel); display: grid; grid-template: minmax(0, 1fr) auto / auto minmax(0, 1fr) auto; align-items: center; gap: 8px 12px; padding: 12px 16px; }
.large:focus { outline: none; }
.large.away { opacity: 0; pointer-events: none; }
.frame { height: 100%; min-width: 0; display: grid; place-items: center; container-type: size; }
.frame img { border-radius: 6px; box-shadow: var(--shadow); cursor: zoom-out; touch-action: none; }
.step { width: 44px; height: 88px; font-size: 28px; }
.info { grid-column: 1 / -1; display: flex; gap: 12px; align-items: center; justify-content: center; min-height: 30px; font-size: 13px; }
.muted { color: var(--muted); }
</style>
