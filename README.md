# What Am I Doing?

A full-screen, glanceable "what should I be doing right now" display: it
reads your Google Calendar events for today and renders the current,
previous, and upcoming events next to a clock-style progress ring — styled
after the Time Block iOS Live Activity (`time-block/ios/App/TimeBlockWidget/TimeBlockLiveActivity.swift`).

## Layout

- **Left:** the day's agenda. Each row shows `start – end` and the title,
  or just the start time when end times are off in settings. The current
  event is large and white; past/upcoming events are gray.
  Between events a "Free until …" row fills the current slot; all-day
  events pin to the top.
- **Right:** a circular progress ring that fills clockwise through the
  current event (soonest-ending if several overlap), with the remaining
  time counting down inside it. Between events it dims and counts down to
  the next start.
- **Bottom sliver:** a linear-time bar of the window **now −1h … +3h**.
  Every event is a rect positioned by absolute time, colored by its
  calendar, with the elapsed portion filled brighter. Overlapping events
  pack into lanes; hour ticks and a white now-line mark the timeline.

## Run

```bash
cp .env.example .env   # set VITE_GOOGLE_CLIENT_ID
npm install
npm run dev            # http://localhost:3470
```

`?demo` in the URL skips auth and renders fake events for development.

### Google OAuth

Uses the same OAuth **Web application** client as Time Block (same GCP
project `time-blocker-502417`), with its two read scopes:

- `https://www.googleapis.com/auth/calendar.events.readonly`
- `https://www.googleapis.com/auth/calendar.calendarlist.readonly`

The client only accepts registered **Authorized JavaScript origins**, so
this app's dev origin must be added at
https://console.cloud.google.com/apis/credentials (edit the OAuth client):

- `http://localhost:3470`
- `http://127.0.0.1:3470`

Auth is the GIS token-client (implicit) flow — **no backend**. Tokens live
~1h and are silently re-requested before expiry while the Google session
is alive. A 401/403 from the Calendar API drops back to the sign-in
screen.

## Data flow

- `calendarList.list` → calendar picker (selection persists in
  `localStorage` as `waid.calendars`; the signed-in flag is
  `waid.signed-in`).
- `events.list` per selected calendar over [today 00:00, +48h),
  `singleEvents=true` to expand recurring events.
- **Freshness:** repolled every 10s plus on window focus / visibility
  return. True push (`events.watch`) needs a public HTTPS webhook — a
  server this app doesn't have — so fast polling is the compromise.
- Signing out keeps the saved calendar selection.

## Deploy (GitHub Pages)

Pushes to `main` build and publish to
<https://phoebejaffe.github.io/what-am-i-doing/> via
`.github/workflows/deploy.yml`. The workflow sets `VITE_BASE` to the repo
path and injects `VITE_GOOGLE_CLIENT_ID` (public, not a secret), so no
`.env` or secrets are needed in CI. For sign-in to work on the deployed
site, `https://phoebejaffe.github.io` must be added under Authorized
JavaScript origins on the OAuth client — same console step as localhost.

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
