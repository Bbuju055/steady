# Steady

**Turn any written workout plan into a guided gym experience.**

Steady is a minimal strength-training app for iPhone. You upload the workout plan you already follow (a coach's Word doc, a PDF, notes pasted from a chat) and Steady turns it into a full program: each session on the right weekday, a 3D demo for every exercise, a fast set logger that works offline, and progression that tells you what to lift next time.

<p align="center">
  <a href="docs/demo.mp4"><img src="docs/demo.gif" width="300" alt="Screen recording: a Word plan is imported, mapped into a week, then a set is logged and the rest timer moves to the lock screen" /></a>
  <br />
  <sub>A Word plan goes in and comes back as a week, then Today, a logged set, the lock-screen timer and the weekly letter. <a href="docs/demo.mp4">Full clip (33 s)</a>.</sub>
</p>

## Features

- **Plan import.** Upload a .docx, PDF or plain text, or take photos of a printed or handwritten plan. Documents are read on the server in a sandboxed worker with size and memory limits; photos are re-encoded to strip their metadata. The plan is parsed into a structured program by an LLM (with a deterministic rules parser as a fallback), and each exercise is matched to a built-in library. You review what was found before anything is saved. Imports are read in the background, so leaving the screen loses nothing, and sending the same plan again before you've reviewed it doesn't read it twice.
- **Your week, your way.** Fixed weekdays or a rotation, any start day, rename and reorder sessions, swap exercises, move a session to another day.
- **Not today.** Move one session to another day this week, or let it go. Moving onto a day that already has a session never swaps silently: that session slides to the next rest day (skipping days the calendar says are packed), or into next week. Every option says what moves before it is saved and can be undone. The week strip shows moved, missed, skipped and carried-over days, and days before a plan began are never counted as missed.
- **3D exercise demos.** A procedurally posed 3D figure (react-three-fiber) animates every movement in the library, so there's no video dependency.
- **Exercise library.** Search every exercise, filter by muscle and equipment, and open one for its live 3D demo (drag to turn it), cues, your numbers and similar lifts to swap to. List thumbnails are rendered from the same 3D rig by a script.
- **Gym mode.** Steppers, set dots, supersets, a rest ring, plate math, a Live Activity rest timer on the lock screen and in the Dynamic Island (the API ends it at 0:00 with an APNs push, since iOS pauses the app while the phone is locked) and an Apple Watch companion.
- **Offline-first logging.** Every set is saved on the phone first and synced with idempotency keys, so a dead zone never loses or doubles a set. A workout can start, resume and finish with no signal, and waiting sets are sent as soon as the signal is back. The API serializes writes to a workout with a row lock, and Finish first checks that the server holds every set on the phone. Each workout counts on the day its own clock showed.
- **Progress.** Weekly volume, personal records, estimated 1RM trends and per-lift history. You can watch up to three lifts: the Today line leads with a watched lift when it's in the day's session, and the weekly letter follows each one.
- **A coach that reads your week.** One line on Today and a short weekly letter. A rules engine decides what's worth saying (a new best, a stalled lift, a weight that's due to go up). The model only phrases it, under a strict voice guide. Plan changes the coach suggests are proposals you approve, and every change can be undone.
- **Use it from Claude.** Steady is also a remote MCP server (Streamable HTTP, OAuth 2.1 through Supabase Auth with dynamic client registration). In Claude you can read your plans and history, build a new plan or change one. You choose what Claude may do, per connection or per plan: read only, suggest (changes wait under "From Claude" with a before and after until you approve), or edit (changes apply directly, each one listed in Activity with Undo, and deletions go to Recently deleted). Workout history and the account are never Claude's to delete.
- **A library that grows.** When an approved change uses an exercise the library doesn't have, it becomes a custom exercise right away. An Edge Function then drafts cues and a 3D pose for it, the API collision-checks the pose, and a library reviewer approves it before it joins the shared library.
- **Warm-ups.** Planned warm-up sets ramp up to the first working set and are never counted as working volume.
- **Readiness and look-ahead.** With permission, Steady reads sleep, HRV and resting heart rate from Apple Health on the phone. For how booked the coming days are, it reads the iPhone calendar on the phone (times only, never titles) or Google Calendar through the API (free/busy only; the sign-in is stored encrypted and busy times are not stored). A low-readiness day offers a one-tap lighter session for today only, and a packed day suggests moving the session. Outlook is supported too and appears once its OAuth app is configured.
- **Steady Pro.** An App Store subscription through RevenueCat. Logging, plans, the library and the Claude connector are free, and so is the first plan import read by AI. Pro adds further imports and the coach. The server keeps a copy of each person's status, refreshed from RevenueCat's REST API on its webhook and after a purchase or restore; the API checks it before an import and the coach's Edge Functions check it before any model call.
- **Notifications.** A push when the weekly letter is ready, timed to each person's own time zone by an hourly job in the API.
- **Account and privacy.** Sign in with Apple, data export, full account deletion (including Apple token revocation), optional Apple Health sync.
- **Home page and privacy policy.** The API serves a one-page site to browsers at `/` (other clients get the JSON health check) and the privacy policy at `/privacy`.

