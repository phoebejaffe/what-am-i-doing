# AGENTS.md — what-am-i-doing

Full-screen "what am I doing right now" Google Calendar display, styled
after the Time Block iOS Live Activity. Vite + React 19 + TypeScript
(strict), no router, no state library, one stylesheet (`src/index.css`),
no backend.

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

- agenda rows left (current event large + white, past/upcoming gray,
  "Free until …" between events, all-day events on top),
- `ProgressRing` right: SVG clock-fill of the current event's elapsed
  fraction, countdown inside; dim empty ring + countdown-to-next between
  events,
- `TimelineBar` bottom sliver: **linear time** over now−1h…+3h (unlike the
  Live Activity's compressed segment widths), lanes for overlaps, muted
  track + lightened fill per event.

Keep the Live Activity parity in mind when changing visuals — color math
(`src/lib/colors.ts`) is a direct port of `lightenedFillColor` /
`mutedTrackColor` for the dark scheme.

## Auth + API

- GIS token client (implicit flow) in `src/lib/google.ts`; scopes and the
  web client ID are shared with Time Block. Token kept in memory only;
  silent re-request ~5 min before expiry (`useGoogleSession`).
- Plain-`fetch` Calendar REST client in `src/lib/calendar.ts` (no gapi).
- `useEvents` repolls every 10s — deliberately instead of `events.watch`
  push, which would need a public webhook (server). Don't add gapi or a
  backend without asking.
- `localStorage` keys are prefixed `waid.`.

## Conventions

- Follow `~/Sites/AGENTS.md` (shared rules). `.env` is gitignored — never
  commit real client IDs beyond the example placeholder.
- Fonts/layout scale with `vmin`/`dvh`; portrait stacks agenda over ring
  via the `max-aspect-ratio: 4/5` media query. Test narrow + short
  windows when changing layout.
