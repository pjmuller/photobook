<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { usedFiles } from '../core/model'
import { photoList, pickFolder, ui, unsupported, view } from './store'

defineProps<{ cover: boolean }>()
const open = ref(false)
const root = ref<HTMLElement | null>(null)
const used = computed(() => (view.value ? usedFiles(view.value).size : 0))

const close = (e: PointerEvent) => { if (open.value && !root.value?.contains(e.target as Node)) open.value = false }
const onKey = (e: KeyboardEvent) => { if (open.value && e.key === 'Escape') { e.stopPropagation(); open.value = false } }
onMounted(() => { window.addEventListener('pointerdown', close, true); window.addEventListener('keydown', onKey, true) })
onBeforeUnmount(() => { window.removeEventListener('pointerdown', close, true); window.removeEventListener('keydown', onKey, true) })
</script>

<template>
  <div ref="root" class="menu">
    <button class="small" :aria-expanded="open" data-display @click="open = !open">
      Display <span v-if="unsupported.length" class="dot" title="Some files can't be used">!</span> ▾
    </button>
    <div v-if="open" class="pop" data-display-menu>
      <label :class="{ off: cover }" title="Show the 3 mm that is cut off">
        <input type="checkbox" v-model="ui.showBleed" :disabled="cover" data-bleed-toggle /> Cut edge
      </label>
      <label><input type="checkbox" v-model="ui.hideUsed" data-hide-used /> Hide used photos</label>
      <div class="muted" data-photo-count>{{ photoList.length }} photos · {{ used }} used</div>
      <div v-if="unsupported.length" class="warn" data-unsupported>
        {{ unsupported.length }} {{ unsupported.length === 1 ? "file" : "files" }} can't be used:
        <ul><li v-for="f in unsupported" :key="f">{{ f }}</li></ul>
        Open in Preview, then File → Export as JPEG.
      </div>
      <button class="link" data-switch-folder @click="open = false; pickFolder()">Open another folder…</button>
    </div>
  </div>
</template>

<style scoped>
.menu { position: relative; }
.dot { display: inline-grid; place-items: center; width: 16px; height: 16px; border-radius: 8px; background: var(--warn); color: #fff; font-size: 11px; font-weight: 700; }
.pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 50; min-width: 220px; display: flex; flex-direction: column; gap: 8px;
  background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; box-shadow: var(--shadow); font-size: 13px; white-space: nowrap; }
.pop label { display: flex; gap: 6px; align-items: center; cursor: pointer; }
.pop label.off { opacity: 0.5; cursor: default; }
.link { border: 0; border-top: 1px solid var(--line); border-radius: 0; background: none; margin: 2px -12px -10px; padding: 9px 12px; text-align: left; color: var(--muted); font-size: 13px; }
.link:hover { color: var(--text); }
.muted { color: var(--muted); }
.warn { color: var(--warn); }
.warn ul { margin: 4px 0; padding-left: 16px; max-height: 120px; overflow: auto; color: var(--text); }
</style>