## Security

Steady holds workout history, health data and calendar sign-ins, so each one is kept safe.

- **Uploaded files are opened in a locked-down space.** Word and PDF plans are read in a separate worker with a 256 MB memory cap, a 20-second time limit and a cap on how much text comes out, so a bad or booby-trapped file can't take down the server.
- **Plan photos lose their hidden data.** Every photo of a plan is saved again as a fresh image, which removes hidden details such as where it was taken. Anything that isn't a real image, or is too large, is refused. Photos are deleted once they've been read.
- **Calendar sign-ins are stored encrypted.** Calendar sign-in keys are locked with AES-256-GCM before they're saved. The key that unlocks them lives only on the server.
- **The app never writes to the database directly.** Every table has row-level security with no access for the app, so all data goes through the API, which checks the person's Supabase sign-in token first. Progress photos go to a private storage folder that only their owner can open.
- **The AI key never reaches the phone.** The Claude API key lives only in Supabase's secret store.
- **Claude only gets the access each person gives it.** Through the Claude connection, each person picks read only, suggest or edit, for the whole account or for one plan. Sign-ins made for Claude work only on that connection, never on the app's own API. A delete takes two steps with the person asked in between, removed plans can be restored for 30 days, and Claude can never delete workout history or the account.
- **Limits stop abuse.** By default the Claude connection allows 120 requests an hour and 20 plan changes a day per person, and AI imports and coach messages have daily limits per person and overall.
- **New accounts come only through Sign in with Apple.** A sign-up hook in the database refuses email sign-ups.
- **No secrets in the code.** Real settings live in .env files that are never committed. The repo holds only examples.

## Architecture

```text
┌──────────────────────┐      HTTPS + JWT      ┌──────────────────────────┐
│  Expo app (iOS/web)  │ ────────────────────▶ │  API (Hono on Node)      │
│  expo-router, R3F,   │                       │  Prisma → Postgres       │
│  React Query, Zustand│ ◀──────────────────── │  import, plans, workouts │
└─────────┬────────────┘                       └────────────┬─────────────┘
          │ Sign in with Apple                              │ parse / phrase
          ▼                                                 ▼
┌──────────────────────┐                       ┌──────────────────────────┐
│  Supabase Auth       │                       │  Supabase Edge Functions │
│  + Storage (photos)  │                       │  parse-plan, coach,      │
│  + OAuth 2.1 server  │                       │  read-week, draft-       │
└──────────────────────┘                       │  exercise (Claude API)   │
                                               └──────────────────────────┘
```

