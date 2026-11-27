/** Shrink a photo before upload so the free storage lasts: max 1280 px on the long side, JPEG ~0.8 (usually 100-250 KB). */
export async function compressImage(file: File, max = 1280, quality = 0.8): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k)
  c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return await new Promise<Blob>((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/jpeg', quality),
  )
}
export function pickAudioType(): { mime: string; ext: string } {
  const opts: [string, string][] = [
    ['audio/webm;codecs=opus', 'webm'],
    ['audio/mp4', 'm4a'],
    ['audio/webm', 'webm'],
  ]
  for (const [m, e] of opts)
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) return { mime: m, ext: e }
  return { mime: '', ext: 'webm' }
}
export const MAX_VOICE_SECS = 180
/** Photo limits: input up to 10 MB (phone cameras), stored size ~30-60 KB (avatar 512 px) or ~150 KB (unit photo 1280 px). */
export const MAX_PHOTO_INPUT = 10 * 1024 * 1024
export const AVATAR_PX = 512
export const UNIT_PHOTO_PX = 1280
