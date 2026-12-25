---
name: print-spec
description: Fotofabriek print facts behind studio's export (hardcover 35x29 landscape): sheet and bleed sizes, cover layout, spine table, PDF preset. Use before touching studio/src/core/spec.ts, layout.ts, plan.ts, pdf.ts or the export worker, or when a print looks wrong.
---

# Print spec: Fotofabriek hardcover 35×29 landscape

Source of truth: fotofabriek.nl PDF-uploader ("Fotoboek Hardcover 35x29 Liggend" → Specificaties), FAQ [Rugdiktes](https://www.fotofabriek.nl/faq/rugdiktes/), [InDesign manual](https://www.fotofabriek.nl/pdf-templates/fotofabriek-templates-handleiding-indesign.pdf), [export settings](https://www.fotofabriek.nl/pdf-templates/export_fotofabriek.joboptions). Constants live in `studio/src/core/spec.ts`; keep both in step.

| Item | Value |
|---|---|
| Interior PDF | single pages, 356×296 mm (trim 350×290 + 3 mm bleed all round), no crop marks; page 1 is a right-hand page |
| Page count | 24–200, even |
| Cover PDF | one page, 335 mm high; 19 wrap \| 347 back \| 10 hinge \| spine \| 10 hinge \| 347 front \| 19 wrap = 752 + spine (uploader shows 758 mm at 24 pages) |
| Cover safety | no text in the hinges; text ≥ 20 mm inside the bleed line |
| Spine (mm) by **interior page count** | 24–34 6 · 36–46 7 · 48–60 8 · 62–70 9 · 72–82 10 · 84–98 11 · 100–114 12 · 116–126 13 · 128–138 14 · 140–154 15 · 156–170 16 · 172–186 17 · 188–196 18 · 198–200 19 (standard paper; lay-flat differs) |
| Preset | PDF 1.4, sRGB, no embedded profiles, JPEG; images > 450 ppi downsampled to 300; aim ≥ 200 ppi; max file 2 GB |

The spine table is keyed by pages (it starts at the 24-page minimum). The old `pdf_generator/generate_cover.py` halves the count first (`(pages − 2) // 2`), so its covers above 34 pages are too narrow (120 pages: 8 mm instead of 13).

## How studio meets it

- Geometry in mm on the trim box, Y flipped only in `pdf.ts`. MediaBox = sheet; TrimBox inset 3 mm (interior) or 19 mm (cover).
- Back image spans (W − spine)/2, front spans (W + spine)/2 (front wraps the spine). Spine text: white, bottom-to-top, rasterised into the front image, size from spine − 2 mm.
- Per cell: native crop pixels up to 450 ppi, else resampled to 300; sRGB OffscreenCanvas (converts Display P3, applies EXIF rotation); JPEG q 0.95 via `convertToBlob`. That encoder gives **4:2:0** chroma, not the preset's 4:4:4: invisible on photos at this quality; switch to a WASM encoder only if a print shows colour fringing on fine text.
- TIFF and HEIC: decoded pixels are wrapped in a PNG with the file's own ICC profile (or HEIC colour codes), so the browser converts to sRGB as it does for JPEG. HEIC rotation comes from the file structure; its EXIF orientation only repeats it.
- Not yet proven: a real upload preview and a printed proof. The uploader's check needs an account; do it once before the first real order.
