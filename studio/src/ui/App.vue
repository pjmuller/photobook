<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { addPage, addPages, deletePages, setSpineText, swapPagePairs } from '../core/commands'
import { SHEET_H, SHEET_W, TRIM_H, TRIM_W, COVER_H, coverWidth } from '../core/spec'
import {
  browserSupported, canRedo, canUndo, chooseRecovery, commit, doc, downloadJson, flushSave, galleryBack, go, hasUnsaved, pickFolder,
  reconnectFolder, redo, reopenRemembered, restoreRemembered, retrySave, spreadOfPage, spreads, ui, undo, view,
} from './store'
import { drag } from './drag'
import { cachedUrl } from '../io/photos'
import { photos } from './store'
import PageView from './PageView.vue'
import CoverView from './CoverView.vue'
import PhotoBank from './PhotoBank.vue'
import PhotoGallery from './PhotoGallery.vue'
import PhotoLarge from './PhotoLarge.vue'
import ExportPanel from './ExportPanel.vue'
import DisplayMenu from './DisplayMenu.vue'

const stage = ref<HTMLElement | null>(null)
const stageSize = ref({ w: 1200, h: 700 })
const showExport = ref(false)
const confirmDelete = ref(false)

const spread = computed(() => spreads.value[ui.spread] ?? spreads.value[0])
const pages = computed(() => view.value?.pages ?? [])
const pageCount = computed(() => pages.value.length)

/** px per mm so the spread (or the cover) fits the stage. */
const scale = computed(() => {
  const { w, h } = stageSize.value
  const avail = { w: w - 48, h: h - 70 }
  if (spread.value.kind === 'cover') return Math.min(avail.w / coverWidth(pageCount.value), (avail.h - 40) / COVER_H)
  const pw = ui.showBleed ? SHEET_W : TRIM_W
  const ph = ui.showBleed ? SHEET_H : TRIM_H
  return Math.min(avail.w / (2 * pw + (ui.showBleed ? 8 : 0)), avail.h / ph)
})

const spreadLabel = computed(() => {
  const s = spread.value
  if (s.kind === 'cover') return 'Cover'
  if (s.left === null) return `Page 1`
  if (s.right === null) return `Page ${s.left + 1}`
  return `Pages ${s.left + 1}–${s.right + 1}`
})

const canMove = (dir: -1 | 1) => {
  const s = spread.value
  if (s.kind !== 'pages' || s.left === null || s.right === null) return false
  const other = s.left + 2 * dir
  return other >= 1 && other + 1 < pageCount.value
}

function addSpread() {
  const s = spread.value
  const after = s.kind === 'cover' ? -1 : (s.right ?? s.left ?? -1)
  commit(addPages(doc.value!, after))
  go(spreadOfPage(after + 1))
}
function addOne() {
  commit(addPage(doc.value!, pageCount.value - 1))
  go(spreadOfPage(pageCount.value - 1))
}
function removeSpread() {
  const s = spread.value
  if (s.left === null || s.right === null) return
  const ids = [pages.value[s.left].id, pages.value[s.right].id]
  commit(deletePages(doc.value!, ids))
  confirmDelete.value = false
  go(Math.min(ui.spread, spreads.value.length - 1))
}
function moveSpread(dir: -1 | 1) {
  const s = spread.value
  if (!canMove(dir) || s.left === null) return
  commit(swapPagePairs(doc.value!, s.left, s.left + 2 * dir))
  go(ui.spread + dir)
}

const near = (i: number) => {
  const s = spread.value
  const center = s.left ?? s.right ?? 0
  return Math.abs(i - center) <= 3
}

