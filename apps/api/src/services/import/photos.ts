import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { PHOTOS_PREFIX } from './prompt'

/**
 * Photos of a plan (a printout, a whiteboard, a notebook page). Each one is decoded, turned
 * upright, scaled to fit 2000 px and re-encoded as JPEG. Re-encoding drops every bit of
 * metadata, location included, and anything that isn't a real image fails here.
 */

export const PHOTO_LIMITS = {
  maxPhotos: 8,
  maxPhotoBytes: 15 * 1024 * 1024,
  maxTotalBytes: 40 * 1024 * 1024,

  maxInputPixels: 60_000_000,
  longEdge: 2000,
}

export class PhotoError extends Error {}

export interface PlanPhoto {
  mimeType: 'image/jpeg'
  data: Buffer
}

export async function preparePhotos(files: Buffer[]): Promise<PlanPhoto[]> {
  if (!files.length) throw new PhotoError('Add at least one photo of your plan.')
  if (files.length > PHOTO_LIMITS.maxPhotos) throw new PhotoError(`Up to ${PHOTO_LIMITS.maxPhotos} photos at a time.`)
  const total = files.reduce((n, f) => n + f.length, 0)
  if (files.some((f) => f.length > PHOTO_LIMITS.maxPhotoBytes) || total > PHOTO_LIMITS.maxTotalBytes) {
    throw new PhotoError('Those photos are too large. Try fewer, or retake them.')
  }
  const out: PlanPhoto[] = []
  for (const file of files) {
    try {
      const data = await sharp(file, { limitInputPixels: PHOTO_LIMITS.maxInputPixels, failOn: 'error' })
        .rotate()
        .resize({ width: PHOTO_LIMITS.longEdge, height: PHOTO_LIMITS.longEdge, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer()
      out.push({ mimeType: 'image/jpeg', data })
    } catch {
      throw new PhotoError("One of those isn't a photo Steady can read. Try a JPEG or PNG.")
    }
  }
  return out
}

/** Stands in for the plan's text until the photos are read; equal photos give equal keys. */
export function photosKey(photos: PlanPhoto[]): string {
  const hash = createHash('sha256')
  for (const p of photos) hash.update(p.data)
  return `${PHOTOS_PREFIX}${hash.digest('hex')}`
}

