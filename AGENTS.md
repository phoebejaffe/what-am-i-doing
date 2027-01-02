# AGENTS.md — what-am-i-doing

Full-screen "what am I doing right now" Google Calendar display, styled
after the Time Block iOS Live Activity. Vite + React 19 + TypeScript
(strict), no router, no state library, one stylesheet (`src/index.css`).
The optional app-owned Cloud Run calendar-sync backend was explicitly
approved; auth still reuses Time Block's existing token-exchange function.

## Commands

```bash
npm run dev     # vite dev server (localhost:3470 via project.toml / sites)
npm run build   # tsc -b && vite build (typecheck is part of the build)
npm run lint    # oxlint
(cd services/calendar-sync && npm test)
```

`?demo` renders fake calendars/events without OAuth — use it for visual
verification (`src/lib/demo.ts`). Add `&overlap` for concurrent current
events.

## Layout contract

`src/components/Display.tsx` mirrors `LockScreenView` in
`time-block/ios/App/TimeBlockWidget/TimeBlockLiveActivity.swift`:

- agenda rows left on wide windows and below the ring on narrow/portrait
  windows (current event large + white, past/upcoming gray, "Free until …"
  between events, all-day events on top). End times are hidden by default;
  in that mode, timed event rows show their compact duration below the
  start time. Every event row has a palette dot left of its time,
- `ProgressRing` right on wide windows and above the agenda on
  narrow/portrait windows: concentric SVG clock-fills for concurrent
  current events, outermost in agenda order, color-matched countdowns
  stacked inside (white when there is only one); dim empty ring +
  countdown-to-next between events. Its diameter is primarily
  viewport-width-driven, with a height guard for short windows,
- `TimelineBar` bottom sliver: **linear time** over now−1h…+3h (unlike the
  Live Activity's compressed segment widths), lanes for overlaps, muted
  track + palette fill per event.

Event colors do not come from Google Calendar. `src/lib/colors.ts` reuses
Time Block's eight block colors and cycles them through visible events in
the order `0,2,4,6,1,3,5,7`; the same assigned color drives each event's
agenda dot, ring, and timeline fill so overlapping events can be matched at
a glance. `mutedTrack` derives from the dark-scheme Live Activity color math
but uses a darker base so unfilled timeline segments recede behind the bright
fills.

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
- `services/calendar-sync` handles Calendar push notifications, snapshots,
  and public read endpoints. The web app uses it when
  `VITE_CALENDAR_SYNC_URL` is configured; otherwise it falls back to direct
  Calendar REST reads.
- `useEvents` polls the configured snapshot every 10s. Do not add another
  backend or change the existing auth service without asking.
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

## Kindle dashboard (`public/kindle.html`)

`public/kindle.html` is a self-contained dashboard for a jailbroken
first-gen Kindle Paperwhite (2012 WebKit — no flexbox/grid/calc; use
`display:table-cell` centering and bitmap tiles for patterns). The build
extracts it into `dist/kindle-payload.js`; pushing to `main` deploys it
via GitHub Pages → Apps Script relay → the Kindle self-updates within
minutes. Design iteration happens here, never on-device.

E-ink display lessons (PW1 hardware):

- Small gray text is illegible on the e-ink screen even when it looks
  fine in a desktop browser — `#999` at 11px cannot be read on device.
  Anything meant to be read needs strong contrast (`#444` or darker in
  light mode) and/or heavier weight. Verify with a real device photo.
- The Mesquite browser viewport measures 758×897, not the full 758×1024
  panel: the bottom ~127px of the screen is unreachable by page content
  (window-geometry issue, launcher-side). Check `window.innerHeight` in
  the version stamp diagnostics before believing layout math.
  Hiding the Pillow bars before browser launch (launcher v22) did not
  change it: still `ih897` on device.
- The launcher (`kindle/start-web-display.sh`) restores the Kindle UI from
  a background watcher, which survives the launcher exiting only because it
  traps HUP/INT/TERM. Keep it from holding files open on `/mnt/us`.
- The Kindle's shell has no `command` builtin and its `grep` has no `-E`.
  A `command -v` check always fails there and proves nothing about whether
  a tool exists.
- E-ink ghosts: stale text echoes after repaints are display artifacts,
  not necessarily rendering bugs.
