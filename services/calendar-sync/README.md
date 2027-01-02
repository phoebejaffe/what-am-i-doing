# Calendar sync backend

This Cloud Run service receives Google Calendar push notifications, waits for
a five-second quiet period, refreshes a four-day event window, and stores the
result in Firestore. The web app reads it with its Google access token. The
Kindle reads the same snapshot through a JSONP endpoint.

The service runs as the project service account. Share each calendar with
that account and grant **See all event details**. Do not download a service
account key.

## Configuration

The deployed project uses `kindle-screen` in `us-west1` and the runtime
identity `calendar-sync-runtime@kindle-screen.iam.gserviceaccount.com`.

Copy `env.example.yaml` to the ignored `env.yaml`, then set:

- `CALENDAR_IDS` to the two calendar IDs configured for this display.
- `ALLOWED_GOOGLE_EMAILS` to the Google accounts allowed to read the web
  snapshot.
- `KINDLE_RSVP_EMAIL` to the allowed account whose RSVP status should control
  declined/tentative filtering on the Kindle. It defaults to the first
  allowed email.
- `WEB_OAUTH_CLIENT_ID` to the public Web client ID in the Pages workflow.

The runtime identity requests only `calendar.events.readonly` and
`calendar.calendars.readonly`. The latter is used once to obtain each
calendar's display name.

Keep `env.yaml` and the secret values out of Git. `PUBLIC_URL` stays empty on
the first deployment and is set to the generated Cloud Run URL afterward.

## Deploy

Run these commands from the repository root after signing in with your own
Google Cloud account:

```bash
PROJECT_ID=kindle-screen
REGION=us-west1
RUNTIME_SA=calendar-sync-runtime@kindle-screen.iam.gserviceaccount.com

cp services/calendar-sync/env.example.yaml services/calendar-sync/env.yaml
# Edit env.yaml as described above.

gcloud services enable \
  calendar-json.googleapis.com \
  run.googleapis.com \
  cloudtasks.googleapis.com \
  cloudscheduler.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  iamcredentials.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  --project="$PROJECT_ID"

gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$RUNTIME_SA" \
  --role="roles/datastore.user"
gcloud projects add-iam-policy-binding "$PROJECT_ID" \
  --member="serviceAccount:$RUNTIME_SA" \
  --role="roles/cloudtasks.enqueuer"
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --project="$PROJECT_ID" \
  --member="serviceAccount:$RUNTIME_SA" \
  --role="roles/iam.serviceAccountUser"

for secret in calendar-sync-kindle-key calendar-sync-admin-token; do
  gcloud secrets create "$secret" \
    --replication-policy=automatic \
    --project="$PROJECT_ID"
  openssl rand -hex 32 | tr -d '\n' |
    gcloud secrets versions add "$secret" \
      --data-file=- \
      --project="$PROJECT_ID"
  gcloud secrets add-iam-policy-binding "$secret" \
    --member="serviceAccount:$RUNTIME_SA" \
    --role="roles/secretmanager.secretAccessor" \
    --project="$PROJECT_ID"
done

gcloud tasks queues create calendar-sync-refresh \
  --location="$REGION" \
  --max-concurrent-dispatches=1 \
  --project="$PROJECT_ID"

gcloud run deploy calendar-sync \
  --source=services/calendar-sync \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --service-account="$RUNTIME_SA" \
  --allow-unauthenticated \
  --env-vars-file=services/calendar-sync/env.yaml \
  --set-secrets="KINDLE_ACCESS_KEY=calendar-sync-kindle-key:latest,ADMIN_TOKEN=calendar-sync-admin-token:latest" \
  --memory=512Mi \
  --cpu=1 \
  --max-instances=2 \
  --timeout=300

SERVICE_URL="$(
  gcloud run services describe calendar-sync \
    --project="$PROJECT_ID" \
    --region="$REGION" \
    --format='value(status.url)'
)"
gcloud run services update calendar-sync \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --update-env-vars="PUBLIC_URL=$SERVICE_URL"
```

The Cloud Run service is publicly reachable so Google can deliver webhooks
and the Kindle can use JSONP. Each route has its own check: Calendar channel
token for webhooks, Google OAuth for the web app, a key for the Kindle, an
admin secret for bootstrap, and a Cloud Tasks OIDC token for delayed jobs.
The Kindle key is sent in a query string because the PW1 uses JSONP. Restrict
Cloud Logging access to trusted project users.

Bootstrap the initial snapshot and notification channels:

