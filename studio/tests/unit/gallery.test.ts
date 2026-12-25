import { describe, expect, it } from 'vitest'
import { DAY_GAP, GAP, LABEL, MIN_ROW as ROW_H, MOMENT_GAP, enlarged, fitGallery, galleryLayout } from '../../src/core/gallery'

const at = (day: number, h: number, min = 0) => +new Date(2025, 6, day, h, min)
const P = (name: string, date: number, w = 4, h = 3) => ({ name, date, w, h })
const W = (ROW_H * 4) / 3

describe('galleryLayout', () => {
  it('keeps moments apart by a gap and days by a wider one with a label', () => {
    const { items } = galleryLayout([P('a', at(1, 9)), P('b', at(1, 9, 5)), P('c', at(1, 14)), P('d', at(2, 9)), P('e', at(2, 9, 1))], 2000)
    const gaps = items.slice(1).map((i, n) => i.x - (items[n].x + items[n].w))
    expect(gaps).toEqual([GAP, MOMENT_GAP, DAY_GAP, GAP])
    expect(items.map((i) => i.day)).toEqual([true, false, false, true, false])
  })
  it('wraps, and reserves label height only in rows where a day starts', () => {
    const { items, height } = galleryLayout(Array.from({ length: 5 }, (_, n) => P(`p${n}`, at(1, 9, n))), W * 2 + GAP)
    expect(items.map((i) => i.y)).toEqual([LABEL, LABEL, LABEL + ROW_H + GAP, LABEL + ROW_H + GAP, LABEL + 2 * (ROW_H + GAP)])
    expect(height).toBe(LABEL + 3 * ROW_H + 2 * GAP)
  })
  it('shows a pause that falls between two rows', () => {
    const y = (min: number) => galleryLayout([P('a', at(1, 9)), P('b', at(1, 9, min))], W).items[1].y
    expect(y(240) - y(1)).toBe(MOMENT_GAP - GAP)
  })
  it('does not leave the first photo of a day alone at the end of a row', () => {
    const { items } = galleryLayout([P('a', at(1, 9)), P('b', at(2, 9)), P('c', at(2, 9, 1))], W * 2 + DAY_GAP + 5)
    expect(items[1]).toMatchObject({ x: 0, day: true })
    expect(items[1].y).toBeGreaterThan(items[0].y)
  })
  it('never exceeds the width and handles no photos', () => {
    const { items } = galleryLayout([P('pano', at(1, 9), 12, 1), P('x', at(1, 9, 1))], 500)
    expect(items.every((i) => i.x + i.w <= 500)).toBe(true)
    expect(galleryLayout([], 500)).toEqual({ items: [], height: 0 })
  })
})

describe('fitGallery', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => P(`p${i}`, at(1, 9, i)))
  it('makes few photos taller, and scrolls at the smallest height when they cannot all fit', () => {
    const few = fitGallery(many(12), 1200, 700)
    expect(few.items[0].h).toBeGreaterThan(ROW_H)
    expect(few.height).toBeLessThanOrEqual(700)
    expect(fitGallery(many(300), 1200, 700).items[0].h).toBe(ROW_H)
  })
})

describe('enlarged', () => {
  const view = { w: 1280, h: 560 }
  it.each([['middle', 600, 220], ['top left', 16, 12], ['bottom right', 1124, 440], ['half scrolled off the top', 600, -50]])('%s: big, inside the window, off its own row', (_, x, y) => {
    const tile = { x, y, w: 140, h: 105 }
    const b = enlarged(tile, view)
    expect(b.w / b.h).toBeCloseTo(140 / 105)
    expect(b.h).toBeGreaterThan(200)
    expect(b.x).toBeGreaterThanOrEqual(8)
    expect(b.x + b.w).toBeLessThanOrEqual(view.w - 8)
    expect(b.y).toBeGreaterThanOrEqual(8)
    expect(b.y + b.h).toBeLessThanOrEqual(view.h - 8)
    expect(b.y >= tile.y + tile.h || b.y + b.h <= tile.y).toBe(true)
  })
  it('three times as big when there is room', () => {
    expect(enlarged({ x: 600, y: 50, w: 140, h: 105 }, { w: 2000, h: 1200 })).toMatchObject({ w: 420, h: 315 })
  })
})
