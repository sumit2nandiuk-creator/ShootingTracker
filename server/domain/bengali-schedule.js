'use strict';

/**
 * Pure-Node Bengali → English normalizer & transliterator for WhatsApp
 * performance/rehearsal schedules.
 *
 * Strategy:
 * 1. Normalize Unicode (precompose Bengali nukta forms like য+় -> য়, strip
 *    zero-width formatting chars, convert Bengali digits ০-৯ -> 0-9).
 * 2. Translate Bengali time expressions (e.g., "দুপুর ৩টে", "সন্ধে ৬-৩০",
 *    "সাড়ে ৬টা", "বিকেল-", "সন্ধে-"), month names (including oblique forms
 *    like "ডিসেম্বরে"), known theatre titles/venues/phrases, and note patterns
 *    like "(বেণুর থেকে জানতে হবে)" -> "(to confirm with Benu)".
 * 3. Fall back to a rule-based Bengali phonetic transliterator for any
 *    remaining Bengali words so unseen play titles, venues, or names still
 *    produce clean, readable English.
 */

const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const BENGALI_DIGITS = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9'
};

const BENGALI_MONTHS = [
  ['জানুয়ারী', 'January'], ['জানুয়ারি', 'January'], ['জানু', 'Jan'],
  ['ফেব্রুয়ারী', 'February'], ['ফেব্রুয়ারি', 'February'], ['ফেব্রু', 'Feb'],
  ['মার্চ', 'March'],
  ['এপ্রিল', 'April'],
  ['জুলাই', 'July'],
  ['জুন', 'June'],
  ['আগষ্ট', 'August'], ['আগস্ট', 'August'],
  ['সেপ্টেম্বর', 'September'], ['সেপ্টে', 'Sept'],
  ['অক্টোবর', 'October'], ['অক্টো', 'Oct'],
  ['নভেম্বর', 'November'], ['নভে', 'Nov'],
  ['ডিসেম্বর', 'December'], ['ডিসে', 'Dec'],
  ['মে', 'May']
];

