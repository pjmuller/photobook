<script setup lang="ts">
import type { Box } from '../core/gallery'
defineProps<{ box: Box; url?: string; caption?: string }>()
</script>

<template>
  <!-- never catches the pointer: what lies under it reacts -->
  <div class="enlarged" data-enlarged :style="{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` }">
    <img v-if="url" :src="url" alt="" />
    <span v-if="caption">{{ caption }}</span>
  </div>
</template>

<style scoped>
.enlarged { position: absolute; z-index: 2; pointer-events: none; border-radius: 8px; overflow: hidden; background: var(--cell-empty); outline: 3px solid #fff; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.45); }
.enlarged img { width: 100%; height: 100%; object-fit: cover; display: block; }
.enlarged span { position: absolute; left: 8px; bottom: 8px; padding: 2px 8px; border-radius: 10px; background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 12px; font-weight: 600; }
</style>
