# What Am I Doing?

A full-screen, glanceable "what should I be doing right now" display: it
reads your Google Calendar events for today and renders the current,
previous, and upcoming events next to a clock-style progress ring — styled
after the Time Block iOS Live Activity (`time-block/ios/App/TimeBlockWidget/TimeBlockLiveActivity.swift`).

## Layout

- **Left on wide screens, below the ring on mobile:** the day's agenda.
  End times are hidden by default for new users, so each timed row shows
  its start time with a compact duration underneath (`30m`, `1h 30m`);
  enabling end times shows `start – end` instead. The current event is
  large and white; past/upcoming events are gray. Every event row has a
  colored dot left of its time.
  Between events a "Free until …" row fills the current slot; all-day
  events pin to the top.
- **Right on wide screens, above the agenda on mobile:** a circular
  progress ring that fills clockwise through the current event, with the
  remaining time counting down inside it. Concurrent events render as
  concentric rings, outermost in agenda order, with matching colored
  countdowns stacked inside; a single countdown stays white. Text and ring
  sizing scale primarily with viewport width. Between events the ring dims
  and counts down to the next start.
- **Bottom sliver:** a linear-time bar of the window **now −1h … +3h**.
  Every event is a rect positioned by absolute time. Events cycle through
  eight high-contrast Time Block colors rather than using their calendar
  colors; the same color appears in the agenda dot, progress ring, and
  timeline fill. Overlapping events pack into lanes; hour ticks and a
  red now-line with a subtle black shadow marks the timeline.

## Run

```bash
cp .env.example .env   # set VITE_GOOGLE_CLIENT_ID
npm install
npm run dev            # http://localhost:3470
```

`?demo` in the URL skips auth and renders fake events for development.

### Google OAuth

Uses the same OAuth **Web application** client as Time Block (same GCP
project `time-blocker-502417`), with `openid`, `email`, and read-only
Calendar scopes:

- `openid`
- `email`
- `https://www.googleapis.com/auth/calendar.events.readonly`
- `https://www.googleapis.com/auth/calendar.calendarlist.readonly`

The client only accepts registered **Authorized JavaScript origins**, so
this app's dev origin must be added at
https://console.cloud.google.com/apis/credentials (edit the OAuth client):

- `http://localhost:3470`
- `http://127.0.0.1:3470`

Auth uses the GIS authorization-code flow. The browser receives a one-time
code and sends it to Time Block's existing Cloud Run auth function, which
exchanges it for access + refresh tokens, mints later access tokens, and
revokes the session on sign-out. The OAuth client secret stays on that
backend. Sessions persist in `localStorage` as `waid.google-session`, so
visiting or reloading the app can silently refresh instead of signing in
again. The stored refresh token is a deliberate tradeoff for this personal
app; the requested scopes are read-only.

When `VITE_CALENDAR_SYNC_URL` is set, the web app sends its access token to
the sync backend. The backend checks the OAuth audience, granted scopes, and
allowed email before returning the shared snapshot. Existing sessions without
`openid` and `email` are cleared so the user can grant those scopes once.

## Calendar sync backend

`services/calendar-sync` is the optional Cloud Run backend. Calendar
`events.watch` notifications go to its HTTPS webhook. It waits five quiet
seconds, advances per-calendar sync tokens, and refreshes affected event
windows into Firestore. Cloud Tasks handles the delayed refresh; Cloud
Scheduler runs reconciliation and channel renewal every six hours. Both the
web app and the Kindle can read that snapshot without polling the Calendar API.

The deploy guide is
[`services/calendar-sync/README.md`](services/calendar-sync/README.md). The
existing Apps Script endpoint remains available as a rollback path.

## Kindle Paperwhite 1 display

`public/kindle.html` is a deliberately old-fashioned Kindle page: no React,
framework, modules, `fetch`, promises, SVG, flexbox, or grid. It is copied
unchanged into `dist` by Vite and will be published at
`/what-am-i-doing/kindle.html` on the next GitHub Pages deployment.

The Kindle page polls a JSONP endpoint every 10 seconds and updates the
countdown client-side. With the sync backend, set `exec` to
`<Cloud-Run-URL>/kindle/events`; without it, the legacy Apps Script endpoint
still works. JSONP keeps the page compatible with the PW1's old browser.
The launcher can also copy `kindle.html` onto the Kindle and open it as a
local file, avoiding GitHub Pages TLS on the device; configuration can live
in the URL fragment so the access key is not sent in the static-page HTTP
request.

