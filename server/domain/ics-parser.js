'use strict';

const crypto = require('crypto');
const net = require('net');
const { TIME_ZONE } = require('./ics-feed');

const MAX_TITLE_LEN = 240;
const MAX_VENUE_LEN = 240;
const MAX_NOTES_LEN = 4000;

const istFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

/**
 * Normalize an iCloud / Google / Outlook calendar URL (`webcal://` → `https://`)
 * and enforce basic protocol, host, and self-loop guards.
 *
 * @param {string} raw
 * @param {{ selfHosts?: string[] }} [options]
 * @returns {string} normalized HTTPS URL
 */
function normalizeCalendarSourceUrl(raw, { selfHosts = [] } = {}) {
  let value = String(raw || '').trim();
  if (!value) throw new Error('Please paste a calendar URL');
  if (value.length > 2048) throw new Error('Calendar URL is too long');

  if (/^webcals?:\/\//i.test(value)) {
    value = value.replace(/^webcals?:\/\//i, 'https://');
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('That does not look like a valid calendar URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Only secure https:// or webcal:// calendar URLs are supported');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Calendar URLs with embedded credentials are not supported');
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Calendar URL is missing a hostname');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Local or private network URLs are not allowed');
  }
  if (net.isIP(host) && isPrivateIpAddress(host)) {
    throw new Error('Private IP addresses are not allowed');
  }

  // Guard against pasting Financial Tracker's own outbound feed back into itself.
  const lowerPath = parsed.pathname.toLowerCase();
  const normalizedSelfHosts = selfHosts.map((h) => String(h || '').toLowerCase().split(':')[0]).filter(Boolean);
  if (lowerPath.includes('/api/calendar/') && (!normalizedSelfHosts.length || normalizedSelfHosts.includes(host))) {
    throw new Error('Do not paste your Financial Tracker sync link here — paste your iPhone/iCloud or Google Calendar link instead');
  }

  return parsed.toString();
}

/** Reject loopback, RFC1918, link-local, CGNAT, multicast, and reserved IPs. */
function isPrivateIpAddress(ip) {
  const clean = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) {
    const [a, b] = clean.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true; // unique local
    if (/^fe[89ab]/.test(clean)) return true; // link-local
    if (clean.startsWith('ff')) return true; // multicast
    const v4Mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Mapped) return isPrivateIpAddress(v4Mapped[1]);
    return false;
  }
  return true;
}

/** Build a stable owner-scoped dedupe hash for imported calendar events. */
function calendarDedupeHash(ownerId, uid) {
  const digest = crypto
    .createHash('sha256')
    .update(`ical:${Number(ownerId)}:${String(uid)}`, 'utf8')
    .digest('hex')
    .slice(0, 32);
  return `ical:${digest}`;
}

/** Build a normalized comparison key for catching probable manual duplicates. */
const GENERIC_TITLE_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'show', 'rehearsal', 'shoot', 'event',
  'afternoon', 'evening', 'morning', 'invited', 'day', 'night', 'part',
  'at', 'on', 'in', 'of', 'to', 'by', 'from', 'new', 'test', 'session'
]);

const GENERIC_VENUE_TOKENS = new Set([
  ...GENERIC_TITLE_TOKENS,
  'studio', 'hall', 'theatre', 'theater', 'stage', 'room', 'home',
  'office', 'ground', 'club', 'park', 'auditorium', 'venue', 'place'
]);

