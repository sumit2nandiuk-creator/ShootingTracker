'use strict';

const crypto = require('crypto');

const TIME_ZONE = 'Asia/Kolkata';
const TOKEN_BYTES = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;
const SEQUENCE_EPOCH_MS = Date.UTC(2025, 0, 1);

/** Asia/Kolkata has no daylight saving, so one STANDARD component is enough. */
const VTIMEZONE_LINES = Object.freeze([
  'BEGIN:VTIMEZONE',
  `TZID:${TIME_ZONE}`,
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0530',
  'TZOFFSETTO:+0530',
  'TZNAME:IST',
  'END:STANDARD',
  'END:VTIMEZONE'
]);

const STATUS_LABELS = Object.freeze({
  planned: 'Planned',
  completed: 'Completed'
});

const PAYMENT_LABELS = Object.freeze({
  paid: 'Paid',
  partial: 'Partial',
  unpaid: 'Unpaid'
});

const moneyFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
});

/** Generate an unguessable 192-bit URL-safe subscription token. */
function generateFeedToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Reject malformed tokens before hitting the database. */
function isValidFeedToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/** Compute a strong quoted ETag for conditional calendar polling. */
function computeFeedEtag(ics) {
  const hash = crypto.createHash('sha256').update(ics, 'utf8').digest('base64url').slice(0, 27);
  return `"${hash}"`;
}

/**
 * Turn a raw User-Agent header into a short privacy-safe calendar client label.
 * Never stores the raw User-Agent string in the database.
 */
function classifyCalendarClient(userAgent) {
  const ua = String(userAgent || '').trim().toLowerCase();
  if (!ua) return null;
  if (ua.includes('google-calendar-importer') || ua.includes('google calendar') || ua.includes('googlebot') || ua.includes('google')) {
    return 'Google Calendar';
  }
  if (
    ua.includes('calendaragent') ||
    ua.includes('dataaccessd') ||
    ua.includes('calendarkit') ||
    ua.includes('ical/') ||
    ua.includes('cfnetwork') ||
    ua.includes('darwin/') ||
    ua.includes('coredata')
  ) {
    return 'Apple Calendar';
  }
  if (ua.includes('outlook') || ua.includes('microsoft') || ua.includes('exchange') || ua.includes('office')) {
    return 'Outlook';
  }
  if (ua.includes('thunderbird') || ua.includes('lightning')) {
    return 'Thunderbird';
  }
  if (ua.includes('mozilla/') || ua.includes('chrome/') || ua.includes('safari/') || ua.includes('firefox/') || ua.includes('edg/')) {
    return 'Browser';
  }
  if (ua.includes('curl/') || ua.includes('wget/') || ua.includes('python') || ua.includes('node')) {
    return 'Script / test';
  }
  return 'Calendar app';
}

/**
 * Return true when a shoot originally came from an inbound iCloud / Google
 * `.ics` calendar import rather than being created inside Financial Tracker.
 */
function isCalendarImportedShoot(shoot) {
  const extra = shoot && shoot.extra;
  if (extra && typeof extra === 'object' && (extra.ical_source === 'calendar_url' || extra.ical_uid)) {
    return true;
  }
  return typeof (shoot && shoot.dedupe_hash) === 'string' && shoot.dedupe_hash.startsWith('ical:');
}

/**
 * Build a live RFC 5545 iCalendar (.ics) subscription feed from an account's
 * current rows.
 *
 * Always emits a valid VCALENDAR even when `rows` is empty, so subscribing
 * clients remove the final remaining event cleanly instead of failing on an
 * empty HTTP response. Each event carries a stable `UID` (`<id>@shootingtracker`)
 * plus `LAST-MODIFIED` and a monotonic `SEQUENCE` derived from `updated_at` so
 * edits update in place across Apple Calendar, Google Calendar, and Outlook.
 *
 * @param {object[]} rows shoots from {@link ShootRepository.findAllByOwner}
 * @param {{ calName?: string, includePrivate?: boolean, excludeImported?: boolean, now?: Date }} [options]
 * @returns {string} RFC 5545 ICS text with CRLF endings and 75-octet folding
 */
