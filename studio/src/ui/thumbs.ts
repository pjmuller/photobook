import { shallowReactive, watch, type WatchSource } from 'vue'
import { photoUrl, type PhotoInfo } from '../io/photos'

/** Thumbnail URLs for the photos on screen. Asks again each time a photo comes into view: old URLs get evicted. */
export function useThumbs(visible: WatchSource<{ p: PhotoInfo }[]>) {
  const urls = shallowReactive(new Map<string, string>())
  watch(visible, (vs) => {
    // last asked is loaded first, so ask in reverse
    for (const { p } of [...vs].reverse()) void photoUrl(p, 'thumb').then((u) => urls.get(p.name) !== u && urls.set(p.name, u)).catch(() => {})
  }, { immediate: true })
  return urls
}
