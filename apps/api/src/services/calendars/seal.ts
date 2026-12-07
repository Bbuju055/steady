import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/**
 * AES-256-GCM sealing for calendar refresh tokens and sign-in state. The key comes from
 * CALENDAR_TOKEN_KEY, a random string of at least 32 characters
 * (e.g. openssl rand -base64 48), hashed to 32 bytes. It lives only in the server's environment.
 */
function key(): Buffer {
  const raw = process.env.CALENDAR_TOKEN_KEY
  if (!raw || raw.length < 32) throw new Error('CALENDAR_TOKEN_KEY must be a random string of at least 32 characters.')
  return createHash('sha256').update(raw).digest()
}

export function seal(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')
}

/** Null when the text was not sealed with this key or was changed. */
export function unseal(sealed: string): string | null {
  try {
    const buf = Buffer.from(sealed, 'base64url')
    if (buf.length < 29) return null
    const decipher = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12))
    decipher.setAuthTag(buf.subarray(12, 28))
    return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
