import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ZIP_LIMITS, ZipRejected, assertSafeZip } from './zip-guard'

const docx = readFileSync(resolve(__dirname, '__fixtures__/five-day-program-v2.docx'))

describe('zip guard', () => {
  test('a real Word file passes', () => {
    expect(() => assertSafeZip(docx)).not.toThrow()
  })

  test('not a zip, truncated, or over the limits is refused', () => {
    expect(() => assertSafeZip(Buffer.from('hello'))).toThrow(ZipRejected)
    expect(() => assertSafeZip(docx.subarray(0, docx.length - 200))).toThrow(ZipRejected)
    expect(() => assertSafeZip(docx, { ...ZIP_LIMITS, maxEntries: 3 })).toThrow('too many files')
    expect(() => assertSafeZip(docx, { ...ZIP_LIMITS, maxTotalBytes: 10_000 })).toThrow('unpacks too large')
  })
})
