<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, shallowReactive, watch } from 'vue'
import { usedFiles, allPlacements } from '../core/model'
import { photoUrl } from '../io/photos'
import { go, photoList, spreadOfRef, ui, unsupported, view } from './store'
import { drag, startPhotoDrag } from './drag'

const ITEM = 132 // px per item incl. gap
const scroller = ref<HTMLElement | null>(null)
const scrollLeft = ref(0)
const width = ref(1200)
const hideUsed = ref(false)
const urls = shallowReactive(new Map<string, string>())

const used = computed(() => (view.value ? usedFiles(view.value) : new Map<string, number>()))
const items = computed(() => (hideUsed.value ? photoList.value.filter((p) => !used.value.has(p.name)) : photoList.value))
const range = computed(() => {
  const first = Math.max(0, Math.floor(scrollLeft.value / ITEM) - 4)
  const last = Math.min(items.value.length, Math.ceil((scrollLeft.value + width.value) / ITEM) + 4)
  return { first, last }
})
const visible = computed(() => items.value.slice(range.value.first, range.value.last).map((p, i) => ({ p, x: (range.value.first + i) * ITEM })))

watch(visible, (vs) => {
  for (const { p } of vs) if (!urls.has(p.name)) void photoUrl(p, 'thumb').then((u) => urls.set(p.name, u)).catch(() => {})
}, { immediate: true })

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

function jumpTo(file: string) {
  if (!view.value) return
  for (const { ref, photo } of allPlacements(view.value)) if (photo.file === file) return go(spreadOfRef(ref))
}

const fmtDate = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
</script>

<template>
  <div class="bank" :class="{ target: drag?.from && drag.over === 'bank' }" data-drop="bank">
    <div class="bank-head">
      <strong>Photos</strong>
      <span class="how">Drag a photo onto a page · double-click a photo on the page to crop</span>
      <span class="muted">{{ photoList.length }} · {{ used.size }} used</span>
      <label class="muted"><input type="checkbox" v-model="hideUsed" /> Hide used</label>
      <span v-if="unsupported.length" class="warn" :title="unsupported.join('\n')">{{ unsupported.length }} file(s) can't be used (not JPEG)</span>
      <span class="muted right" v-if="drag?.from">Drop here to remove from the page</span>
    </div>
    <div ref="scroller" class="strip" @scroll="scrollLeft = ($event.target as HTMLElement).scrollLeft" @wheel.passive="onWheel">
      <div class="track" :style="{ width: `${items.length * ITEM}px` }">
        <div
          v-for="{ p, x } in visible" :key="p.name" class="thumb" :class="{ used: used.has(p.name) }" :style="{ left: `${x}px` }"
          :data-photo="p.name" :title="`${p.name}\n${fmtDate(p.date)}\n${p.w}×${p.h}`"
          @pointerdown="!ui.readonly && startPhotoDrag($event, p.name, null, () => used.has(p.name) && jumpTo(p.name))"
        >
          <img v-if="urls.get(p.name)" :src="urls.get(p.name)" alt="" draggable="false" />
          <span v-if="used.has(p.name)" class="count">{{ used.get(p.name) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bank { border-top: 1px solid var(--line); background: var(--panel); padding: 8px 0 10px; }
.bank.target { background: var(--danger-bg); }
.bank-head { display: flex; gap: 14px; align-items: center; font-size: 13px; padding: 0 16px 6px; }
.how { color: var(--text); background: var(--accent-bg); padding: 2px 10px; border-radius: 10px; }
.bank-head label { display: flex; gap: 4px; align-items: center; cursor: pointer; }
.right { margin-left: auto; }
.muted { color: var(--muted); }
.warn { color: var(--warn); cursor: help; }
.strip { overflow-x: auto; overflow-y: hidden; height: 108px; padding: 0 16px; }
.track { position: relative; height: 100px; }
.thumb { position: absolute; top: 0; width: 124px; height: 96px; border-radius: 6px; background: var(--cell-empty); display: grid; place-items: center; cursor: grab; touch-action: none; overflow: hidden; }
.thumb img { width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
.thumb:hover { outline: 2px solid var(--accent-soft); }
.thumb.used img { opacity: 0.72; }
.thumb.used { cursor: pointer; }
.count { position: absolute; top: 4px; right: 4px; background: var(--accent); color: #fff; border-radius: 9px; font-size: 11px; min-width: 18px; height: 18px; display: grid; place-items: center; padding: 0 4px; }
</style>
