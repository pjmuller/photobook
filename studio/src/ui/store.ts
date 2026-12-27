// App state: one immutable album in a shallowRef, undo/redo, transient UI state, and the folder session.
import { computed, markRaw, reactive, ref, shallowRef, toRaw } from 'vue'
import { allPlacements, createAlbum, serialize, usedFiles, type Album, type CellRef } from '../core/model'
import { idbGet, idbSet } from '../io/idb'
import { openAlbum } from '../io/open'
import { cacheScope, onDamaged, scanFolder, type PhotoInfo } from '../io/photos'
import { Saver } from '../io/save'

export const doc = shallowRef<Album | null>(null)
/** Uncommitted gesture state (drag-resize, crop pan). Shown instead of doc while set. */
export const preview = shallowRef<Album | null>(null)
export const view = computed(() => preview.value ?? doc.value)

const undoStack: Album[] = []
const redoStack: Album[] = []
export const historyTick = ref(0)
let lastGroup = ''
let groupTimer: ReturnType<typeof setTimeout> | null = null

export const ui = reactive({
  phase: 'start' as 'start' | 'loading' | 'recover' | 'editor',
  folderName: '',
  rememberedName: '',
  loadingText: '',
  error: '',
  notice: '',
  readonly: '',
  recover: null as null | { reason: string; candidates: { label: string; album: Album }[] },
  spread: 0, // 0 = cover, j ≥ 1 = interior spread j − 1
  crop: null as CellRef | null,
  showBleed: false,
  hideUsed: false,
  gallery: false, // the photo overview over the pages
  galleryTop: 0, // its scroll position, kept while closed
  viewing: '', // photo shown large, over the pages or the overview
  reveal: '', // photo the strip should scroll to
  current: '', // the one marked photo: last viewed or put on a page
  findPlaced: false, // the overview opens where that photo is
  save: { state: 'saved' as Saver['state'], error: '', at: null as Date | null, localFailed: false },
})

export const photos = shallowRef(new Map<string, PhotoInfo>())
export const photoList = shallowRef<PhotoInfo[]>([])
export const unsupported = shallowRef<string[]>([])
// Moved to the unusable files, so it cannot be placed; a page that has it shows it as missing and export stops there.
onDamaged.call = (photo) => {
  const { name } = photo
  if (photos.value.get(name) !== photo) return // gone, or from a folder that was open before
  if (ui.viewing === name) ui.viewing = ''
  photoList.value = photoList.value.filter((p) => p.name !== name)
  photos.value = new Map(photoList.value.map((p) => [p.name, p]))
  unsupported.value = [...unsupported.value, name].sort()
}
/** Photos the strip and the overview list. */
export const bankPhotos = computed(() => {
  if (!ui.hideUsed || !view.value) return photoList.value
  const used = usedFiles(view.value)
  return photoList.value.filter((p) => !used.has(p.name))
})

let dir: FileSystemDirectoryHandle | null = null
let saver: Saver | null = null

export const canUndo = computed(() => (historyTick.value, undoStack.length > 0))
export const canRedo = computed(() => (historyTick.value, redoStack.length > 0))

/** Commit a new document state. `group` merges rapid same-kind edits (wheel zoom) into one undo step. */
export function commit(next: Album, group = '') {
  const cur = doc.value
  if (!cur || ui.readonly) return
  preview.value = null
  if (next === cur) return
  if (!(group && group === lastGroup)) {
    undoStack.push(cur)
    if (undoStack.length > 100) undoStack.shift()
  }
  redoStack.length = 0
  lastGroup = group
  if (groupTimer) clearTimeout(groupTimer)
  if (group) groupTimer = setTimeout(() => (lastGroup = ''), 600)
  apply(next)
}

function apply(next: Album) {
  const cur = doc.value!
  const album = { ...next, revision: cur.revision + 1, savedAt: new Date().toISOString() }
  doc.value = album
  historyTick.value++
  saver?.schedule(album)
}

export function undo() {
  if (preview.value) return // a gesture is in flight: let it finish or cancel first
  const prev = undoStack.pop()
  if (!prev || !doc.value) return
  redoStack.push(doc.value)
  lastGroup = ''
  apply(prev)
}

export function redo() {
  if (preview.value) return
  const next = redoStack.pop()
  if (!next || !doc.value) return
  undoStack.push(doc.value)
  lastGroup = ''
  apply(next)
}

// ---------- spreads ----------

export interface Spread { kind: 'cover' | 'pages'; left: number | null; right: number | null }

