'use strict';

const { parseScheduleText } = require('./schedule-text-parser');
const { containsBengali, convertBengaliLineToEnglish, normalizeBengaliDigits } = require('./bengali-schedule');

/**
 * Reads a pasted chat message (WhatsApp etc.) and sorts it into two kinds of
 * record: dated **entries** (shows/shoots, handled by the existing schedule
 * parser) and simple **expenses** (date, details, amount).
 *
 * The whole point of this file is that the vocabulary lives in one object —
 * {@link MESSAGE_RULES} — so a new word someone types in feedback
 * ("makeup", "গাড়িভাড়া", "advance") is a one-line change plus one test case.
 * Nothing here talks to the database or the network.
 *
 * Deliberate bias: it would rather hand a line to the schedule parser or flag
 * it as unread than invent an expense. A false entry is obvious and editable in
 * the preview; a phantom expense is not.
 */

const RULES = {
  /** Anything here makes a line an expense, unless it is clearly a show. */
  expenseWords:
    /(?:\b(?:spent|spend|spending|paid|pay|payment|bought|buy|purchase|bazar|bazaar|bajari|market|rent|fuel|petrol|diesel|light|lite|lights|lighting|makeup|make-up|costume|props?|transport|travell?ing|food|snacks?|tea|khawa|khabar|advance|due|bill|electricity|internet|recharge)\b)|(?:\b(?:bajar|bazaar|khoroch|kharoch|khoroc|kharoc|lait|laait|makeup|bhara|vara|khabar|khawa|cha|din|dilam)\b)|(?:খরচ|কেনা|কিনলাম|কিনেছি|দিলাম|দিয়েছি|বাজার|ভাড়া|লাইট|মেকআপ|খাবার|চা|বিল|টাকা\s*দিলাম|অ্যাডভান্স|অগ্রিম)/i,

  /** Anything here means "this is a performance/shoot", i.e. an entry. */
  incomeWords:
    /(?:\b(?:show|shows|shoot|shoots|programme|program|performance|play|natok|function|rehearsal|rehearsals|booking|show\s*time)\b)|(?:শো|প্রোগ্রাম|অনুষ্ঠান|নাটক|রিহার্সাল|শুটিং|শুট)/i,

  /** A clock time means a performance line, never an expense. */
  timeOfDay:
    /(?:\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b)|(?:\b\d{1,2}[:.]\d{2}\b)|(?:\b(?:morning|afternoon|evening|night|dupur|sokale|bikale|sondhe|raate)\b)|(?:সকাল|দুপুর|বিকেল|সন্ধে|সন্ধ্যা|রাত)/i,

  /** Currency markers — a bare amount without one is not enough on its own. */
  currency: /(?:₹|৳|\brs\.?\b|\binr\b|\brupees?\b|\btaka\b|টাকা)/i,

  /** Relative days, in the forms people actually type (incl. transliteration). */
  relativeDates: {
    today: 0, aj: 0, aaj: 0, 'আজ': 0,
    yesterday: -1, gotokal: -1, gatokkal: -1, 'গতকাল': -1,
    tomorrow: 1, kal: 1, kaal: 1, 'কাল': 1, agamikal: 1, 'আগামীকাল': 1,
    porosh: 2, poroshu: 2, 'পরশু': 2
  },

  /** "Kfc - 154", "Auto-15": a short name, a dash, a price. */
  nameAmount: /^[^\d\n]{2,40}?\s*[-–—:]\s*(?:₹|৳|rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:\/-)?$/i,

  /** "Bubu 30", "Cha badam 20": a short name, a space, a price. */
  nameSpaceAmount:
    /^[^\d\n]{2,40}?\s+(?:₹|৳|rs\.?|inr|taka|tk)?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:\/-)?$/i,

  /** "Hh43", "Rishkaw30": the price glued to the name, no space at all. */
  nameGluedAmount: /^[^\d\n]{2,24}?(?:₹|৳|rs\.?)?\s*\d[\d,]*(?:\.\d{1,2})?\s*(?:\/-)?$/i,

  /** "December 2026" on its own is a section heading, not a price. */
  monthHeading: /^(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+20\d{2}$/i,

  /** "Expenses today", "Expense list:", "খরচ আজ" — a title that also dates the list. */
  expenseHeading:
    /^(?:expenses?|expense\s+list|spendings?|khoroch|khoroch\s+list|kharcha|kharoch|খরচ|খরচের\s+তালিকা)(?:\s+(?:list|for|of|on|today|yesterday|tomorrow|aj|kal|gotokal|আজ|গতকাল|কাল))?(?:\s*:)?$/i,

  /** Whole lines that are chatter or arithmetic, never expenses. */
  ignoreLine:
    /^(?:(?:hi|hii|hello|hey|ok|okay|thanks|thank you|thx|good morning|good night|namaskar|নমস্কার|ধন্যবাদ|ওকে)\b[\s!.,-]*(?:all|everyone|guys|team|friends)?[\s!.,-]*)$/i,
  totalLine: /(?:\b(?:total|subtotal|grand\s*total)\b)|(?:মোট|সর্বমোট)/i,

  /** Words removed from the details: they say "money moved", not what for. */
  detailNoise:
    /(?:\b(?:spent|spend|spending|paid|pay|payment|bought|buy|purchase|for|on|at|the|a|an|of|today|yesterday|tomorrow|aj|kal|gotokal|porosh|rs|inr|rupees?|taka|advance)\b)|(?:খরচ|কিনলাম|কিনেছি|দিলাম|দিয়েছি|জন্য|টাকা|আজ|গতকাল|কাল|পরশু|অগ্রিম)/gi
};

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};