Legacy Apps Script setup, retained for rollback:

1. Commit and push this repository so `kindle.html` reaches GitHub Pages.
2. Open <https://script.google.com/home/projects/create> while signed in to
   the Google account whose calendar should be displayed.
3. Replace the editor contents with `apps-script/Code.gs`. In project
   settings, enable **Show appsscript.json**, then replace that manifest with
   `apps-script/appsscript.json`; this keeps the authorization read-only.
4. Set `ACCESS_KEY` to a long random alphanumeric string. Deploy as a web
   app. Execute as **Me**; access **Anyone**. Authorize Calendar access.
   “Anyone” means no Google login; the random key is the access control.
   Anyone with the complete URL can read the agenda, so treat it as a secret.
5. Verify in a normal browser:
   `<web-app-url>?key=<ACCESS_KEY>&demo=1` should return JSON.
6. Build the Kindle URL as:
   `https://phoebejaffe.github.io/what-am-i-doing/kindle.html#exec=<url-encoded-web-app-url>&key=<ACCESS_KEY>`
   Add `&demo=1` while testing without real events.
7. To use multiple calendars, open `<web-app-url>?key=<ACCESS_KEY>&list=1`,
   copy desired IDs into `CALENDAR_IDS`, save a new version, and redeploy.

The endpoint defaults to the primary calendar. The page is designed for the
PW1's roughly 758×1024 portrait display and ES5-era WebKit engine. It
shows exact event ranges, countdowns with seconds, future events up to
eight hours ahead, and a 90-minute timeline (30 minutes back, 60 ahead)
aligned to quarter-hour boundaries. A top-right control switches between the
classic layout and the large-type layout; the choice persists on the device.
Live data updates every 10 seconds without
reloading the page. Events with identical titles and exact start/end
times appear once, including duplicates across selected calendars. The page
marks events `P:` for Phoebe, `M:` for Masumi, and `PM:` when the merged
event appears on both calendars.

## Data flow

- With the backend configured, the calendar picker reads its list from Cloud
  Run. Without it, the browser reads `calendarList.list` directly. Selection
  persists in `localStorage` as `waid.calendars`; the auth session is
  `waid.google-session`.
- With the backend configured, Calendar `events.list` calls happen after
  push notifications and during six-hour reconciliation, not on every
  display poll. Without it, the browser falls back to direct Calendar reads.
- The web app checks its configured source every 10 seconds and on focus or
  visibility return. Kindle keeps its 10-second JSONP poll.
- Signing out keeps the saved calendar selection.

## Deploy (GitHub Pages)

Pushes to `main` build and publish to
<https://phoebejaffe.github.io/what-am-i-doing/> via
`.github/workflows/deploy.yml`. The workflow sets `VITE_BASE` to the repo
path and injects `VITE_GOOGLE_CLIENT_ID` (public, not a secret), so no
`.env` or OAuth secrets are needed in CI. Set the GitHub Actions repository
variable `CALENDAR_SYNC_URL` to the Cloud Run service URL so the published
site uses the shared snapshot. For sign-in to work on the deployed site,
`https://phoebejaffe.github.io` must be added under Authorized JavaScript
origins on the OAuth client — same console step as localhost.

## Future improvements

### Custom domain

Both of these were verified available (as of Dec 2026) but not yet
purchased:

- **wtfamidoing.app** — ~$11 first year at Namecheap, renews ~$18/yr
- **wtfamido.ing** — ~$13/yr flat at Namecheap (the `.ing` completes the
  name: "wtf am I doing")

Setup once one is bought:

1. Change `VITE_BASE` in `.github/workflows/deploy.yml` from
   `/what-am-i-doing/` to `/` — custom domains serve from the root.
2. Add a `CNAME` file with the domain so it persists across deploys.
3. DNS at the registrar: `A` records for the apex to GitHub's IPs
   (`185.199.108.153`, `.109.153`, `.110.153`, `.111.153`), optional
   `CNAME` for `www` → `phoebejaffe.github.io`.
4. Repo → Settings → Pages: enter the custom domain, wait for the DNS
   check, enable "Enforce HTTPS".
5. Add `https://<domain>` to Authorized JavaScript origins on the Google
   OAuth client — without this, sign-in breaks on the custom domain.
