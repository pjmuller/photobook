#!/usr/bin/env node
// Synthetic photo folder for tests and demos (no real photos ever).
// usage: node scripts/gen-fixtures.mjs <outDir> [count=24] [--big N]   (needs ImageMagick `magick` and `exiftool`)
import { execFile } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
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
writeFileSync(join(out, 'phone-photo.heic'), 'not a real heic')
writeFileSync(join(out, 'broken.jpg'), Buffer.from('this is not a jpeg'))

let next = 0
await Promise.all(Array.from({ length: 8 }, async () => { while (next < jobs.length) await jobs[next++]() }))
console.log(`wrote ${jobs.length} images to ${out}`)
