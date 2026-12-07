import { Worker } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'
import { ZipRejected, assertSafeZip } from './zip-guard'

/**
 * Turns an uploaded file into "plan text": one block per line, headings prefixed with
 * `## `, table rows as `| a | b | c |`, and full-width table rows (section labels) as
 * `| ### Label |`. Both parsers read this format.
 */

export const SUPPORTED_MIME_TYPES = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
] as const

export class ExtractError extends Error {}

/** Limits for reading one uploaded document, so a crafted file can't stall or exhaust the server. */
export const READ_LIMITS = {
  timeoutMs: 20_000,
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  /** Memory the whole server may grow by while a file is read (typed arrays live outside the heap cap). */
  maxExtraRssMb: 512,
  /** Text a real plan never comes close to; more means the file is not a plan. */
  maxOutputChars: 2_000_000,
}

export async function extractPlanText(input: {
  buffer: Buffer
  fileName?: string | null
  mimeType?: string | null
}): Promise<string> {
  const kind = detectKind(input.fileName, input.mimeType)
  if (kind === 'text') return normalizeText(input.buffer.toString('utf8'))
  if (kind === 'docx') {
    try {
      assertSafeZip(input.buffer)
    } catch (error) {
      if (error instanceof ZipRejected) throw new ExtractError('Could not read that Word file. Try saving it again, or export it as PDF.')
      throw error
    }
  }
  const raw = await readInSandbox(kind, input.buffer)
  return kind === 'docx' ? htmlToPlanText(raw) : normalizeText(raw)
}

// Runs in a worker thread with its own memory cap. DOCX goes through mammoth (to HTML, so
// tables survive); PDF through unpdf's serverless pdf.js build, with scripting and font
// evaluation off.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads')
;(async () => {
  try {
    const { kind, bytes, mammothPath, unpdfUrl } = workerData
    let out
    if (kind === 'docx') {
      const mammoth = require(mammothPath)
      out = (await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })).value
    } else {
      const { extractText, getDocumentProxy } = await import(unpdfUrl)
      const pdf = await getDocumentProxy(new Uint8Array(bytes), { isEvalSupported: false, enableXfa: false })
      out = (await extractText(pdf, { mergePages: true })).text
    }
    parentPort.postMessage({ ok: true, out })
  } catch (error) {
    parentPort.postMessage({ ok: false, message: error && error.message ? String(error.message) : String(error) })
  }
})()
`

function readInSandbox(kind: 'docx' | 'pdf', buffer: Buffer): Promise<string> {
  const bytes = new Uint8Array(buffer.byteLength)
  bytes.set(buffer)
  const worker = new Worker(WORKER_SOURCE, {
    eval: true,
    workerData: {
      kind,
      bytes,
      mammothPath: require.resolve('mammoth'),
      unpdfUrl: pathToFileURL(require.resolve('unpdf')).href,
    },
    transferList: [bytes.buffer],
    resourceLimits: {
      maxOldGenerationSizeMb: READ_LIMITS.maxOldGenerationSizeMb,
      maxYoungGenerationSizeMb: READ_LIMITS.maxYoungGenerationSizeMb,
    },
  })
  const unreadable = kind === 'docx' ? 'Could not read that Word file. Try saving it again, or export it as PDF.' : 'Could not read that PDF. Try another export, or paste the text.'

  return new Promise<string>((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearInterval(watchdog)
      void worker.terminate()
      fn()
    }
    const timer = setTimeout(() => finish(() => reject(new ExtractError('That file took too long to read. Try another export, or paste the text.'))), READ_LIMITS.timeoutMs)
    // The heap cap doesn't cover buffers a parser allocates, so also watch the process as a
    // whole and stop the read if it grows too far.
    const baseline = process.memoryUsage.rss()
    const watchdog = setInterval(() => {
      if (process.memoryUsage.rss() - baseline > READ_LIMITS.maxExtraRssMb * 1024 * 1024) {
        finish(() => reject(new ExtractError('That file is too large to read. Try another export, or paste the text.')))
      }
    }, 25)
    worker.once('exit', () => clearInterval(watchdog))
    worker.once('message', (msg: { ok: boolean; out?: string; message?: string }) =>
      finish(() => {
        if (!msg.ok || typeof msg.out !== 'string') return reject(new ExtractError(unreadable))
        if (msg.out.length > READ_LIMITS.maxOutputChars) return reject(new ExtractError('That document is too long to import.'))
        resolve(msg.out)
      })
    )

    worker.once('error', () => finish(() => reject(new ExtractError(unreadable))))
    worker.once('exit', () => finish(() => reject(new ExtractError(unreadable))))
  })
}

function detectKind(fileName?: string | null, mimeType?: string | null): 'docx' | 'pdf' | 'text' {
  const lower = (fileName ?? '').toLowerCase()
  if (mimeType?.includes('wordprocessingml') || lower.endsWith('.docx')) return 'docx'
  if (mimeType === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf'
  if (lower.endsWith('.doc')) throw new ExtractError('Old .doc files are not supported. Save it as .docx or PDF.')
  return 'text'
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' }

function decode(s: string) {
  return s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m)
}

function inner(html: string) {
  return decode(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
}

export function htmlToPlanText(html: string): string {
  const out: string[] = []
  const blockRe = /<table>([\s\S]*?)<\/table>|<(h[1-6]|p|li)[^>]*>([\s\S]*?)<\/\2>/g
  let m: RegExpExecArray | null
  while ((m = blockRe.exec(html))) {
    if (m[1] !== undefined) {
      const rows = m[1].match(/<tr>[\s\S]*?<\/tr>/g) ?? []
      for (const row of rows) {
        const cells = [...row.matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)]
        if (cells.length === 1 || /colspan/.test(cells[0]?.[1] ?? '')) {
          const label = inner(cells[0][2])
          if (label) out.push(`| ### ${label} |`)
        } else {
          out.push(`| ${cells.map((c) => inner(c[2])).join(' | ')} |`)
        }
      }
      continue
    }
    const tag = m[2]
    const body = m[3]
    const text = inner(body)
    if (!text) continue
    const isHeading = /^h[1-6]$/.test(tag) || /^\s*<strong>[\s\S]*<\/strong>\s*$/.test(body)
    if (isHeading) out.push(`## ${text}`)
    else if (tag === 'li') out.push(`• ${text}`)
    else out.push(text)
  }
  return out.join('\n')
}

export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\\([*_~`#+\-.()[\]!|>])/g, '$1')
    .replace(/\*\*\*?|__/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
