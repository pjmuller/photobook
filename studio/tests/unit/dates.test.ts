import { describe, expect, it } from 'vitest'
import { byDate, dateFromName, dateText, photoDate } from '../../src/core/dates'

const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => +new Date(y, mo - 1, d, h, mi, s)
const NOW = at(2026, 12, 27, 12)
const COPIED = at(2026, 12, 26, 21, 49)
const time = (date: number) => ({ date, dated: 'time' })
const day = (y: number, mo: number, d: number) => ({ date: at(y, mo, d, 23, 59, 59), dated: 'day' })

describe('dateFromName', () => {
  it.each([
    ['IMG_20220104_120957.jpg', time(at(2022, 1, 4, 12, 9, 57))],
    ['20220715_142417.jpg', time(at(2022, 7, 15, 14, 24, 17))],
    ['PXL_20220104_120957123.jpg', time(at(2022, 1, 4, 12, 9, 57))],
    ['WhatsApp Image 2022-01-04 at 12.09.57.jpeg', time(at(2022, 1, 4, 12, 9, 57))],
    ['Screenshot_2022-01-04-12-09-57.png', time(at(2022, 1, 4, 12, 9, 57))],
    ['1662475526858.jpg', time(1662475526858)],
    ['FB_IMG_1662475526858.jpg', time(1662475526858)],
    ['IMG-20220305-WA0001.jpg', day(2022, 3, 5)],
    ['IMG_20220618_4075.JPG', day(2022, 6, 18)], // a counter, not a time
    ['WhatsApp Image 2022-01-04 at 10.09.57 PM.jpeg', day(2022, 1, 4)],
    ['6ff9cb03-f99b-4d10-a3a3-5a062229cb45.jpg', null],
    ['photographer-042.jpg', null],
    ['IMG_20221345.jpg', null],
    ['IMG_20220231.jpg', null],
    ['IMG_20350101.jpg', null], // not yet
    ['received_1662475526858123.jpeg', null],
    ['P1040320.JPG', null],
  ])('%s', (name, want) => expect(dateFromName(name, NOW)).toEqual(want))
})

describe('photoDate', () => {
  it('prefers the camera date over name and file date, as wall-clock time', () => {
    expect(photoDate('IMG_20220101_000000.jpg', { taken: '2022:08:27 21:02:11' }, COPIED, NOW)).toEqual(time(at(2022, 8, 27, 21, 2, 11)))
    expect(photoDate('a.tiff', { dateCreated: '2022-08-27T15:11:59.78+00:00' }, COPIED, NOW)).toEqual(time(at(2022, 8, 27, 15, 11, 59)))
  })
  it('ignores empty and impossible camera dates', () => {
    for (const taken of ['0000:00:00 00:00:00', '    :  :     :  :  ', '2022:02:31 10:00:00', undefined])
      expect(photoDate('IMG-20220305-WA0001.jpg', { taken }, COPIED, NOW)).toEqual(day(2022, 3, 5))
  })
  it('uses the earliest edit date only when nothing says when it was taken, and never one after the file date', () => {
    const edited = ['2022-06-28T16:21:23+02:00', undefined, '2022:07:01 10:00:00']
    expect(photoDate('shoot-042.jpg', { edited }, COPIED, NOW)).toEqual({ date: at(2022, 6, 28, 23, 59, 59), dated: 'edited' })
    expect(photoDate('shoot-042.jpg', { edited }, at(2022, 5, 1), NOW)).toEqual({ date: at(2022, 5, 1), dated: 'file' })
    expect(photoDate('shoot-042.jpg', {}, COPIED, NOW)).toEqual({ date: COPIED, dated: 'file' })
  })
})

it('photos known by day come after the timed ones of that day, in the order of their numbers', () => {
  const p = (name: string, tags = {}) => ({ name, ...photoDate(name, tags, COPIED, NOW) })
  const list = [p('IMG-20220305-WA0010.jpg'), p('IMG-20220305-WA0009.jpg'), p('b.jpg', { taken: '2022:03:06 08:00:00' }), p('a.jpg', { taken: '2022:03:05 22:00:00' })]
  expect(list.sort(byDate).map((x) => x.name)).toEqual(['a.jpg', 'IMG-20220305-WA0009.jpg', 'IMG-20220305-WA0010.jpg', 'b.jpg'])
})

it('captions admit an unknown date', () => {
  expect(dateText({ date: COPIED, dated: 'file' })).toMatch(/^Date unknown, file from .*2026/)
  expect(dateText({ date: COPIED, dated: 'edited' })).toMatch(/^Date unknown, edited .*2026/)
  expect(dateText({ date: COPIED, dated: 'time' }, true)).toMatch(/49/)
  expect(dateText({ date: COPIED, dated: 'day' }, true)).not.toMatch(/49/)
})
