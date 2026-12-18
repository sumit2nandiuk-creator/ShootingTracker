import { formatMoney } from '../core/format.js';
import { appStatus, paymentLabel, statusLabel } from './shoot-status.js';

/**
 * Build an iCalendar (.ics) file from shoots, for import into Google
 * Calendar (or any RFC 5545 calendar app).
 *
 * Pure: rows in, ICS text out — so the format is pinned by tests instead of
 * by opening a file in a calendar app. The app stays the source of truth for
 * fees and payments; the calendar file is a readable mirror of each shoot.
 *
 * Mapping (see the Google Calendar analysis):
 *  - `title` → SUMMARY, `venue` + `location` → LOCATION
 *  - `shoot_date`/`end_date` + `start_time`/`end_time` → DTSTART/DTEND.
 *    No times means an all-day event; `end_date` is inclusive in the app
 *    but exclusive in iCalendar, so one day is added.
 *  - client, type, coordinator, fee, payment status, contact, notes and any
 *    `extra` fields → DESCRIPTION (Calendar has no money or ledger fields).
 *  - `id` → UID, so re-exporting keeps the same event identity.
 *
 * @param {object[]} rows shoots as returned by `GET /api/shoots`
 * @param {{ now?: Date }} [options] injectable clock for deterministic tests
 * @returns {string} ICS text with CRLF line endings, or '' when there is nothing to export
 */
export function buildExportIcs(rows, { now = new Date() } = {}) {
  if (!rows.length) return '';
  const sorted = [...rows].sort((a, b) =>
    a.shoot_date < b.shoot_date ? -1 : a.shoot_date > b.shoot_date ? 1 : (a.id || 0) - (b.id || 0)
  );
  const stamp = formatUtcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//ShootingTracker//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Shooting Calendar',
    ...VTIMEZONE_LINES,
    ...sorted.flatMap((shoot) => eventLines(shoot, stamp)),
    'END:VCALENDAR'
  ];
  return lines.flatMap(foldLine).join('\r\n') + '\r\n';
}

/** Asia/Kolkata has no daylight saving, so one STANDARD component is enough. */
const VTIMEZONE_LINES = Object.freeze([
  'BEGIN:VTIMEZONE',
  'TZID:Asia/Kolkata',
  'BEGIN:STANDARD',
  'DTSTART:19700101T000000',
  'TZOFFSETFROM:+0530',
  'TZOFFSETTO:+0530',
  'TZNAME:IST',
  'END:STANDARD',
  'END:VTIMEZONE'
]);

const TIME_ZONE = 'Asia/Kolkata';

function eventLines(shoot, stamp) {
  const { start, end, allDay } = eventStartEnd(shoot);
  const lines = [
    'BEGIN:VEVENT',
    `UID:${shoot.id != null ? `${shoot.id}@shootingtracker` : fallbackUid(shoot)}`,
    `DTSTAMP:${stamp}`,
    allDay ? `DTSTART;VALUE=DATE:${start}` : `DTSTART;TZID=${TIME_ZONE}:${start}`,
    allDay ? `DTEND;VALUE=DATE:${end}` : `DTEND;TZID=${TIME_ZONE}:${end}`,
    `SUMMARY:${escapeText(eventTitle(shoot))}`,
    `STATUS:CONFIRMED`,
    'TRANSP:OPAQUE'
  ];
  const location = eventLocation(shoot);
  if (location) lines.push(`LOCATION:${escapeText(location)}`);
  const description = eventDescription(shoot);
  if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  lines.push('END:VEVENT');
  return lines;
}

function eventTitle(shoot) {
  if (shoot.title) return String(shoot.title);
  const parts = [shoot.client_name, shoot.shoot_type].filter(Boolean);
  return parts.length ? parts.join(' – ') : `Shoot on ${shoot.shoot_date}`;
}

function eventLocation(shoot) {
  return [shoot.venue, shoot.location].filter(Boolean).join(', ');
}

