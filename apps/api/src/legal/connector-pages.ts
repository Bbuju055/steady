/**
 * The two public pages of the Claude connector, served by the API:
 * - /oauth/consent: Supabase's OAuth server sends people here to sign in and allow Claude.
 * - /connector: what the connector does, for people adding it.
 */

const STYLE = `
:root{--bg:#FAF8F4;--card:#FFFFFF;--text:#1A1A1C;--muted:#6B6760;--line:#E4DFD6;--accent:#FF5B24;--accentText:#FFFFFF}
@media (prefers-color-scheme:dark){:root{--bg:#0A0A0B;--card:#151517;--text:#F3F0EA;--muted:#A19C93;--line:#2A2A2D}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 -apple-system,BlinkMacSystemFont,system-ui,sans-serif}
main{max-width:520px;margin:0 auto;padding:48px 16px 64px}
.mark{width:40px;height:40px;border-radius:10px;background:var(--text);display:grid;place-items:center;margin-bottom:24px}
.mark i{display:block;width:10px;height:10px;border-radius:50%;background:var(--accent);box-shadow:0 7px 0 -3px var(--bg)}
h1{font-size:26px;line-height:1.2;margin:0 0 8px;letter-spacing:-0.01em}
h2{font-size:18px;margin:32px 0 8px}
p{margin:0 0 12px}
.muted{color:var(--muted)}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:20px;margin:20px 0}
ul{margin:8px 0 0;padding-left:20px}li{margin:4px 0}
button,.btn{appearance:none;border:0;border-radius:12px;height:50px;width:100%;font:600 16px/1 inherit;font-family:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;text-decoration:none}
.primary{background:var(--accent);color:var(--accentText)}
.apple{background:var(--text);color:var(--bg)}
.ghost{background:transparent;color:var(--text);border:1px solid var(--line);margin-top:10px}
input{width:100%;height:48px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--text);padding:0 12px;font:16px inherit;font-family:inherit;margin:0 0 10px}
code{font:14px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:2px 6px;word-break:break-all}
table{border-collapse:collapse;width:100%;font-size:15px}td{padding:8px 0;border-bottom:1px solid var(--line);vertical-align:top}td:first-child{padding-right:12px;white-space:nowrap;font-weight:600}
.error{color:#C2410C}
[hidden]{display:none!important}
a{color:inherit}
`

const escapeJs = (value: string) => JSON.stringify(value).replace(/</g, '\\u003c')

export function consentPage(options: { supabaseUrl: string; publishableKey: string; trustedOrigins: string[] }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Connect Steady</title>
<style>${STYLE}</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true"><i></i></div>

  <section id="loading"><p class="muted">One moment…</p></section>

  <section id="signin" hidden>
    <h1>Sign in to Steady</h1>
    <p class="muted">Use the Apple ID you use in the Steady app, so Claude sees your plans.</p>
    <div class="card" style="padding:12px">
      <button class="apple" id="apple" type="button"><svg width="16" height="19" viewBox="0 0 16 19" aria-hidden="true"><path fill="currentColor" d="M13.2 10.1c0-2.4 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.9C2.9 4.5 1.3 5.5.5 7c-1.8 3.1-.5 7.7 1.3 10.2.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8 1.5 0 2 .8 3.3.8 1.4 0 2.2-1.2 3-2.5 1-1.4 1.4-2.8 1.4-2.9 0 0-2.7-1-2.7-4.2zM10.8 2.9c.7-.8 1.1-1.9 1-3-1 0-2.1.7-2.8 1.5-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.6 2.8-1.4z"/></svg>Continue with Apple</button>
    </div>
    <form id="demo-signin" hidden>
      <p class="muted">Demo account</p>
      <input id="email" type="email" autocomplete="username" placeholder="Email" required>
      <input id="password" type="password" autocomplete="current-password" placeholder="Password" required>
      <button class="ghost" type="submit">Sign in</button>
    </form>
  </section>

  <section id="consent" hidden>
    <h1><span id="client">Claude</span> wants to use Steady</h1>
    <p class="muted">Signed in as <span id="who"></span>. You'll return to <strong id="host"></strong>.</p>
    <div class="card">
      <strong>It will be able to</strong>
      <ul>
        <li>Read your plans and workout history</li>
        <li>Send you plan changes and new plans</li>
      </ul>
      <p style="margin:14px 0 0"><strong>You stay in control.</strong> By default nothing changes until you approve it in the Steady app. You choose in Steady whether Claude can also edit directly. Claude can't see your check-ins, body weight, photos or Apple Health data, and can never delete your workout history.</p>
    </div>
    <button class="primary" id="allow" type="button">Allow</button>
    <button class="ghost" id="deny" type="button">Don't allow</button>
    <p class="muted" style="margin-top:16px;font-size:14px">You can disconnect any time in Steady under Settings, Connected apps. <a href="/connector" target="_blank">How the connector works</a>.</p>
  </section>

  <section id="blocked" hidden>
    <h1>This app can't connect to Steady</h1>
    <p class="muted">It says it's <strong id="blocked-client"></strong>, but it returns to <strong id="blocked-host"></strong>, which isn't Claude. Steady only connects to Claude, so nothing was shared.</p>
    <button class="ghost" id="cancel" type="button">Cancel</button>
  </section>

  <section id="done" hidden>
    <h1>You're connected</h1>
    <p class="muted">Going back to Claude…</p>
  </section>

  <p id="error" class="error" role="alert" hidden></p>
</main>
<script type="module">
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm'

const supabase = createClient(${escapeJs(options.supabaseUrl)}, ${escapeJs(options.publishableKey)}, {
  auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true, storageKey: 'steady-connector' },
})
const params = new URLSearchParams(location.search)
const authorizationId = params.get('authorization_id')
const $ = (id) => document.getElementById(id)
const show = (id) => { for (const s of ['loading', 'signin', 'consent', 'blocked', 'done']) $(s).hidden = s !== id }
const TRUSTED = ${escapeJs(JSON.stringify(options.trustedOrigins))}
// The client picks its own name; where it returns is what identifies it.
const originOf = (uri) => { try { const u = new URL(uri); return u.protocol === 'https:' ? u.origin : null } catch { return null } }
const trusted = (uri) => JSON.parse(TRUSTED).includes(originOf(uri))
const fail = (message) => { $('error').textContent = message; $('error').hidden = false }

