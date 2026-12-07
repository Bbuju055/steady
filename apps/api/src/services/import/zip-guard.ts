import { inflateRawSync } from 'node:zlib'

/**
 * Checks a .docx (a zip) before it is opened, by actually inflating every entry with a hard
 * output cap. Sizes written in a zip's headers can lie, so they are never trusted: an entry
 * that inflates past its cap, or a total past the budget, rejects the file. A file that
 * passes is known to unpack to a bounded size, so reading it can't exhaust memory.
 */

export const ZIP_LIMITS = {
  maxEntries: 2_000,
  maxEntryBytes: 25 * 1024 * 1024,
  maxTotalBytes: 60 * 1024 * 1024,
}

export class ZipRejected extends Error {}

const EOCD_SIG = 0x06054b50
const CDH_SIG = 0x02014b50
const LFH_SIG = 0x04034b50

function findEndOfCentralDirectory(buf: Buffer): number {
  const stop = Math.max(0, buf.length - 22 - 0xffff)
  for (let i = buf.length - 22; i >= stop; i--) if (buf.readUInt32LE(i) === EOCD_SIG) return i
  throw new ZipRejected('not a zip file')
}

export function assertSafeZip(buf: Buffer, limits = ZIP_LIMITS): void {
  if (buf.length < 22) throw new ZipRejected('not a zip file')
  const eocd = findEndOfCentralDirectory(buf)
  const entries = buf.readUInt16LE(eocd + 10)
  const cdSize = buf.readUInt32LE(eocd + 12)
  const cdOffset = buf.readUInt32LE(eocd + 16)
  if (entries === 0xffff || cdOffset === 0xffffffff) throw new ZipRejected('zip64 is not supported')
  if (entries > limits.maxEntries) throw new ZipRejected('too many files inside')
  if (cdOffset + cdSize > buf.length) throw new ZipRejected('truncated zip')

  let total = 0
  let p = cdOffset
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDH_SIG) throw new ZipRejected('bad central directory')
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const compressed = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOffset = buf.readUInt32LE(p + 42)
    p += 46 + nameLen + extraLen + commentLen

    if (flags & 0x1) throw new ZipRejected('encrypted file')
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LFH_SIG) throw new ZipRejected('bad local header')
    const dataStart = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28)
    if (dataStart + compressed > buf.length) throw new ZipRejected('truncated entry')
    const data = buf.subarray(dataStart, dataStart + compressed)

    const budget = Math.min(limits.maxEntryBytes, limits.maxTotalBytes - total)
    let size: number
    if (method === 0) size = data.length
    else if (method === 8) {
      try {
        size = inflateRawSync(data, { maxOutputLength: budget + 1 }).length
      } catch (error) {
        const code = (error as { code?: string }).code
        if (code === 'ERR_BUFFER_TOO_LARGE') throw new ZipRejected('unpacks too large')
        throw new ZipRejected('corrupt entry')
      }
    } else throw new ZipRejected('unsupported compression')
    if (size > budget) throw new ZipRejected('unpacks too large')
    total += size
  }
}
