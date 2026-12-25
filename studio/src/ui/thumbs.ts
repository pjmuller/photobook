import { ref, shallowReactive, watch, type WatchSource } from 'vue'
import { cachedUrl, photoUrl, type PhotoInfo } from '../io/photos'

/** Thumbnail URLs for the photos on screen. Asks again each time a photo comes into view: old URLs get evicted. */
export function useThumbs(visible: WatchSource<{ p: PhotoInfo }[]>) {
  const urls = shallowReactive(new Map<string, string>())
  watch(visible, (vs) => {
    // last asked is loaded first, so ask in reverse
    for (const { p } of [...vs].reverse()) void photoUrl(p, 'thumb').then((u) => urls.get(p.name) !== u && urls.set(p.name, u)).catch(() => {})
  }, { immediate: true })
  return urls
}

/** URL for one photo shown large: the thumbnail at once, sharp as soon as it is ready. `wait` skips photos only passed over. */
export function useLarge(photo: () => PhotoInfo | undefined, wait = 0) {
  const url = ref<string>()
  watch(photo, async (p) => {
    url.value = p && (cachedUrl(p, 'preview') ?? cachedUrl(p, 'thumb'))
    if (!p || cachedUrl(p, 'preview')) return
    if (wait) await new Promise((r) => setTimeout(r, wait))
    if (photo() !== p) return
    const sharp = await photoUrl(p, 'preview').catch(() => undefined)
    if (photo() === p && sharp) url.value = sharp
  }, { immediate: true })
  return url
}
