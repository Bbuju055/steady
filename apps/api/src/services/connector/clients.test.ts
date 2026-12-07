import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../../db/client', () => ({ prisma: { $queryRaw: vi.fn() } }))

import { prisma } from '../../db/client'
import { clearClientCache, isTrustedClient, isTrustedConnectorClient, isTrustedRedirect, redirectUrisFrom } from './clients'

describe('trusted connector clients', () => {
  beforeEach(() => {
    clearClientCache()
    vi.mocked(prisma.$queryRaw).mockReset()
    delete process.env.CONNECTOR_REDIRECT_ORIGINS
  })
  afterEach(() => {
    delete process.env.CONNECTOR_REDIRECT_ORIGINS
  })

  test("only https redirects on Claude's own origins count", () => {
    expect(isTrustedRedirect('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(isTrustedRedirect('https://claude.com/api/mcp/auth_callback')).toBe(true)
    expect(isTrustedRedirect('http://claude.ai/api/mcp/auth_callback')).toBe(false)
    expect(isTrustedRedirect('https://claude.ai.evil.example/cb')).toBe(false)
    expect(isTrustedRedirect('https://evil.example/claude.ai')).toBe(false)
    expect(isTrustedRedirect('https://claude.ai@evil.example/cb')).toBe(false)
    expect(isTrustedRedirect('not a url')).toBe(false)
  })

  test('every redirect a client registered must be trusted', () => {
    expect(isTrustedClient(redirectUrisFrom('https://claude.ai/api/mcp/auth_callback'))).toBe(true)
    expect(isTrustedClient(redirectUrisFrom('https://claude.ai/cb, https://evil.example/cb'))).toBe(false)
    expect(isTrustedClient(redirectUrisFrom(''))).toBe(false)
  })

  test('origins can be configured', () => {
    process.env.CONNECTOR_REDIRECT_ORIGINS = 'https://example.org/'
    expect(isTrustedRedirect('https://example.org/cb')).toBe(true)
    expect(isTrustedRedirect('https://claude.ai/cb')).toBe(false)
  })

  test('reads the client from Supabase Auth and caches the answer', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ redirect_uris: 'https://claude.ai/api/mcp/auth_callback' }] as never)
    expect(await isTrustedConnectorClient('c1')).toBe(true)
    expect(await isTrustedConnectorClient('c1')).toBe(true)
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
  })

  test('an unknown or deleted client is not trusted', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([] as never)
    expect(await isTrustedConnectorClient('gone')).toBe(false)
  })

  test('a lookalike named Claude that returns elsewhere is not trusted', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([{ redirect_uris: 'https://claude-connector.example/cb' }] as never)
    expect(await isTrustedConnectorClient('lookalike')).toBe(false)
  })
})
