---
name: verify
description: How to prove a studio change works: synthetic fixtures, Playwright with an OPFS folder, the PDF checks (qpdf, pdfinfo, pdfimages, raster vs editor), soak, live run, and what only a human on the real Mac can check. Use when testing studio or adding a test.
---

# Verifying studio

**Fixtures.** `node scripts/gen-fixtures.mjs <dir> <count> --big <n>` writes labelled gradient JPEGs (EXIF dates out of name order, orientations 1/3/6/8, a Display P3 patch, a low-res file, TIFF/HEIC/PNG/WebP variants `fmt-*` with a P3 red block, and three files that must be refused). Synthetic only: real photos never go into commits, deploys, third-party tools or prompts.

**E2E harness** (`tests/e2e/helpers.ts`): `injectPicker` replaces `showDirectoryPicker` with an OPFS folder; `seed` copies fixtures in through a routed `https://fixtures.test`; `album()`/`readText()` read the folder back. Drags use real mouse moves (`dragTo`). `drag.spec.ts` repeats strip → cell → strip with shaky, quick and held gestures, also with the release order of a real mouse, which Playwright's own mouse never produces (`ROUNDS=24` for more). Faults: `window.__pbFaults = { write: true }`.

**Export proof** (`export.spec.ts`), independent of the editor's own geometry:
- `qpdf --check`; `pdfinfo -box` sizes in pt (356×296 mm = 1009.13×839.06; TrimBox 8.50 inset); cover 752 + spine mm wide.
- `pdfimages -list`: rgb, jpeg, ppi ≤ 450.
- Raster (`pdftoppm`) minus bleed vs a guide-free editor capture, both blurred 1.5 px: RMSE < 0.05 (calibrated: match 0.034, 4 mm shift 0.073, flip 0.36). Landmarks: white gutter at 175 mm; orientation fixtures dark-top; P3 red lands ≥ 245,≤15,≤15.

**Formats** (`formats.spec.ts`): every `fmt-*` file is red (255,0,0) top left, dark on top, at full resolution in strip and PDF, and byte-identical afterwards. A lost colour profile reads 234,51,35. Big files, measured once: 24 MP TIFF 1.3 s (16-bit LZW 4 s), 48 MP HEIC 2.3 s to a first thumbnail; cached after that.

**Soak** (opt-in): 300 photos (6 × 48 MP), 120 pages, 25 edits, reload, export. Last run: export 13 s, peak 1.8 GB RSS for all Playwright Chromium processes, interior 75 MB (gradients compress well; real photos give far larger PDFs and longer exports).

**Can't be automated** (needs a human on the Mac): the native folder picker and permission prompt, re-granting after a browser restart, and a Fotofabriek upload preview (account required).