const MAX_MESSAGE_LINES = 400;

/**
 * Parse one pasted message.
 *
 * @param {string} rawText
 * @param {{ now?: Date, mode?: 'both'|'entries'|'expenses' }} [options] — `mode` keeps the
 *   two paste boxes apart: a shooting-entry box reads only entries, an expense box only expenses.
 * @returns {{ events: object[], expenses: object[], unrecognizedLines: object[], ignoredLines: string[], sourceLanguage: 'en'|'bn'|'mixed', cancelledCount: number, selfSkippedCount: number, invalidCount: number }}
 */
function parseMessage(rawText, { now = new Date(), mode = 'both' } = {}) {
  const wantEntries = mode !== 'expenses';
  const wantExpenses = mode !== 'entries';
  const text = String(rawText ?? '');
  const rawLines = text.split(/\r?\n/);
  if (rawLines.length > MAX_MESSAGE_LINES) {
    const error = new Error(`That message has too many lines (limit ${MAX_MESSAGE_LINES})`);
    error.code = 'MESSAGE_TOO_LONG';
    throw error;
  }

  const ignoredLines = [];
  const rows = []; // one decision per line, kept in message order
  let sawBengali = false;
  // the date a list is running under: from a heading ("Expenses today") or
  // from a line that holds nothing but a date ("01/01"), which dates every
  // line below it until the next one
  let listDate = null;

  // Pass 1 — read every line on its own, and pick up a heading such as
  // "Expenses today" (which both names the list and dates it).
  rawLines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const original = String(rawLine || '').trim();
    if (!original) return;
    if (containsBengali(original)) sawBengali = true;

    const stripped = stripBullet(original);
    const normalized = normalizeLine(stripped);
    if (!normalized) return;

    if (RULES.ignoreLine.test(normalized) || RULES.totalLine.test(normalized)) {
      ignoredLines.push(stripped);
      return;
    }

    if (!listDate && RULES.expenseHeading.test(normalized)) {
      const heading = findDate(normalized, { now });
      if (heading.ymd) listDate = heading.ymd;
      ignoredLines.push(stripped);
      return;
    }

    // "01/01" on a line of its own is a date for the list under it — the
    // expense box applies it to every entry that follows
    if (wantExpenses) {
      const dateLine = bareDateLine(normalized, { now });
      if (dateLine.ymd) {
        listDate = dateLine.ymd;
        ignoredLines.push(stripped);
        return;
      }
    }

    const classified = classifyLine(normalized, {
      now,
      raw: stripped,
      defaultDate: listDate,
      // the expense box reads a dated price line as an expense
      preferExpense: wantExpenses && !wantEntries
    });
    rows.push({ lineNumber, original, stripped, normalized, classified });
  });

  // Pass 2 — a message that is clearly a list of expenses may contain a line
  // like "Commission 2400" that carries no expense keyword of its own. Once at
  // least one expense is certain, those plain "something + amount" lines join
  // it instead of being flagged.
  const hasCertainExpense = wantExpenses && rows.some((row) => row.classified.kind === 'expense');
  const expenses = [];
  const scheduleLines = [];
  const unknownReasons = new Map();
  const rejected = []; // lines the expense box could not turn into money

  for (const row of rows) {
    const { classified, stripped, lineNumber } = row;
    if (classified.kind === 'expense') {
      // the shooting-entry box leaves money lines alone, and vice versa
      if (wantExpenses) expenses.push(buildExpense(classified, { stripped, lineNumber, now }));
      else ignoredLines.push(stripped);
      continue;
    }
    if (!wantEntries) {
      // In the expense box a line that is not an expense is either a schedule
      // line (not our business) or something we genuinely could not read — and
      // that second kind is reported rather than quietly dropped.
      if (classified.kind === 'unknown') {
        rejected.push({
          lineNumber,
          text: stripped,
          reason: classified.reason || 'Could not read an expense out of this line'
        });
      } else {
        ignoredLines.push(stripped);
      }
      continue;
    }
    if (hasCertainExpense && isRescuableExpense(row)) {
      const rescued = classifyLine(row.normalized, { now, raw: stripped, defaultDate: listDate, forceExpense: true });
      expenses.push(buildExpense(rescued, { stripped, lineNumber, now }));
      continue;
    }
    if (classified.kind === 'unknown' && classified.reason) {
      // Still handed to the schedule parser: a line like "21 — Shesh Proshno"
      // belongs to the section above it and only looks amount-ish on its own.
      unknownReasons.set(stripped, classified.reason);
    }
    scheduleLines.push({ lineNumber, text: stripLeadingPayment(row.original, stripped) });
  }

  const scheduleText = wantEntries ? scheduleLines.map((line) => line.text).join('\n') : '';
  let schedule = { events: [], unrecognizedLines: [], sourceLanguage: 'en', cancelledCount: 0, selfSkippedCount: 0, invalidCount: 0 };
  let scheduleError = null;
  if (scheduleText.trim()) {
    try {
      schedule = parseScheduleText(scheduleText, { now });
    } catch (error) {
      scheduleError = error;
    }
  }

  // The schedule parser numbers the lines it was given; map those back onto the
  // original message so the "unrecognized" list points at the right line.
  const renumbered = scheduleError
    ? scheduleLines.map((line) => ({
        lineNumber: line.lineNumber,
        text: line.text,
        reason: unknownReasons.get(line.text) || scheduleError.message || 'No recognizable date found'
      }))
    : (schedule.unrecognizedLines || []).map((entry) => {
        const position = Number(entry.lineNumber) - 1;
        const source = scheduleLines[position];
        const text = source ? source.text : entry.text;
        const kinder = unknownReasons.get(String(entry.text || '').trim()) || unknownReasons.get(text);
        return {
          lineNumber: source ? source.lineNumber : entry.lineNumber,
          text,
          reason: kinder || entry.reason
        };
      });

  const unrecognized = wantEntries ? renumbered : rejected;

  return {
    mode,
    events: wantEntries ? schedule.events || [] : [],
    expenses: wantExpenses ? expenses : [],
    unrecognizedLines: unrecognized.sort((a, b) => a.lineNumber - b.lineNumber),
    ignoredLines,
    sourceLanguage: sawBengali ? 'bn' : 'en',
    cancelledCount: schedule.cancelledCount || 0,
    selfSkippedCount: schedule.selfSkippedCount || 0,
    invalidCount: schedule.invalidCount || 0
  };
}

