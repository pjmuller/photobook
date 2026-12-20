<script setup lang="ts">
import { computed, ref } from 'vue'
import { preflight, type Issue } from '../core/plan'
import { usedFiles } from '../core/model'
import { currentDir, doc, flushSave, go, photos, spreadOfRef, spreadOfPage, ui } from './store'
import type { ExportMessage, ExportRequest } from '../io/export.worker'

const emit = defineEmits<{ close: [] }>()

const dims = (f: string) => photos.value.get(f)
const issues = computed<Issue[]>(() => (doc.value ? preflight(doc.value, dims, (f) => photos.value.has(f)) : []))
const blocks = computed(() => issues.value.filter((i) => i.level === 'block'))
const warns = computed(() => issues.value.filter((i) => i.level === 'warn'))

const state = ref<'idle' | 'running' | 'done' | 'error'>('idle')
const progress = ref({ done: 0, total: 0, label: '' })
const result = ref('')
let worker: Worker | null = null

function jump(i: Issue) {
  if (i.ref) go(spreadOfRef(i.ref))
  else if (i.pageIndex !== undefined) go(spreadOfPage(i.pageIndex))
  emit('close')
}

async function start() {
  const dir = currentDir()
  if (!dir || !doc.value) return
  state.value = 'running'
  result.value = ''
  await flushSave()
  if (ui.save.state === 'error') {
    state.value = 'error'
    result.value = 'The album is not saved to the folder. Fix saving first, then export.'
    return
  }
  const album = doc.value // frozen saved revision
  const d: ExportRequest['dims'] = {}
  for (const f of usedFiles(album).keys()) {
    const p = photos.value.get(f)
    if (p) d[f] = { w: p.w, h: p.h }
  }
  worker = new Worker(new URL('../io/export.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<ExportMessage>) => {
    const m = e.data
    if (m.type === 'progress') progress.value = m
    else if (m.type === 'done') {
      state.value = 'done'
      result.value = `Saved in the photo folder, in photobook-export: ${m.files.join(' and ')} (${Math.round(m.ms / 1000)} s).`
      ;(window as unknown as { __pbLastExport?: unknown }).__pbLastExport = m
      worker?.terminate()
    } else {
      state.value = 'error'
      result.value = m.message === 'Cancelled' ? 'Export cancelled. Nothing was kept.' : `Export failed: ${m.message}`
      worker?.terminate()
    }
  }
  worker.postMessage({ dir, album, dims: d, quality: 0.95 } satisfies ExportRequest)
}

function cancel() {
  worker?.postMessage('cancel')
}
</script>

<template>
  <div class="backdrop" @pointerdown.self="state !== 'running' && emit('close')">
    <div class="dialog" role="dialog" aria-label="Export">
      <h2>Export for Fotofabriek</h2>
      <p class="muted">Makes two PDFs in the photo folder: the cover and the inside pages, at print size with 3 mm bleed.</p>

      <div v-if="blocks.length" class="list block">
        <strong>Fix before export</strong>
        <button v-for="(i, k) in blocks" :key="k" class="issue" @click="jump(i)">{{ i.message }}</button>
      </div>
      <div v-if="warns.length" class="list warn">
        <strong>Check ({{ warns.length }})</strong>
        <div class="scroll">
          <button v-for="(i, k) in warns" :key="k" class="issue" @click="jump(i)">{{ i.message }}</button>
        </div>
      </div>
      <p v-if="!issues.length" class="ok">All checks pass.</p>

      <div v-if="state === 'running'" class="progress">
        <div class="bar"><div :style="{ width: `${progress.total ? (100 * progress.done) / progress.total : 0}%` }" /></div>
        <span class="muted">{{ progress.done }} / {{ progress.total }} photos</span>
      </div>
      <p v-if="result" :class="state === 'done' ? 'ok' : 'err'" data-export-result>{{ result }}</p>

      <div class="actions">
        <button v-if="state === 'running'" @click="cancel">Cancel</button>
        <template v-else>
          <button @click="emit('close')">Close</button>
          <button class="primary" :disabled="blocks.length > 0" data-export-start @click="start">{{ state === 'done' ? 'Export again' : 'Export PDFs' }}</button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop { position: fixed; inset: 0; background: rgba(20, 20, 30, 0.35); display: grid; place-items: center; z-index: 100; }
.dialog { background: var(--panel); border-radius: 14px; padding: 22px 24px; width: min(560px, calc(100vw - 32px)); box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 12px; }
h2 { margin: 0; font-size: 18px; }
.muted { color: var(--muted); font-size: 13px; margin: 0; }
.list { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.scroll { max-height: 220px; overflow: auto; display: flex; flex-direction: column; gap: 2px; }
.issue { text-align: left; background: none; border: none; padding: 4px 6px; border-radius: 6px; font-size: 13px; color: inherit; }
.issue:hover { background: var(--hover); text-decoration: underline; }
.block { color: var(--danger); }
.warn { color: var(--text); }
.ok { color: var(--ok); margin: 0; font-size: 13px; }
.err { color: var(--danger); margin: 0; font-size: 13px; }
.progress { display: flex; gap: 10px; align-items: center; }
.bar { flex: 1; height: 8px; background: var(--hover); border-radius: 4px; overflow: hidden; }
.bar div { height: 100%; background: var(--accent); transition: width 0.2s; }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
</style>
