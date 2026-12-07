/**
 * Capabilities for the /api/v1/tools routes: what each route needs, and the check that refuses a
 * caller without it (403 FORBIDDEN_CAPABILITY). The app gets every capability a route needs; a
 * caller can narrow its own with the X-Steady-Capabilities header.
 */
export const CAPABILITIES = [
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
] as const

export type Capability = (typeof CAPABILITIES)[number]

export type ToolRouteMethod = 'GET' | 'POST' | 'PATCH'

export interface ToolRouteCapabilityRequirement {
  id: string
  method: ToolRouteMethod
  path: string
  capabilities: readonly Capability[]
}

export interface StructuredCapabilityError {
  code: 'FORBIDDEN_CAPABILITY'
  message: string
  retryable: false
  details: Record<string, unknown>
}

export type ToolCapabilityCheckResult =
  | {
      allowed: true
      route: ToolRouteCapabilityRequirement
      capabilities: readonly Capability[]
    }
  | {
      allowed: false
      error: StructuredCapabilityError
    }

export const ALL_CAPABILITIES: ReadonlySet<Capability> = new Set(CAPABILITIES)

export const TOOL_ROUTE_CAPABILITY_REQUIREMENTS = [
  {
    id: 'tools.context.read',
    method: 'GET',
    path: '/api/v1/tools/context',
    capabilities: ['fitness:read_context'],
  },
  {
    id: 'tools.recommend_today',
    method: 'POST',
    path: '/api/v1/tools/recommend-today',
    capabilities: ['fitness:recommend'],
  },
  {
    id: 'tools.workouts.start',
    method: 'POST',
    path: '/api/v1/tools/workouts/start',
    capabilities: ['workout:start'],
  },
  {
    id: 'tools.workouts.log_set',
    method: 'PATCH',
    path: '/api/v1/tools/workouts/:id/log-set',
    capabilities: ['workout:log'],
  },
  {
    id: 'tools.workouts.correct_set',
    method: 'PATCH',
    path: '/api/v1/tools/workouts/:id/correct-set',
    capabilities: ['workout:correct'],
  },
  {
    id: 'tools.workouts.complete',
    method: 'POST',
    path: '/api/v1/tools/workouts/:id/complete',
    capabilities: ['workout:complete'],
  },
  {
    id: 'tools.workouts.remove_set',
    method: 'POST',
    path: '/api/v1/tools/workouts/:id/remove-set',
    capabilities: ['workout:correct'],
  },
  {
    id: 'tools.workouts.log_extra_set',
    method: 'POST',
    path: '/api/v1/tools/workouts/:id/extra-set',
    capabilities: ['workout:log'],
  },
  {
    id: 'tools.workouts.remove_extra_set',
    method: 'POST',
    path: '/api/v1/tools/workouts/:id/remove-extra-set',
    capabilities: ['workout:correct'],
  },
  {
    id: 'tools.workouts.discard',
    method: 'POST',
    path: '/api/v1/tools/workouts/:id/discard',
    capabilities: ['workout:discard'],
  },
  {
    id: 'tools.plan_changes.propose',
    method: 'POST',
    path: '/api/v1/tools/plan-changes/propose',
    capabilities: ['plan:propose_change'],
  },
  {
    id: 'tools.plan_changes.read',
    method: 'GET',
    path: '/api/v1/tools/plan-changes/:id',
    capabilities: ['plan:read_proposal'],
  },
  {
    id: 'tools.plan_changes.approve',
    method: 'POST',
    path: '/api/v1/tools/plan-changes/:id/approve',
    capabilities: ['plan:approve_change'],
  },
  {
    id: 'tools.plan_changes.reject',
    method: 'POST',
    path: '/api/v1/tools/plan-changes/:id/reject',
    capabilities: ['plan:reject_change'],
  },
  {
    id: 'tools.plans.rollback',
    method: 'POST',
    path: '/api/v1/tools/plans/:id/rollback',
    capabilities: ['plan:rollback'],
  },
] as const satisfies readonly ToolRouteCapabilityRequirement[]

export function isCapability(value: string): value is Capability {
  return ALL_CAPABILITIES.has(value as Capability)
}

export function getToolRouteCapabilityRequirement(
  method: string,
  pathname: string
): ToolRouteCapabilityRequirement | null {
  const normalizedMethod = method.toUpperCase()
  const normalizedPath = normalizePathname(pathname)

  return (
    TOOL_ROUTE_CAPABILITY_REQUIREMENTS.find(
      (route) =>
        route.method === normalizedMethod && pathPatternMatches(route.path, normalizedPath)
    ) ?? null
  )
}

export function checkToolRouteCapabilities(input: {
  method: string
  pathname: string
  grantedCapabilities: Iterable<string>
}): ToolCapabilityCheckResult {
  const granted = new Set<string>(input.grantedCapabilities)
  const unknownGrantedCapability = [...granted].find((capability) => !isCapability(capability))
  if (unknownGrantedCapability) {
    return forbiddenCapability(
      'Actor presented an unknown capability.',
      {
        unknownCapability: unknownGrantedCapability,
      }
    )
  }

  const route = getToolRouteCapabilityRequirement(input.method, input.pathname)
  if (!route) {
    return forbiddenCapability(
      'Tool route is not capability-mapped.',
      {
        method: input.method.toUpperCase(),
        path: normalizePathname(input.pathname),
      }
    )
  }

  const missingCapabilities = route.capabilities.filter((capability) => !granted.has(capability))
  if (missingCapabilities.length > 0) {
    return forbiddenCapability(
      'Actor lacks a required capability for this tool.',
      {
        routeId: route.id,
        requiredCapabilities: route.capabilities,
        missingCapabilities,
      }
    )
  }

  return {
    allowed: true,
    route,
    capabilities: route.capabilities,
  }
}

function forbiddenCapability(
  message: string,
  details: Record<string, unknown>
): ToolCapabilityCheckResult {
  return {
    allowed: false,
    error: {
      code: 'FORBIDDEN_CAPABILITY',
      message,
      retryable: false,
      details,
    },
  }
}

function normalizePathname(pathname: string): string {
  const [pathWithoutQuery] = pathname.split('?')
  const withLeadingSlash = pathWithoutQuery.startsWith('/')
    ? pathWithoutQuery
    : `/${pathWithoutQuery}`
  return withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, '') : withLeadingSlash
}

function pathPatternMatches(pattern: string, pathname: string): boolean {
  const patternSegments = pattern.split('/').filter(Boolean)
  const pathSegments = pathname.split('/').filter(Boolean)

  if (patternSegments.length !== pathSegments.length) {
    return false
  }

  return patternSegments.every((segment, index) => {
    return segment.startsWith(':') || segment === pathSegments[index]
  })
}