function normPhrase(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function normTimeHHMM(value) {
  return value ? String(value).slice(0, 5) : '';
}

/** Check whether two shoot date ranges (`shoot_date`..`end_date`) overlap. */
function datesOverlap(a, b) {
  const aStart = String(a && a.shoot_date || '').slice(0, 10);
  const bStart = String(b && b.shoot_date || '').slice(0, 10);
  if (!aStart || !bStart) return false;
  const aEndRaw = String(a && a.end_date || '').slice(0, 10);
  const bEndRaw = String(b && b.end_date || '').slice(0, 10);
  const aEnd = aEndRaw >= aStart ? aEndRaw : aStart;
  const bEnd = bEndRaw >= bStart ? bEndRaw : bStart;
  return aStart <= bEnd && bStart <= aEnd;
}

/** Extract meaningful lowercase alphanumeric tokens for fuzzy duplicate detection. */
function normalizeMatchTokens(value, stopWords = GENERIC_TITLE_TOKENS) {
  const phrase = normPhrase(value);
  if (!phrase) return [];
  return [...new Set(phrase.split(' ').filter((tok) => tok.length >= 2 && !stopWords.has(tok)))];
}

function venueMatchesTitle(venue, title) {
  const venueAll = normalizeMatchTokens(venue, GENERIC_TITLE_TOKENS);
  if (!venueAll.length) return false;
  const titleSet = new Set(normalizeMatchTokens(title, GENERIC_TITLE_TOKENS));
  if (!titleSet.size) return false;
  if (!venueAll.every((tok) => titleSet.has(tok))) return false;
  if (venueAll.length >= 2) return true;
  const single = venueAll[0];
  return single.length >= 4 && !GENERIC_VENUE_TOKENS.has(single);
}

function stripBracketMeta(value) {
  let out = String(value || '').trim();
  let prev = '';
  while (out !== prev) {
    prev = out;
    out = out.replace(/\s*\([^()]*\)\s*$/g, '').trim();
  }
  return out;
}

/**
 * Find whether an incoming event looks like a duplicate of any candidate in
 * `pool` (either existing shoots in the database or earlier events in the same
 * `.ics` file or pasted schedule).
 *
 * Strips trailing bracketed metadata tags (e.g. `(Rehearsal, Academy, 2027)`)
 * when running token similarity and venue↔title cross-matching so two distinct
 * shows at the same venue/year (like an Academy double-header) are never
 * flagged as duplicates of each other.
 *
 * Returns `{ match, reason, exactUid }` or `null`.
 */
function findDuplicateMatch(incoming, pool, { checkUid = false } = {}) {
  if (!incoming || !Array.isArray(pool) || !pool.length) return null;

  if (checkUid && incoming.uid) {
    const uidMatch = pool.find((item) => item && item.uid && String(item.uid) === String(incoming.uid));
    if (uidMatch) {
      return { match: uidMatch, reason: 'Same event ID appears twice in file', exactUid: true };
    }
  }

  const inTitlePhrase = normPhrase(incoming.title);
  const inCoreTitle = stripBracketMeta(incoming.title) || incoming.title;
  const inTime = normTimeHHMM(incoming.start_time);
  const inTokens = normalizeMatchTokens(inCoreTitle);
  const inTokenSet = new Set(inTokens);

  for (const candidate of pool) {
    if (!candidate || !datesOverlap(incoming, candidate)) continue;

    // 1. Exact normalized title on overlapping date
    const candTitlePhrase = normPhrase(candidate.title);
    if (inTitlePhrase && candTitlePhrase && inTitlePhrase === candTitlePhrase) {
      return { match: candidate, reason: 'Same date & title', exactUid: false };
    }

    // 2. Same overlapping date & same start time
    const candTime = normTimeHHMM(candidate.start_time);
    if (inTime && candTime && inTime === candTime) {
      return { match: candidate, reason: `Same date & time (${inTime})`, exactUid: false };
    }

    // 3. Meaningful core title token containment or high overlap
    //    (e.g. "Shesh Proshno" vs "Shesh Proshno (Rehearsal, Academy, 2027)")
    const candCoreTitle = stripBracketMeta(candidate.title) || candidate.title;
    const candTokens = normalizeMatchTokens(candCoreTitle);
    if (inTokens.length && candTokens.length) {
      const candSet = new Set(candTokens);
      let shared = 0;
      for (const tok of inTokenSet) {
        if (candSet.has(tok)) shared += 1;
      }
      const minLen = Math.min(inTokens.length, candTokens.length);
      const unionLen = inTokens.length + candTokens.length - shared;
      const subsetMatch =
        shared === minLen &&
        (minLen >= 2 || (inTokens.length === 1 ? inTokens[0].length >= 5 : candTokens[0].length >= 5));
      const jaccard = unionLen > 0 ? shared / unionLen : 0;
      if (subsetMatch || jaccard >= 0.6) {
        return { match: candidate, reason: 'Same date & similar title', exactUid: false };
      }
    }

    // 4. Venue ↔ core title cross-match (e.g. venue "Tapan Theatre" vs existing title "Tapan Theatre Show")
    if (venueMatchesTitle(incoming.venue, candCoreTitle) || venueMatchesTitle(candidate.venue, inCoreTitle)) {
      return { match: candidate, reason: 'Same date & matching venue/title', exactUid: false };
    }
  }

  return null;
}

function duplicateTitleKey(shootDate, title) {
  const date = String(shootDate || '').slice(0, 10);
  const normTitle = String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return date && normTitle ? `${date}|${normTitle}` : '';
}

/**
 * Parse an RFC 5545 iCalendar (`.ics`) payload into importable shoot events.
 *
 * Skips `STATUS:CANCELLED` events and events exported by Financial Tracker itself
 * (`UID` ending in `@shootingtracker`). Converts UTC (`Z`) timestamps into
 * `Asia/Kolkata` wall-clock dates/times.
 *
 * @param {string} icsText
 * @returns {{ events: object[], cancelledCount: number, selfSkippedCount: number, invalidCount: number }}
 */
function parseIcsCalendar(icsText) {
  const raw = String(icsText || '');
  if (!/BEGIN:VCALENDAR/i.test(raw)) {
    throw new Error('That link did not return a valid .ics calendar. Make sure Public Calendar is turned on.');
  }

  // RFC 5545 §3.1 unfolding
  const lines = raw.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let current = null;
  let cancelledCount = 0;
  let selfSkippedCount = 0;
  let invalidCount = 0;

  for (const line of lines) {
    if (!line) continue;
    const upper = line.toUpperCase();
    if (upper === 'BEGIN:VEVENT') {
      current = {};
      continue;
    }
    if (upper === 'END:VEVENT') {
      if (current) {
        const result = finalizeEvent(current);
        if (result.skip === 'cancelled') cancelledCount += 1;
        else if (result.skip === 'self') selfSkippedCount += 1;
        else if (result.skip === 'invalid') invalidCount += 1;
        else events.push(result.event);
      }
      current = null;
      continue;
    }
    if (!current) continue;

    const prop = parseContentLine(line);
    if (!prop) continue;
    // Keep the first occurrence for single-valued properties
    if (!current[prop.name]) current[prop.name] = prop;
  }

  events.sort((a, b) => {
    if (a.shoot_date !== b.shoot_date) return a.shoot_date < b.shoot_date ? -1 : 1;
    const ta = a.start_time || '';
    const tb = b.start_time || '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return { events, cancelledCount, selfSkippedCount, invalidCount };
}

function parseContentLine(line) {
  // Split on the first colon outside double quotes
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ':' && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx <= 0) return null;

  const head = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const semiParts = splitParams(head);
  const name = semiParts[0].trim().toUpperCase();
  const params = {};
  for (let i = 1; i < semiParts.length; i += 1) {
    const eqIdx = semiParts[i].indexOf('=');
    if (eqIdx <= 0) continue;
    const key = semiParts[i].slice(0, eqIdx).trim().toUpperCase();
    const rawVal = semiParts[i].slice(eqIdx + 1).trim();
    params[key] = rawVal.replace(/^"(.*)"$/, '$1');
  }
  return { name, params, value };
}

function splitParams(head) {
  const parts = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < head.length; i += 1) {
    const ch = head[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === ';' && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function finalizeEvent(props) {
  const statusVal = props.STATUS ? props.STATUS.value.trim().toUpperCase() : '';
  if (statusVal === 'CANCELLED') return { skip: 'cancelled' };

  const baseUid = props.UID ? unescapeText(props.UID.value).trim() : '';
  if (baseUid.toLowerCase().endsWith('@shootingtracker')) {
    return { skip: 'self' };
  }

  const startProp = props.DTSTART;
  if (!startProp) return { skip: 'invalid' };
  const start = parseDateTimeProp(startProp);
  if (!start) return { skip: 'invalid' };

  const endProp = props.DTEND;
  let end = endProp ? parseDateTimeProp(endProp) : null;

  let endDate = null;
  let startTime = start.allDay ? null : start.time;
  let endTime = null;

  if (start.allDay) {
    if (end && end.date > start.date) {
      // RFC 5545 all-day DTEND is exclusive; subtract one day for inclusive end_date
      const inclusiveEnd = addDays(end.date, -1);
      endDate = inclusiveEnd > start.date ? inclusiveEnd : null;
    }
  } else if (end) {
    if (end.allDay) {
      const inclusiveEnd = addDays(end.date, -1);
      endDate = inclusiveEnd > start.date ? inclusiveEnd : null;
    } else {
      endDate = end.date > start.date ? end.date : null;
      endTime = end.time;
      // Avoid end < start on same day from malformed feeds
      if (!endDate && endTime && startTime && endTime < startTime) endTime = null;
    }
  }

  const title = (props.SUMMARY ? unescapeText(props.SUMMARY.value).trim() : '').slice(0, MAX_TITLE_LEN) || 'Untitled Calendar Event';
  const venue = (props.LOCATION ? unescapeText(props.LOCATION.value).trim() : '').slice(0, MAX_VENUE_LEN) || null;
  const notes = (props.DESCRIPTION ? unescapeText(props.DESCRIPTION.value).trim() : '').slice(0, MAX_NOTES_LEN) || null;
  const recurrenceId = props['RECURRENCE-ID'] ? props['RECURRENCE-ID'].value.trim() : '';
  const sequence = props.SEQUENCE ? Number.parseInt(props.SEQUENCE.value.trim(), 10) || 0 : 0;
  const recurring = Boolean(props.RRULE);

  const fallbackKey = `${start.date}|${startTime || ''}|${title}`;
  const rawUid = baseUid || crypto.createHash('sha1').update(fallbackKey, 'utf8').digest('hex').slice(0, 16);
  const uid = recurrenceId ? `${rawUid}#${recurrenceId}` : rawUid;

  return {
    event: {
      uid,
      title,
      shoot_date: start.date,
      end_date: endDate,
      start_time: startTime,
      end_time: endTime,
      venue,
      notes,
      sequence,
      recurring
    }
  };
}

function parseDateTimeProp(prop) {
  const val = String(prop.value || '').trim();
  const valueType = String((prop.params && prop.params.VALUE) || '').toUpperCase();

  // DATE: YYYYMMDD
  const dateOnly = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (valueType === 'DATE' || dateOnly) {
    if (!dateOnly) return null;
    const date = `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
    if (!isValidYmd(date)) return null;
    return { allDay: true, date, time: null };
  }

  // DATE-TIME: YYYYMMDDTHHMMSS(Z)?
  const dt = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/i);
  if (!dt) return null;
  const [, y, m, d, hh, mm, ss = '00', zFlag] = dt;
  const ymd = `${y}-${m}-${d}`;
  if (!isValidYmd(ymd)) return null;

  if (zFlag) {
    const utcMs = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    if (!Number.isFinite(utcMs)) return null;
    return formatUtcToIst(new Date(utcMs));
  }

  const time = `${hh}:${mm}`;
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  return { allDay: false, date: ymd, time };
}

function formatUtcToIst(date) {
  const parts = {};
  for (const part of istFormatter.formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return {
    allDay: false,
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`
  };
}

function isValidYmd(ymd) {
  const match = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}

function addDays(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

function unescapeText(value) {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'n' || next === 'N') out += '\n';
      else if (next === ',' || next === ';' || next === '\\') out += next;
      else out += next;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

module.exports = {
  normalizeCalendarSourceUrl,
  isPrivateIpAddress,
  calendarDedupeHash,
  duplicateTitleKey,
  datesOverlap,
  normalizeMatchTokens,
  findDuplicateMatch,
  parseIcsCalendar
};
