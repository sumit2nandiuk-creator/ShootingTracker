'use strict';

const crypto = require('crypto');
const { containsBengali, convertBengaliLineToEnglish } = require('./bengali-schedule');

const MAX_SCHEDULE_TEXT_BYTES = 256 * 1024;
const MAX_TITLE_LEN = 240;
const MAX_VENUE_LEN = 240;
const MAX_NOTES_LEN = 4000;

const MONTHS = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

const MONTH_PATTERN = Object.keys(MONTHS).join('|');
const FULL_MONTH_LINE_RE = new RegExp(`^(${MONTH_PATTERN})(?:\\s+(20\\d{2}))?$`, 'i');
const DMY_TEXT_RE = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MONTH_PATTERN})(?:\\s*,?\\s*(20\\d{2}))?$`, 'i');
const MDY_TEXT_RE = new RegExp(`^(${MONTH_PATTERN})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?$`, 'i');
const ISO_DATE_RE = /^(20\d{2})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/;
const NUMERIC_DATE_RE = /^(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?$/;
const BARE_DAY_RE = /^(\d{1,2})(?:st|nd|rd|th)?$/;
const LEADING_DATE_SPACE_RE = new RegExp(
  `^(\\d{1,2}(?:st|nd|rd|th)?\\s*(?:${MONTH_PATTERN})(?:\\s*,?\\s*20\\d{2})?` +
    `|(?:${MONTH_PATTERN})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,?\\s*20\\d{2})?` +
    `|20\\d{2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{1,2}` +
    `|\\d{1,2}[\\/.\\-]\\d{1,2}(?:[\\/.\\-]\\d{2,4})?)` +
    `(?:\\s*:\\s*|\\s+)(.+)$`,
  'i'
);
const TRAILING_DATE_RE = new RegExp(
  `^(.+?)(?:\\s+(?:on|at)\\s+|\\s*[-–—,:]\\s*|\\s+)` +
    `(\\d{1,2}(?:st|nd|rd|th)?\\s*(?:${MONTH_PATTERN})(?:\\s*,?\\s*20\\d{2})?` +
    `|(?:${MONTH_PATTERN})\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,?\\s*20\\d{2})?` +
    `|20\\d{2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{1,2}` +
    `|\\d{1,2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{2,4})$`,
  'i'
);
const TIME_RE = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/ig;
const TIME_ONLY_PREFIX_RE = /^(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm)|([01]?\d|2[0-3]):([0-5]\d))(?:\s*(?:[-–—]|to)\s*(?:(\d{1,2})(?::(\d{2}))?\s*(am|pm)|([01]?\d|2[0-3]):([0-5]\d)))?$/i;
const PERIOD_PREFIX_RE = /^(morning|afternoon|evening|night)\s*:\s*(.+)$/i;

/**
 * Parse a free-form WhatsApp / text schedule message into normalized shoot
 * event objects compatible with `CalendarImportService.compareEvents()`.
 *
 * Handles:
 * - Section headers ("Upcoming performance schedule", "Rehearsal schedule")
 * - Markdown formatting (`**bold**`, `*italic*`, `_italic_`) and bullet prefixes
 * - Full dates (`13 December 2026`, `25/12/2026`, `10 Jan`, `Jan 10 2027`)
 * - Month context headers (`December`) with day-only bullets (`2 — Sarada`)
 * - Parent date + venue headers (`1 January 2027 — Academy`) with child time lines
 * - Multi-session lines (`30 — Afternoon: Shesh Proshno / Evening: Cholo Potol Tuli`)
 * - Venue + time segments (`Tapan Theatre, 6:45 pm`), `Show at Venue, Title`, and `(notes)`
 *
 * @param {string} rawText
 * @param {{ now?: Date }} [options]
 * @returns {{ events: object[], cancelledCount: number, selfSkippedCount: number, invalidCount: number }}
 */
function parseScheduleText(rawText, { now = new Date() } = {}) {
  const input = String(rawText || '');
  if (!input.trim()) {
    throw new Error('Paste a schedule message first');
  }
  if (Buffer.byteLength(input, 'utf8') > MAX_SCHEDULE_TEXT_BYTES) {
    throw new Error('Schedule text is too large (max 256 KB)');
  }

  const refYear = now.getFullYear();
  const refMonth = now.getMonth() + 1;
  const refDay = now.getDate();

  let sectionKind = 'default'; // 'show' | 'rehearsal' | 'default'
  let currentMonth = null;
  let currentYear = refYear;
  let activeDate = null;
  let activeVenue = null;

  let sawBengali = false;
  const preparedLines = [];
  const rawList = input.split(/\r?\n/);
  for (let lineIdx = 0; lineIdx < rawList.length; lineIdx += 1) {
    const rawTrimmed = rawList[lineIdx].trim();
    if (!rawTrimmed) continue;
    const strippedOriginal = stripBulletAndMarkdown(rawTrimmed);
    if (!strippedOriginal) continue;
    const isBn = containsBengali(strippedOriginal);
    if (isBn) sawBengali = true;
    const text = isBn ? convertBengaliLineToEnglish(strippedOriginal) : strippedOriginal;
    if (!text) continue;
    preparedLines.push({
      lineNumber: lineIdx + 1,
      original: strippedOriginal,
      text,
      convertedFromBengali: isBn
    });
  }

  const lineEntries = coalesceContinuationLines(preparedLines);
  const events = [];
  const unrecognizedLines = [];
  const addUnrecognized = (entry, reason) => {
    unrecognizedLines.push({
      lineNumber: entry.lineNumber,
      text: entry.original,
      reason
    });
  };

  for (let i = 0; i < lineEntries.length; i += 1) {
    const entry = lineEntries[i];
    const cleanedLine = entry.text;
    const nextLine = lineEntries[i + 1] ? lineEntries[i + 1].text : '';
    const originalText = entry.convertedFromBengali ? entry.original : null;

    // 1. Check section header (e.g., "Upcoming performance schedule", "Rehearsal schedule (note)")
    const headingCandidate = cleanedLine.replace(/\([^)]*\)/g, '').trim();
    const isDateLine =
      startsWithDateOrTime(cleanedLine, { hasActiveDate: Boolean(activeDate), hasMonth: Boolean(currentMonth) }) ||
      Boolean(splitTrailingDate(cleanedLine, { currentMonth, currentYear, refYear, refMonth, refDay }));
    if (!isDateLine && isSectionHeading(headingCandidate)) {
      if (/\brehearsal/i.test(headingCandidate)) sectionKind = 'rehearsal';
      else if (/\b(performance|show|shoot|booking|schedule|gig|program|programme)/i.test(headingCandidate)) sectionKind = 'show';
      activeDate = null;
      activeVenue = null;
      continue;
    }

    // Ignore harmless chat greetings / lead-ins (e.g., "Here's the English list, Sumit:")
    if (!isDateLine && isGreetingLine(cleanedLine)) {
      continue;
    }

    // 2. Check standalone month context line (e.g., "December", "January 2027")
    const monthMatch = cleanedLine.match(FULL_MONTH_LINE_RE);
    if (monthMatch) {
      currentMonth = MONTHS[monthMatch[1].toLowerCase()];
      currentYear = monthMatch[2]
        ? Number(monthMatch[2])
        : inferYearForMonthDay(currentMonth, 15, { refYear, refMonth, refDay });
      activeDate = null;
      activeVenue = null;
      continue;
    }

    // 3. Split line into dash-delimited segments (em-dash, en-dash, or spaced hyphen)
    let segments = splitSegments(cleanedLine);
    if (!segments.length) {
      addUnrecognized(entry, 'Could not parse line');
      continue;
    }

    let first = segments[0];
    let parsedDate = parseDateToken(first, { currentMonth, currentYear, refYear, refMonth, refDay });

    // Support comma-separated date + venue headers (e.g., "1 January 2027, Academy")
    if (!parsedDate && segments.length === 1) {
      const commaDate = splitLeadingDateComma(cleanedLine, { currentMonth, currentYear, refYear, refMonth, refDay });
      if (commaDate) {
        parsedDate = commaDate.parsedDate;
        segments = [commaDate.datePart, commaDate.rest];
        first = segments[0];
      }
    }

    // Support space-separated date + title/venue (e.g., "1 jan 2027 deb", "1jan 2027 Deb", "29 Dec Sonarpur", "01/01/2027 Deb")
    if (!parsedDate) {
      const spaceDate = splitLeadingDateSpace(first, { currentMonth, currentYear, refYear, refMonth, refDay });
      if (spaceDate) {
        parsedDate = spaceDate.parsedDate;
        segments = [spaceDate.datePart, spaceDate.rest, ...segments.slice(1)];
        first = segments[0];
      }
    }

    // Support trailing date at end of line (e.g., "Deb show 1jan 2027", "Deb show on 1 jan 2027", "Deb show - 1 jan 2027")
    if (!parsedDate) {
      const trailingDate = splitTrailingDate(cleanedLine, { currentMonth, currentYear, refYear, refMonth, refDay });
      if (trailingDate) {
        parsedDate = trailingDate.parsedDate;
        segments = [trailingDate.datePart, trailingDate.rest];
        first = segments[0];
      }
    }

    if (parsedDate) {
      activeDate = parsedDate.date;
      currentMonth = parsedDate.month;
      currentYear = parsedDate.year;
      activeVenue = null;

      const rest = segments.slice(1);
      const nextIsChildTime = isChildTimeLine(nextLine);
      if (!rest.length) {
        if (!nextIsChildTime) addUnrecognized(entry, 'Date found without title or venue');
        continue;
      }

      // Parent header like "1 January 2027 — Academy" or "1 January 2027, Academy"
      // followed by one or more child time lines.
      if (
        rest.length === 1 &&
        !extractTimeRange(rest[0]).startTime &&
        !hasPeriodPrefix(rest[0]) &&
        !/^(?:show|performance|shoot)\b/i.test(rest[0]) &&
        !parseParens(rest[0]).notes.length &&
        nextIsChildTime
      ) {
        activeVenue = rest[0].trim().slice(0, MAX_VENUE_LEN) || null;
        continue;
      }

      const produced = buildEventsFromRest(rest, {
        date: activeDate,
        fallbackVenue: null,
        sectionKind,
        originalText
      });
      if (!produced.length) {
        addUnrecognized(entry, 'Missing event title');
      } else {
        events.push(...produced);
      }
      continue;
    }

    // 4. Child line inheriting `activeDate` (e.g., "3:00 pm — Shesh Proshno" under "1 January 2027 — Academy")
    if (activeDate) {
      const timeRange = extractTimeRange(first);
      if (timeRange.startTime && segments.length >= 2) {
        const rest = segments.slice(1);
        const produced = buildEventsFromRest(rest, {
          date: activeDate,
          fallbackVenue: activeVenue,
          sectionKind,
          forcedTime: timeRange,
          originalText
        });
        if (!produced.length) addUnrecognized(entry, 'Missing event title');
        else events.push(...produced);
        continue;
      }

      // Single line with colon after time ("3:00 pm: Shesh Proshno")
      const colonTime = splitLeadingTimeColon(cleanedLine);
      if (colonTime) {
        const produced = buildEventsFromRest([colonTime.rest], {
          date: activeDate,
          fallbackVenue: activeVenue,
          sectionKind,
          forcedTime: colonTime.timeRange,
          originalText
        });
        if (!produced.length) addUnrecognized(entry, 'Missing event title');
        else events.push(...produced);
        continue;
      }

      // Single line with space after time ("3:00 pm Shesh Proshno", "6:30 pm Dudh Kheyechhe Myao")
      const spaceTime = splitLeadingTimeSpace(cleanedLine);
      if (spaceTime) {
        const produced = buildEventsFromRest([spaceTime.rest], {
          date: activeDate,
          fallbackVenue: activeVenue,
          sectionKind,
          forcedTime: spaceTime.timeRange,
          originalText
        });
        if (!produced.length) addUnrecognized(entry, 'Missing event title');
        else events.push(...produced);
        continue;
      }
    }

    // 5. Line was not understood — highlight it clearly for the user!
    if (/^\([^)]+\)$/.test(cleanedLine)) {
      addUnrecognized(entry, 'Note has no preceding entry');
    } else if (DMY_TEXT_RE.test(first) || MDY_TEXT_RE.test(first) || ISO_DATE_RE.test(first) || NUMERIC_DATE_RE.test(first)) {
      addUnrecognized(entry, 'Invalid date');
    } else if (BARE_DAY_RE.test(first) && !currentMonth) {
      addUnrecognized(entry, 'Day number has no month header');
    } else {
      addUnrecognized(entry, 'No recognizable date found');
    }
  }

  if (!events.length) {
    throw new Error('Could not find any dated schedule entries in that text');
  }

  // Keep timed entries ahead of all-day entries, entries with venue ahead of
  // bare titles, and non-rehearsal show listings ahead of duplicate rehearsal
  // mentions so duplicate detection preserves the richest entry by default.
  events.sort((a, b) => {
    if (a.shoot_date !== b.shoot_date) return a.shoot_date < b.shoot_date ? -1 : 1;
    const ta = a.start_time || '';
    const tb = b.start_time || '';
    if (Boolean(ta) !== Boolean(tb)) return ta ? -1 : 1;
    if (ta !== tb) return ta < tb ? -1 : 1;
    if (Boolean(a.venue) !== Boolean(b.venue)) return a.venue ? -1 : 1;
    const aReh = /\brehearsal\b/i.test(a.title);
    const bReh = /\brehearsal\b/i.test(b.title);
    if (aReh !== bReh) return aReh ? 1 : -1;
    return a.title.localeCompare(b.title);
  });

  return {
    events,
    unrecognizedLines,
    sourceLanguage: sawBengali ? 'bn' : 'en',
    cancelledCount: 0,
    selfSkippedCount: 0,
    invalidCount: unrecognizedLines.length
  };
}

function isGreetingLine(text) {
  return /^(?:here(?:'|’)s\b|hi\b|hello\b|hey\b|namaskar\b|dear\b|thanks?\b|thank you\b|regards\b)/i.test(
    String(text || '').trim()
  ) && String(text || '').trim().length <= 80;
}

function coalesceContinuationLines(entries) {
  const out = [];
  for (const entry of entries) {
    const prev = out[out.length - 1];
    if (prev) {
      // Standalone parenthetical line (e.g., "(বেণুর থেকে জানতে হবে)" -> "(to confirm with Benu)")
      if (/^\([^)]+\)$/.test(entry.text)) {
        prev.text = `${prev.text} ${entry.text}`.trim();
        prev.original = `${prev.original} ${entry.original}`.trim();
        prev.convertedFromBengali = prev.convertedFromBengali || entry.convertedFromBengali;
        continue;
      }

      // Wrapped title after a "Show, Venue" line missing its play title (e.g., "20 - Show, Tapan Theatre" + "Cholo Potol Tuli")
      const looksLikeIncompleteShow =
        /^\d{1,2}(?:\s+[A-Za-z]+(?:\s+20\d{2})?)?\s*[-–—]\s*(?:show|performance|shoot)(?:[,:\s\-–—]+[^,]+)?$/i.test(prev.text) &&
        !/,\s*[^,]+,\s*[^,]+/.test(prev.text);
      // Wrapped title after a "Date, Venue, Time" line missing its play title (e.g., "10 January, 2027, Patuli, 6:30 pm" + "Cholo Potol Tuli (invited show)")
      const prevHasDate = Boolean(
        splitLeadingDateComma(prev.text, { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 }) ||
        splitLeadingDateSpace(splitSegments(prev.text)[0] || '', { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 }) ||
        parseDateToken(splitSegments(prev.text)[0] || '', { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 })
      );
      const looksLikeTrailingTimeOnly =
        prevHasDate &&
        /(?:,\s*|\s+[-–—]\s*)(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|[01]?\d:[0-5]\d|2[0-3]:[0-5]\d)\s*$/i.test(prev.text);
      const isPlainContinuation =
        !FULL_MONTH_LINE_RE.test(entry.text) &&
        !isSectionHeading(entry.text.replace(/\([^)]*\)/g, '').trim()) &&
        !isGreetingLine(entry.text) &&
        !startsWithDateOrTime(entry.text, { hasActiveDate: true, hasMonth: true }) &&
        !splitLeadingDateComma(entry.text, { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 }) &&
        !splitLeadingDateSpace(splitSegments(entry.text)[0] || '', { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 }) &&
        !splitTrailingDate(entry.text, { currentMonth: 1, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 }) &&
        !hasPeriodPrefix(entry.text) &&
        !/\s+\/\s+/.test(entry.text);

      if ((looksLikeIncompleteShow || looksLikeTrailingTimeOnly) && isPlainContinuation) {
        prev.text = `${prev.text}, ${entry.text}`.trim();
        prev.original = `${prev.original} — ${entry.original}`.trim();
        prev.convertedFromBengali = prev.convertedFromBengali || entry.convertedFromBengali;
        continue;
      }
    }
    out.push({ ...entry });
  }
  return out;
}

function splitLeadingDateComma(line, ctx) {
  // Handle "20 December, 2026, Tapan Theatre, 6:45 pm, Cholo Potol Tuli" first so the year stays with the date.
  const withYearComma = line.match(/^([^,]+),\s*(20\d{2})\s*,\s*(.+)$/);
  if (withYearComma) {
    const combinedDate = `${withYearComma[1].trim()} ${withYearComma[2]}`;
    const parsedWithYear = parseDateToken(combinedDate, ctx);
    if (parsedWithYear) {
      return { datePart: combinedDate, rest: withYearComma[3].trim(), parsedDate: parsedWithYear };
    }
  }
  const idx = line.indexOf(',');
  if (idx <= 0) return null;
  const datePart = line.slice(0, idx).trim();
  const rest = line.slice(idx + 1).trim();
  if (!datePart || !rest) return null;
  const parsedDate = parseDateToken(datePart, ctx);
  if (!parsedDate) return null;
  return { datePart, rest, parsedDate };
}

function splitLeadingDateSpace(line, ctx) {
  const m = String(line || '').trim().match(LEADING_DATE_SPACE_RE);
  if (!m) return null;
  const datePart = m[1].trim();
  const rest = m[2].trim();
  if (!datePart || !rest) return null;
  // Avoid misreading time ranges like "1-2 pm Shesh Proshno" as numeric dates.
  if (/^(?:am|pm)\b/i.test(rest)) return null;
  // Avoid misreading English prose like "15 may be rescheduled" as a May date.
  if (/\bmay$/i.test(datePart) && /^(?:be|not|have)\b/i.test(rest)) return null;
  const parsedDate = parseDateToken(datePart, ctx);
  if (!parsedDate) return null;
  return { datePart, rest, parsedDate };
}

function splitTrailingDate(line, ctx) {
  const m = String(line || '').trim().match(TRAILING_DATE_RE);
  if (!m) return null;
  const rest = m[1].trim();
  const datePart = m[2].trim();
  if (!datePart || !rest) return null;
  const parsedDate = parseDateToken(datePart, ctx);
  if (!parsedDate) return null;
  return { datePart, rest, parsedDate };
}

function isChildTimeLine(line) {
  if (!line) return false;
  const first = splitSegments(line)[0] || '';
  if (splitSegments(line).length >= 2 && Boolean(extractTimeRange(first).startTime)) return true;
  if (splitLeadingTimeColon(line)) return true;
  return Boolean(splitLeadingTimeSpace(line));
}

function splitLeadingTimeSpace(line) {
  const m = String(line || '').match(
    /^(\d{1,2}(?::\d{2})?\s*(?:am|pm)(?:\s*(?:[-–—]|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))?|[01]?\d:[0-5]\d|2[0-3]:[0-5]\d)\s+([^\-–—:].*)$/i
  );
  if (!m) return null;
  const timeRange = extractTimeRange(m[1]);
  if (!timeRange.startTime) return null;
  const rest = m[2].trim();
  if (!rest) return null;
  return { timeRange, rest };
}

function splitCommasOutsideParens(text) {
  const parts = [];
  let current = '';
  let depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
    if (ch === ',' && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function buildEventsFromRest(restSegments, { date, fallbackVenue, sectionKind, forcedTime = null, originalText = null }) {
  const joined = restSegments.join(' — ');

  // Split multi-session lines like "Afternoon: Shesh Proshno / Evening: Cholo Potol Tuli"
  if (restSegments.length === 1 && /\s+\/\s+/.test(joined)) {
    const parts = joined.split(/\s+\/\s+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => PERIOD_PREFIX_RE.test(p) || Boolean(extractTimeRange(p).startTime))) {
      return parts.flatMap((part) =>
        buildEventsFromRest([part], { date, fallbackVenue, sectionKind, forcedTime, originalText })
      );
    }
  }

  let venue = fallbackVenue || null;
  let startTime = forcedTime ? forcedTime.startTime : null;
  let endTime = forcedTime ? forcedTime.endTime : null;
  let titleRaw = '';
  let periodLabel = null;
  const extraNotes = [];
  let explicitShow = false;

  // Handle ["Show", "Sonarpur, Dudh Kheyechhe Myao"] -> collapse to single "Show - Sonarpur, Dudh Kheyechhe Myao"
  let effectiveSegments = restSegments;
  if (restSegments.length >= 2 && /^(?:show|performance|shoot)$/i.test(restSegments[0].trim())) {
    effectiveSegments = [`${restSegments[0].trim()} - ${restSegments.slice(1).join(' — ')}`];
  }

  if (effectiveSegments.length === 1) {
    const seg = effectiveSegments[0];
    const parsedShowAt = parseShowAtSegment(seg);
    if (parsedShowAt) {
      venue = parsedShowAt.venue || venue;
      titleRaw = parsedShowAt.title;
      explicitShow = true;
      extraNotes.push('Show');
      if (parsedShowAt.time.startTime && !startTime) {
        startTime = parsedShowAt.time.startTime;
        endTime = parsedShowAt.time.endTime;
      }
      extraNotes.push(...parsedShowAt.notes);
    } else {
      const periodMatch = seg.match(PERIOD_PREFIX_RE);
      let working = seg;
      if (periodMatch) {
        periodLabel = capitalize(periodMatch[1]);
        working = periodMatch[2].trim();
        extraNotes.push(`${periodLabel} ${sectionKind === 'rehearsal' ? 'rehearsal' : 'session'}`);
        const { cleaned, notes } = parseParens(working);
        const timeInfo = extractTimeRange(cleaned);
        if (timeInfo.startTime && !startTime) {
          startTime = timeInfo.startTime;
          endTime = timeInfo.endTime;
        }
        titleRaw = timeInfo.remainder.trim();
        extraNotes.push(...notes);
      } else {
        const commaParts = splitCommasOutsideParens(working);
        const hasLeadingTime = commaParts.slice(0, -1).some((p) => Boolean(extractTimeRange(p).startTime));
        if (commaParts.length >= 3 || (commaParts.length === 2 && hasLeadingTime)) {
          const metaParts = commaParts.slice(0, -1);
          const titlePart = commaParts[commaParts.length - 1];
          const venueBits = [];
          for (const part of metaParts) {
            const pParens = parseParens(part);
            extraNotes.push(...pParens.notes);
            const tInfo = extractTimeRange(pParens.cleaned);
            if (tInfo.startTime && !startTime) {
              startTime = tInfo.startTime;
              endTime = tInfo.endTime;
            }
            const cleanPiece = tInfo.remainder.replace(/[,;:\s]+$/g, '').replace(/^[,;:\s]+/g, '').trim();
            if (cleanPiece) venueBits.push(cleanPiece);
          }
          if (venueBits.length) venue = venueBits.join(', ');
          const { cleaned, notes } = parseParens(titlePart);
          const titleTime = extractTimeRange(cleaned);
          if (titleTime.startTime && !startTime) {
            startTime = titleTime.startTime;
            endTime = titleTime.endTime;
          }
          titleRaw = titleTime.remainder.trim();
          extraNotes.push(...notes);
          if (sectionKind === 'show' && !extraNotes.length) extraNotes.push('Show');
        } else {
          const { cleaned, notes } = parseParens(working);
          const timeInfo = extractTimeRange(cleaned);
          if (timeInfo.startTime && !startTime) {
            startTime = timeInfo.startTime;
            endTime = timeInfo.endTime;
          }
          titleRaw = timeInfo.remainder.trim();
          extraNotes.push(...notes);
        }
      }
    }
  } else {
    // 2+ segments, e.g., ["Academy, 2:30 pm", "Dudh Kheyechhe Myao"] or ["Tapan Theatre, 6:45 pm", "Cholo Potol Tuli (invited show)"]
    const metaSeg = effectiveSegments[0];
    const lastSeg = effectiveSegments.slice(1).join(' — ');
    const metaTime = extractTimeRange(metaSeg);
    if (metaTime.startTime && !startTime) {
      startTime = metaTime.startTime;
      endTime = metaTime.endTime;
    }
    const cleanMetaVenue = metaTime.remainder.replace(/[,;:\s]+$/g, '').replace(/^[,;:\s]+/g, '').trim();
    if (cleanMetaVenue) venue = cleanMetaVenue;

    const { cleaned, notes } = parseParens(lastSeg);
    const titleTime = extractTimeRange(cleaned);
    if (titleTime.startTime && !startTime) {
      startTime = titleTime.startTime;
      endTime = titleTime.endTime;
    }
    titleRaw = titleTime.remainder.trim();
    extraNotes.push(...notes);
    if (sectionKind === 'show' && !extraNotes.length) extraNotes.push('Show');
  }

  let baseTitle = titleRaw.replace(/^[\s,:;\-–—]+|[\s,:;\-–—]+$/g, '').trim();
  if (!baseTitle) return [];

  // "xyz 1000" — a price at the end of the line is the payment, not the title.
  let fee = null;
  const priced = splitTrailingFee(baseTitle);
  if (priced) {
    baseTitle = priced.title;
    fee = priced.fee;
  }

  const isRehearsal = sectionKind === 'rehearsal' && !explicitShow;
  if (isRehearsal) {
    baseTitle = baseTitle.replace(/^rehearsal\s*[:\-–—]\s*/i, '').trim() || baseTitle;
    if (!extraNotes.some((n) => /rehearsal/i.test(n))) extraNotes.unshift('Rehearsal');
  }

  if (isRehearsal && extraNotes.length > 1 && extraNotes[0] === 'Rehearsal') {
    const restNotes = extraNotes.slice(1);
    extraNotes.length = 0;
    extraNotes.push(`Rehearsal (${restNotes.join('; ')})`);
  }

  const finalVenue = venue ? venue.replace(/\s+/g, ' ').trim().slice(0, MAX_VENUE_LEN) : null;
  const year = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(0, 4) : '';
  const finalTitle = formatTitleWithMeta({
    baseTitle,
    isRehearsal,
    periodLabel,
    venue: finalVenue,
    year
  }).slice(0, MAX_TITLE_LEN);
  const finalNotes = extraNotes.length
    ? [...new Set(extraNotes.map((n) => n.trim()).filter(Boolean))].join('; ').slice(0, MAX_NOTES_LEN)
    : null;

  // Give timed entries without an explicit end a sensible 2-hour default? Leave end_time null if unspecified
  // so we never invent unstated times (existing calendar import handles null end_time cleanly).
  const uidHash = crypto
    .createHash('sha1')
    .update(`${date}|${startTime || ''}|${finalTitle.toLowerCase()}|${(finalVenue || '').toLowerCase()}`, 'utf8')
    .digest('hex')
    .slice(0, 12);

  const event = {
    uid: `wa-${uidHash}@whatsapp-schedule`,
    title: finalTitle,
    shoot_date: date,
    end_date: null,
    start_time: startTime,
    end_time: endTime,
    venue: finalVenue,
    notes: finalNotes,
    sequence: 0,
    recurring: false
  };
  if (fee !== null) event.fee = fee;
  if (originalText) event.originalText = originalText;
  return [event];
}

function formatTitleWithMeta({ baseTitle, isRehearsal, periodLabel, venue, year }) {
  const titleLower = baseTitle.toLowerCase();
  const tags = [];
  const addTag = (tag) => {
    const clean = String(tag || '').trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (titleLower.includes(lower)) return;
    if (tags.some((t) => t.toLowerCase() === lower)) return;
    tags.push(clean);
  };

  if (isRehearsal) addTag('Rehearsal');
  if (periodLabel) addTag(periodLabel);
  if (venue) addTag(venue);
  if (year) addTag(year);

  return tags.length ? `${baseTitle} (${tags.join(', ')})` : baseTitle;
}

function parseShowAtSegment(seg) {
  // Matches:
  //   "Show at Academy, Dudh Kheyechhe Myao"
  //   "Show @ Tapan Theatre, Cholo Potol Tuli"
  //   "Show - Sonarpur, Dudh Kheyechhe Myao"
  //   "Show, Tapan Theatre, Cholo Potol Tuli"
  //   "Show Academy, Dudh Kheyechhe Myao"
  const match = seg.match(/^(?:show|performance|shoot)(?:\s+(?:at|@)\s+|\s*[,:\-–—]\s*|\s+)([^,]+),\s*(.+)$/i);
  if (!match) return null;
  const venueRaw = match[1].trim();
  const restRaw = match[2].trim();
  const venueTime = extractTimeRange(venueRaw);
  const { cleaned, notes } = parseParens(restRaw);
  const titleTime = extractTimeRange(cleaned);
  return {
    venue: venueTime.remainder.trim() || null,
    title: titleTime.remainder.trim(),
    time: venueTime.startTime ? venueTime : titleTime,
    notes
  };
}

function stripBulletAndMarkdown(rawLine) {
  let line = String(rawLine || '').trim();
  if (!line) return '';
  // Remove leading bullets (-, *, •, ·, ▪, ▸, –, —) or numbered list markers ("1. ")
  line = line.replace(/^(?:[•·▪▸\-–—*]+|\d+[.)])\s+/, '');
  // Strip WhatsApp / Markdown bold, italic, and strikethrough wrappers
  line = line.replace(/\*\*([^*]+)\*\*/g, '$1');
  line = line.replace(/\*([^*]+)\*/g, '$1');
  line = line.replace(/__([^_]+)__/g, '$1');
  line = line.replace(/_([^_]+)_/g, '$1');
  line = line.replace(/~([^~]+)~/g, '$1');
  return line.replace(/\s+/g, ' ').trim();
}

function splitSegments(line) {
  // Protect spaced hyphens inside time ranges ("3:00 pm - 5:30 pm") before splitting segments
  const PLACEHOLDER = '\u0000';
  const protectedLine = line.replace(
    /(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s+-\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/gi,
    `$1${PLACEHOLDER}$2`
  );
  return protectedLine
    .split(/\s*(?:—|–)\s*|\s+-\s+/)
    .map((part) => part.replace(new RegExp(PLACEHOLDER, 'g'), ' - ').trim())
    .filter(Boolean);
}

function startsWithDateOrTime(line, { hasActiveDate, hasMonth }) {
  const first = splitSegments(line)[0] || '';
  if (DMY_TEXT_RE.test(first) || MDY_TEXT_RE.test(first) || ISO_DATE_RE.test(first) || NUMERIC_DATE_RE.test(first)) return true;
  if (hasMonth && BARE_DAY_RE.test(first)) return true;
  if (splitLeadingDateComma(line, { currentMonth: hasMonth ? 1 : null, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 })) return true;
  if (splitLeadingDateSpace(first, { currentMonth: hasMonth ? 1 : null, currentYear: 2026, refYear: 2026, refMonth: 1, refDay: 1 })) return true;
  if (hasActiveDate && (Boolean(extractTimeRange(first).startTime) || Boolean(splitLeadingTimeColon(line)) || Boolean(splitLeadingTimeSpace(line)))) {
    return true;
  }
  return false;
}

function isSectionHeading(text) {
  if (!text || text.length > 100) return false;
  if (/\b(rehearsal|performance)\s+(schedule|list|dates?)\b/i.test(text)) return true;
  if (/\b(upcoming\s+shows?|upcoming\s+performance|show\s+schedule|shoot\s+schedule|booking\s+schedule|rehearsal|performance)\b/i.test(text)) {
    return true;
  }
  return /^(?:upcoming\s+)?(?:shows?|shoots?|bookings?|schedule|dates?)\s*:?$/i.test(text.trim());
}

function hasPeriodPrefix(text) {
  return PERIOD_PREFIX_RE.test(String(text || '').trim());
}

function parseDateToken(token, { currentMonth, currentYear, refYear, refMonth, refDay }) {
  const clean = String(token || '').replace(/,+$/g, '').trim();

  let m = clean.match(DMY_TEXT_RE);
  if (m) {
    const day = Number(m[1]);
    const month = MONTHS[m[2].toLowerCase()];
    const year = m[3] ? Number(m[3]) : inferYearForMonthDay(month, day, { refYear, refMonth, refDay });
    return makeValidDate(year, month, day);
  }

  m = clean.match(MDY_TEXT_RE);
  if (m) {
    const month = MONTHS[m[1].toLowerCase()];
    const day = Number(m[2]);
    const year = m[3] ? Number(m[3]) : inferYearForMonthDay(month, day, { refYear, refMonth, refDay });
    return makeValidDate(year, month, day);
  }

  m = clean.match(ISO_DATE_RE);
  if (m) {
    return makeValidDate(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  m = clean.match(NUMERIC_DATE_RE);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year;
    if (m[3]) year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    else year = inferYearForMonthDay(month, day, { refYear, refMonth, refDay });
    return makeValidDate(year, month, day);
  }

  if (currentMonth) {
    m = clean.match(BARE_DAY_RE);
    if (m) {
      const day = Number(m[1]);
      return makeValidDate(currentYear, currentMonth, day);
    }
  }

  return null;
}

function makeValidDate(year, month, day) {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { date: iso, year, month, day };
}

function inferYearForMonthDay(month, day, { refYear, refMonth, refDay }) {
  const refUtc = Date.UTC(refYear, refMonth - 1, refDay);
  const candidates = [refYear - 1, refYear, refYear + 1];
  let bestYear = refYear;
  let bestDiff = Infinity;
  for (const year of candidates) {
    const diff = Math.abs(Date.UTC(year, month - 1, day) - refUtc);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestYear = year;
    }
  }
  return bestYear;
}

/**
 * Split a trailing price off a title: "xyz 1000" → { title: 'xyz', fee: 1000 }.
 *
 * A currency marker always wins. A bare number has to carry at least three
 * digits, so a name like "Part 2" or "Act 12" keeps its number and a show never
 * loses its own numeral.
 */
function splitTrailingFee(text) {
  const raw = String(text || '').trim();
  const match = raw.match(/^(.*?)[\s,;:–—-]+(?:(₹|৳|rs\.?|inr|taka|tk|amount|fee)\s*)?(\d[\d,]{0,8})(?:\s*\/-)?$/i);
  if (!match) return null;
  const title = match[1].trim();
  const currency = match[2];
  const digits = match[3].replace(/,/g, '');
  if (!title || !/[a-z\u0980-\u09FF]{2,}/i.test(title)) return null;
  if (!currency && digits.length < 3) return null;
  const amount = Number(digits);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) return null;
  return { title, fee: amount };
}

function parseParens(input) {
  const notes = [];
  const cleaned = String(input || '').replace(/\(([^)]+)\)/g, (_, inner) => {
    const note = inner.trim();
    if (note) notes.push(note);
    return ' ';
  });
  return { cleaned: cleaned.replace(/\s+/g, ' ').trim(), notes };
}

function extractTimeRange(text) {
  const input = String(text || '');
  const matches = [...input.matchAll(TIME_RE)];
  if (!matches.length) return { startTime: null, endTime: null, remainder: input };

  const first = matches[0];
  const startTime = format24Hour(first);
  let endTime = null;
  let remainder = input.slice(0, first.index) + input.slice(first.index + first[0].length);

  if (matches.length >= 2) {
    const second = matches[1];
    const between = input.slice(first.index + first[0].length, second.index);
    if (/^\s*(?:[-–—]|to)\s*$/i.test(between)) {
      endTime = format24Hour(second);
      remainder = input.slice(0, first.index) + input.slice(second.index + second[0].length);
    }
  }

  return {
    startTime,
    endTime,
    remainder: remainder.replace(/\s*,\s*,\s*/g, ', ').replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, '').trim()
  };
}

function splitLeadingTimeColon(line) {
  const idx = line.indexOf(':');
  if (idx <= 0) return null;
  // Handle "3:00 pm: Title" by splitting at first colon after am/pm if present
  const ampmMatch = line.match(/^(\d{1,2}(?::\d{2})?\s*(?:am|pm)(?:\s*(?:[-–—]|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm))?)\s*:\s*(.+)$/i);
  if (ampmMatch) {
    const timeRange = extractTimeRange(ampmMatch[1]);
    if (timeRange.startTime) return { timeRange, rest: ampmMatch[2].trim() };
  }
  const head = line.slice(0, idx).trim();
  if (TIME_ONLY_PREFIX_RE.test(head)) {
    const timeRange = extractTimeRange(head);
    if (timeRange.startTime) return { timeRange, rest: line.slice(idx + 1).trim() };
  }
  return null;
}

function format24Hour(match) {
  let hours;
  let minutes;
  if (match[3]) {
    hours = Number(match[1]);
    minutes = Number(match[2] || '0');
    const meridiem = match[3].toLowerCase();
    if (hours < 1 || hours > 12 || minutes > 59) return null;
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
  } else {
    hours = Number(match[4]);
    minutes = Number(match[5]);
    if (hours > 23 || minutes > 59) return null;
  }
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function capitalize(word) {
  const s = String(word || '');
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : '';
}

module.exports = { parseScheduleText, MAX_SCHEDULE_TEXT_BYTES };
