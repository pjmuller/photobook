# Photobook: agent instructions

> `CLAUDE.md` is a symlink to this file. Skills live in `.agents/skills/` (`.claude/skills` is a symlink to them).

## What and for whom

PJ's family builds one Fotofabriek hardcover photobook a year (35×29 cm landscape) from a local photo folder. One computer at a time, Chrome/Edge on a Mac, no server, no sync. **The job that matters: hours of drag-and-drop work are never lost, and the exported PDFs print exactly as the editor shows.** A fixed format is a feature: don't add format options.

| Path | What | Status |
|---|---|---|
| `studio/` | Current app (Vue 3 + TS + Vite), static on Cloudflare Workers: https://photobook-studio.red-dawn-e207.workers.dev | **live, edit here** |
| `app/` | Old v2 editor, GitHub Pages (https://pjmuller.github.io/photobook/) via `.github/workflows/deploy.yml` on push to `main` | frozen, keep reachable |
| `pdf_generator/` | Old Python PDF export for `app/` (its spine maths is wrong, see print-spec) | frozen |
| `experiments/`, `grid*/`, `prompt_full_v3_vue.md`, `todo.md`, `.cursor/` | History of the old app; `.cursor/` rules describe the old app, not `studio/` | reference only |

## Taxonomy

| Term | Meaning |
|---|---|
| **Folder** | The user's photo folder, opened with the File System Access API. The app writes only `photobook.json`, `photobook-backups/`, `photobook-export/` and `photobook.corrupt-*.json` there; photos and an old `album.json` are never written. |
| **Album** (`photobook.json`, schema 3) | `{albumId, revision, cover, pages}`; stores intent only (layout weights, focal point + zoom), never pixel sizes or crop rects. |
| **Photo kind** | What a file is by content, not name: `jpeg`, `native` (PNG, WebP, GIF, AVIF: the browser decodes), `tiff`, `heic` (decoded on this computer in a worker). Camera raw, CMYK TIFF and damaged files are listed under Display as unusable. |
| **Photo date** | When it was taken, for the order everywhere (`core/dates.ts`): camera date, else the date in the name (WhatsApp: only the day, so after that day's other photos), else the last edit, else the file date. Copying or downloading resets file dates; captions say when the date is unknown. Order never touches placed photos (albums refer to names). |
| **Page / layout / track / cell** | Interior page with one of 7 presets (`1`, `2-2`, `2-3`, `3-2` rows; `1-1`, `1-2`, `2-1` columns); tracks hold cells; weights split the space left after 3.5 mm gutters. |
| **Strip / overview** | Photo picking: the strip under the pages, and "All photos" (`PhotoGallery.vue`), the overview over them. Intent: a parent sees which photos belong together (days and moments are set apart) and drags the right one onto a page; dragging hides the overview at once, a missed drop brings it back. In both, pointing at a photo enlarges it above or below its row, so the photos beside it stay in reach, and a click shows it large with arrows to the next (`enlarge.ts`, `PhotoLarge.vue`). One photo is marked as current (`ui.current`): under the pointer, else last viewed or placed. |
| **Spread** | What the bound book shows: cover, then [inside cover \| p1], [p2 \| p3] … [last \| inside cover]. |
| **Trim / bleed** | 350×290 trim; 3 mm bleed each side (356×296 sheet). Edge cells extend into the bleed before the crop is solved. |
| **Revision** | Increments on every commit (undo too); file vs browser copy are compared by it. |
| **Browser copy** | IndexedDB mirror of every committed state, written before the folder; the safety net when a folder write fails. |

## Code map (`studio/src/`)

- `core/`: framework-free, pure. `spec.ts` print constants + spine table · `layout.ts` **the one geometry** (`layoutPage`, `cropRect`; editor and PDF both use it) · `dates.ts` photo dates and order · `commands.ts` `(album, args) → album` · `migrate.ts` v2 import · `plan.ts` export plan + preflight · `pdf.ts` streaming PDF 1.4 writer.
- `io/`: `save.ts` save queue (the part that must not fail) · `open.ts` open/restore/recover · `photos.ts` scan, thumbnails · `decode.ts` **the one way to pixels** for every format (thumbnails and PDF both use it; `core/png.ts` carries the colour profile) · `export.worker.ts`.
- `ui/`: thin Vue layer; `store.ts` state + undo + folder session, `drag.ts` pointer gestures.

Invariants and why: [save-path skill](.agents/skills/save-path/SKILL.md). Print numbers and sources: [print-spec skill](.agents/skills/print-spec/SKILL.md).

## Verify

Commands run in `studio/` (pnpm only). Fixtures are synthetic: `node scripts/gen-fixtures.mjs fixtures-out/basic 24 --big 1` (needs `magick`, `exiftool`, `sips`); never commit or upload real family photos or a real `album.json`.

| Lane | Command | When |
|---|---|---|
| Inner loop | `pnpm test` (Vitest, core) | any `core/` change |
| Types | `pnpm vue-tsc --noEmit` | every change |
| Editor + save + export | `pnpm e2e editor folder export gallery formats drag` (Playwright, OPFS folder) | `io/`, `ui/`, before deploy |
| Against live | `BASE_URL=https://photobook-studio.red-dawn-e207.workers.dev pnpm e2e editor folder export gallery formats drag` | after deploy |
| Opt-in | `SOAK=1 FIXTURES=fixtures-out/soak pnpm e2e soak` (300 photos, 120 pages) · `SHOTS=1 pnpm e2e shots` (screenshots) | big changes to photos/export/UI |

Details (fault hook, PDF checks, what tests can't cover): [verify skill](.agents/skills/verify/SKILL.md).

## Ship

Commit to `main`, push (also redeploys the old app via GitHub Pages). Deploy studio: `cd studio && pnpm run deploy` (wrangler static assets; credentials via repo `mise.toml` → `~/.config/mise-env/pjmuller/photobook.env`, ProBackup BV Cloudflare account where PJ's personal sites live). Then rerun the live lane once the site serves the new build (its `assets/*.js` name equals `dist/`'s; right after a deploy the old one can still answer, and for a minute some assets come back as the HTML page: blank screens in the first live test are that, so wait and rerun).
