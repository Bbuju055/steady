import * as ImagePicker from 'expo-image-picker'
import type * as Manipulator from 'expo-image-manipulator'
import { requireOptionalNativeModule } from 'expo'

/** Pages of a plan, photographed or picked from the library, ready to send. */
export interface PlanPhoto {
  uri: string
  width: number
  height: number
}

export const MAX_PLAN_PHOTOS = 8

const LONG_EDGE = 2400

export class PhotoAccessError extends Error {}

/**
 * Opens the camera (one page) or the library (several pages, in the order they're tapped).
 * Returns nothing when the person cancels.
 */
export async function pickPlanPhotos(
  from: 'camera' | 'library',
  room: number,

  onPicked?: (count: number) => void,
): Promise<PlanPhoto[]> {
  // The library picker runs outside the app and shows only what the person picks, so it needs
  // no photo-library permission. Only the camera asks.
  if (from === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    if (!perm.granted) throw new PhotoAccessError('Steady needs camera access. Turn it on in Settings › Steady.')
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],

    quality: 0.9,
    exif: false,
    ...(from === 'library' ? { allowsMultipleSelection: room > 1, selectionLimit: room, orderedSelection: true } : {}),
  }
  const res = from === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
  if (res.canceled) return []
  const picked = res.assets.slice(0, room).map((a) => ({ uri: a.uri, width: a.width, height: a.height }))
  onPicked?.(picked.length)
  return Promise.all(picked.map(shrink))
}

/**
 * Scales a page down to LONG_EDGE as a JPEG, so eight pages upload quickly on a gym's signal.
 * Builds without the image module send the photo as picked; the server scales it instead.
 */
async function shrink(photo: PlanPhoto): Promise<PlanPhoto> {
  const long = Math.max(photo.width, photo.height)
  if (long <= LONG_EDGE || !requireOptionalNativeModule('ExpoImageManipulator')) return photo
  try {
    // Loaded only when the native module is present (older builds don't have it).
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as typeof Manipulator
    const size = photo.width >= photo.height ? { width: LONG_EDGE } : { height: LONG_EDGE }
    const image = await ImageManipulator.manipulate(photo.uri).resize(size).renderAsync()
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 })
    return { uri: saved.uri, width: saved.width, height: saved.height }
  } catch {
    return photo
  }
}
