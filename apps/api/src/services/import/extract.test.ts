import { afterEach, describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createDeflate, createDeflateRaw } from 'node:zlib'
import { ExtractError, READ_LIMITS, extractPlanText } from './extract'

const pdf = readFileSync(resolve(__dirname, '__fixtures__/push-day.pdf'))
const docx = readFileSync(resolve(__dirname, '__fixtures__/five-day-program-v2.docx'))
const defaults = { ...READ_LIMITS }

afterEach(() => Object.assign(READ_LIMITS, defaults))

describe('reading uploaded files', () => {
  test('reads a PDF, keeping table cells apart', async () => {
    const text = await extractPlanText({ buffer: pdf, fileName: 'push.pdf', mimeType: 'application/pdf' })
    expect(text).toContain('Day 1 — Push')
    expect(text).toContain('Bench Press 3 × 8 90 sec')
    expect(text).toContain('Lateral Raise 3 × 12–15 45 sec')
  })

  test('a broken file is a readable error, not a crash', async () => {
    const junk = Buffer.from('PK\u0003\u0004 not really a zip')
    await expect(extractPlanText({ buffer: junk, fileName: 'plan.docx' })).rejects.toThrow(ExtractError)
    await expect(extractPlanText({ buffer: Buffer.from('%PDF-1.7 junk'), fileName: 'plan.pdf' })).rejects.toThrow(ExtractError)
  })

  test('a file that takes too long to read is stopped', async () => {
    READ_LIMITS.timeoutMs = 1
    await expect(extractPlanText({ buffer: docx, fileName: 'plan.docx' })).rejects.toThrow('took too long')
  })

  test('output far beyond any real plan is refused', async () => {
    READ_LIMITS.maxOutputChars = 20
    await expect(extractPlanText({ buffer: pdf, fileName: 'push.pdf' })).rejects.toThrow('too long to import')
  })
})

function syncDeflate(size: number, raw: boolean): Promise<Buffer> {
  return new Promise((done) => {
    const z = raw ? createDeflateRaw({ level: 1 }) : createDeflate({ level: 1 })
    const chunk = Buffer.alloc(1024 * 1024, 'q Q ')
    const parts: Buffer[] = []
    z.on('data', (d: Buffer) => parts.push(d))
    z.on('end', () => done(Buffer.concat(parts)))
    let n = 0
    const pump = () => {
      while (n < size) {
        n += chunk.length
        if (!z.write(chunk)) return void z.once('drain', pump)
      }
      z.end()
    }
    pump()
  })
}

async function zipBomb(size: number): Promise<Buffer> {
  const data = await syncDeflate(size, true)
  const name = Buffer.from('word/document.xml')
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8)
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(1000, 22)
  local.writeUInt16LE(name.length, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10)
  central.writeUInt32LE(data.length, 20); central.writeUInt32LE(1000, 24); central.writeUInt16LE(name.length, 28)
  const cdOffset = local.length + name.length + data.length
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10)
  end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdOffset, 16)
  return Buffer.concat([local, name, data, central, name, end])
}

async function pdfBomb(size: number): Promise<Buffer> {
  const data = await syncDeflate(size, false)
  const objs = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data, Buffer.from('\nendstream')]),
  ]
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]
  let length = parts[0].length
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(length)
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from('\nendobj\n')])
    parts.push(b)
    length += b.length
  })
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`))
  return Buffer.concat(parts)
}

describe('hostile files', () => {
  test('a zip bomb disguised as a Word file is refused before it is opened', async () => {
    const bomb = await zipBomb(200 * 1024 * 1024)
    expect(bomb.length).toBeLessThan(2 * 1024 * 1024)
    const before = process.memoryUsage.rss()
    await expect(extractPlanText({ buffer: bomb, fileName: 'plan.docx' })).rejects.toThrow(ExtractError)
    expect(process.memoryUsage.rss() - before).toBeLessThan(100 * 1024 * 1024)
  })

  test('a PDF that unpacks to far more than any plan is stopped before it exhausts memory', async () => {
    READ_LIMITS.maxExtraRssMb = 96
    const bomb = await pdfBomb(600 * 1024 * 1024)
    await expect(extractPlanText({ buffer: bomb, fileName: 'plan.pdf' })).rejects.toThrow('too large to read')
  }, 30_000)
})