// Come back to this same page, with the authorization id, after signing in with Apple.
const returnUrl = () => {
  const url = new URL(location.origin + location.pathname)
  if (authorizationId) url.searchParams.set('authorization_id', authorizationId)
  return url.toString()
}

async function connect(session) {
  const res = await fetch('/api/v1/connector/claude/connect', { method: 'POST', headers: { Authorization: 'Bearer ' + session.access_token } })
  if (!res.ok) throw new Error('Steady could not finish connecting. Try again.')
}

async function start() {
  if (!authorizationId) { show('signin'); fail('This page opens from Claude when you add the Steady connector.'); $('signin').hidden = true; return }
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) {
    show('signin')
    if (location.hash === '#demo' || params.has('demo')) $('demo-signin').hidden = false
    return
  }
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
  if (error) { show('signin'); $('signin').hidden = true; fail('This sign-in link has expired. Go back to Claude and connect Steady again.'); return }
  const clientName = data.client?.name || data.client?.client_name || 'An app'
  const returnTo = data.redirect_uri || data.redirect_url
  if (!trusted(returnTo)) {
    $('blocked-client').textContent = clientName
    $('blocked-host').textContent = (() => { try { return new URL(returnTo).host } catch { return 'an unknown address' } })()
    show('blocked')
    return
  }
  if (data.redirect_url) {
    // Allowed before: reconnect and go straight back.
    await connect(session)
    show('done')
    location.href = data.redirect_url
    return
  }
  $('client').textContent = clientName
  $('host').textContent = new URL(returnTo).host
  $('who').textContent = session.user.email && !session.user.email.endsWith('privaterelay.appleid.com') ? session.user.email : 'your Apple ID'
  show('consent')
}

$('apple').onclick = async () => {
  const { error } = await supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: returnUrl() } })
  if (error) fail('Sign in with Apple did not start. Try again.')
}

$('demo-signin').onsubmit = async (event) => {
  event.preventDefault()
  const { error } = await supabase.auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value })
  if (error) { fail('That email and password did not work.'); return }
  $('error').hidden = true
  start()
}

$('allow').onclick = async () => {
  $('allow').disabled = true
  try {
    const { data: { session } } = await supabase.auth.getSession()
    await connect(session)
    const { data, error } = await supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
    if (error) throw error
    show('done')
    location.href = data.redirect_url
  } catch (e) {
    $('allow').disabled = false
    fail(e?.message || 'Something went wrong. Try again.')
  }
}