// Longest-first phrase & word glossary for Bengali theatre/shoot schedules.
// Spellings align with the English schedule convention used across Financial Tracker.
const BENGALI_GLOSSARY = [
  // Multi-word schedule phrases & section headings
  ['বিস্তারিত রিহার্সাল তালিকা', 'detailed rehearsal schedule'],
  ['বিস্তারিত রিহার্স্যাল তালিকা', 'detailed rehearsal schedule'],
  ['আসন্ন পারফরম্যান্স তালিকা', 'upcoming performance schedule'],
  ['আসন্ন অনুষ্ঠানের তালিকা', 'upcoming performance schedule'],
  ['আসন্ন শোয়ের তালিকা', 'upcoming performance schedule'],
  ['রিহার্সাল তালিকা', 'rehearsal schedule'],
  ['রিহার্স্যাল তালিকা', 'rehearsal schedule'],
  ['পারফরম্যান্স তালিকা', 'performance schedule'],
  ['প্রদর্শনীর তালিকা', 'performance schedule'],
  ['অনুষ্ঠানের তালিকা', 'performance schedule'],
  ['শোয়ের তালিকা', 'performance schedule'],
  ['শো তালিকা', 'performance schedule'],
  ['আসন্ন শো', 'upcoming show'],
  ['আমন্ত্রিত শো', 'invited show'],
  ['নিমন্ত্রিত শো', 'invited show'],
  ['ইনভাইটেড শো', 'invited show'],
  ['আমন্ত্রিত', 'invited show'],
  ['নিমন্ত্রিত', 'invited show'],
  ['ইনভাইটেড', 'invited show'],
  ['বিস্তারিত', 'detailed'],
  ['থেকে জানতে হবে', 'to confirm'],
  ['কনফার্ম করতে হবে', 'to confirm'],
  ['নিশ্চিত করতে হবে', 'to confirm'],
  ['পরে জানানো হবে', 'to be announced'],
  ['জানানো হবে', 'to be announced'],
  ['দেওয়া হল', ''],
  ['দেওয়া হলো', ''],
  ['রয়েছে', ''],
  ['আছে', ''],
  ['বেশ কয়েকটি', 'several'],
  ['কয়েকটি', 'several'],
  ['তাই', ''],

  // Known plays & production titles (exact English spellings used by the user)
  ['দুধ খেয়েছে ম্যাঁও', 'Dudh Kheyechhe Myao'],
  ['দুধ খেয়েছে ম্যাও', 'Dudh Kheyechhe Myao'],
  ['দুধ খেয়েছে মেঁও', 'Dudh Kheyechhe Myao'],
  ['চলো পটল তুলি', 'Cholo Potol Tuli'],
  ['চল পটল তুলি', 'Cholo Potol Tuli'],
  ['শেষ প্রশ্ন', 'Shesh Proshno'],
  ['সারদা', 'Sarada'],

  // Known venues & localities (Kolkata / West Bengal theatre circuit)
  ['বেহালা শরৎ সদন', 'Behala Sarat Sadan'],
  ['অ্যাকাডেমি অফ ফাইন আর্টস', 'Academy of Fine Arts'],
  ['একাডেমি অফ ফাইন আর্টস', 'Academy of Fine Arts'],
  ['মধুসূদন মঞ্চ', 'Madhusudan'],
  ['তপন থিয়েটার', 'Tapan Theatre'],
  ['রবীন্দ্র সদন', 'Rabindra Sadan'],
  ['শিশির মঞ্চ', 'Sisir Manch'],
  ['গিরিশ মঞ্চ', 'Girish Manch'],
  ['উত্তম মঞ্চ', 'Uttam Mancha'],
  ['জ্ঞান মঞ্চ', 'Gyan Manch'],
  ['স্টার থিয়েটার', 'Star Theatre'],
  ['মিনারভা থিয়েটার', 'Minerva Theatre'],
  ['মিনারভা', 'Minerva'],
  ['অ্যাকাডেমি', 'Academy'],
  ['একাডেমি', 'Academy'],
  ['মধুসূদন', 'Madhusudan'],
  ['সোনারপুর', 'Sonarpur'],
  ['ব্যারাকপুর', 'Barrackpore'],
  ['বারাকপুর', 'Barrackpore'],
  ['বৈদ্যবাটী', 'Baidyabati'],
  ['বৈদ্যবাটি', 'Baidyabati'],
  ['বিরাটী', 'Birati'],
  ['বিরাটি', 'Birati'],
  ['পাটুলি', 'Patuli'],
  ['পাটুলী', 'Patuli'],
  ['বেহালা', 'Behala'],
  ['কলকাতা', 'Kolkata'],
  ['হাওড়া', 'Howrah'],
  ['শ্রীরামপুর', 'Serampore'],
  ['চন্দননগর', 'Chandannagar'],
  ['কামারহাটি', 'Kamarhati'],
  ['বেলঘরিয়া', 'Belgharia'],
  ['দমদম', 'Dum Dum'],
  ['সল্টলেক', 'Salt Lake'],
  ['বালিগঞ্জ', 'Ballygunge'],
  ['যাদবপুর', 'Jadavpur'],
  ['আলিপুর', 'Alipore'],
  ['বারাসাত', 'Barasat'],
  ['কল্যাণী', 'Kalyani'],
  ['আসানসোল', 'Asansol'],
  ['দুর্গাপুর', 'Durgapur'],
  ['শিলিগুড়ি', 'Siliguri'],
  ['বর্ধমান', 'Burdwan'],
  ['পানিহাটি', 'Panihati'],
  ['নৈহাটি', 'Naihati'],
  ['ভাটপাড়া', 'Bhatpara'],
  ['শ্যামবাজার', 'Shyambazar'],
  ['টালিগঞ্জ', 'Tollygunge'],
  ['গড়িয়া', 'Garia'],
  ['থিয়েটার', 'Theatre'],
  ['সদন', 'Sadan'],
  ['মঞ্চ', 'Manch'],
  ['হল', 'Hall'],
  ['অডিটোরিয়াম', 'Auditorium'],

  // Organizations, roles & schedule terms
  ['ফিল্ম সার্ভিস', 'Film Service'],
  ['রিহার্স্যাল', 'Rehearsal'],
  ['রিহার্সাল', 'Rehearsal'],
  ['মহড়া', 'Rehearsal'],
  ['পারফরম্যান্স', 'Performance'],
  ['প্রদর্শনী', 'Performance'],
  ['অনুষ্ঠান', 'Show'],
  ['মঞ্চায়ন', 'Show'],
  ['শুটিং', 'Shoot'],
  ['শুট', 'Shoot'],
  ['তালিকা', 'schedule'],
  ['শিডিউল', 'schedule'],
  ['সূচি', 'schedule'],
  ['কনফার্ম', 'confirm'],
  ['নিশ্চিত', 'confirm'],
  ['বাতিল', 'cancelled'],
  ['তারিখ', 'date'],
  ['সময়', 'time'],
  ['স্থান', 'venue'],
  ['বেণু', 'Benu'],
  ['তপন', 'Tapan'],
  ['শো', 'Show']
];