- **apps/mobile**: Expo 52 / React Native 0.76 app with expo-router. Native pieces live in local Expo modules (`modules/`) and Apple targets (`targets/`): a WidgetKit Live Activity for the rest timer and a SwiftUI watchOS app.
- **apps/api**: Hono REST API with Prisma. It verifies Supabase JWTs (JWKS or a shared secret), owns all writes, and enforces per-user daily quotas for AI features in Postgres. It also runs the calendar OAuth flow, RevenueCat's webhook and the Live Activity pushes.
- **supabase/functions**: Deno Edge Functions that call the Claude API. The model key lives only in Supabase secrets and never reaches the app.
- **apps/api/src/mcp**: the MCP server for the Claude connector, with its OAuth consent page and per-user rate limits.
- **docs/openapi**: the OpenAPI contract for the `/api/v1/tools` surface. A test checks it against the routes.

## Tech stack

| Layer | Tools |
| --- | --- |
| Mobile | Expo 52, React Native, expo-router, TypeScript, React Query, Zustand, react-three-fiber + three.js, Reanimated |
| Native (iOS) | Swift: Live Activities (ActivityKit/WidgetKit), watchOS app (WatchConnectivity), HealthKit, EventKit, push notifications |
| API | Node 26, Hono, Zod, Prisma, Postgres, jose, sharp |
| AI | Anthropic Claude API (structured output for parsing and drafting, tool use for the coach), Model Context Protocol server |
| Auth and storage | Supabase Auth (Sign in with Apple), Supabase Storage |
| Payments | RevenueCat (react-native-purchases) over App Store subscriptions |
| Quality | Vitest (500+ tests), ESLint, strict TypeScript, GitHub Actions CI, optional Sentry |
| Builds | EAS Build and EAS Update |

## Running it locally

The repo uses a local toolchain under `.tools/`, so nothing is installed globally.

```bash
./scripts/bootstrap-tools.sh        # once: Node 26 + pnpm 9 into .tools/
source scripts/env.sh               # in every new shell
pnpm install --frozen-lockfile
```

**Try the app with no backend.** Demo mode runs the whole app on a bundled sample plan:

```bash
cd apps/mobile
EXPO_PUBLIC_DEMO=1 npx expo start   # press w for web, or open in a dev build
```

**Run the full stack.** You need a Postgres database and a Supabase project.

```bash
cp apps/api/.env.example apps/api/.env          # fill in DATABASE_URL, DIRECT_URL, SUPABASE_URL
cp apps/mobile/.env.example apps/mobile/.env    # fill in the Supabase URL and publishable key
pnpm db:generate
pnpm --filter @steady/api db:migrate
pnpm db:seed                                    # exercise library, then a check of the starter plan
pnpm dev:api
pnpm dev:mobile
```

The AI features need the Edge Functions deployed to your Supabase project with an `ANTHROPIC_API_KEY` secret (and `STEADY_API_URL` for the coach). Without them, imports fall back to the rules parser and the coach is unavailable.

After the first AI import, more imports and the coach need Pro. Set the `REVENUECAT_*` variables in `apps/api/.env` and `EXPO_PUBLIC_REVENUECAT_IOS_KEY` in `apps/mobile/.env`, or, for local testing, give your own account a free grant:

```sql
UPDATE "User" SET "proSource" = 'comp' WHERE "authId" = '<your Supabase user id>';
```

Optional server features switch on when their variables are set (see `apps/api/.env.example`): Google and Outlook calendars (`CALENDAR_TOKEN_KEY` plus each provider's OAuth client), the lock-screen countdown end (`APNS_*`), Apple token revocation on account deletion (`APPLE_*`) and Sentry.

To build for a device, run `eas init` in `apps/mobile`, set your own bundle identifier and Apple team in `app.json`, and use the profiles in `eas.json`.

## Checks

```bash
pnpm typecheck && pnpm lint && pnpm test
```

CI runs the same on every pull request.

## Project layout

```text
apps/api            Hono API, Prisma schema and migrations, import pipeline, services, home page and privacy policy
apps/mobile         Expo app: screens (app/), components, lib, native modules and targets
supabase/functions  Edge Functions: parse-plan, coach, read-week, draft-exercise
supabase/migrations Storage bucket and policies, sign-up hook
docs                OpenAPI contract and the demo clip
scripts             Local toolchain setup
```

## License

Copyright 2026 Moha Ngom. All rights reserved. This code is shared for viewing only. See [LICENSE](LICENSE).
