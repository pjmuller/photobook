---
name: save-path
description: Invariants that keep a family's hours of photobook work from being lost in studio: save queue, browser copy, backups, open/restore/recover, folder lock. Use before changing studio/src/io/save.ts, io/open.ts, ui/store.ts (folder session, commit, undo) or anything that writes into the user's folder.
---

# Save path invariants

Each rule exists because breaking it lost or could lose work (two review rounds reproduced every one).

1. **Browser copy first, then folder.** Every commit goes to IndexedDB, then a debounced (800 ms), serialised folder write: `createWritable` → close → read back → parse → same `albumId` + `revision`. Only then "Saved hh:mm". One write in flight; the latest pending state wins.
2. **A failed write keeps the newest state pending.** Retry writes that, never an older saved one. Editing continues; the banner says whether the browser copy holds the work or nothing does (then: Download JSON).
3. **Never treat "can't read" as "no album".** Read/permission errors throw. A file that fails to parse is copied to `photobook.corrupt-<ts>.json` and recovery is offered; it is never overwritten in place. No `photobook.json` but a browser copy or backups → offer them, never start blank silently.
4. **Browser copies match folders by handle (`isSameEntry`), not name.** Two folders called "Photos" must not share a copy.
5. **Lock the folder before reading it.** A Web Lock per folder name is taken before the album is read or created; a second tab is read-only. A superseded open is dropped. Wait for the old lock to be free before taking the next: two folders can have the same name.
6. **Only these writes in the folder:** `photobook.json`, `photobook-backups/` (session start, every 30 min when changed, keep 20; a version changed outside the app is backed up before we overwrite it), `photobook-export/`, `photobook.corrupt-*.json`. Old `album.json` is read-only input.
7. **Export uses one frozen saved revision**, refuses while saving is broken, and never deletes a PDF it didn't create (failed/cancelled re-export keeps the previous file).
8. **Gestures commit once** on release; Escape, `pointercancel` or the pressed element disappearing cancels. Lost capture and window blur do not: Chrome drops the capture just before a real mouse's `pointerup`, and cancelling there threw away drops (`capture` in `ui/drag.ts`); undo/redo are ignored mid-gesture.
9. **Switching folders** (`pickFolder`, `closeAlbum`): pick first, so cancel changes nothing; then the editor closes while the last edit is saved, so no edit or export starts; it must be in the old folder, else stay there and say so; then drop album, undo and saver before the new folder is read. What still runs for the old folder (thumbnails, decode errors) is told apart by album id and photo object, never by file name.

Tests that guard these: `studio/tests/e2e/editor.spec.ts` and `folder.spec.ts` (fault hook `window.__pbFaults = { write: true }`). Add a failing e2e before fixing a new save bug.
