// The save path. Every committed state goes to IndexedDB first, then to the folder with read-back verification.
import { FILE_NAME, serialize, type Album } from '../core/model'
import { idbSet } from './idb'

export type SaveState = 'saved' | 'saving' | 'error' | 'readonly'

export const BACKUP_DIR = 'photobook-backups'
const KEEP_BACKUPS = 20
const BACKUP_EVERY_MS = 30 * 60 * 1000
const DEBOUNCE_MS = 800

export const localKey = (dir: FileSystemDirectoryHandle) => `folder:${dir.name}`

export interface LocalCopy { albumId: string; revision: number; json: string }

export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-')

/** Test hook: Playwright sets window.__pbFaults = { write: true } to simulate a failing disk. */
function faults(): { write?: boolean } {
  return (globalThis as unknown as { __pbFaults?: { write?: boolean } }).__pbFaults ?? {}
}

export async function writeText(dir: FileSystemDirectoryHandle, name: string, text: string) {
  const fh = await dir.getFileHandle(name, { create: true })
  const w = await fh.createWritable()
  try {
    await w.write(text)
    await w.close()
  } catch (e) {
    await w.abort().catch(() => {})
    throw e
  }
  return fh
}

export async function writeBackup(dir: FileSystemDirectoryHandle, text: string, label = 'photobook') {
  const bdir = await dir.getDirectoryHandle(BACKUP_DIR, { create: true })
  await writeText(bdir, `${label}-${stamp()}.json`, text)
  const names: string[] = []
  for await (const [name, h] of bdir.entries()) if (h.kind === 'file' && name.startsWith('photobook-') && name.endsWith('.json')) names.push(name)
  names.sort()
  for (const name of names.slice(0, Math.max(0, names.length - KEEP_BACKUPS))) await bdir.removeEntry(name).catch(() => {})
}

export class Saver {
  state: SaveState = 'saved'
  error = ''
  savedAt: Date | null = null
  private pending: Album | null = null
  private saved: Album | null = null
  private running: Promise<void> | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private idbChain: Promise<void> = Promise.resolve()
  private lastMtime: number | null = null
  private lastBackupAt = 0
  private changedSinceBackup = false

  constructor(
    private dir: FileSystemDirectoryHandle,
    private onChange: () => void,
    lastMtime: number | null,
  ) {
    this.lastMtime = lastMtime
    this.lastBackupAt = Date.now()
  }

  get dirty() {
    return this.pending !== null || this.running !== null
  }

  /** Record a committed state. IndexedDB immediately, folder after a short debounce. */
  schedule(album: Album) {
    if (this.state === 'readonly') return
    const json = serialize(album)
    const copy: LocalCopy = { albumId: album.albumId, revision: album.revision, json }
    this.idbChain = this.idbChain.then(() => idbSet('local', localKey(this.dir), copy)).catch((e) => console.error('IndexedDB copy failed', e))
    this.pending = album
    this.changedSinceBackup = true
    if (this.state !== 'error') this.set('saving')
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), DEBOUNCE_MS)
  }

  /** Write the latest pending state now. Resolves when nothing is pending or a write failed. */
  flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (this.running) return this.running.then(() => (this.pending && this.state !== 'error' ? this.flush() : undefined))
    if (!this.pending) return Promise.resolve()
    this.running = this.loop().finally(() => { this.running = null })
    return this.running
  }

  retry() {
    if (!this.pending && this.saved) this.pending = this.saved
    this.set('saving')
    return this.flush()
  }

  setDir(dir: FileSystemDirectoryHandle) {
    this.dir = dir
  }

  private async loop() {
    while (this.pending) {
      const album = this.pending
      this.pending = null
      try {
        await this.idbChain
        await this.writeVerified(album)
        this.saved = album
        this.savedAt = new Date()
        this.error = ''
        if (!this.pending) this.set('saved')
        if (this.changedSinceBackup && Date.now() - this.lastBackupAt > BACKUP_EVERY_MS) await this.backup(album)
      } catch (e) {
        if (!this.pending) this.pending = album // keep the newest unsaved state for retry
        this.error = (e as Error)?.message || String(e)
        this.set('error')
        return
      }
    }
  }

  async backup(album: Album) {
    await writeBackup(this.dir, serialize(album))
    this.lastBackupAt = Date.now()
    this.changedSinceBackup = false
  }

  private async writeVerified(album: Album) {
    if (faults().write) throw new Error('Simulated write failure')
    const json = serialize(album)
    const fh = await this.dir.getFileHandle(FILE_NAME, { create: true })
    const before = await fh.getFile()
    if (this.lastMtime !== null && before.size > 0 && before.lastModified !== this.lastMtime) {
      // Changed behind our back (another program, a sync tool): keep that version before overwriting.
      await writeBackup(this.dir, await before.text(), 'photobook-external')
    }
    await writeText(this.dir, FILE_NAME, json)
    const after = await fh.getFile()
    const back = JSON.parse(await after.text()) as Album
    if (back.albumId !== album.albumId || back.revision !== album.revision) throw new Error('Read-back did not match what was written')
    this.lastMtime = after.lastModified
  }

  private set(s: SaveState) {
    this.state = s
    this.onChange()
  }
}