function buildCalendarFeedIcs(
  rows = [],
  { calName = 'Financial Tracker Schedule', includePrivate = false, excludeImported = false, now = new Date() } = {}
) {
  const sorted = [...rows]
    .filter((row) => datePart(row && row.shoot_date))
    .filter((row) => !(excludeImported && isCalendarImportedShoot(row)))
    .sort((a, b) => {
      const da = datePart(a.shoot_date);
      const db = datePart(b.shoot_date);
      if (da !== db) return da < db ? -1 : 1;
      return (Number(a.id) || 0) - (Number(b.id) || 0);
    });

  const fallbackStamp = formatUtcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IncomeTracker//Calendar Feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(cleanSingleLine(calName) || 'Financial Tracker Schedule')}`,
    `X-WR-TIMEZONE:${TIME_ZONE}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...VTIMEZONE_LINES,
    ...sorted.flatMap((shoot) => eventLines(shoot, { includePrivate: Boolean(includePrivate), fallbackStamp, now })),
    'END:VCALENDAR'
  ];

  return lines.flatMap(foldLine).join('\r\n') + '\r\n';
}

function eventLines(shoot, { includePrivate, fallbackStamp, now }) {
  const { start, end, allDay } = eventStartEnd(shoot);
  const modifiedDate = parseTimestamp(shoot.updated_at) || parseTimestamp(shoot.created_at) || now;
  const modifiedStamp = formatUtcStamp(modifiedDate) || fallbackStamp;
  const sequence = Math.max(0, Math.floor((modifiedDate.getTime() - SEQUENCE_EPOCH_MS) / 1000));

  const lines = [
    'BEGIN:VEVENT',
    `UID:${shoot.id != null ? `${shoot.id}@shootingtracker` : fallbackUid(shoot)}`,
    `DTSTAMP:${modifiedStamp}`,
    `LAST-MODIFIED:${modifiedStamp}`,
    `SEQUENCE:${sequence}`,
    allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART;TZID=${TIME_ZONE}:${start}`,
    allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND;TZID=${TIME_ZONE}:${end}`,
    `SUMMARY:${escapeText(eventTitle(shoot))}`,
    'STATUS:CONFIRMED',
    'TRANSP:OPAQUE'
  ];

  const location = [shoot.venue, shoot.location].filter(Boolean).join(', ');
  if (location) lines.push(`LOCATION:${escapeText(location)}`);

  const description = eventDescription(shoot, { includePrivate });
  if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);

  lines.push('END:VEVENT');
  return lines;
}

function eventTitle(shoot) {
  if (shoot.title) return String(shoot.title);
  const parts = [shoot.client_name, shoot.shoot_type].filter(Boolean);
  return parts.length ? parts.join(' – ') : `Entry on ${datePart(shoot.shoot_date)}`;
}

function eventDescription(shoot, { includePrivate }) {
  const lines = [];
  if (shoot.client_name) lines.push(`Client: ${shoot.client_name}`);
  if (shoot.shoot_type) lines.push(`Type: ${shoot.shoot_type}`);
  if (includePrivate && shoot.coordinator) lines.push(`Coordinator: ${shoot.coordinator}`);
  if (includePrivate && shoot.fee != null && shoot.fee !== '' && Number.isFinite(Number(shoot.fee))) {
    const paymentKey = shoot.payment_status && PAYMENT_LABELS[shoot.payment_status];
    const paid = shoot.paid_amount != null && Number.isFinite(Number(shoot.paid_amount))
      ? Number(shoot.paid_amount)
      : null;
    const feeText = `Fee: Rs. ${moneyFormatter.format(Number(shoot.fee))}`;
    if (paymentKey && paid != null && shoot.payment_status === 'partial') {
      lines.push(`${feeText} (${paymentKey} — Paid Rs. ${moneyFormatter.format(paid)})`);
    } else if (paymentKey) {
      lines.push(`${feeText} (${paymentKey})`);
    } else {
      lines.push(feeText);
    }
  }
  if (shoot.status) {
    const label = STATUS_LABELS[shoot.status] || 'Planned';
    lines.push(`Status: ${label}`);
  }
  const contact = [shoot.contact_name, shoot.contact_phone].filter(Boolean).join(' ');
  if (contact) lines.push(`Contact: ${contact}`);
  if (shoot.notes) lines.push(`Notes: ${shoot.notes}`);
  if (includePrivate && shoot.extra && typeof shoot.extra === 'object') {
    for (const [key, value] of Object.entries(shoot.extra)) {
      if (value === null || value === undefined || value === '') continue;
      lines.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
    }
  }
  return lines.join('\n');
}

function eventStartEnd(shoot) {
  const startDate = datePart(shoot.shoot_date);
  const endDate = datePart(shoot.end_date) || startDate;
  const startTime = timePart(shoot.start_time);
  const endTime = timePart(shoot.end_time);

  if (!startTime && !endTime) {
    return { allDay: true, start: compactDate(startDate), end: compactDate(addDays(endDate, 1)) };
  }

  const sTime = startTime || '00:00';
  let eDate = endDate;
  let eTime = endTime;
  if (!eTime) {
    if (eDate > startDate) {
      eTime = '23:59';
    } else {
      const plus = addMinutes(startDate, sTime, 60);
      eDate = plus.date;
      eTime = plus.time;
    }
  } else if (eDate === startDate && eTime <= sTime) {
    eDate = addDays(eDate, 1);
  }

  return {
    allDay: false,
    start: `${compactDate(startDate)}T${compactTime(sTime)}00`,
    end: `${compactDate(eDate)}T${compactTime(eTime)}00`
  };
}

function parseTimestamp(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function datePart(value) {
  if (!value) return '';
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function timePart(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{2}:\d{2})/);
  return match ? match[1] : '';
}

const compactDate = (ymd) => ymd.replaceAll('-', '');
const compactTime = (hm) => hm.replaceAll(':', '');

function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return date.toISOString().slice(0, 10);
}

function addMinutes(ymd, hm, minutes) {
  const [y, m, d] = ymd.split('-').map(Number);
  const [h, min] = hm.split(':').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, h, min + minutes));
  return {
    date: date.toISOString().slice(0, 10),
    time: date.toISOString().slice(11, 16)
  };
}

function formatUtcStamp(date) {
  const safe = parseTimestamp(date) || new Date();
  return safe.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function cleanSingleLine(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function fallbackUid(shoot) {
  const key = `${datePart(shoot.shoot_date)}|${shoot.title || ''}|${shoot.client_name || ''}`;
  const hash = crypto.createHash('sha1').update(key, 'utf8').digest('hex').slice(0, 12);
  return `${hash}@shootingtracker`;
}

/** RFC 5545 §3.1: fold lines longer than 75 UTF-8 octets on character boundaries. */
function foldLine(line) {
  const limit = 75;
  if (Buffer.byteLength(line, 'utf8') <= limit) return [line];
  const parts = [];
  let current = '';
  let bytes = 0;
  let max = limit;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (bytes + size > max && current) {
      parts.push(current);
      current = ` ${ch}`;
      bytes = 1 + size;
      max = limit;
    } else {
      current += ch;
      bytes += size;
    }
  }
  if (current) parts.push(current);
  return parts;
}

module.exports = {
  TIME_ZONE,
  generateFeedToken,
  isValidFeedToken,
  computeFeedEtag,
  classifyCalendarClient,
  isCalendarImportedShoot,
  buildCalendarFeedIcs
};
