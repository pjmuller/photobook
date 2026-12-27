#!/usr/bin/env node
// Synthetic photo folder for tests and demos (no real photos ever).
// usage: node scripts/gen-fixtures.mjs <outDir> [count=24] [--big N]   (needs ImageMagick `magick`, `exiftool` and macOS `sips`)
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const args = process.argv.slice(2)
const out = args[0] ?? 'fixtures-out/basic'
const count = Number(args[1] ?? 24)
const big = args.includes('--big') ? Number(args[args.indexOf('--big') + 1]) : 1
mkdirSync(out, { recursive: true })

const FONT = process.env.FIXTURE_FONT ?? '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
const hues = ['#d9480f', '#2b8a3e', '#1864ab', '#862e9c', '#e67700', '#0b7285', '#c2255c', '#5c940d']

/** Upright labelled image: coloured gradient, big number, and corner tags TL/TR/BL/BR. */
async function labelled(file, w, h, label, hue) {
  const pt = Math.round(Math.min(w, h) / 5)
  const cpt = Math.round(Math.min(w, h) / 14)
  await run('magick', [
    '-size', `${w}x${h}`, `gradient:${hue}-#f1f3f5`, '-font', FONT,
    '-fill', '#ffffff', '-stroke', '#000000', '-strokewidth', String(Math.max(2, pt / 40)),
    '-gravity', 'center', '-pointsize', String(pt), '-annotate', '+0+0', label,
    '-stroke', 'none', '-fill', '#000000', '-pointsize', String(cpt),
    '-gravity', 'northwest', '-annotate', '+20+10', 'TL', '-gravity', 'northeast', '-annotate', '+20+10', 'TR',
    '-gravity', 'southwest', '-annotate', '+20+10', 'BL', '-gravity', 'southeast', '-annotate', '+20+10', 'BR',
    '-fill', 'none', '-stroke', '#000000', '-strokewidth', String(Math.max(2, w / 400)), '-draw', `rectangle 1,1 ${w - 2},${h - 2}`,
    '-quality', '90', file,
  ])
}

const date = (i) => {
  const d = new Date(Date.UTC(2025, 6, 1, 9, 0, 0) + i * 37 * 60 * 1000)
  return d.toISOString().replace('T', ' ').slice(0, 19).replace(/-/g, ':')
}

async function exif(file, tags) {
  await run('exiftool', ['-overwrite_original', '-q', ...Object.entries(tags).map(([k, v]) => `-${k}=${v}`), file])
}

const jobs = []
for (let i = 0; i < count; i++) {
  jobs.push(async () => {
    const portrait = i % 5 === 3
    const isBig = i < big
    const [w, h] = isBig ? [8000, 6000] : portrait ? [3000, 4000] : [4000, 3000]
    // Names deliberately out of date order so sorting by EXIF date is visible.
    const name = `IMG_${String(9000 - i * 7).padStart(4, '0')}${i % 4 === 0 ? '.JPG' : '.jpg'}`
    const f = join(out, name)
    await labelled(f, w, h, `#${i + 1}`, hues[i % hues.length])
    await exif(f, { DateTimeOriginal: date(i) })
  })
}

// EXIF orientation fixtures: stored pixels rotated, tag says how to show them upright.
for (const [o, rot] of [[1, 0], [3, 180], [6, -90], [8, 90]]) {
  jobs.push(async () => {
    const f = join(out, `orient-${o}.jpg`)
    await labelled(f, 3600, 2400, `UP ${o}`, '#495057')
    if (rot) await run('magick', [f, '-rotate', String(rot), '-quality', '92', f])
    await exif(f, { Orientation: o, 'Orientation#': o, DateTimeOriginal: date(count + o) })
  })
}

// Display P3 patch image: left half pure P3 red/green, right half sRGB-equivalent mid grey.
jobs.push(async () => {
  const f = join(out, 'p3-patch.jpg')
  await run('magick', [
    '-size', '3000x2000', 'xc:#808080', '-fill', '#ff0000', '-draw', 'rectangle 0,0 1499,999', '-fill', '#00ff00', '-draw', 'rectangle 0,1000 1499,1999',
    '-set', 'colorspace', 'sRGB', '-profile', '/System/Library/ColorSync/Profiles/sRGB Profile.icc',
    '-profile', '/System/Library/ColorSync/Profiles/Display P3.icc', '-quality', '95', f,
  ])
  await exif(f, { DateTimeOriginal: date(count + 20) })
})

