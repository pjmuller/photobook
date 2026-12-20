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
      <span class="side">Back</span><span>Spine {{ g.spine }} mm</span><span class="side">Front</span>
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
    <p class="note">The dark edge folds around the board. Keep faces and text inside the dashed line and away from the dotted hinges beside the spine.</p>
  </div>
</template>

<style scoped>
.cover-wrap { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.labels { display: flex; justify-content: space-between; font-size: 13px; color: var(--muted); height: 28px; align-items: center; }
.cover { position: relative; background: #fff; overflow: hidden; box-shadow: var(--page-shadow); }
.guides { position: absolute; inset: 0; pointer-events: none; z-index: 12; }
.wrap { position: absolute; box-shadow: 0 0 0 999px rgba(20, 20, 30, 0.45); border: 2px dashed #fff; }
.hinge { position: absolute; top: 0; bottom: 0; border-left: 2px dotted #fff; border-right: 2px dotted #fff; background: rgba(20, 20, 30, 0.15); }
.spine { position: absolute; top: 0; bottom: 0; display: grid; place-items: center; overflow: hidden; }
.spine span { transform: rotate(-90deg); white-space: nowrap; color: #fff; font-weight: 600; font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; line-height: 1; text-shadow: 0 0 2px rgba(0,0,0,0.3); }
.side { font-size: 15px; font-weight: 600; color: var(--text); }
.note { font-size: 13px; color: var(--text); margin: 0 0 4px; order: -1; }
</style>
