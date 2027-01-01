/**
 * Kindle-compatible JSONP endpoint.
 *
 * Google Apps Script cannot serve unsanitized text/html through
 * ContentService, and HtmlService wraps output in a modern sandboxed shell.
 * For the first-generation Paperwhite this script serves JSONP. When
 * CLOUD_RUN_URL is configured, it relays the shared Firestore snapshot.
 * Without that property, it falls back to direct Calendar reads.
 */

// Empty means the default calendar. Use ?key=...&list=1 after deployment to
// see calendar names/ids, then paste ids here for a multi-calendar display.
var CALENDAR_IDS = [
  // 'primary',
  // 'example@group.calendar.google.com',
];

// The legacy direct-Calendar fallback expires before the Kindle's 10-second
// poll so each request gets a fresh result.
var CALENDAR_CACHE_SECONDS = 7;
var EVENT_LOOKBACK_HOURS = 24;
var EVENT_LOOKAHEAD_HOURS = 24;
var CACHE_KEY = 'waid-kindle-events-v5';
var CLOUD_RUN_CACHE_KEY = 'waid-cloud-run-snapshot-v1';
var PAYLOAD_CACHE_KEY = 'waid-kindle-payload-v1';
var PAYLOAD_CACHE_SECONDS = 60;
var PAYLOAD_URL = 'https://phoebejaffe.github.io/what-am-i-doing/kindle-payload.js';

function doGet(e) {
  var params = e && e.parameter ? e.parameter : {};
  var accessKey = scriptProperty_('KINDLE_ACCESS_KEY');

  if (!accessKey) {
    return outputObject_({
      ok: false,
      error: 'Kindle display is not configured.'
    }, params);
  }
  if (params.key !== accessKey) {
    return outputObject_({ ok: false, error: 'Missing or incorrect access key.' }, params);
  }

  var usingCloudRun = false;
  try {
    if (params.waidPage === '1') {
      var payloadText;
      try {
        payloadText = kindlePayloadText_();
      } catch (payloadError) {
        Logger.log('WAID_PAYLOAD_FAILURE ' + relayErrorCode_(payloadError));
        payloadText = 'setTimeout(function(){window.location.reload()},60000);';
      }
      return outputJsText_(payloadText);
    }

    if (params.list === '1') {
      return outputObject_({ ok: true, now: new Date().getTime(), calendars: calendarList_() }, params);
    }

    var now = new Date();
    if (params.demo === '1') {
      return outputObject_({
        ok: true,
        now: now.getTime(),
        cacheSeconds: CALENDAR_CACHE_SECONDS,
        events: demoEvents_(now)
      }, params);
    }

    var cloudRunUrl = scriptProperty_('CLOUD_RUN_URL');
    if (cloudRunUrl) {
      usingCloudRun = true;
      return outputObject_(cloudRunSnapshot_(cloudRunUrl, accessKey), params);
    }

    return outputObject_({
      ok: true,
      now: now.getTime(),
      cacheSeconds: CALENDAR_CACHE_SECONDS,
      events: getEventsSnapshot_(now)
    }, params);
  } catch (err) {
    if (usingCloudRun) {
      Logger.log('WAID_RELAY_FAILURE ' + relayErrorCode_(err));
    }
    return outputObject_({
      ok: false,
      error: usingCloudRun
        ? 'Calendar snapshot is temporarily unavailable.'
        : String(err && err.message ? err.message : err)
    }, params);
  }
}

function diagnoseCloudRunRelay() {
  ScriptApp.requireScopes(ScriptApp.AuthMode.FULL, [
    'https://www.googleapis.com/auth/script.external_request'
  ]);
  try {
    CacheService.getScriptCache().remove(CLOUD_RUN_CACHE_KEY);
    var snapshot = fetchCloudRunSnapshot_(
      scriptProperty_('CLOUD_RUN_URL'),
      scriptProperty_('KINDLE_ACCESS_KEY')
    );
    var result = 'PASS status=200 events=' + snapshot.events.length;
    Logger.log('WAID_RELAY_DIAGNOSTIC ' + result);
    return result;
  } catch (err) {
    var result = 'FAIL ' + relayErrorCode_(err);
    Logger.log('WAID_RELAY_DIAGNOSTIC ' + result);
    return result;
  }
}

function relayError_(code) {
  var error = new Error(code);
  error.waidCode = code;
  return error;
}

function relayErrorCode_(error) {
  if (error && /^[a-z0-9_]+$/.test(String(error.waidCode || ''))) {
    return String(error.waidCode);
  }
  var message = String(error && error.message ? error.message : error);
  return /authorization|permission|scope/i.test(message)
    ? 'external_request_not_authorized'
    : 'relay_unclassified';
}

function scriptProperty_(name) {
  return String(PropertiesService.getScriptProperties().getProperty(name) || '');
}