export const spreads = computed<Spread[]>(() => {
  const n = view.value?.pages.length ?? 0
  const out: Spread[] = [{ kind: 'cover', left: null, right: null }]
  for (let j = 0; 2 * j - 1 < n; j++) out.push({ kind: 'pages', left: j > 0 ? 2 * j - 1 : null, right: 2 * j < n ? 2 * j : null })
  return out
})

export const spreadOfPage = (index: number) => 1 + Math.floor((index + 1) / 2)

export function go(spread: number) {
  ui.spread = Math.max(0, Math.min(spreads.value.length - 1, spread))
  ui.crop = null
}

export function spreadOfRef(ref: CellRef): number {
  if (ref.kind === 'cover') return 0
  const i = doc.value?.pages.findIndex((p) => p.id === ref.pageId) ?? -1
  return i < 0 ? ui.spread : spreadOfPage(i)
}

// ---------- folder session ----------

const fsSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window
export const browserSupported = fsSupported

type PermHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: string }) => Promise<PermissionState>
  requestPermission?: (d: { mode: string }) => Promise<PermissionState>
}

export async function restoreRemembered() {
  const h = (await idbGet<PermHandle>('kv', 'folder').catch(() => undefined)) ?? null
  if (!h) return
  ui.rememberedName = h.name
  if ((await h.queryPermission?.({ mode: 'readwrite' })) === 'granted' || !h.queryPermission) await openDir(h)
}

export async function reopenRemembered() {
  const h = await idbGet<PermHandle>('kv', 'folder')
  if (!h) return
  const p = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'granted'
  if (p === 'granted') await openDir(h)
  else ui.error = 'Access to the folder was not granted.'
}

