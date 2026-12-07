import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRIVACY_POLICY_HTML } from './privacy-policy'

describe('privacy policy', () => {
  it('matches privacy-policy.html (run privacy:sync after editing it)', () => {
    const source = readFileSync(join(__dirname, 'privacy-policy.html'), 'utf8')
    expect(PRIVACY_POLICY_HTML).toBe(source)
  })

  it('is served publicly at /privacy', async () => {
    const { default: app } = await import('../app')
    const res = await app.request('/privacy')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    const body = await res.text()
    expect(body).toContain('Steady Privacy Policy')
    expect(body).toContain('appsteady.support@gmail.com')
  })
})