// Low-resolution photo (triggers the < 200 ppi badge) and files the app must report, not silently skip.
jobs.push(async () => {
  const f = join(out, 'small-lowres.jpg')
  await labelled(f, 800, 600, 'LOW', '#868e96')
  await exif(f, { DateTimeOriginal: date(count + 30) })
})

// Other formats, each a Display P3 red block top left and dark at the top: what a wrong colour profile, bit depth or rotation breaks.
const P3 = ['-profile', '/System/Library/ColorSync/Profiles/sRGB Profile.icc', '-profile', '/System/Library/ColorSync/Profiles/Display P3.icc']
const formats = [
  ['fmt-8bit.tiff', ['-depth', '8', '-alpha', 'off', '-compress', 'None']],
  ['fmt-16bit-lzw.tiff', ['-depth', '16', '-compress', 'LZW', '-define', 'tiff:predictor=2']],
  ['fmt-16bit-bigendian.tiff', ['-depth', '16', '-alpha', 'off', '-endian', 'MSB', '-compress', 'LZW', '-define', 'tiff:predictor=2', '-define', 'tiff:rows-per-strip=7']], // many strips: see eager in decode.ts
  ['fmt-jpeg.tif', ['-depth', '8', '-alpha', 'off', '-colorspace', 'YCbCr', '-compress', 'JPEG', '-quality', '92'], { plain: true }],
  ['fmt-grey.tif', ['-colorspace', 'gray', '-depth', '8', '-alpha', 'off', '-compress', 'Zip'], { plain: true }],
  ['fmt-turned.tiff', ['-rotate', '-90', '-depth', '8', '-alpha', 'off', '-compress', 'Zip'], { orientation: 6 }],
  ['fmt-photo.png', ['-depth', '8']],
  ['fmt-photo.webp', ['-quality', '92']],
  ['fmt-phone.heic', null],
  ['fmt-heic-inside.tiff', null], // wrong name, seen in real folders
]
formats.forEach(([name, how, o = {}], i) => jobs.push(async () => {
  const f = join(out, name)
  const src = [
    '-size', '2400x1800', 'gradient:#212529-#f1f3f5', '-fill', '#ff0000', '-draw', 'rectangle 0,0 799,599', '-stroke', 'none',
    '(', '-size', '600x800', 'gradient:black-white', '-rotate', '-90', ')', '-geometry', '+0+1200', '-composite', // left to right: neighbours differ
    '-font', FONT, '-fill', '#ffffff', '-stroke', '#000000', '-strokewidth', '6',
    '-gravity', 'center', '-pointsize', '150', '-annotate', '+0+0', name.replace('fmt-', ''), '-stroke', 'none', '-set', 'colorspace', 'sRGB', ...(o.plain ? [] : P3),
  ]
  if (how) await run('magick', [...src, ...how, f])
  else {
    // from a turned JPEG, so the HEIC carries its own rotation like a phone's
    await run('magick', [...src, '-rotate', '-90', '-depth', '8', '-quality', '95', `${f}.jpg`])
    await exif(`${f}.jpg`, { 'Orientation#': 6 })
    await run('sips', ['-s', 'format', 'heic', `${f}.jpg`, '--out', `${f}.heic`])
    rmSync(`${f}.jpg`)
    renameSync(`${f}.heic`, f)
  }
  if (name === 'fmt-heic-inside.tiff') return
  await exif(f, { DateTimeOriginal: date(count + 40 + i), ...(o.orientation ? { 'Orientation#': o.orientation } : {}) })
}))
writeFileSync(join(out, 'damaged.heic'), 'not a real heic')
writeFileSync(join(out, 'camera.nef'), 'camera raw')
writeFileSync(join(out, 'broken.jpg'), Buffer.from('this is not a jpeg'))

let next = 0
await Promise.all(Array.from({ length: 8 }, async () => { while (next < jobs.length) await jobs[next++]() }))
// Readable header, damaged photo.
const heic = readFileSync(join(out, 'fmt-phone.heic'))
writeFileSync(join(out, 'cut-short.heic'), heic.subarray(0, heic.length * 0.6))
const tiff = readFileSync(join(out, 'fmt-turned.tiff'))
writeFileSync(join(out, 'cut-hole.tiff'), tiff.fill(255, tiff.length >> 2, tiff.length >> 1))
console.log(`wrote ${jobs.length} images to ${out}`)