const BENGALI_VOWELS = {
  'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u',
  'ঋ': 'ri', 'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou'
};

const BENGALI_MATRAS = {
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u',
  'ৃ': 'ri', 'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou'
};

const BENGALI_CONSONANTS = {
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'chh', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'ph', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh',
  'স': 's', 'হ': 'h', 'ড়': 'r', 'ঢ়': 'rh', 'য়': 'y',
  'ৎ': 't'
};

const BENGALI_MODIFIERS = {
  'ং': 'ng',
  'ঁ': 'n',
  'ঃ': 'h'
};

const HASANTA = '্';
const WORD_BOUNDARY_AFTER = '(?=[\\s,;:.!?/()\\[\\]{}\\-–—"\'’”]|$)';
const WORD_BOUNDARY_BEFORE = '(?:^|(?<=[\\s,;:.!?/()\\[\\]{}\\-–—"\'‘“]))';

function containsBengali(text) {
  return BENGALI_CHAR_RE.test(String(text || ''));
}

function normalizeBengaliDigits(text) {
  return String(text || '').replace(/[০-৯]/g, (d) => BENGALI_DIGITS[d] || d);
}

/**
 * Canonicalize Bengali Unicode forms (precompose nukta letters so য+় === য়,
 * strip invisible zero-width joiners/markers, and map Bengali digits ০-৯ to ASCII).
 */
function normalizeBengaliText(text) {
  let out = String(text || '').normalize('NFC');
  // Precompose nukta pairs that some Android/iOS keyboards emit decomposed
  out = out
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
  out = normalizeBengaliDigits(out);
  return out;
}

/**
 * Convert a single Bengali schedule line into normalized English text suitable
 * for `parseScheduleText()`.
 *
 * Preserves line structure, separators, and parenthetical notes.
 */
