<script setup lang="ts">
import { computed } from 'vue'
import { LAYOUT_NAMES, LAYOUTS, type Layout, type Page } from '../core/model'
import { layoutPage, pageGutters, type Gutter } from '../core/layout'
import { resizeGutter, setLayout } from '../core/commands'
import { BLEED, SHEET_H, SHEET_W, TRIM_H, TRIM_W } from '../core/spec'
import { commit, doc, preview, ui } from './store'
import { capture } from './drag'
import CellView from './CellView.vue'

const props = defineProps<{ page: Page; index: number; side: 'left' | 'right'; scale: number; near: boolean }>()

const boxes = computed(() => layoutPage(props.page))
const gutters = computed(() => pageGutters(props.page))
const off = computed(() => (ui.showBleed ? BLEED : 0)) // trim origin inside the visible frame
const frame = computed(() => (ui.showBleed ? { w: SHEET_W, h: SHEET_H } : { w: TRIM_W, h: TRIM_H }))

function startResize(e: PointerEvent, g: Gutter) {
  if (ui.readonly || e.button !== 0) return
  e.stopPropagation()
  const base = doc.value!
  const x0 = e.clientX
  const y0 = e.clientY
  capture(e, {
    move(ev) {
      const delta = (g.vertical ? ev.clientX - x0 : ev.clientY - y0) / props.scale
      preview.value = resizeGutter(base, props.page.id, g, delta)
    },
    end() { if (preview.value) commit(preview.value) },
    cancel() { preview.value = null },
  })
}

function pick(l: Layout) {
  commit(setLayout(doc.value!, props.page.id, l))
}

/** Tiny SVG icon of a layout. */
function icon(l: Layout): string {
  const { axis, counts } = LAYOUTS[l]
  const W = 22, H = 18, g = 1.5
  const rects: string[] = []
  const tracks = counts.length
  counts.forEach((n, t) => {
    for (let c = 0; c < n; c++) {
      const tw = ((axis === 'rows' ? H : W) - g * (tracks - 1)) / tracks
      const cw = ((axis === 'rows' ? W : H) - g * (n - 1)) / n
      const a = t * (tw + g), b = c * (cw + g)
      const [x, y, w, h] = axis === 'rows' ? [b, a, cw, tw] : [a, b, tw, cw]
      rects.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1"/>`)
    }
  })
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${rects.join('')}</svg>`
}
</script>

<template>
  <div class="page-wrap" :class="side">
    <div class="page-head">
      <span class="num">Page {{ index + 1 }}</span>
      <div class="layouts" v-if="!ui.readonly">
        <button
          v-for="l in LAYOUT_NAMES" :key="l" class="lay" :class="{ on: page.layout === l }"
          :title="`Layout ${l}`" :data-layout="l" @click="pick(l)" v-html="icon(l)"
        />
      </div>
    </div>
    <div class="page" :data-page="index + 1" :style="{ width: `${frame.w * scale}px`, height: `${frame.h * scale}px` }">
      <div class="trim-origin" :style="{ left: `${off * scale}px`, top: `${off * scale}px` }">
        <CellView
          v-for="b in boxes" :key="`${b.t}:${b.c}`"
          :cref="{ kind: 'page', pageId: page.id, t: b.t, c: b.c }"
          :photo="page.tracks[b.t].cells[b.c].photo" :box="b.bleed" :scale="scale" :near="near"
        />
        <div
          v-for="g in gutters" :key="`${g.kind}${g.t}${g.c}`" class="gutter" :class="g.vertical ? 'v' : 'h'"
          :data-gutter="`${g.kind}-${g.t}-${g.c}`"
          :style="{ left: `${g.rect.x * scale}px`, top: `${g.rect.y * scale}px`, width: `${g.rect.w * scale}px`, height: `${g.rect.h * scale}px` }"
          @pointerdown="startResize($event, g)"
        />
      </div>
      <template v-if="ui.showBleed">
        <div class="cut" :style="{ inset: `${BLEED * scale}px` }" />
        <div class="fold" :class="side" :style="{ width: `${BLEED * 2 * scale}px` }" />
      </template>
    </div>
  </div>
</template>

<style scoped>
.page-wrap { display: flex; flex-direction: column; gap: 6px; }
.page-wrap.left { align-items: flex-end; }
.page-head { display: flex; align-items: center; gap: 12px; width: 100%; height: 36px; padding: 0 2px; }
.num { font-size: 13px; font-weight: 600; color: var(--text); min-width: 52px; font-variant-numeric: tabular-nums; }
.layouts { display: flex; gap: 2px; opacity: 0.8; transition: opacity 0.15s; }
.page-wrap:hover .layouts { opacity: 1; }
.lay { padding: 6px 6px; border-radius: 6px; border: 1px solid transparent; background: none; color: var(--muted); line-height: 0; }
.lay:hover { background: var(--hover); }
.lay.on { color: var(--accent); border-color: var(--accent-soft); background: var(--accent-bg); }
.lay :deep(svg) { fill: currentColor; }
.page { position: relative; background: #fff; overflow: hidden; box-shadow: var(--page-shadow); }
.trim-origin { position: absolute; width: 0; height: 0; }
.gutter { position: absolute; z-index: 8; touch-action: none; }
.gutter::before { content: ''; position: absolute; inset: -5px; }
.gutter.v { cursor: col-resize; }
.gutter.h { cursor: row-resize; }
.gutter:hover { background: var(--accent); opacity: 0.6; }
.cut { position: absolute; border: 2px dashed #111; outline: 2px dashed #fff; outline-offset: -4px; pointer-events: none; z-index: 30;
  box-shadow: 0 0 0 999px rgba(255, 255, 255, 0.6); }
.fold { position: absolute; top: 0; bottom: 0; pointer-events: none; z-index: 31; }
.fold.right { left: 0; background: linear-gradient(to right, rgba(0,0,0,0.18), transparent); }
.fold.left { right: 0; background: linear-gradient(to left, rgba(0,0,0,0.18), transparent); }
</style>