$('cancel').onclick = async () => {
  $('cancel').disabled = true
  const { data, error } = await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
  // Never send the person on to an address that isn't Claude.
  void data
  $('cancel').hidden = true
  $('blocked').querySelector('p').insertAdjacentHTML('afterend', '<p class="muted">' + (error ? 'Close this page; nothing was shared.' : 'Cancelled. You can close this page.') + '</p>')
}

$('deny').onclick = async () => {
  const { data, error } = await supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true })
  if (error) { fail('Something went wrong. Close this page to cancel.'); return }
  location.href = data.redirect_url
}

start().catch(() => fail('Something went wrong. Reload the page to try again.'))
</script>
</body>
</html>`
}

export function connectorDocsPage(options: { mcpUrl: string }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Steady for Claude</title>
<meta name="description" content="Use Steady from Claude: build and adjust your training plan in conversation, and approve every change in the app.">
<style>${STYLE} main{max-width:680px}</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true"><i></i></div>
  <h1>Steady for Claude</h1>
  <p class="muted">Plan your training with Claude. Claude reads your Steady plans and workout history, and sends changes you approve in the app.</p>

  <h2>Add it</h2>
  <p>In Claude, open Settings, Connectors, and add a custom connector with this URL:</p>
  <p><code>${options.mcpUrl}</code></p>
  <p>Then sign in with the Apple ID you use in Steady and choose Allow.</p>

  <h2>What you can ask</h2>
  <ul>
    <li>"Build me a four-day upper/lower plan for the gym and send it to Steady."</li>
    <li>"I'm away Thursday. Move this week's legs day to Friday."</li>
    <li>"How has my bench press moved over the last two months?"</li>
    <li>"My shoulder is sore. Swap overhead press for something easier on it."</li>
  </ul>

  <h2>You decide what Claude can do</h2>
  <p>In Steady, open You, Connected apps, Claude, and pick a level for everything or for one plan:</p>
  <ul>
    <li><strong>Read only:</strong> Claude reads your plans and workouts and changes nothing.</li>
    <li><strong>Suggest only</strong> (the default): each change or new plan appears in Steady under "From Claude", with a plain before and after. Nothing happens until you tap Approve.</li>
    <li><strong>Can edit:</strong> Claude saves changes right away, and each one is listed under Activity with Undo. Before removing exercises or deleting a plan, Claude shows you exactly what goes and waits for your yes in the chat. Deleted plans stay in Recently deleted for 30 days.</li>
  </ul>
  <p>At every level, Claude can't log workouts, delete your workout history or touch your account.</p>

  <h2>Tools</h2>
  <table>
    <tr><td>get_overview</td><td>Active plan, next session, recent workouts</td></tr>
    <tr><td>list_plans</td><td>All your plans</td></tr>
    <tr><td>get_plan</td><td>One plan in full, with days and exercises</td></tr>
    <tr><td>get_training_history</td><td>Finished workouts and the sets you did</td></tr>
    <tr><td>get_exercise_progress</td><td>One exercise over time, with estimated one-rep max</td></tr>
    <tr><td>search_exercises</td><td>Steady's exercise library</td></tr>
    <tr><td>list_proposals</td><td>What Claude sent and what you decided</td></tr>
    <tr><td>propose_plan_changes</td><td>Sends changes to a plan for you to approve</td></tr>
    <tr><td>propose_plan</td><td>Sends a new plan for you to review and start</td></tr>
    <tr><td>edit_plan</td><td>Can edit only: saves changes to a plan, undoable in Steady</td></tr>
    <tr><td>remove_exercises</td><td>Can edit only: removes exercises after you confirm in the chat</td></tr>
    <tr><td>delete_plan</td><td>Can edit only: deletes a plan after you confirm; restorable for 30 days</td></tr>
  </table>

  <h2>Your data</h2>
  <p>Claude can read your plans and finished workouts. It can't see your check-ins, body weight, photos or Apple Health data. What Claude reads goes to Anthropic under your own Claude account's terms. Read the <a href="/privacy">privacy policy</a>.</p>

  <h2>Disconnect</h2>
  <p>In Steady, open Settings, Connected apps, and tap Disconnect. Claude is blocked straight away, and anything it sent that you haven't approved is withdrawn. You can also remove the connector in Claude.</p>

  <h2>Limits</h2>
  <p>Up to 120 requests an hour and 20 proposals or direct changes a day. At most three proposals of each kind wait at once; a newer one replaces the oldest.</p>

  <h2>Help</h2>
  <p>Email <a href="mailto:appsteady.support@gmail.com">appsteady.support@gmail.com</a>.</p>
</main>
</body>
</html>`
}
