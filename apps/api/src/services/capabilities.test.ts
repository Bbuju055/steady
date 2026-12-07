import { describe, expect, test } from 'vitest'
import {
  CAPABILITIES,
  TOOL_ROUTE_CAPABILITY_REQUIREMENTS,
  checkToolRouteCapabilities,
  getToolRouteCapabilityRequirement,
  isCapability,
} from './capabilities'

describe('tool capability model', () => {
  test('documents the canonical capability names', () => {
    expect(CAPABILITIES).toEqual([
      'fitness:read_context',
      'fitness:recommend',
      'workout:start',
      'workout:log',
      'workout:correct',
      'workout:complete',
      'workout:discard',
      'plan:propose_change',
      'plan:read_proposal',
      'plan:approve_change',
      'plan:reject_change',
      'plan:rollback',
      'plan:edit',
    ])
  })

  test('maps every planned tool endpoint to one or more known capabilities', () => {
    expect(
      TOOL_ROUTE_CAPABILITY_REQUIREMENTS.map((route) => ({
        method: route.method,
        path: route.path,
        capabilities: route.capabilities,
      }))
    ).toEqual([
      {
        method: 'GET',
        path: '/api/v1/tools/context',
        capabilities: ['fitness:read_context'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/recommend-today',
        capabilities: ['fitness:recommend'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/start',
        capabilities: ['workout:start'],
      },
      {
        method: 'PATCH',
        path: '/api/v1/tools/workouts/:id/log-set',
        capabilities: ['workout:log'],
      },
      {
        method: 'PATCH',
        path: '/api/v1/tools/workouts/:id/correct-set',
        capabilities: ['workout:correct'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/:id/complete',
        capabilities: ['workout:complete'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/:id/remove-set',
        capabilities: ['workout:correct'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/:id/extra-set',
        capabilities: ['workout:log'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/:id/remove-extra-set',
        capabilities: ['workout:correct'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/workouts/:id/discard',
        capabilities: ['workout:discard'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/plan-changes/propose',
        capabilities: ['plan:propose_change'],
      },
      {
        method: 'GET',
        path: '/api/v1/tools/plan-changes/:id',
        capabilities: ['plan:read_proposal'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/plan-changes/:id/approve',
        capabilities: ['plan:approve_change'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/plan-changes/:id/reject',
        capabilities: ['plan:reject_change'],
      },
      {
        method: 'POST',
        path: '/api/v1/tools/plans/:id/rollback',
        capabilities: ['plan:rollback'],
      },
    ])

    for (const route of TOOL_ROUTE_CAPABILITY_REQUIREMENTS) {
      expect(route.path.startsWith('/api/v1/tools')).toBe(true)
      expect(route.capabilities.length).toBeGreaterThan(0)
      expect(new Set(route.capabilities).size).toBe(route.capabilities.length)

      for (const capability of route.capabilities) {
        expect(isCapability(capability)).toBe(true)
      }
    }
  })

  test('resolves dynamic tool routes without trusting the concrete resource id', () => {
    const requirement = getToolRouteCapabilityRequirement(
      'PATCH',
      '/api/v1/tools/workouts/workout_123/log-set?retry=1'
    )

    expect(requirement?.id).toBe('tools.workouts.log_set')
    expect(requirement?.capabilities).toEqual(['workout:log'])
  })

  test('allows a mapped route when the actor has the required capability', () => {
    const result = checkToolRouteCapabilities({
      method: 'POST',
      pathname: '/api/v1/tools/plan-changes/propose',
      grantedCapabilities: ['plan:propose_change'],
    })

    expect(result.allowed).toBe(true)
    if (result.allowed) {
      expect(result.route.id).toBe('tools.plan_changes.propose')
      expect(result.capabilities).toEqual(['plan:propose_change'])
    }
  })

  test('denies a mapped route when the actor is missing the required capability', () => {
    const result = checkToolRouteCapabilities({
      method: 'POST',
      pathname: '/api/v1/tools/plan-changes/propose',
      grantedCapabilities: ['fitness:read_context'],
    })

    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error).toEqual({
        code: 'FORBIDDEN_CAPABILITY',
        message: 'Actor lacks a required capability for this tool.',
        retryable: false,
        details: {
          routeId: 'tools.plan_changes.propose',
          requiredCapabilities: ['plan:propose_change'],
          missingCapabilities: ['plan:propose_change'],
        },
      })
    }
  })

  test('denies unknown tool routes by default', () => {
    const result = checkToolRouteCapabilities({
      method: 'POST',
      pathname: '/api/v1/tools/plans/plan_123/apply-change',
      grantedCapabilities: ['plan:approve_change'],
    })

    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error.code).toBe('FORBIDDEN_CAPABILITY')
      expect(result.error.details).toEqual({
        method: 'POST',
        path: '/api/v1/tools/plans/plan_123/apply-change',
      })
    }
  })

  test('denies actors that present unknown capabilities', () => {
    const result = checkToolRouteCapabilities({
      method: 'GET',
      pathname: '/api/v1/tools/context',
      grantedCapabilities: ['fitness:read_context', 'plan:delete'],
    })

    expect(result.allowed).toBe(false)
    if (!result.allowed) {
      expect(result.error).toEqual({
        code: 'FORBIDDEN_CAPABILITY',
        message: 'Actor presented an unknown capability.',
        retryable: false,
        details: {
          unknownCapability: 'plan:delete',
        },
      })
    }
  })
})