function convertBengaliLineToEnglish(rawLine) {
  const normalized = normalizeBengaliText(rawLine).trim();
  if (!normalized) return '';
  if (!containsBengali(normalized)) return normalized;

  let line = normalized;

  // 1. Handle Bengali sentence-style headings (e.g., "ডিসেম্বরে বেশ কয়েকটি শো রয়েছে, তাই বিস্তারিত রিহার্সাল তালিকা দেওয়া হল")
  const hasRehearsalCue = /রিহার্স[া্যা]ল|মহড়া/.test(line);
  const hasScheduleCue = /তালিকা|শিডিউল|সূচি/.test(line);
  if (hasRehearsalCue && hasScheduleCue && !/^\d{1,2}\s*[-–—:,]/.test(line)) {
    return 'Rehearsal schedule';
  }
  const hasShowHeadingCue = /আসন্ন\s*শো|আগামী|পারফরম্যান্স|প্রদর্শনী|অনুষ্ঠান|অভিনয়|নাটক|মঞ্চায়ন/.test(line);
  if (hasShowHeadingCue && hasScheduleCue && !/^\d{1,2}\s*[-–—:,]/.test(line)) {
    return 'Upcoming performance schedule';
  }

  // 2. Convert Bengali time expressions BEFORE general glossary substitution:
  //    - "সাড়ে ৬টা" -> "6:30", "পৌনে ৭টা" -> "6:45", "সোয়া ৬টা" -> "6:15"
  line = convertBengaliClockPhrases(line);

  // 3. Convert Bengali period + optional hyphen prefixes ("বিকেল- শেষ প্রশ্ন/সন্ধে-চলো পটল তুলি")
  //    into English "Afternoon: ... / Evening: ...".
  line = line.replace(
    /(সকাল|দুপুর|বিকেল|বিকাল|সন্ধে|সন্ধ্যা|রাত|রাত্রি)\s*[-–—:]\s*/g,
    (_, period) => `${bengaliPeriodToEnglish(period)}: `
  );

  // 4. Convert Bengali month names (with optional locative suffixes -এ / -তে / -য়)
  for (const [bn, en] of BENGALI_MONTHS) {
    const re = new RegExp(`${WORD_BOUNDARY_BEFORE}${escapeRegExp(bn)}(?:ে|তে|য়)?${WORD_BOUNDARY_AFTER}`, 'g');
    line = line.replace(re, en);
  }

  // 5. Convert Bengali possessive confirmation note ("(বেণুর থেকে জানতে হবে)" -> "(to confirm with Benu)")
  line = line.replace(
    /([^\s(),\-–—]+?)(?:এর|-এর|র)\s+থেকে\s+জানতে\s+হবে/g,
    (_, who) => {
      const name = translateOrTransliteratePhrase(who.replace(/র$/, ''));
      return `to confirm with ${name || transliterateBengaliWord(who)}`;
    }
  );
  line = line.replace(
    /([^\s(),\-–—]+?)\s+(?:কে|এর\s+সাথে|র\s+সাথে)\s+(?:জিজ্ঞাসা|জিজ্ঞেস|কনফার্ম|নিশ্চিত)\s+করতে\s+হবে/g,
    (_, who) => {
      const name = translateOrTransliteratePhrase(who);
      return `to confirm with ${name || transliterateBengaliWord(who)}`;
    }
  );

  // 6. Replace known glossary phrases & theatre titles/venues (longest first)
  for (const [bn, en] of BENGALI_GLOSSARY) {
    const re = new RegExp(`${WORD_BOUNDARY_BEFORE}${escapeRegExp(bn)}${WORD_BOUNDARY_AFTER}`, 'g');
    line = line.replace(re, en);
  }

  // 7. Convert any remaining standalone Bengali period words (e.g., inside slashes)
  line = line.replace(
    new RegExp(`${WORD_BOUNDARY_BEFORE}(সকাল|দুপুর|বিকেল|বিকাল|সন্ধে|সন্ধ্যা|রাত|রাত্রি)${WORD_BOUNDARY_AFTER}`, 'g'),
    (_, period) => bengaliPeriodToEnglish(period)
  );

  // 8. Transliterate any remaining unknown Bengali words phonetically
  line = line.replace(/[\u0980-\u09FF]+/g, (word) => transliterateBengaliWord(word));

  // 9. Clean up Bengali danda (।) and tight spacing around slashes / parentheses / hyphens
  line = line
    .replace(/।/g, '.')
    .replace(/,(\S)/g, ', $1')
    .replace(/([^\s])\s*\(/g, '$1 (')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();

  // Normalize unspaced hyphen delimiters ONLY outside times (like "6:30 pm" or "3:00-5:00"):
  //   "2- Sarada" -> "2 - Sarada"
  //   "4-Shesh Proshno" -> "4 - Shesh Proshno"
  //   "29-Show-Sonarpur, ..." -> "29 - Show - Sonarpur, ..."
  //   "3:00 pm- Shesh Proshno" -> "3:00 pm - Shesh Proshno"
  //   "6:30 pm-Dudh Kheyechhe Myao" -> "6:30 pm - Dudh Kheyechhe Myao"
  //   "November 30 -Sarada" -> "November 30 - Sarada"
  line = normalizeScheduleHyphens(line);

  return line;
}

function convertBengaliClockPhrases(text) {
  let out = String(text || '');

  // Handle "সাড়ে ৬টা" -> "6:30", "পৌনে ৭টা" -> "6:45", "সোয়া ৬টা" -> "6:15"
  const periodGroup = '(সকাল|দুপুর|বিকেল|বিকাল|সন্ধে|সন্ধ্যা|রাত|রাত্রি)?';
  const suffixGroup = '(?:টা(?:য়|র)?|টে(?:য়|র)?|টো(?:য়|র)?)?';

  out = out.replace(
    new RegExp(`${periodGroup}\\s*সাড়ে\\s*(\\d{1,2})${suffixGroup}`, 'g'),
    (_, period, hh) => formatBengaliTime(period, Number(hh), 30)
  );
  out = out.replace(
    new RegExp(`${periodGroup}\\s*সোয়া\\s*(\\d{1,2})${suffixGroup}`, 'g'),
    (_, period, hh) => formatBengaliTime(period, Number(hh), 15)
  );
  out = out.replace(
    new RegExp(`${periodGroup}\\s*পৌনে\\s*(\\d{1,2})${suffixGroup}`, 'g'),
    (_, period, hh) => {
      const prevHour = Number(hh) === 1 ? 12 : Number(hh) - 1;
      return formatBengaliTime(period, prevHour, 45);
    }
  );

  // Period + hour + (colon or hyphen or টা) + minutes: e.g., "সন্ধে ৬-৩০", "দুপুর ৩:১৫", "সন্ধ্যা ৬টা ৩০"
  out = out.replace(
    new RegExp(`${periodGroup}\\s*(\\d{1,2})(?:\\s*[:\\-]\\s*|\\s*(?:টা|টে)\\s*)(\\d{2})${suffixGroup}(?![\\d])`, 'g'),
    (full, period, hh, mm) => {
      const hour = Number(hh);
      const min = Number(mm);
      if (hour > 23 || min > 59) return full;
      // Only treat bare "N-MM" without period/টা as a time if period exists or mm is valid clock minute
      if (!period && !/[:টাটে]/.test(full)) return full;
      return formatBengaliTime(period, hour, min);
    }
  );

  // Period + hour + optional টা/টে: e.g., "দুপুর ৩টে", "সকাল ১০টা", "সন্ধে ৭টায়"
  out = out.replace(
    new RegExp(`(সকাল|দুপুর|বিকেল|বিকাল|সন্ধে|সন্ধ্যা|রাত|রাত্রি)\\s*(\\d{1,2})(?:\\s*(?:টা(?:য়|র)?|টে(?:য়|র)?|টো(?:য়|র)?))?(?=\\s*(?:[-–—:,/]|$))`, 'g'),
    (_, period, hh) => formatBengaliTime(period, Number(hh), 0)
  );

  // Bare hour + টা/টে without period word: e.g., "৭টায়", "৩টে"
  out = out.replace(
    /(\d{1,2})\s*(?:টা(?:য়|র)?|টে(?:য়|র)?|টো(?:য়|র)?)(?=\s*(?:[-–—:,/]|$))/g,
    (_, hh) => {
      const h = Number(hh);
      if (h < 1 || h > 23) return _;
      return `${h}:00`;
    }
  );

  // Bare hyphenated clock time after a comma or dash separator (NOT at line start,
  // so dates like "31-12" stay untouched): e.g., ", মধুসূদন, ৬-৩০," -> ", মধুসূদন, 6:30 pm,"
  out = out.replace(
    /([,—–:]\s*)(\d{1,2})\s*-\s*(\d{2})(?=\s*(?:[,;:/—–]|$))/g,
    (full, prefix, hh, mm) => {
      const hour = Number(hh);
      const min = Number(mm);
      if (hour < 1 || hour > 23 || min > 59 || min % 5 !== 0) return full;
      const paddedMin = String(min).padStart(2, '0');
      // Theatre/show shorthand "6-30", "2-30", "3-00" denotes afternoon/evening (pm).
      if (hour >= 1 && hour <= 8) return `${prefix}${hour}:${paddedMin} pm`;
      return `${prefix}${hour}:${paddedMin}`;
    }
  );

  return out;
}

function formatBengaliTime(period, rawHour, minutes) {
  let hour = rawHour;
  if (hour < 0 || hour > 23 || minutes < 0 || minutes > 59) return `${rawHour}:${String(minutes).padStart(2, '0')}`;
  const mm = String(minutes).padStart(2, '0');
  if (!period) return `${hour}:${mm}`;

  let meridiem = 'am';
  if (period === 'সকাল') {
    meridiem = hour === 12 ? 'pm' : 'am';
  } else if (period === 'দুপুর') {
    meridiem = 'pm';
    if (hour > 12) hour -= 12;
  } else if (period === 'বিকেল' || period === 'বিকাল' || period === 'সন্ধে' || period === 'সন্ধ্যা') {
    meridiem = 'pm';
    if (hour > 12) hour -= 12;
  } else if (period === 'রাত' || period === 'রাত্রি') {
    meridiem = hour === 12 ? 'am' : 'pm';
    if (hour > 12) hour -= 12;
  }
  return `${hour}:${mm} ${meridiem}`;
}

function bengaliPeriodToEnglish(period) {
  if (period === 'সকাল') return 'Morning';
  if (period === 'দুপুর' || period === 'বিকেল' || period === 'বিকাল') return 'Afternoon';
  if (period === 'সন্ধে' || period === 'সন্ধ্যা') return 'Evening';
  if (period === 'রাত' || period === 'রাত্রি') return 'Night';
  return period;
}

function normalizeScheduleHyphens(line) {
  let out = String(line || '');
  // Date / number / time prefix followed by hyphen: "2- Sarada", "4-Shesh", "3:00 pm- Shesh", "6:30 pm-Dudh"
  out = out.replace(/^(\d{1,2})\s*[-–—]\s*(?=\S)/, '$1 - ');
  out = out.replace(/^(\d{1,2}:\d{2}\s*(?:am|pm))\s*[-–—]\s*(?=\S)/i, '$1 - ');
  out = out.replace(/^((?:[A-Za-z]+\s+\d{1,2}|\d{1,2}\s+[A-Za-z]+)(?:\s+20\d{2})?)\s*[-–—]\s*(?=\S)/, '$1 - ');
  // "29 - Show-Sonarpur" or "31 - Show- Madhusudan" -> "29 - Show - Sonarpur"
  out = out.replace(/\b(Show|Performance|Shoot)\s*[-–—]\s*(?=\S)/gi, '$1 - ');
  // Normalize lone leading-space hyphen " -Word" -> " - Word"
  out = out.replace(/\s+[-–—](?=[A-Za-z])/g, ' - ');
  // Normalize trailing-space hyphen "Word- " -> "Word - " (avoid touching "2026-12-20")
  out = out.replace(/([A-Za-z])[-–—]\s+(?=\S)/g, '$1 - ');
  return out.replace(/\s+/g, ' ').trim();
}

function translateOrTransliteratePhrase(word) {
  for (const [bn, en] of BENGALI_GLOSSARY) {
    if (bn === word) return en;
  }
  return '';
}

/**
 * Rule-based Bengali → Latin phonetic transliterator for unknown words.
 * Handles independent vowels, vowel signs (matras), conjuncts via hasanta (্),
 * anusvara/candrabindu/visarga, and basic Bengali inherent-vowel dropping.
 */
function transliterateBengaliWord(word) {
  const chars = [...String(word || '')];
  let out = '';

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const next = chars[i + 1] || '';

    if (BENGALI_VOWELS[ch]) {
      out += BENGALI_VOWELS[ch];
      continue;
    }
    if (BENGALI_CONSONANTS[ch]) {
      out += BENGALI_CONSONANTS[ch];
      if (ch === 'ৎ') continue;
      if (next === HASANTA) {
        // Suppress inherent vowel in conjuncts; skip hasanta itself.
        i += 1;
        continue;
      }
      if (BENGALI_MATRAS[next]) {
        out += BENGALI_MATRAS[next];
        i += 1;
        continue;
      }
      // Drop inherent vowel at word end (e.g., র -> r, ত -> t) unless single consonant
      if (i < chars.length - 1 && !BENGALI_MODIFIERS[next]) {
        out += 'o';
      }
      continue;
    }
    if (BENGALI_MATRAS[ch]) {
      out += BENGALI_MATRAS[ch];
      continue;
    }
    if (BENGALI_MODIFIERS[ch]) {
      out += BENGALI_MODIFIERS[ch];
      continue;
    }
    if (ch === HASANTA) continue;
    out += ch;
  }

  return out ? out[0].toUpperCase() + out.slice(1) : '';
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  containsBengali,
  convertBengaliLineToEnglish,
  normalizeBengaliDigits,
  normalizeBengaliText,
  transliterateBengaliWord
};
