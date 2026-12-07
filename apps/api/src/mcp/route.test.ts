import { beforeEach, describe, expect, test, vi } from 'vitest'

vi.mock('../db/client', () => ({ prisma: {} }))
vi.mock('../services/connector/link', () => ({ touchLink: vi.fn() }))
vi.mock('../services/connector/read', () => ({
  getOverview: vi.fn(),
  listPlansForConnector: vi.fn(),
  getPlanForConnector: vi.fn(),
  getTrainingHistory: vi.fn(),
  getExerciseProgress: vi.fn(),
  searchExercisesForConnector: vi.fn(),
}))
vi.mock('../services/connector/actions', () => ({ editPlanDirect: vi.fn(), removeExercises: vi.fn(), deletePlan: vi.fn() }))
vi.mock('../services/connector/proposals', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, proposeChanges: vi.fn(), proposeNewPlan: vi.fn(), listConnectorProposals: vi.fn() }
})

import { Hono } from 'hono'
import { touchLink } from '../services/connector/link'
import { getOverview } from '../services/connector/read'
import { proposeChanges } from '../services/connector/proposals'
import { ServiceError } from '../services/tool-core'
import { resetCallRate } from '../services/connector/limits'
import { createMcpRoutes, protectedResourceMetadata } from './route'

const CLAUDE_TOKEN = 'Bearer claude-token'
const APP_TOKEN = 'Bearer app-token'
const OTHER_APP_TOKEN = 'Bearer other-app-token'

function makeApp(isTrusted: (clientId: string) => Promise<boolean> = async (id) => id === 'client_claude') {
  const app = new Hono()
  app.route(
    '/mcp',
    createMcpRoutes(async (header) => {
      if (header === CLAUDE_TOKEN) return { sub: 'auth_1', clientId: 'client_claude' }
      if (header === OTHER_APP_TOKEN) return { sub: 'auth_1', clientId: 'client_lookalike' }
      if (header === APP_TOKEN) return { sub: 'auth_1' }
      throw new Error('bad token')
    }, isTrusted)
  )
  app.get('/.well-known/oauth-protected-resource/mcp', (c) => c.json(protectedResourceMetadata(c)))
  return app
}

let nextId = 1
function rpc(app: Hono, method: string, params: Record<string, unknown> = {}, auth = CLAUDE_TOKEN) {
  return app.request('https://api.example.com/mcp', {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  })
}

const INIT = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } }

beforeEach(() => {
  vi.mocked(touchLink).mockReset().mockResolvedValue(true)
  vi.mocked(getOverview).mockReset()
  vi.mocked(proposeChanges).mockReset()
  resetCallRate()
  process.env.SUPABASE_URL = 'https://ref.supabase.co'
  delete process.env.PUBLIC_API_URL
})

