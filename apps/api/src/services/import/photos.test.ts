import { describe, test, expect } from 'vitest'
import sharp from 'sharp'
import { PHOTO_LIMITS, PhotoError, photosKey, preparePhotos } from './photos'

/** A landscape photo saved sideways (EXIF orientation 6) with a camera make and a GPS position. */
async function phonePhoto(width = 3000, height = 2000) {
  return sharp({ create: { width, height, channels: 3, background: { r: 240, g: 240, b: 235 } } })
    .jpeg()
    .withMetadata({
      orientation: 6,
      exif: { IFD0: { Make: 'PhoneCo', Model: 'Phone 1' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '40/1 44/1 0/1' } },
    })
    .toBuffer()
}

describe('preparePhotos', () => {
  test('turns a photo upright, fits it in 2000 px and drops every bit of metadata', async () => {
    const original = await phonePhoto()
    const before = await sharp(original).metadata()
    expect(before.exif).toBeDefined()
    expect(before.orientation).toBe(6)

    const [photo] = await preparePhotos([original])
    const after = await sharp(photo.data).metadata()
    expect(photo.mimeType).toBe('image/jpeg')
    expect(after.format).toBe('jpeg')

    expect([after.width, after.height]).toEqual([1333, 2000])
    expect(after.exif).toBeUndefined()
    expect(after.icc).toBeUndefined()
    expect(after.xmp).toBeUndefined()
    expect(after.orientation).toBeUndefined()
    expect(photo.data.includes(Buffer.from('PhoneCo'))).toBe(false)
  })

  test('keeps small photos at their size and reads PNGs', async () => {
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#fff' } }).png().toBuffer()
    const [photo] = await preparePhotos([png])
    const meta = await sharp(photo.data).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 800, 600])
  })

  test('refuses anything that is not an image', async () => {
    const err = await preparePhotos([Buffer.from('## Day 1 — Push')]).catch((e) => e)
    expect(err).toBeInstanceOf(PhotoError)
    const pdf = await preparePhotos([Buffer.from('%PDF-1.7\n%âãÏÓ\n')]).catch((e) => e)
    expect(pdf).toBeInstanceOf(PhotoError)
  })

  test('refuses images with absurd dimensions before decoding them', async () => {
    const huge = await sharp({ create: { width: 10_000, height: 7_000, channels: 3, background: '#fff' } }).jpeg({ quality: 10 }).toBuffer()
    await expect(preparePhotos([huge])).rejects.toBeInstanceOf(PhotoError)
  })

  test('limits the number and size of photos', async () => {
    await expect(preparePhotos([])).rejects.toBeInstanceOf(PhotoError)
    const small = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).jpeg().toBuffer()
    await expect(preparePhotos(Array(PHOTO_LIMITS.maxPhotos + 1).fill(small))).rejects.toThrow(`Up to ${PHOTO_LIMITS.maxPhotos} photos`)
    await expect(preparePhotos([Buffer.alloc(PHOTO_LIMITS.maxPhotoBytes + 1)])).rejects.toThrow('too large')
  })
})

describe('photosKey', () => {
  test('is the same for the same photos and different otherwise', async () => {
    const a = await preparePhotos([await phonePhoto(1200, 900)])
    const b = await preparePhotos([await phonePhoto(1200, 900)])
    const c = await preparePhotos([await phonePhoto(1300, 900)])
    expect(photosKey(a)).toMatch(/^photos:[0-9a-f]{64}$/)
    expect(photosKey(a)).toBe(photosKey(b))
    expect(photosKey(a)).not.toBe(photosKey(c))
  })
})
