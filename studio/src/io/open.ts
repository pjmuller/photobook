// Opening a folder: read photobook.json (or import album.json read-only), compare with the browser copy, never overwrite a broken file.
import { AlbumError, FILE_NAME, SCHEMA, createAlbum, validateAlbum, type Album } from '../core/model'
import { isV2, migrateV2 } from '../core/migrate'
import { BACKUP_DIR, readLocalCopy, stamp, writeText } from './save'

export type OpenResult =
  | { kind: 'ok'; album: Album; mtime: number | null; notice?: string; existed: boolean }
  | { kind: 'readonly'; album: Album; reason: string }
  | { kind: 'recover'; reason: string; candidates: { label: string; album: Album }[] }

async function readFile(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
  try {
    return await (await dir.getFileHandle(name)).getFile()
  } catch (e) {
    if ((e as DOMException).name === 'NotFoundError') return null
    throw e // permission or IO error: never treat as "no album"
  }
}

async function latestBackups(dir: FileSystemDirectoryHandle): Promise<{ label: string; album: Album }[]> {
  let bdir: FileSystemDirectoryHandle
  try { bdir = await dir.getDirectoryHandle(BACKUP_DIR) } catch { return [] }
  const names: string[] = []
  for await (const [name, h] of bdir.entries()) if (h.kind === 'file' && name.endsWith('.json')) names.push(name)
  names.sort().reverse()
  const out: { label: string; album: Album }[] = []
  for (const name of names) {
    try {
      const f = await (await bdir.getFileHandle(name)).getFile()
      out.push({ label: `Backup ${name}`, album: validateAlbum(JSON.parse(await f.text())) })
      if (out.length >= 3) break
    } catch { /* skip unreadable backups */ }
  }
  return out
}

async function localCopy(dir: FileSystemDirectoryHandle): Promise<Album | null> {
  try {
    const c = await readLocalCopy(dir)
    return c ? validateAlbum(JSON.parse(c.json)) : null
  } catch { return null }
}

export async function openAlbum(dir: FileSystemDirectoryHandle): Promise<OpenResult> {
  const file = await readFile(dir, FILE_NAME)
  const local = await localCopy(dir)

  if (file) {
    const text = await file.text()
    let album: Album
    try {
      const data = JSON.parse(text)
      if (typeof data?.schema === 'number' && data.schema > SCHEMA)
        return { kind: 'readonly', album: data as Album, reason: `This ${FILE_NAME} was made by a newer version of the app (schema ${data.schema}). Opened read-only.` }
      album = validateAlbum(data)
    } catch (e) {
      // Keep the broken file aside; never overwrite it in place.
      await writeText(dir, `photobook.corrupt-${stamp()}.json`, text)
      const candidates = [...(local ? [{ label: `Copy in this browser (revision ${local.revision})`, album: local }] : []), ...(await latestBackups(dir))]
      return { kind: 'recover', reason: `${FILE_NAME} could not be read (${e instanceof AlbumError || e instanceof SyntaxError ? e.message : String(e)}). A copy was kept as photobook.corrupt-….json.`, candidates }
    }
    if (local && local.albumId === album.albumId && local.revision > album.revision)
      return { kind: 'ok', album: local, mtime: file.lastModified, existed: true, notice: `Restored changes that had not reached the folder yet (revision ${local.revision}, folder had ${album.revision}).` }
    return { kind: 'ok', album, mtime: file.lastModified, existed: true }
  }

  // No photobook.json. A browser copy or backups mean it was lost (or never reached the folder): offer them instead of starting over.
  const backups = await latestBackups(dir)
  const imported = await importOld(dir)
  if (backups.length || local) {
    const candidates = [
      ...(local ? [{ label: `Copy in this browser (revision ${local.revision})`, album: local }] : []),
      ...backups,
      ...(imported ? [{ label: 'Import album.json from the old app', album: imported }] : []),
    ]
    return { kind: 'recover', reason: `${FILE_NAME} is not in this folder, but an earlier version of this album exists.`, candidates }
  }
  if (imported)
    return {
      kind: 'ok', album: imported, mtime: null, existed: false,
      notice: 'Imported album.json from the old app (left untouched). Pages are now exactly the print size, so crops can shift slightly: check tight crops.',
    }
  return { kind: 'ok', album: createAlbum(), mtime: null, existed: false }
}

async function importOld(dir: FileSystemDirectoryHandle): Promise<Album | null> {
  const old = await readFile(dir, 'album.json')
  if (!old) return null
  try {
    const data = JSON.parse(await old.text())
    return isV2(data) ? migrateV2(data) : null
  } catch { return null } // album.json stays untouched either way
}