/**
 * Could this flagged line actually be one more expense in an expense list?
 * Requires a name, an amount, and none of the things that mean "a show".
 */
function isRescuableExpense(row) {
  const { normalized, classified } = row;
  if (!classified.amount) return false;
  if (classified.date) return false;
  if (!/^[a-z\u0980-\u09FF]/i.test(normalized)) return false; // a name first, not "21 — Title"
  if (!/[a-z\u0980-\u09FF]{2,}/i.test(normalized)) return false;
  if (RULES.incomeWords.test(normalized)) return false;
  if (RULES.timeOfDay.test(normalized)) return false;
  if (RULES.expenseHeading.test(normalized)) return false;
  if (RULES.monthHeading.test(normalized)) return false;
  return true;
}

/**
 * Decide what one line is. Kept separate (and exported) so the rules can be
 * read, discussed and regression-tested without going through the message.
 *
 * @param {string} normalized ASCII/Bengali-digit-free line
 * @param {{ now?: Date }} [options]
 * @returns {{ kind: 'expense'|'schedule'|'unknown', date: string|null, relativeLabel: string|null, amount: number|null, details: string, warnings: string[], reason?: string }}
 */
function classifyLine(
  normalized,
  { now = new Date(), raw = '', defaultDate = null, forceExpense = false, preferExpense = false } = {}
) {
  // Match the vocabulary against the line as typed *and* as normalized: a
  // Bengali "খরচ" is a keyword before transliteration turns it into "Khoroch".
  const both = raw && raw !== normalized ? `${normalized}\n${raw}` : normalized;
  const hasExpenseWord = RULES.expenseWords.test(both);
  const hasIncomeWord = RULES.incomeWords.test(both);
  const hasTime = RULES.timeOfDay.test(both);
  const hasCurrency = RULES.currency.test(both);
  const date = findDate(normalized, { now });
  const amount = findAmount(normalized, date);

  // A show with a date or a time is an entry — even when it also says "paid"
  // or "advance" ("paid 2000 advance Show Academy 1 jan").
  if (hasIncomeWord && (date.ymd || hasTime)) return { kind: 'schedule' };

  const detailSource = raw && containsBengali(raw) ? raw : normalized;
  const dated = date.ymd || defaultDate || null;
  const fromHeading = Boolean(!date.ymd && defaultDate);

  if (forceExpense) {
    return {
      kind: 'expense',
      date: dated,
      relativeLabel: date.label,
      amount: amount.value,
      amountText: amount.text,
      details: cleanDetails(detailSource, { date, amount }),
      warnings: []
    };
  }

  // The expense box decides intent: there, a dated line that ends in a price is
  // money spent on that date — "20/12 Hhh 555" is ₹555 on 20 December. In the
  // shooting box the very same line stays a show entry.
  if (preferExpense && !hasIncomeWord && !hasTime && amount.value && date.ymd) {
    const withoutDate = normalized
      .replace(date.matchText, ' ')
      .replace(/^[\s—–\-:;,./]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (RULES.nameSpaceAmount.test(withoutDate) || RULES.nameGluedAmount.test(withoutDate)) {
      return expenseResult(normalized, detailSource, { ...date }, amount, { hasIncomeWord });
    }
  }

  if (RULES.monthHeading.test(normalized)) return { kind: 'schedule' };

  // "Kfc - 154", "Auto-15", "Rishkaw-30", "Bubu 30": a name and a price with no
  // show words is an expense, whatever the name happens to be.
  if (
    !hasIncomeWord &&
    !hasTime &&
    amount.value &&
    (RULES.nameAmount.test(normalized) ||
      RULES.nameSpaceAmount.test(normalized) ||
      RULES.nameGluedAmount.test(normalized))
  ) {
    return {
      kind: 'expense',
      date: dated,
      relativeLabel: date.label,
      amount: amount.value,
      amountText: amount.text,
      details: cleanDetails(detailSource, { date, amount }),
      warnings: []
    };
  }

  if (hasExpenseWord) {
    if (!amount.value) {
      return { kind: 'unknown', reason: 'Looks like an expense but no amount was found', date: date.ymd, amount: null, details: '', warnings: [] };
    }
    return expenseResult(normalized, detailSource, { ...date, ymd: dated, fromHeading }, amount, { hasIncomeWord });
  }

  if (hasTime) return { kind: 'schedule' };
  if (date.ymd && amount.value) return { kind: 'schedule' };
  if (hasCurrency && amount.value) return expenseResult(normalized, detailSource, { ...date, ymd: dated, fromHeading }, amount, { hasIncomeWord });
  if (date.ymd) return { kind: 'schedule' };
  if (amount.value) {
    return { kind: 'unknown', reason: 'Just an amount — add what it was for', date: null, amount: amount.value, details: '', warnings: [] };
  }

  return { kind: 'unknown', reason: 'No date, amount or show title found', date: null, amount: null, details: '', warnings: [] };
}

function expenseResult(normalized, detailSource, date, amount, { hasIncomeWord } = {}) {
  return {
    kind: 'expense',
    date: date.ymd,
    fromHeading: Boolean(date.fromHeading),
    relativeLabel: date.label,
    amount: amount.value,
    amountText: amount.text,
    details: cleanDetails(detailSource, { date, amount }),
    warnings: hasIncomeWord ? ['also mentions a show — check it is not an entry'] : []
  };
}

/**
 * "paid 2000 advance Show Academy" is a payment towards a show, not a title.
 * Only used for lines handed to the schedule parser, so imported calendars and
 * existing schedule messages keep their exact behaviour.
 */
function stripLeadingPayment(line, fallback = line) {
  const source = String(line);
  const stripped = source
    .replace(/^(?:paid|pay|spent|advance|adv|booking|deposit)\s*(?:₹|৳|rs\.?|inr)?\s*[\d][\d,]*(?:\.\d{1,2})?\s*(?:\/-)?\s*/i, '')
    .replace(/^(?:advance|adv\.?|deposit|booking)\s+/i, '')
    .replace(/^[-–—]\s*/, '')
    .trim();
  return stripped && stripped !== source.trim() ? stripped : fallback;
}

/** Strip chat furniture: bullets, numbered lists, leading dashes. */
function stripBullet(line) {
  return String(line)
    .replace(/^\s*[*•▪◦·]\s+/, '')     // a bullet, not the ** of markdown bold
    .replace(/^\s*[-–—]\s+/, '')
    .replace(/^\s*\d{1,2}[.)]\s+/, '')
    .trim();
}

