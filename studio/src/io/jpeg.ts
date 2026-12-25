/** A bitmap as an sRGB JPEG, its long edge at most `edge`. See-through parts become white paper. */
export async function toJpeg(bmp: ImageBitmap, edge: number): Promise<Blob> {
  const k = Math.min(1, edge / Math.max(bmp.width, bmp.height))
  const w = Math.max(1, Math.round(bmp.width * k))
  const h = Math.max(1, Math.round(bmp.height * k))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb', alpha: false })!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  const small = k < 1 ? await createImageBitmap(bmp, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }) : bmp
  ctx.drawImage(small, 0, 0)
  if (small !== bmp) small.close()
  return canvas.convertToBlob({ type: 'image/jpeg', quality: edge <= 320 ? 0.8 : edge <= 2000 ? 0.88 : 0.95 })
}
