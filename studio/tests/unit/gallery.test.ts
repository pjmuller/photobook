import { describe, expect, it } from 'vitest'
import { DAY_GAP, GAP, LABEL, MOMENT_GAP, ROW_H, galleryLayout } from '../../src/core/gallery'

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