/** From the start or recovery screen, or from the editor: then the open album stays until its last edit is in its own folder. */
export async function pickFolder() {
  try {
    const h = await (window as unknown as { showDirectoryPicker: (o: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker({ mode: 'readwrite', id: 'photobook' })
    if (ui.phase === 'editor') {
      if (saver && dir && (await h.isSameEntry(dir))) return
      ui.phase = 'loading' // no edit or export can start while the last save finishes
      ui.loadingText = 'Saving…'
      await flushSave()
      if (hasUnsaved()) {
        ui.phase = 'editor'
        ui.notice = `Still in “${ui.folderName}”: its last changes are not saved to the folder yet. Retry that first, then open the other folder.`
        return
      }
    }
    closeAlbum()
    ui.rememberedName = h.name
    await Promise.all([idbSet('kv', 'folder', h).catch(() => {}), openDir(h)])
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return
    const msg = `Could not open the folder: ${(e as Error).message}`
    if (ui.phase === 'editor') ui.notice = msg
    else ui.error = msg
  }
}

/** Lets go of the open album, so nothing (undo, a late save) can reach it or its folder any more. */
function closeAlbum() {
  ui.phase = 'loading'
  ui.loadingText = ''
  ui.recover = null
  doc.value = preview.value = null
  undoStack.length = redoStack.length = 0
  historyTick.value++
  dir = saver = pendingDir = null
}

/**
 * Exclusive Web Lock per folder (by name), taken before the album is even read, held for the tab's lifetime.
 * A second tab on the same folder opens read-only. Returns a release function (resolves once
 * the lock is free: another folder can have the same name), or null if another tab holds it.
 */
function takeLock(name: string): Promise<(() => Promise<unknown>) | null> {
  if (!navigator.locks) return Promise.resolve(async () => {})
  return new Promise((resolve) => {
    const held: Promise<unknown> = navigator.locks.request(`photobook-folder:${name}`, { ifAvailable: true }, async (lock) => {
      if (!lock) return resolve(null)
      await new Promise<void>((release) => resolve(() => { release(); return held }))
    })
  })
}

let openSeq = 0
let releaseLock: (() => Promise<unknown>) | null = null
let pendingDir: FileSystemDirectoryHandle | null = null
let pendingLocked = false

async function openDir(h: FileSystemDirectoryHandle) {
  const seq = ++openSeq // a later open supersedes this one
  const stale = () => seq !== openSeq
  ui.phase = 'loading'
  ui.error = ''
  ui.notice = ''
  ui.readonly = ''
  ui.folderName = h.name
  try {
    const release = releaseLock
    releaseLock = null
    await release?.()
    const lock = await takeLock(h.name)
    if (stale()) return void lock?.()
    releaseLock = lock
    const locked = releaseLock !== null
    ui.loadingText = 'Reading photos…'
    const scan = await scanFolder(h, (n) => { if (!stale()) ui.loadingText = `Reading photos… ${n}` })
    if (stale()) return
    photoList.value = scan.photos
    photos.value = new Map(scan.photos.map((p) => [p.name, p]))
    unsupported.value = scan.unsupported
    ui.loadingText = 'Opening album…'
    const res = await openAlbum(h)
    if (stale()) return
    if (res.kind === 'recover') {
      if (!locked) return startEditor(h, res.candidates[0]?.album ?? createAlbum(), null, false, lockedMsg)
      pendingDir = h
      pendingLocked = locked
      ui.recover = { reason: res.reason, candidates: res.candidates.map((c) => ({ label: c.label, album: markRaw(c.album) })) }
      ui.phase = 'recover'
      return
    }
    if (res.kind === 'readonly') return startEditor(h, res.album, null, false, res.reason)
    startEditor(h, res.album, res.mtime, res.existed, locked ? '' : lockedMsg, res.notice)
  } catch (e) {
    if (stale()) return
    ui.phase = 'start'
    ui.error = `Could not open the folder: ${(e as Error).message}`
  }
}

const lockedMsg = 'This folder is open in another tab or window. This one is read-only; close the other to edit here.'

export function chooseRecovery(album: Album | null) {
  if (!pendingDir) return
  ui.recover = null
  // a broken file was already copied aside; writing the chosen version is now safe
  const chosen = album ? toRaw(album) : createAlbum()
  startEditor(pendingDir, chosen, null, false, pendingLocked ? '' : lockedMsg, album ? 'Recovered album. Check the last edits.' : 'Started a new album.', true)
  pendingDir = null
}

function startEditor(h: FileSystemDirectoryHandle, album: Album, mtime: number | null, existed: boolean, readonly: string, notice = '', forceWrite = false) {
  dir = h
  cacheScope.albumId = album.albumId
  ui.readonly = readonly
  undoStack.length = redoStack.length = 0
  doc.value = album
  preview.value = null
  ui.notice = notice
  ui.spread = 1
  ui.crop = null
  ui.gallery = false
  ui.viewing = ''
  ui.galleryTop = 0
  ui.current = ''
  ui.findPlaced = false
  ui.phase = 'editor'
  if (ui.readonly) {
    ui.save.state = 'readonly'
    saver = null
    return
  }
  saver = new Saver(h, syncSave, mtime)
  syncSave()
  if (existed) void saver.backup(album).catch(() => {})
  if (!existed || forceWrite || notice) saver.schedule(album)
}

function syncSave() {
  if (!saver) return
  ui.save.state = saver.state
  ui.save.error = saver.error
  ui.save.at = saver.savedAt
  ui.save.localFailed = saver.localFailed
}

export const flushSave = () => saver?.flush() ?? Promise.resolve()
export const retrySave = () => saver?.retry()
export const hasUnsaved = () => !!saver && (saver.dirty || saver.state === 'error')
export const currentDir = () => dir

export async function reconnectFolder() {
  if (!dir) return
  const h = dir as PermHandle
  const p = (await h.requestPermission?.({ mode: 'readwrite' })) ?? 'granted'
  if (p === 'granted') await saver?.retry()
}

export function downloadJson() {
  if (!doc.value) return
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([serialize(doc.value)], { type: 'application/json' }))
  a.download = `photobook-r${doc.value.revision}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}

export function photoPlaced(file: string) {
  ui.gallery = false
  ui.viewing = ''
  ui.current = file
  ui.findPlaced = true
}

/** Close what is over the pages: the large photo, else the overview. */
export function galleryBack() {
  if (ui.viewing) ui.viewing = ''
  else ui.gallery = false
}

/** Where a photo is used: "pages 2–3", "the cover". */
export function placeOf(file: string): string {
  const at = view.value && [...allPlacements(view.value)].find((p) => p.photo.file === file)
  if (!at) return ''
  const s = spreads.value[spreadOfRef(at.ref)]
  if (s.kind === 'cover') return 'the cover'
  return s.left === null ? 'page 1' : s.right === null ? `page ${s.left + 1}` : `pages ${s.left + 1}–${s.right + 1}`
}

/** Show the page a photo is on. */
export function jumpToPhoto(file: string) {
  if (!view.value) return
  for (const { ref, photo } of allPlacements(view.value)) if (photo.file === file) return go(spreadOfRef(ref))
}
