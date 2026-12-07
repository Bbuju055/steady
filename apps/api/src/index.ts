import { serve } from '@hono/node-server'
import app from './app'
import { startHourlyJobs } from './services/hourly'
import { restoreRestEnds } from './services/rest-activity'

const port = parseInt(process.env.PORT || '3000')

console.log(`
🏋️ Steady API
───────────────
Port: ${port}
Env:  ${process.env.NODE_ENV || 'development'}
───────────────
`)

serve({
  fetch: app.fetch,
  port,
})

startHourlyJobs()

restoreRestEnds().catch((error: unknown) => console.warn('Could not restore pending rest ends.', error))