describe('Claude connector /mcp', () => {
  test('asks for sign-in with a pointer to the OAuth metadata', async () => {
    const res = await makeApp().request('https://api.example.com/mcp', { method: 'POST' })
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata="https://api.example.com/.well-known/oauth-protected-resource/mcp"')
  })

  test('metadata points at Supabase as the authorization server', async () => {
    const res = await makeApp().request('https://api.example.com/.well-known/oauth-protected-resource/mcp')
    expect(await res.json()).toMatchObject({
      resource: 'https://api.example.com/mcp',
      authorization_servers: ['https://ref.supabase.co/auth/v1'],
    })
  })

  test('refuses bad tokens and app tokens that were not issued to a connector', async () => {
    const app = makeApp()
    expect((await rpc(app, 'initialize', INIT, 'Bearer nope')).status).toBe(401)
    const appToken = await rpc(app, 'initialize', INIT, APP_TOKEN)
    expect(appToken.status).toBe(401)
    expect(touchLink).not.toHaveBeenCalled()
  })

  test('refuses apps that registered as a client but do not return to Claude', async () => {
    const res = await rpc(makeApp(), 'initialize', INIT, OTHER_APP_TOKEN)
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('not allowed to use the Steady connector')
    expect(touchLink).not.toHaveBeenCalled()
  })

  test('fails closed when the client check cannot run', async () => {
    const res = await rpc(makeApp(async () => { throw new Error('db down') }), 'initialize', INIT)
    expect(res.status).toBe(503)
    expect(touchLink).not.toHaveBeenCalled()
  })

  test('refuses everything after the person disconnects Claude in the app', async () => {
    vi.mocked(touchLink).mockResolvedValue(false)
    const res = await rpc(makeApp(), 'initialize', INIT)
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('error="invalid_token"')
  })

  test('initializes and lists twelve tools, each labeled read-only, writing or destructive', async () => {
    const app = makeApp()
    const init = await rpc(app, 'initialize', INIT)
    expect(init.status).toBe(200)
    expect((await init.json()).result.serverInfo.name).toBe('steady')

    const list = await rpc(app, 'tools/list')
    const tools = (await list.json()).result.tools as Array<{ name: string; title?: string; annotations?: Record<string, boolean> }>
    expect(tools.map((t) => t.name).sort()).toEqual([
      'delete_plan',
      'edit_plan',
      'get_exercise_progress',
      'get_overview',
      'get_plan',
      'get_training_history',
      'list_plans',
      'list_proposals',
      'propose_plan',
      'propose_plan_changes',
      'remove_exercises',
      'search_exercises',
    ])
    for (const tool of tools) {
      expect(tool.title).toBeTruthy()
      expect(tool.name.length).toBeLessThanOrEqual(64)
      const writes = tool.name.startsWith('propose_') || ['edit_plan', 'remove_exercises', 'delete_plan'].includes(tool.name)
      expect(tool.annotations?.readOnlyHint).toBe(!writes)
      expect(tool.annotations?.destructiveHint).toBe(['remove_exercises', 'delete_plan'].includes(tool.name))
    }
    expect(touchLink).toHaveBeenCalledWith('auth_1', 'claude', 'client_claude')
  })

  test('a read tool returns the service result for the signed-in person', async () => {
    vi.mocked(getOverview).mockResolvedValue({ activePlan: null } as never)
    const res = await rpc(makeApp(), 'tools/call', { name: 'get_overview', arguments: {} })
    const body = await res.json()
    expect(getOverview).toHaveBeenCalledWith('auth_1')
    expect(body.result.isError).toBeFalsy()
    expect(JSON.parse(body.result.content[0].text)).toEqual({ activePlan: null })
  })

  test('service errors come back as readable tool errors, not HTTP failures', async () => {
    vi.mocked(proposeChanges).mockRejectedValue(new ServiceError('STALE_PLAN_VERSION', 'The plan is now at version 4.', 409))
    const res = await rpc(makeApp(), 'tools/call', {
      name: 'propose_plan_changes',
      arguments: { planId: 'p1', baseVersion: 3, reason: 'Busy Thursday', edits: [{ type: 'session.move', sessionId: 's1', weekday: 4 }] },
    })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.result.isError).toBe(true)
    expect(body.result.content[0].text).toContain('STALE_PLAN_VERSION')
  })

  test('edits that are not plan edits are rejected before reaching the service', async () => {
    const res = await rpc(makeApp(), 'tools/call', {
      name: 'propose_plan_changes',
      arguments: { planId: 'p1', baseVersion: 3, reason: 'x', edits: [{ type: 'plan.delete' }] },
    })
    const body = await res.json()
    expect(body.result?.isError ?? Boolean(body.error)).toBe(true)
    expect(proposeChanges).not.toHaveBeenCalled()
  })

  test('limits calls per hour', async () => {
    vi.mocked(getOverview).mockResolvedValue({} as never)
    const app = makeApp()
    let last: { result: { isError?: boolean; content: Array<{ text: string }> } } | null = null
    for (let i = 0; i < 121; i++) last = await (await rpc(app, 'tools/call', { name: 'get_overview', arguments: {} })).json()
    expect(last?.result.isError).toBe(true)
    expect(last?.result.content[0].text).toContain('RATE_LIMITED')
    expect(getOverview).toHaveBeenCalledTimes(120)
  })
})