```bash
ADMIN_TOKEN="$(
  gcloud secrets versions access latest \
    --secret=calendar-sync-admin-token \
    --project="$PROJECT_ID"
)"
curl --fail --silent --show-error \
  --request POST \
  --config <(printf 'header = "X-Admin-Token: %s"\n' "$ADMIN_TOKEN") \
  "$SERVICE_URL/admin/bootstrap"
unset ADMIN_TOKEN
```

Create one six-hour maintenance job. It reconciles missed notifications and
renews channels before they expire:

```bash
gcloud scheduler jobs create http calendar-sync-maintenance \
  --project="$PROJECT_ID" \
  --location="$REGION" \
  --schedule="0 */6 * * *" \
  --time-zone="America/Los_Angeles" \
  --uri="$SERVICE_URL/admin/maintain" \
  --http-method=POST \
  --oidc-service-account-email="$RUNTIME_SA" \
  --oidc-token-audience="$SERVICE_URL" \
  --attempt-deadline=300s
```

Check that `curl "$SERVICE_URL/health"` returns `{"ok":true}`. The bootstrap
call should return the two channel expirations and a refreshed snapshot. If
Calendar returns 403, check that both calendars are shared with the runtime
service account.

## Connect the displays

For the web app, add a GitHub Actions repository variable named
`CALENDAR_SYNC_URL` with the base Cloud Run URL, without a trailing slash.
Push the workflow change and rebuild the Pages site. The app will clear an
old session that lacks `openid` and `email`, then prompt the user to sign in
again.

For the Kindle relay, read the generated key with:

```bash
gcloud secrets versions access latest \
  --secret=calendar-sync-kindle-key \
  --project=kindle-screen
```

Set the Apps Script project's `KINDLE_ACCESS_KEY` script property to that
secret and its `CLOUD_RUN_URL` property to the service origin. Set the
Kindle launch URL's `exec` value to the Apps Script deployment URL and its
`key` value to the same secret. The relay forwards the key in the
`X-Kindle-Access-Key` header. Keep the key in Secret Manager, Apps Script
properties, and the Kindle's local launcher configuration, not in this
repository.

## Behavior and limits

- A Calendar notification increments a generation and enqueues a task for
  five seconds later. Older tasks become no-ops, so a burst normally causes
  one refresh.
- Firestore stores one `syncToken` per calendar. The backend advances it with
  an unbounded `singleEvents=false` incremental request; it does not combine
  that token with `timeMin`/`timeMax`, which Calendar forbids. On changes it
  rebuilds the affected calendar's expanded four-day window with
  `singleEvents=true`. A 410 response triggers a new full sync. The token and
  rebuilt snapshot are committed together, so a failed snapshot read cannot
  advance the checkpoint.
- A six-hour reconciliation also rebuilds the bounded windows so events
  naturally entering the rolling horizon appear even if they were not
  edited. Expanded reads page if the window has more than 2,500 events.
  The shared snapshot keeps at most 500 events and deduplicates exact
  title/start/end matches, merging their calendar IDs and names so displays
  can mark events as belonging to one or both calendars.
- The six-hour maintenance job reconciles missed push alerts and renews
  channels within 36 hours of expiration.
- Display polls read Firestore, not Calendar. Firestore stores one snapshot
  document. The website reads Google Calendar directly and does not use it.
  Apps Script shares one cached snapshot across all Kindles, refreshing it
  every 30 seconds by day and every 60 seconds from 1 AM to 6 AM Pacific.
- The shared Kindle relay is about 2,580 snapshot reads and Cloud Run
  requests per day, or about 77,400 requests per month. One Kindle still
  calls Apps Script every 10 seconds; additional Kindles increase Apps Script
  executions, not the normal Cloud Run fetch rate.
- About 2,580 Apps Script URL Fetch calls per day is below the consumer
  account quota of 20,000 per day. The quota is shared with other scripts;
  cache eviction or upstream errors can cause extra fetches.
- Each Kindle still invokes the Apps Script web app every 10 seconds, or
  about 8,640 executions per day per device. Apps Script allows 30
  simultaneous executions per user, so the shared cache scales Cloud Run
  reads but does not make the web-app front door unlimited.
- Cloud Run gzip-compresses JSON and JSONP snapshots larger than 1 KiB when
  the client accepts gzip. The Apps Script relay requests gzip and decodes it
  before returning JSONP to the Kindle.
- Cloud Run internet egress has a separate 1 GiB monthly free allowance in
  North America. Gzip reduces snapshot egress, but actual charges still
  depend on compressed response sizes and other project traffic. The deployed
  Kindle JSONP response measured about 2.7 KiB compressed, which at the relay
  schedule above is about 0.2 GiB/month. Larger snapshots or other project
  traffic can exceed the allowance.
- `services/calendar-sync/test` covers date conversion, deduplication,
  authorization checks, debouncing, and API request construction.
