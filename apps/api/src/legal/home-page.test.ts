import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HOME_PAGE_HTML } from './home-page'

describe('home page', () => {
  it('matches home-page.html (run site:sync after editing it)', () => {
    const source = readFileSync(join(__dirname, 'home-page.html'), 'utf8')
    expect(HOME_PAGE_HTML).toBe(source)
  })

  it('serves the page to browsers at /', async () => {
    const { default: app } = await import('../app')
    const res = await app.request('/', { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/html')
    const body = await res.text()
    expect(body).toContain('ready for the')
    expect(body).toContain('href="/privacy"')
    expect(body).toContain('appsteady.support@gmail.com')
  })

  it('keeps the JSON health check for everything else', async () => {
    const { default: app } = await import('../app')
    for (const path of ['/', '/health']) {
      const res = await app.request(path)
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ status: 'healthy' })
    }
  })
})