function outputJsText_(text) {
  return ContentService.createTextOutput(text)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function kindlePayloadText_() {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(PAYLOAD_CACHE_KEY);
  if (cached) return cached;

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(8000);
  } catch (err) {
    throw relayError_('cache_lock_timeout');
  }
  try {
    cached = cache.get(PAYLOAD_CACHE_KEY);
    if (cached) return cached;

    var response = UrlFetchApp.fetch(PAYLOAD_URL, { muteHttpExceptions: true });
    var status = response.getResponseCode();
    if (status !== 200) {
      throw relayError_('payload_upstream_' + status);
    }
    var text = response.getContentText();
    try {
      cache.put(PAYLOAD_CACHE_KEY, text, PAYLOAD_CACHE_SECONDS);
    } catch (ignored) {
      // Cache size limits should not prevent payload delivery.
    }
    return text;
  } finally {
    lock.releaseLock();
  }
}

function outputObject_(object, params) {
  var json = JSON.stringify(object);
  var callback = params && params.callback ? String(params.callback) : '';
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function cloudRunSnapshot_(baseUrl, accessKey) {
  var cache;
  try {
    cache = CacheService.getScriptCache();
  } catch (err) {
    throw relayError_('cache_unavailable');
  }
  var snapshot = readCloudRunCache_(cache);
  if (snapshot) return withFreshNow_(snapshot);

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(8000);
  } catch (err) {
    throw relayError_('cache_lock_timeout');
  }
  try {
    snapshot = readCloudRunCache_(cache);
    if (snapshot) return withFreshNow_(snapshot);

    snapshot = fetchCloudRunSnapshot_(baseUrl, accessKey);
    try {
      cache.put(
        CLOUD_RUN_CACHE_KEY,
        JSON.stringify(snapshot),
        snapshotPollSeconds_()
      );
    } catch (ignored) {
      // Cache size limits should not prevent the Kindle from getting events.
    }
    return withFreshNow_(snapshot);
  } finally {
    lock.releaseLock();
  }
}

function cloudRunResponseText_(response) {
  var body = response.getContentText();
  if (body.indexOf('waidRelayCallback(') === 0) return body;

  var headers = response.getHeaders();
  var contentEncoding = '';
  for (var name in headers) {
    if (name.toLowerCase() === 'content-encoding') {
      contentEncoding = String(headers[name]);
      break;
    }
  }
  if (/\bgzip\b/i.test(contentEncoding)) {
    try {
      return Utilities.ungzip(response.getBlob()).getDataAsString();
    } catch (err) {
      throw relayError_('cloud_run_gzip_decode_failed');
    }
  }
  return body;
}

function readCloudRunCache_(cache) {
  var cached = cache.get(CLOUD_RUN_CACHE_KEY);
  if (!cached) return null;
  try {
    var snapshot = JSON.parse(cached);
    if (snapshot && snapshot.ok === true &&
        typeof snapshot.now === 'number' && Array.isArray(snapshot.events)) {
      return snapshot;
    }
  } catch (ignored) {
    // Discard malformed cache data and refresh it from Cloud Run.
  }
  cache.remove(CLOUD_RUN_CACHE_KEY);
  return null;
}

function withFreshNow_(snapshot) {
  snapshot.now = new Date().getTime();
  return snapshot;
}

function snapshotPollSeconds_() {
  var pacificTime = Number(
    Utilities.formatDate(new Date(), 'America/Los_Angeles', 'HHmm')
  );
  return pacificTime >= 100 && pacificTime < 600 ? 60 : 30;
}

function fetchCloudRunSnapshot_(baseUrl, accessKey) {
  baseUrl = String(baseUrl).replace(/\/+$/, '');
  var legacyRunAppUrl = /^https:\/\/[A-Za-z0-9-]+\.a\.run\.app$/.test(baseUrl);
  var regionalRunAppUrl =
    /^https:\/\/[A-Za-z0-9-]+\.[A-Za-z0-9-]+\.run\.app$/.test(baseUrl);
  if (!legacyRunAppUrl && !regionalRunAppUrl) {
    throw relayError_('cloud_run_url_invalid');
  }

  var response;
  try {
    response = UrlFetchApp.fetch(
      baseUrl + '/kindle/events?callback=waidRelayCallback',
      {
        method: 'get',
        headers: {
          'X-Kindle-Access-Key': accessKey,
          'Accept-Encoding': 'gzip'
        },
        muteHttpExceptions: true,
        followRedirects: false,
        validateHttpsCertificates: true
      },
    );
  } catch (err) {
    var message = String(err && err.message ? err.message : err);
    throw relayError_(
      /authorization|permission|scope/i.test(message)
        ? 'external_request_not_authorized'
        : 'urlfetch_failed'
    );
  }
  var status = response.getResponseCode();
  if (status !== 200) {
    throw relayError_('upstream_http_' + status);
  }

  var body = cloudRunResponseText_(response);
  var match = /^waidRelayCallback\(([\s\S]*)\);$/.exec(body);
  if (!match) {
    throw relayError_('cloud_run_response_not_jsonp');
  }

  var snapshot;
  try {
    snapshot = JSON.parse(match[1]);
  } catch (err) {
    throw relayError_('cloud_run_invalid_json');
  }
  if (!snapshot || snapshot.ok !== true ||
      typeof snapshot.now !== 'number' || !Array.isArray(snapshot.events)) {
    throw relayError_('cloud_run_invalid_snapshot');
  }
  return snapshot;
}

