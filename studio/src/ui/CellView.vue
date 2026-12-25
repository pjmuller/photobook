<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { refKey, type CellRef, type Photo } from '../core/model'
import { clampFocal, cropRect, effectivePpi, type Rect } from '../core/layout'
import { setCrop } from '../core/commands'
import { MAX_ZOOM, MIN_PPI } from '../core/spec'
import { photoUrl, cachedUrl, originalUrl as loadOriginal } from '../io/photos'
import { commit, doc, photos, preview, ui, view } from './store'
import { capture, drag, startPhotoDrag } from './drag'

const props = defineProps<{ cref: CellRef; photo?: Photo; box: Rect; scale: number; near: boolean }>()

const key = computed(() => refKey(props.cref))
const info = computed(() => (props.photo ? photos.value.get(props.photo.file) : undefined))
const cropping = computed(() => ui.crop !== null && refKey(ui.crop) === key.value)
const isOver = computed(() => drag.value?.over === key.value)

const url = ref<string | undefined>()
const originalUrl = ref<string | undefined>()

watch(
  [info, () => props.near],
  async ([i, near]) => {
    if (!i) { url.value = undefined; return }
    url.value = cachedUrl(i, 'preview') ?? cachedUrl(i, 'thumb')
    if (!near) return
    const want = i
    const thumb = await photoUrl(want, 'thumb').catch(() => undefined)
    if (info.value === want && !cachedUrl(want, 'preview')) url.value = thumb
    const prev = await photoUrl(want, 'preview').catch(() => undefined)
    if (info.value === want && prev) url.value = prev
  },
  { immediate: true },
)

let gone = false
// Original resolution only while cropping this cell.
watch(cropping, async (on) => {
  if (originalUrl.value) URL.revokeObjectURL(originalUrl.value)
  originalUrl.value = undefined
  if (!on || !info.value) return
  const want = info.value
  const u = await loadOriginal(want).catch(() => undefined) // a TIFF or HEIC takes a moment
  if (u && !gone && cropping.value && info.value === want && !originalUrl.value) originalUrl.value = u
  else if (u) URL.revokeObjectURL(u)
})
onBeforeUnmount(() => {
  gone = true
  if (originalUrl.value) URL.revokeObjectURL(originalUrl.value)
})

const img = computed(() => {
  const p = props.photo
  const i = info.value
  if (!p || !i) return null
  const c = cropRect(i, props.box, p)
  const k = (props.box.w * props.scale) / c.sw
  return { left: -c.sx * k, top: -c.sy * k, width: i.w * k, height: i.h * k }
})
const ppi = computed(() => (props.photo && info.value ? effectivePpi(info.value, props.box, props.photo) : Infinity))

const style = computed(() => ({
  left: `${props.box.x * props.scale}px`,
  top: `${props.box.y * props.scale}px`,
  width: `${props.box.w * props.scale}px`,
  height: `${props.box.h * props.scale}px`,
}))
const imgStyle = computed(() => img.value && {
  left: `${img.value.left}px`, top: `${img.value.top}px`, width: `${img.value.width}px`, height: `${img.value.height}px`,
})

function onPointerDown(e: PointerEvent) {
  if (!props.photo || ui.readonly) return
  if (cropping.value) return startPan(e)
  startPhotoDrag(e, props.photo.file, props.cref)
}

function startPan(e: PointerEvent) {
  const p0 = props.photo!
  const i = info.value!
  const base = doc.value!
  const x0 = e.clientX
  const y0 = e.clientY
  const k = img.value!.width / i.w // screen px per image px
  capture(e, {
    move(ev) {
      const fx = p0.fx - (ev.clientX - x0) / k / i.w
      const fy = p0.fy - (ev.clientY - y0) / k / i.h
      const c = clampFocal(i, props.box, { ...p0, fx, fy })
      preview.value = setCrop(base, props.cref, c.fx, c.fy, p0.zoom)
    },
    end() {
      if (preview.value) commit(preview.value)
    },
    cancel() { preview.value = null },
  })
}

function setZoom(z: number) {
  const p = props.photo
  const i = info.value
  if (!p || !i || !view.value) return
  const c = clampFocal(i, props.box, { ...p, zoom: Math.min(MAX_ZOOM, Math.max(1, z)) })
  commit(setCrop(doc.value!, props.cref, c.fx, c.fy, c.zoom), `zoom:${key.value}`)
}

function onWheel(e: WheelEvent) {
  if (!cropping.value || !props.photo) return
  e.preventDefault()
  setZoom(props.photo.zoom * Math.exp(-e.deltaY * 0.002))
}

function onDblClick() {
  if (!props.photo || ui.readonly) return
  ui.crop = cropping.value ? null : props.cref
}
</script>

<template>
  <div
    class="cell"
    :class="{ empty: !photo, cropping, over: isOver, missing: photo && !info }"
    :style="style"
    :data-drop="key"
    :data-cell="key"
    @pointerdown="onPointerDown"
    @dblclick="onDblClick"
    @wheel="onWheel"
  >
    <img v-if="cropping && imgStyle" class="ghost" :src="originalUrl ?? url" :style="imgStyle" alt="" draggable="false" />
    <div class="clip">
      <img v-if="imgStyle && url" :src="cropping ? (originalUrl ?? url) : url" :style="imgStyle" alt="" draggable="false" />
      <div v-else-if="photo && !info" class="placeholder">Missing<br />{{ photo.file }}</div>
      <div v-else-if="photo" class="placeholder">…</div>
      <div v-else class="placeholder hint">Drop a photo</div>
    </div>
    <span v-if="photo && ppi < MIN_PPI" class="badge" :title="`Prints at ${Math.round(ppi)} ppi; 200 or more is sharp. Zoom out or make the cell smaller.`">May print blurry</span>
  </div>
</template>

<style scoped>
.cell { position: absolute; touch-action: none; user-select: none; }
.clip { position: absolute; inset: 0; overflow: hidden; background: var(--cell-empty); }
.clip img, .ghost { position: absolute; max-width: none; pointer-events: none; }
.ghost { opacity: 0.35; z-index: 5; }
.cell.cropping { z-index: 10; outline: 3px solid var(--accent); cursor: move; }
.cell.cropping .clip { z-index: 6; }
.cell:not(.cropping):not(.empty) { cursor: grab; }
.cell.over .clip::after { content: ''; position: absolute; inset: 0; background: color-mix(in srgb, var(--accent) 22%, transparent); box-shadow: inset 0 0 0 9px var(--accent); } /* wide: page-edge cells lose the outer 3 mm */
.placeholder { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; font-size: 12px; color: var(--muted); padding: 6px; }
.missing .placeholder { color: var(--danger); background: var(--danger-bg); }
.hint { opacity: 0; transition: opacity 0.15s; }
.cell.empty:hover .hint, .cell.over .hint { opacity: 1; }
.badge { position: absolute; right: 6px; bottom: 6px; z-index: 7; background: #9a5b00; color: #fff; font-size: 12px; font-weight: 600; padding: 2px 6px; border-radius: 10px; pointer-events: none; }
</style>
