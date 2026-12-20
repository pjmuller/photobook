<script setup lang="ts">
import { computed } from 'vue'
import { coverGeometry } from '../core/layout'
import { COVER_HINGE, COVER_WRAP } from '../core/spec'
import { view } from './store'
import CellView from './CellView.vue'

const props = defineProps<{ scale: number }>()
const g = computed(() => coverGeometry(view.value!.pages.length))
const s = (mm: number) => `${mm * props.scale}px`
</script>

<template>
  <div class="cover-wrap">
    <div class="labels" :style="{ width: s(g.w) }">
      <span>Back</span><span>Spine {{ g.spine }} mm · {{ view!.pages.length }} pages</span><span>Front</span>
    </div>
    <div class="cover" :style="{ width: s(g.w), height: s(g.h) }" data-cover>
      <CellView :cref="{ kind: 'cover', side: 'back' }" :photo="view!.cover.back" :box="g.back" :scale="scale" :near="true" />
      <CellView :cref="{ kind: 'cover', side: 'front' }" :photo="view!.cover.front" :box="g.front" :scale="scale" :near="true" />
      <div class="guides">
        <div class="wrap" :style="{ inset: s(COVER_WRAP) }" />
        <div class="hinge" :style="{ left: s(g.spineRect.x - COVER_HINGE), width: s(COVER_HINGE) }" />
        <div class="hinge" :style="{ left: s(g.spineRect.x + g.spine), width: s(COVER_HINGE) }" />
        <div class="spine" :style="{ left: s(g.spineRect.x), width: s(g.spine) }">
          <span :style="{ fontSize: s((g.spine - 2) * 0.8) }">{{ view!.cover.spineText }}</span>
        </div>
      </div>
    </div>
    <p class="note">Shaded edge wraps around the board. Keep faces and text out of the hinges (dashed) and at least 20 mm from the edge.</p>
  </div>
</template>

<style scoped>
.cover-wrap { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.labels { display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); height: 28px; align-items: center; }
.cover { position: relative; background: #fff; overflow: hidden; box-shadow: var(--page-shadow); }
.guides { position: absolute; inset: 0; pointer-events: none; z-index: 12; }
.wrap { position: absolute; box-shadow: 0 0 0 999px rgba(20, 20, 30, 0.35); border: 1px dashed rgba(255, 255, 255, 0.9); }
.hinge { position: absolute; top: 0; bottom: 0; border-left: 1px dashed rgba(255,255,255,0.9); border-right: 1px dashed rgba(255,255,255,0.9); background: rgba(20, 20, 30, 0.15); }
.spine { position: absolute; top: 0; bottom: 0; display: grid; place-items: center; overflow: hidden; }
.spine span { transform: rotate(-90deg); white-space: nowrap; color: #fff; font-weight: 600; font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; line-height: 1; text-shadow: 0 0 2px rgba(0,0,0,0.3); }
.note { font-size: 12px; color: var(--muted); margin: 2px 0 0; }
</style>