/** Bengali digits → ASCII, Bengali months/clock phrases → English, one spacing. */
function normalizeLine(line) {
  const asciiDigits = normalizeBengaliDigits(String(line));
  const english = containsBengali(asciiDigits) ? convertBengaliLineToEnglish(asciiDigits) : asciiDigits;
  return english.replace(/\s+/g, ' ').trim();
}

const FILLER_WORDS =
  /\b(?:date|dated|on|of|expenses?|expense\s+list|spendings?|list|khoroch|kharcha|kharoch|total|entries|entry)\b/gi;
const WEEKDAYS =
  /\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)\b/gi;
const BENGALI_WEEKDAYS = /(?:রবিবার|সোমবার|মঙ্গলবার|বুধবার|বৃহস্পতিবার|শুক্রবার|শনিবার|রবি|সোম|মঙ্গল|বুধ|বৃহঃ|শুক্র|শনি)/g;

/**
 * A line that is *only* a date — "01/01", "1 Jan 2027", "today", maybe with a
 * weekday or a word like "Date:" around it. Such a line is a header for the
 * lines under it rather than an entry of its own.
 *
 * @returns {{ ymd: string|null, label: string|null, matchText: string }}
 */
function bareDateLine(line, { now = new Date() } = {}) {
  const date = findDate(line, { now });
  if (!date.ymd || !date.matchText) return { ymd: null, label: null, matchText: '' };
  const rest = String(line)
    .replace(date.matchText, ' ')
    .replace(FILLER_WORDS, ' ')
    .replace(WEEKDAYS, ' ')
    .replace(BENGALI_WEEKDAYS, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return rest ? { ymd: null, label: null, matchText: '' } : date;
}

/**
 * Find the first recognizable date in a line.
 *
 * @returns {{ ymd: string|null, label: string|null, matchText: string }}
 */
function findDate(line, { now = new Date() } = {}) {
  const relative = line.match(
    /\b(today|yesterday|tomorrow|aj|aaj|gotokal|gatokkal|kal|kaal|agamikal|porosh|poroshu)\b|(আজ|গতকাল|কাল|পরশু)/i
  );
  if (relative) {
    const word = String(relative[1] || relative[2] || '').toLowerCase();
    const offset = RULES.relativeDates[word];
    if (Number.isFinite(offset)) {
      const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      base.setDate(base.getDate() + offset);
      return { ymd: toYmd(base), label: word, matchText: relative[0] };
    }
  }

  const iso = line.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (iso) {
    const ymd = buildYmd(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    if (ymd) return { ymd, label: null, matchText: iso[0] };
  }

  const numeric = line.match(/\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/);
  if (numeric) {
    const year = numeric[3] ? normalizeYear(Number(numeric[3])) : inferYear(Number(numeric[2]), Number(numeric[1]), now);
    const ymd = buildYmd(year, Number(numeric[2]), Number(numeric[1]));
    if (ymd) return { ymd, label: null, matchText: numeric[0] };
  }

  const dayMonth = line.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})(?:,?\s+(20\d{2}))?\b/i);
  if (dayMonth && MONTHS[dayMonth[2].toLowerCase()]) {
    const month = MONTHS[dayMonth[2].toLowerCase()];
    const year = dayMonth[3] ? Number(dayMonth[3]) : inferYear(month, Number(dayMonth[1]), now);
    const ymd = buildYmd(year, month, Number(dayMonth[1]));
    if (ymd) return { ymd, label: null, matchText: dayMonth[0] };
  }

  const monthDay = line.match(/\b([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/i);
  if (monthDay && MONTHS[monthDay[1].toLowerCase()]) {
    const month = MONTHS[monthDay[1].toLowerCase()];
    const year = monthDay[3] ? Number(monthDay[3]) : inferYear(month, Number(monthDay[2]), now);
    const ymd = buildYmd(year, month, Number(monthDay[2]));
    if (ymd) return { ymd, label: null, matchText: monthDay[0] };
  }

  return { ymd: null, label: null, matchText: '' };
}

/**
 * Find the money on a line.
 *
 * Preference: the number attached to a currency marker ("₹450", "450 taka"),
 * otherwise the last plain number ("lights 450"), because people write the
 * thing first and the price after it.
 *
 * @returns {{ value: number|null, text: string }}
 */
function findAmount(line, date = {}) {
  const withoutDate = date && date.matchText ? line.replace(date.matchText, ' ') : line;
  // clock times are not amounts
  const withoutTime = withoutDate.replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, ' ').replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ');

  const currencyFirst = withoutTime.match(
    /(?:₹|৳|rs\.?|inr|rupees?|taka)\s*([\d][\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?/i
  );
  if (currencyFirst) {
    const value = toNumber(currencyFirst[1]);
    if (value !== null) return { value, text: currencyFirst[0].trim() };
  }
  const currencyAfter = withoutTime.match(
    /([\d][\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?\s*(?:₹|৳|rs\.?|inr|rupees?|taka)/i
  );
  if (currencyAfter) {
    const value = toNumber(currencyAfter[1]);
    if (value !== null) return { value, text: currencyAfter[0].trim() };
  }

  const plain = withoutTime.match(/([\d][\d,]*(?:\.\d{1,2})?)\s*(?:\/-)?/g);
  if (plain && plain.length) {
    for (let i = plain.length - 1; i >= 0; i -= 1) {
      const raw = plain[i].replace(/\/-$/, '').trim();
      const value = toNumber(raw);
      if (value !== null && value > 0) return { value, text: raw };
    }
  }
  return { value: null, text: '' };
}

/** What the money was for: the line with dates, amounts and verbs taken out. */
function cleanDetails(line, { date = {}, amount = {} } = {}) {
  let rest = String(line);
  if (date && date.matchText) rest = rest.replace(date.matchText, ' ');
  if (amount && amount.text) rest = rest.replace(amount.text, ' ');
  rest = rest
    .replace(/(?:₹|৳|\brs\.?\b|\binr\b|\brupees?\b|\btaka\b)/gi, ' ')
    .replace(/([0-9০-৯][\d০-৯,]*(?:\.\d{1,2})?)\s*(?:\/-)?/g, ' ')
    .replace(RULES.detailNoise, ' ')
    .replace(/[()[\]{}]/g, ' ')
    .replace(/\s*[-–—:;|/,]+\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!rest) return 'Expense';
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function buildExpense(classified, { stripped, lineNumber, now = new Date() }) {
  const assumedToday = !classified.date && !classified.fromHeading;
  const warnings = [...(classified.warnings || [])];
  if (assumedToday) warnings.push('no date in the message — using today');
  return {
    uid: `msg-exp-${lineNumber}`,
    details: classified.details,
    expense_date: classified.date || toYmd(now),
    amount: classified.amount,
    raw: stripped,
    lineNumber,
    assumedToday,
    warnings
  };
}

function toNumber(raw) {
  const cleaned = String(raw ?? '').replace(/,/g, '').replace(/\/-$/, '').trim();
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function normalizeYear(year) {
  if (year >= 100) return year;
  return 2000 + year;
}

/**
 * A date without a year means the one nearest to today: "5 jan" typed in
 * December is the coming January, "12 dec" typed on the 19th is last week.
 */
function inferYear(month, day, now) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const year = now.getFullYear();
  const nearest = [year - 1, year, year + 1]
    .map((candidate) => ({ candidate, distance: Math.abs(new Date(candidate, month - 1, day).getTime() - today) }))
    .sort((a, b) => a.distance - b.distance)[0];
  return nearest.candidate;
}

function buildYmd(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return toYmd(date);
}

/** Local Y-M-D (never UTC-shifted). */
function toYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

module.exports = { parseMessage, classifyLine, findDate, findAmount, cleanDetails, MESSAGE_RULES: RULES, MAX_MESSAGE_LINES };