function eventDescription(shoot) {
  const lines = [];
  if (shoot.client_name) lines.push(`Client: ${shoot.client_name}`);
  if (shoot.shoot_type) lines.push(`Type: ${shoot.shoot_type}`);
  if (shoot.coordinator) lines.push(`Coordinator: ${shoot.coordinator}`);
  if (shoot.fee != null && shoot.fee !== '') {
    const payment = shoot.payment_status ? ` (${paymentLabel(shoot.payment_status)})` : '';
    lines.push(`Fee: ${formatMoney(shoot.fee)}${payment}`);
  }
  if (shoot.status) lines.push(`Status: ${statusLabel(appStatus(shoot.status))}`);
  const contact = [shoot.contact_name, shoot.contact_phone].filter(Boolean).join(' ');
  if (contact) lines.push(`Contact: ${contact}`);
  if (shoot.notes) lines.push(`Notes: ${shoot.notes}`);
  if (shoot.extra && typeof shoot.extra === 'object') {
    for (const [key, value] of Object.entries(shoot.extra)) {
      if (value === null || value === undefined || value === '') continue;
      lines.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`);
    }
  }
  return lines.join('\n');
}

/**
 * Work out DTSTART/DTEND for a shoot.
 *
 * All-day when neither time is set (the common case for imported sheets).
 * Timed otherwise, in Asia/Kolkata. A timed shoot with no end time lasts one
 * hour on a single day, or runs to 23:59 on its last day when multi-day.
 */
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
    if (endDate !== startDate) {
      eTime = '23:59';
    } else {
      const plusHour = addHour(sTime);
      eTime = plusHour.time;
      if (plusHour.dayOffset) eDate = addDays(eDate, plusHour.dayOffset);
    }
  }
  // An end at or before the start (e.g. an overnight shoot) belongs to the next day.
  if (eDate === startDate && eTime <= sTime) eDate = addDays(eDate, 1);

  return { allDay: false, start: compactDateTime(startDate, sTime), end: compactDateTime(eDate, eTime) };
}

/** `2026-04-02` (or a datetime string) → `2026-04-02`; '' when unusable. */
function datePart(value) {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
}

/** `10:00:00` → `10:00`; null when unset. */
function timePart(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})/);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : null;
}

function compactDate(date) {
  return String(date).replace(/-/g, '');
}

function compactDateTime(date, time) {
  return `${compactDate(date)}T${String(time).replace(':', '')}00`;
}

function addDays(date, days) {
  const [year, month, day] = String(date).split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  const y = next.getUTCFullYear();
  const m = String(next.getUTCMonth() + 1).padStart(2, '0');
  const d = String(next.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addHour(time) {
  const [hour, minute] = String(time).split(':').map(Number);
  return hour >= 23
    ? { time: `00:${String(minute).padStart(2, '0')}`, dayOffset: 1 }
    : { time: `${String(hour + 1).padStart(2, '0')}:${String(minute).padStart(2, '0')}`, dayOffset: 0 };
}

/** `20261218T184958Z` — the UTC stamp every VEVENT needs. */
function formatUtcStamp(now) {
  const date = now instanceof Date ? now : new Date(now);
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function fallbackUid(shoot) {
  const slug = String(eventTitle(shoot)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${datePart(shoot.shoot_date) || 'undated'}-${slug || 'shoot'}@shootingtracker`;
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma and newlines. */
function escapeText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * Fold one logical line into physical lines of at most 75 octets
 * (RFC 5545 §3.1): continuation lines start with a single space.
 */
function foldLine(line) {
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const byteLength = (text) => (encoder ? encoder.encode(text).length : text.length);
  if (byteLength(line) <= 75) return [line];
  const folded = [];
  let current = '';
  let limit = 75;
  for (const char of line) {
    if (byteLength(current + char) > limit) {
      folded.push(current);
      current = char;
      limit = 74; // continuation lines carry a leading space
    } else {
      current += char;
    }
  }
  if (current) folded.push(current);
  return folded.map((part, index) => (index === 0 ? part : ` ${part}`));
}
