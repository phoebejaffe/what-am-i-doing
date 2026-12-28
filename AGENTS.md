# AGENTS.md — what-am-i-doing

Full-screen "what am I doing right now" Google Calendar display, styled
after the Time Block iOS Live Activity. Vite + React 19 + TypeScript
(strict), no router, no state library, one stylesheet (`src/index.css`),
no app-owned backend; auth reuses Time Block's existing token-exchange
function.

## Commands

```bash
npm run dev     # vite dev server (localhost:3470 via project.toml / sites)
npm run build   # tsc -b && vite build (typecheck is part of the build)
npm run lint    # oxlint
```

`?demo` renders fake calendars/events without OAuth — use it for visual
verification (`src/lib/demo.ts`).

## Layout contract

`src/components/Display.tsx` mirrors `LockScreenView` in
`time-block/ios/App/TimeBlockWidget/TimeBlockLiveActivity.swift`:

- agenda rows left on wide windows and below the ring on narrow/portrait
  windows (current event large + white, past/upcoming gray, "Free until …"
  between events, all-day events on top). End times are hidden by default;
  in that mode, timed event rows show their compact duration below the
  start time,
- `ProgressRing` right on wide windows and above the agenda on
  narrow/portrait windows: SVG clock-fill of the current event's elapsed
  fraction, countdown inside; dim empty ring + countdown-to-next between
  events. Its diameter is primarily viewport-width-driven, with a height
  guard for short windows,
- `TimelineBar` bottom sliver: **linear time** over now−1h…+3h (unlike the
  Live Activity's compressed segment widths), lanes for overlaps, muted
  track + lightened fill per event.

Keep the Live Activity parity in mind when changing visuals — color math
(`src/lib/colors.ts`) is a direct port of `lightenedFillColor` /
`mutedTrackColor` for the dark scheme.

## Auth + API

- GIS authorization-code client in `src/lib/google.ts`; scopes and the web
  client ID are shared with Time Block. The browser sends the one-time code
  to Time Block's existing Cloud Run auth function, which exchanges,
  refreshes, and revokes tokens while keeping the OAuth client secret off
  the client. The refresh token persists in `localStorage` as part of
  `waid.google-session`; that is a deliberate tradeoff for this personal,
  read-only-scopes app. `useGoogleSession` restores and refreshes it without
  user interaction.
- Plain-`fetch` Calendar REST client in `src/lib/calendar.ts` (no gapi).
- `useEvents` repolls every 10s — deliberately instead of `events.watch`
  push, which would need a public webhook (server). Don't add gapi or a new
  backend without asking.
- `localStorage` keys are prefixed `waid.`.

## Linear

Tickets live in the Linear team **What am I doing** (key `WAID`). To file
one, use the `linear-auth-bootstrap` MCP server: `ListTeams` with a query
such as `what am i doing` if the team ID/key needs confirming, then
`CreateIssue` with `team: { key: "WAID" }`. Link the created issue in T3
Code when possible; if T3 issue linking only supports GitHub issues, report
that linking failed rather than treating it as a blocker.

## Conventions

- Follow `~/Sites/AGENTS.md` (shared rules). `.env` is gitignored — never
  commit real client IDs beyond the example placeholder.
- Font and ring sizes scale primarily with viewport width; spacing still
  uses `vmin`/`dvh`. Portrait stacks ring over agenda via the
  `max-aspect-ratio: 4/5` media query. Test narrow + short windows when
  changing layout.
