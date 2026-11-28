import { manipulateAsync, SaveFormat } from 'expo-image-manipulator'
import type { PhotoSource } from '@/lib/api'

/** Long edge for walk photos (WP-4.7): big enough for the owner's screen, small enough for a weak signal. */
export const PHOTO_MAX_PX = 1600

/** Shrink and re-encode a camera photo to a JPEG at most 1600 px wide. Also drops the photo's location tags. */
export async function compressPhoto(uri: string, width: number, height: number): Promise<PhotoSource> {
  const resize = width >= height ? { width: Math.min(width, PHOTO_MAX_PX) } : { height: Math.min(height, PHOTO_MAX_PX) }
  const out = await manipulateAsync(uri, [{ resize }], { compress: 0.7, format: SaveFormat.JPEG })
  return { uri: out.uri }
}
