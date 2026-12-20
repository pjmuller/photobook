import { createAlbum, createPage, type Album } from '../../src/core/model'

export function testAlbum(): Album {
  const a = createAlbum(24)
  const ph = (file: string, fx = 0.5, fy = 0.5, zoom = 1) => ({ file, fx, fy, zoom })
  const p1 = createPage('2-2')
  ;['orient-1.jpg', 'orient-3.jpg', 'orient-6.jpg', 'orient-8.jpg'].forEach((f, i) => (p1.tracks[i >> 1].cells[i & 1].photo = ph(f)))
  const p2 = createPage('1')
  p2.tracks[0].cells[0].photo = ph('p3-patch.jpg')
  const p3 = createPage('2-3')
  p3.tracks[0].weight = 0.62
  p3.tracks[1].weight = 0.38
  p3.tracks[0].cells[0].weight = 0.7
  p3.tracks[0].cells[1].weight = 0.3
  ;['IMG_9000.JPG', 'IMG_8993.jpg', 'IMG_8986.jpg', 'IMG_8979.jpg', 'small-lowres.jpg'].forEach((f, i) => {
    const t = i < 2 ? 0 : 1
    p3.tracks[t].cells[i < 2 ? i : i - 2].photo = ph(f, 0.3, 0.4, i === 0 ? 1.8 : 1)
  })
  a.pages.splice(0, 3, p1, p2, p3)
  a.cover = { front: ph('IMG_8965.jpg'), back: ph('IMG_8958.jpg'), spineText: '2026' }
  return a
}