const savedText = computed(() => {
  const s = ui.save
  if (s.state === 'readonly') return 'Read-only'
  if (s.state === 'error') return 'Not saved to folder'
  if (s.state === 'saving') return 'Saving…'
  return s.at ? `✓ Saved ${s.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '✓ Saved'
})

/** The overview or a large photo lies over the pages; a drag clears the way. */
const over = computed(() => (ui.gallery || !!ui.viewing) && !drag.value)
const ghostUrl = computed(() => {
  const d = drag.value
  const p = d && photos.value.get(d.file)
  return p ? (cachedUrl(p, 'thumb') ?? cachedUrl(p, 'preview')) : undefined
})

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement
  if (t?.closest('input, textarea, select')) return
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    return e.shiftKey ? redo() : undo()
  }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo() }
  if (e.key === 'Escape') { ui.crop = null; confirmDelete.value = false; galleryBack(); return }
  if (e.key === 'g' && !mod && !ui.crop && !drag.value && !showExport.value && !confirmDelete.value && ui.phase === 'editor') { ui.viewing = ''; ui.gallery = !ui.gallery; return }
  if (ui.crop || ui.gallery || ui.viewing || showExport.value || ui.phase !== 'editor') return
  if (e.key === 'ArrowLeft') go(ui.spread - 1)
  if (e.key === 'ArrowRight') go(ui.spread + 1)
}

function onPointerDownOutside(e: PointerEvent) {
  if (ui.crop && !(e.target as HTMLElement).closest('.cell.cropping')) ui.crop = null
}

const onHide = () => { if (document.visibilityState === 'hidden') void flushSave() }
const onPageHide = () => void flushSave()
const onBeforeUnload = (e: BeforeUnloadEvent) => {
  if (hasUnsaved()) { void flushSave(); e.preventDefault(); e.returnValue = '' }
}

// The browser's own drag (of selected content) would cancel ours; nothing here is dragged that way.
const noNativeDrag = (e: Event) => e.preventDefault()

let ro: ResizeObserver | null = null
onMounted(() => {
  window.addEventListener('dragstart', noNativeDrag)
  window.addEventListener('keydown', onKey)
  window.addEventListener('pointerdown', onPointerDownOutside, true)
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('beforeunload', onBeforeUnload)
  if (browserSupported) void restoreRemembered()
  ro = new ResizeObserver(() => requestAnimationFrame(() => {
    if (stage.value) stageSize.value = { w: stage.value.clientWidth, h: stage.value.clientHeight }
  }))
  const obs = () => stage.value && ro!.observe(stage.value)
  setTimeout(obs)
})
onBeforeUnmount(() => {
  window.removeEventListener('dragstart', noNativeDrag)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('pointerdown', onPointerDownOutside, true)
  document.removeEventListener('visibilitychange', onHide)
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('beforeunload', onBeforeUnload)
  ro?.disconnect()
})

import { watch } from 'vue'
watch(() => ui.phase, (p) => { if (p === 'editor') setTimeout(() => stage.value && ro?.observe(stage.value)) })
</script>

<template>
  <!-- Start / unsupported -->
  <main v-if="ui.phase !== 'editor'" class="start">
    <div class="card">
      <h1>Photobook</h1>
      <template v-if="!browserSupported">
        <p class="err">This app needs Google Chrome or Microsoft Edge on a computer: it saves straight into your photo folder, which other browsers do not allow.</p>
      </template>
      <template v-else-if="ui.phase === 'loading'">
        <p class="muted">{{ ui.loadingText }}</p>
      </template>
      <template v-else-if="ui.phase === 'recover' && ui.recover">
        <p class="err">{{ ui.recover.reason }}</p>
        <p class="muted">Pick what to continue with:</p>
        <button v-for="(c, i) in ui.recover.candidates" :key="i" class="primary wide" @click="chooseRecovery(c.album)">{{ c.label }}</button>
        <button class="wide" @click="chooseRecovery(null)">Start a new, empty album</button>
        <button class="wide" data-pick @click="pickFolder">Choose another folder</button>
      </template>
      <template v-else>
        <p class="muted">Pick the folder with the photos. The album is saved in that folder as <code>photobook.json</code>, next to the photos.</p>
        <button v-if="ui.rememberedName" class="primary wide" data-reopen @click="reopenRemembered">Reopen “{{ ui.rememberedName }}”</button>
        <button :class="['wide', { primary: !ui.rememberedName }]" data-pick @click="pickFolder">{{ ui.rememberedName ? 'Choose another folder' : 'Choose photo folder' }}</button>
        <p v-if="ui.error" class="err">{{ ui.error }}</p>
      </template>
    </div>
  </main>

  <!-- Editor -->
  <div v-else class="editor">
    <header class="bar">
      <div class="group">
        <strong class="folder" :title="ui.folderName">{{ ui.folderName }}</strong>
        <span class="pill" :class="ui.save.state" data-save-pill :title="ui.save.error">{{ savedText }}</span>
        <template v-if="ui.save.state === 'error'">
          <button class="small" @click="retrySave">Retry</button>
          <button class="small" @click="reconnectFolder">Reconnect folder</button>
          <button class="small" @click="downloadJson">Download JSON</button>
        </template>
      </div>
      <div class="group">
        <button class="icon" :disabled="!canUndo" title="Undo (⌘Z)" aria-label="Undo" @click="undo">↶</button>
        <button class="icon" :disabled="!canRedo" title="Redo (⇧⌘Z)" aria-label="Redo" @click="redo">↷</button>
      </div>
      <button v-if="over" class="primary" data-gallery-close  @click="galleryBack">{{ ui.viewing && ui.gallery ? '← All photos (Esc)' : '← Back to pages (Esc)' }}</button>
      <template v-else>
      <div class="group nav">
        <button class="icon" :disabled="ui.spread === 0" aria-label="Previous spread" @click="go(ui.spread - 1)">‹</button>
        <select :value="ui.spread" aria-label="Go to spread" data-spread-select @change="go(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="(s, i) in spreads" :key="i" :value="i">
            {{ s.kind === 'cover' ? 'Cover' : s.left === null ? 'Page 1' : s.right === null ? `Page ${s.left + 1}` : `Pages ${s.left + 1}–${s.right + 1}` }}
          </option>
        </select>
        <button class="icon" :disabled="ui.spread >= spreads.length - 1" aria-label="Next spread" @click="go(ui.spread + 1)">›</button>
        <span class="muted">{{ pageCount }} pages</span>
      </div>
      <div class="group" v-if="!ui.readonly">
        <template v-if="spread.kind === 'cover'">
          <label class="spine">Spine text <input :value="view!.cover.spineText" maxlength="40" placeholder="e.g. 2026" data-spine
            @input="commit(setSpineText(doc!, ($event.target as HTMLInputElement).value), 'spine')" /></label>
        </template>
        <template v-else>
          <button class="small" title="Add two pages after this spread" @click="addSpread">+ 2 pages</button>
          <button v-if="pageCount % 2" class="small" title="The book needs an even number of pages: add one empty page at the end" data-add-one @click="addOne">+ 1 page (make even)</button>
          <button class="small" :disabled="!canMove(-1)" title="Move these two pages earlier" @click="moveSpread(-1)">← Move</button>
          <button class="small" :disabled="!canMove(1)" title="Move these two pages later" @click="moveSpread(1)">Move →</button>
          <button class="small danger sep" :disabled="spread.left === null || spread.right === null" title="Delete these two pages" @click="confirmDelete = true">Delete pages</button>
        </template>
      </div>
      </template>
      <div class="group end">
        <DisplayMenu :cover="spread.kind === 'cover'" />
        <button class="primary" data-export @click="ui.gallery = false; ui.viewing = ''; showExport = true">Export PDFs</button>
      </div>
    </header>

    <div v-if="ui.readonly" class="banner err">{{ ui.readonly }}</div>
    <div v-else-if="ui.save.state === 'error'" class="banner err">
      <template v-if="ui.save.localFailed">Not saved anywhere ({{ ui.save.error }}). Download JSON now to keep your work, then Retry or Reconnect folder.</template>
      <template v-else>Not saved to the folder ({{ ui.save.error }}). Your work is kept in this browser; keep going, then Retry or Reconnect folder.</template>
    </div>
    <div v-if="ui.notice" class="banner info">{{ ui.notice }} <button class="small" @click="ui.notice = ''">OK</button></div>

    <div class="work">
    <section ref="stage" class="stage" :inert="over">
     <div class="stage-inner">
      <div v-if="spread.kind !== 'cover' && ui.showBleed" class="spread-label">The shaded 3 mm edge is cut off when the book is trimmed.</div>
      <CoverView v-if="spread.kind === 'cover'" :scale="scale" />
      <div v-else class="spread" :class="{ bleed: ui.showBleed }">
        <PageView v-if="spread.left !== null" :key="pages[spread.left].id" :page="pages[spread.left]" :index="spread.left" side="left" :scale="scale" :near="true" />
        <div v-else class="inside-cover" :style="{ width: `${(ui.showBleed ? SHEET_W : TRIM_W) * scale}px`, height: `${(ui.showBleed ? SHEET_H : TRIM_H) * scale}px` }">Inside of the cover</div>
        <PageView v-if="spread.right !== null" :key="pages[spread.right].id" :page="pages[spread.right]" :index="spread.right" side="right" :scale="scale" :near="true" />
        <div v-else class="inside-cover" :style="{ width: `${(ui.showBleed ? SHEET_W : TRIM_W) * scale}px`, height: `${(ui.showBleed ? SHEET_H : TRIM_H) * scale}px` }">Inside of the cover</div>
      </div>
      <!-- keep neighbouring spreads' previews warm -->
      <div class="prefetch" aria-hidden="true">
        <template v-for="(p, i) in pages" :key="p.id">
          <PageView v-if="near(i) && i !== spread.left && i !== spread.right" :page="p" :index="i" side="right" :scale="0.05" :near="true" />
        </template>
      </div>
     </div>
    </section>

    <PhotoBank :inert="over" />
    <PhotoGallery v-if="ui.gallery" />
    <PhotoLarge v-if="ui.viewing" />
    </div>

    <div v-if="confirmDelete" class="backdrop" @pointerdown.self="confirmDelete = false">
      <div class="dialog">
        <p>Delete {{ spreadLabel.toLowerCase() }}? Photos on them go back to the photo strip. You can undo this.</p>
        <div class="actions">
          <button @click="confirmDelete = false">Cancel</button>
          <button class="danger primary" data-confirm-delete @click="removeSpread">Delete pages</button>
        </div>
      </div>
    </div>
    <ExportPanel v-if="showExport" @close="showExport = false" />

    <img v-if="drag" class="drag-ghost" :src="ghostUrl" :style="{ left: `${drag.x}px`, top: `${drag.y}px` }" alt="" />
  </div>
</template>

<style scoped>
.start { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
.card { width: min(440px, 100%); background: var(--panel); border-radius: 16px; padding: 28px; box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 12px; }
.card h1 { margin: 0; font-size: 24px; }
.wide { width: 100%; padding: 10px; }
.editor { user-select: none; height: 100vh; display: flex; flex-direction: column; }
.bar { display: flex; flex-wrap: wrap; gap: 10px 18px; align-items: center; padding: 8px 16px; border-bottom: 1px solid var(--line); background: var(--panel); }
.group { display: flex; gap: 6px; align-items: center; }
.group.end { margin-left: auto; }
.folder { max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav select { min-width: 120px; }
.sep { margin-left: 14px; }
.pill { font-size: 13px; font-weight: 600; padding: 4px 12px; border-radius: 12px; background: var(--ok-bg); color: var(--ok); white-space: nowrap; }
.pill.saving { background: var(--hover); color: var(--muted); }
.pill.error { background: var(--danger); color: #fff; font-weight: 600; }
.pill.readonly { background: var(--warn); color: #fff; }
.spine input { width: 110px; margin-left: 4px; }
.banner { padding: 8px 16px; font-size: 13px; display: flex; gap: 10px; align-items: center; }
.banner.err { background: var(--danger-bg); color: var(--danger); }
.banner.info { background: var(--accent-bg); color: var(--text); }
.work { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
.stage { position: relative; isolation: isolate; overflow: hidden; min-height: 0; flex: 1; }
.stage-inner { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 12px 24px; }
.spread-label { position: absolute; top: 6px; left: 0; right: 0; text-align: center; font-size: 13px; pointer-events: none; }
.spread { display: flex; gap: 0; align-items: flex-end; }
.spread :deep(.page-wrap.left .page) { box-shadow: var(--page-shadow), inset -10px 0 12px -10px rgba(0, 0, 0, 0.22); }
.spread :deep(.page-wrap.right .page) { box-shadow: var(--page-shadow), inset 10px 0 12px -10px rgba(0, 0, 0, 0.22); }
.spread.bleed { gap: 8px; }
.inside-cover { background: repeating-linear-gradient(45deg, var(--hover), var(--hover) 8px, transparent 8px, transparent 16px); display: grid; place-items: center; color: var(--muted); font-size: 13px; }
.prefetch { position: absolute; width: 1px; height: 1px; overflow: hidden; opacity: 0; pointer-events: none; }
.drag-ghost { position: fixed; width: 110px; height: auto; transform: translate(-50%, -50%) rotate(-2deg); pointer-events: none; z-index: 200; box-shadow: var(--shadow); border-radius: 4px; opacity: 0.9; }
.backdrop { position: fixed; inset: 0; background: rgba(20, 20, 30, 0.35); display: grid; place-items: center; z-index: 100; }
.dialog { background: var(--panel); border-radius: 14px; padding: 20px 22px; width: min(420px, calc(100vw - 32px)); box-shadow: var(--shadow); }
.actions { display: flex; justify-content: flex-end; gap: 8px; }
.err { color: var(--danger); }
.muted { color: var(--muted); font-size: 13px; }
code { font-size: 12px; }
</style>
