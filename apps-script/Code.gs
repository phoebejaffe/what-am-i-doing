/**
 * Kindle-optimized Google Calendar JSONP endpoint.
 *
 * Google Apps Script cannot serve unsanitized text/html through
 * ContentService, and HtmlService wraps output in a modern sandboxed shell.
 * For the first-generation Paperwhite we therefore serve only compact JSONP;
 * public/kindle.html in the GitHub Pages site performs simple ES5 rendering.
 */

var ACCESS_KEY = 'CHANGE_ME_LONG_RANDOM_STRING';

// Empty means the default calendar. Use ?key=...&list=1 after deployment to
// see calendar names/ids, then paste ids here for a multi-calendar display.
var CALENDAR_IDS = [
  // 'primary',
  // 'example@group.calendar.google.com',
];

// Expire before the Kindle's 10-second request so that request gets a fresh snapshot.
var CALENDAR_CACHE_SECONDS = 7;
var EVENT_LOOKBACK_HOURS = 24;
var EVENT_LOOKAHEAD_HOURS = 24;
var CACHE_KEY = 'waid-kindle-events-v5';

function doGet(e) {
  var params = e && e.parameter ? e.parameter : {};

  if (!ACCESS_KEY || ACCESS_KEY === 'CHANGE_ME_LONG_RANDOM_STRING') {
    return outputObject_({
      ok: false,
      error: 'Kindle display is not configured. Set ACCESS_KEY, save a version, and redeploy.'
    }, params);
  }
  if (params.key !== ACCESS_KEY) {
    return outputObject_({ ok: false, error: 'Missing or incorrect access key.' }, params);
  }

  try {
    if (params.list === '1') {
      return outputObject_({ ok: true, now: new Date().getTime(), calendars: calendarList_() }, params);
    }

    var now = new Date();
    var events = params.demo === '1' ? demoEvents_(now) : getEventsSnapshot_(now);
    return outputObject_({
      ok: true,
      now: now.getTime(),
      cacheSeconds: CALENDAR_CACHE_SECONDS,
      events: events
    }, params);
  } catch (err) {
    return outputObject_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    }, params);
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
