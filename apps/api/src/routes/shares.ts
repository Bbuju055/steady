import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { getAuthId, requireAuth } from '../middleware/auth'
import { copySharedPlan, getSharedPlan } from '../services/plan-share'
import { ServiceError } from '../services/tool-core'

/** The public address of a share link, from the request as the proxy saw it. */
export function shareUrl(c: Context, token: string) {
  const url = new URL(c.req.url)
  const proto = c.req.header('x-forwarded-proto') ?? url.protocol.replace(':', '')
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host') ?? url.host
  return `${proto}://${host}/p/${token}`
}

function errorResponse(c: Context, error: unknown) {
  if (error instanceof ServiceError) return c.json({ error: { code: error.code, message: error.message } }, error.status)
  throw error
}

/** /api/v1/shares: reading a shared plan is public; copying it needs a signed-in person. */
export function createShareRoutes(auth: MiddlewareHandler = requireAuth) {
  const routes = new Hono()

  routes.get('/:token', async (c) => {
    try {
      return c.json(await getSharedPlan(c.req.param('token')))
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  routes.post('/:token/copy', auth, async (c) => {
    try {
      return c.json(await copySharedPlan(getAuthId(c), c.req.param('token')), 201)
    } catch (error) {
      return errorResponse(c, error)
    }
  })

  return routes
}

export const shareRoutes = createShareRoutes()

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function reps(e: { repsMin: number; repsMax: number; amrap: boolean; perSide: boolean }) {
  const r = e.amrap ? 'max reps' : e.repsMin === e.repsMax ? `${e.repsMax}` : `${e.repsMin}–${e.repsMax}`
  return e.perSide ? `${r} / side` : r
}

/** GET /p/:token: the shared plan as a web page, for people who open the link in a browser. */
export async function sharePage(c: Context) {
  const token = c.req.param('token') ?? ''
  try {
    const plan = await getSharedPlan(token)
    const days = plan.sessions
      .map((s) => {
        const when = plan.scheduleMode === 'FIXED' && s.weekday != null ? WEEKDAYS[s.weekday] ?? '' : ''
        if (s.kind === 'REST') return `<section class="day rest"><p class="when">${esc(when)}</p><h2>${esc(s.name)}</h2></section>`
        const rows = s.exercises.map((e) => `<li><span>${esc(e.name)}</span><span class="dose">${e.sets} × ${esc(reps(e))}</span></li>`).join('')
        const meta = [when, s.estimatedMinutes ? `${s.estimatedMinutes} min` : ''].filter(Boolean).join(' · ')
        return `<section class="day"><p class="when">${esc(meta)}</p><h2>${esc(s.name)}</h2>${s.subtitle ? `<p class="sub">${esc(s.subtitle)}</p>` : ''}<ul>${rows}</ul></section>`
      })
      .join('')
    const title = `${esc(plan.name)} · Steady`
    return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><meta property="og:title" content="${esc(plan.name)}"><meta property="og:description" content="A ${plan.daysPerWeek}-day training plan shared from Steady."><style>
:root{color-scheme:dark}body{margin:0;background:#0A0A0B;color:#F3F0EA;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Inter",system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:40px 20px 120px}.eyebrow{color:#FF5B24;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:600}
h1{font-size:40px;line-height:1.05;letter-spacing:-.03em;margin:8px 0 6px}.lead{color:#8D8A84;margin:0 0 28px}
.day{background:#141416;border:1px solid #232326;border-radius:18px;padding:18px 18px 10px;margin:12px 0}.day.rest{padding-bottom:18px;opacity:.6}
.when{color:#8D8A84;font-size:13px;margin:0}h2{font-size:20px;margin:2px 0 8px}.sub{color:#8D8A84;margin:-4px 0 8px;font-size:14px}
ul{list-style:none;margin:0;padding:0}li{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px solid #232326}
.dose{color:#8D8A84;font-variant-numeric:tabular-nums;white-space:nowrap}
.cta{position:fixed;left:0;right:0;bottom:0;padding:16px 20px 28px;background:linear-gradient(transparent,#0A0A0B 40%)}
.cta a{display:block;max-width:520px;margin:0 auto;text-align:center;background:#FF5B24;color:#140600;font-weight:600;text-decoration:none;padding:16px;border-radius:16px}
</style></head><body><main><p class="eyebrow">Shared from Steady</p><h1>${esc(plan.name)}</h1><p class="lead">${plan.daysPerWeek} days a week · ${plan.weeksTotal} weeks${plan.goal ? ` · ${esc(plan.goal)}` : ''}</p>${days}</main>
<div class="cta"><a href="steady://share/${encodeURIComponent(token)}">Open in Steady</a></div></body></html>`)
  } catch (error) {
    if (error instanceof ServiceError) {
      return c.html(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Steady</title><style>body{margin:0;background:#0A0A0B;color:#F3F0EA;font:16px/1.5 -apple-system,system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;padding:20px;text-align:center}p{color:#8D8A84}</style></head><body><div><h1>This link isn't available</h1><p>${esc(error.message)}</p></div></body></html>`, 404)
    }
    throw error
  }
}