function selectedCalendars_() {
  var calendars = [];
  var i;
  if (CALENDAR_IDS.length) {
    for (i = 0; i < CALENDAR_IDS.length; i++) {
      var cal = CALENDAR_IDS[i] === 'primary'
        ? CalendarApp.getDefaultCalendar()
        : CalendarApp.getCalendarById(CALENDAR_IDS[i]);
      if (cal) calendars.push(cal);
    }
    return calendars;
  }
  return [CalendarApp.getDefaultCalendar()];
}

function getEventsSnapshot_(now) {
  var cache = CacheService.getScriptCache();
  var cached = cache.get(CACHE_KEY);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (ignored) {
      cache.remove(CACHE_KEY);
    }
  }

  var start = new Date(now.getTime() - EVENT_LOOKBACK_HOURS * 3600000);
  var end = new Date(now.getTime() + EVENT_LOOKAHEAD_HOURS * 3600000);
  var calendars = selectedCalendars_();
  var events = [];

  for (var c = 0; c < calendars.length; c++) {
    var calendar = calendars[c];
    var calendarName = calendar.getName();
    var items = calendar.getEvents(start, end);
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.getMyStatus() === CalendarApp.GuestStatus.NO) continue;
      var itemStart = item.getStartTime().getTime();
      var itemEnd = item.getEndTime().getTime();
      if (!(itemEnd > itemStart)) continue;
      events.push({
        title: item.getTitle() || '(no title)',
        calendar: calendarName,
        calendarId: calendar.getId(),
        start: itemStart,
        end: itemEnd,
        allDay: item.isAllDayEvent()
      });
    }
  }

  events = dedupeEvents_(events);
  events.sort(function(a, b) {
    return a.start - b.start || a.end - b.end;
  });

  // Keep the payload comfortably below CacheService's item-size limit.
  if (events.length > 100) events = events.slice(0, 100);
  cache.put(CACHE_KEY, JSON.stringify(events), CALENDAR_CACHE_SECONDS);
  return events;
}

function appendUnique_(values, value) {
  if (value && values.indexOf(value) === -1) values.push(value);
}

function collectCalendarValues_(event, pluralKey, singularKey) {
  var values = [];
  var plural = event[pluralKey];
  if (plural) {
    for (var i = 0; i < plural.length; i++) appendUnique_(values, plural[i]);
  }
  appendUnique_(values, event[singularKey]);
  return values;
}

function mergeEventCalendars_(target, source) {
  var ids = [];
  var names = [];
  var values = collectCalendarValues_(target, 'calendarIds', 'calendarId')
    .concat(collectCalendarValues_(source, 'calendarIds', 'calendarId'));
  for (var i = 0; i < values.length; i++) appendUnique_(ids, values[i]);
  values = collectCalendarValues_(target, 'calendars', 'calendar')
    .concat(collectCalendarValues_(source, 'calendars', 'calendar'));
  for (i = 0; i < values.length; i++) appendUnique_(names, values[i]);
  target.calendarIds = ids;
  target.calendars = names;
}

function dedupeEvents_(events) {
  var seen = {};
  var unique = [];
  for (var i = 0; i < events.length; i++) {
    var event = events[i];
    var key = JSON.stringify([event.title, event.start, event.end]);
    if (seen[key]) {
      mergeEventCalendars_(seen[key], event);
      continue;
    }
    mergeEventCalendars_(event, {});
    seen[key] = event;
    unique.push(event);
  }
  return unique;
}

function calendarList_() {
  var all = CalendarApp.getAllCalendars();
  var result = [];
  for (var i = 0; i < all.length; i++) {
    result.push({ name: all[i].getName(), id: all[i].getId() });
  }
  return result;
}

function demoEvents_(now) {
  var base = new Date(now.getTime());
  base.setSeconds(0, 0);
  var t = base.getTime();
  return [
    {
      title: 'Morning focus',
      calendar: 'Demo',
      calendarId: 'demo',
      start: t - 22 * 60000,
      end: t + 38 * 60000,
      allDay: false
    },
    {
      title: 'Lunch',
      calendar: 'Demo',
      calendarId: 'demo',
      start: t + 90 * 60000,
      end: t + 150 * 60000,
      allDay: false
    },
    {
      title: 'Errands',
      calendar: 'Demo',
      calendarId: 'demo',
      start: t + 180 * 60000,
      end: t + 240 * 60000,
      allDay: false
    }
  ];
}
