'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_SCHEDULE_TEXT_BYTES, parseScheduleText } = require('../../server/domain/schedule-text-parser');

test('parseScheduleText handles full WhatsApp theatre schedule with sections, month context, parent/child lines, and slash sessions', () => {
  const text = [
    'Here’s the English list, Sumit:',
    '',
    '**Upcoming performance schedule**',
    '- **13 December 2026** — Academy, 2:30 pm — *Dudh Kheyechhe Myao*',
    '- **20 December 2026** — Tapan Theatre, 6:45 pm — *Cholo Potol Tuli* (invited show)',
    '- **1 January 2027** — Academy',
    '  - 3:00 pm — *Shesh Proshno*',
    '  - 6:30 pm — *Dudh Kheyechhe Myao*',
    '- **13 April 2027** — Behala Sarat Sadan, 6:30 pm — *Dudh Kheyechhe Myao* (invited show)',
    '',
    '**Rehearsal schedule** (several shows in December)',
    '- **30 November** — *Sarada*',
    '- **December**',
    '  - 2 — *Sarada*',
    '  - 10 — *Dudh Kheyechhe Myao* (Film Service)',
    '  - 13 — Show at Academy, *Dudh Kheyechhe Myao*',
    '  - 27 — *Dudh Kheyechhe Myao* (to confirm with Benu)',
    '  - 30 — Afternoon: *Shesh Proshno* / Evening: *Cholo Potol Tuli*',
    '- **1 January 2027** — Academy',
    '  - 3:00 pm — *Shesh Proshno*',
    '  - 6:30 pm — *Dudh Kheyechhe Myao*'
  ].join('\n');

  const { events } = parseScheduleText(text, { now: new Date('2026-12-20T12:00:00Z') });

  // No bogus "Academy" rehearsal row created for the parent venue header
  assert.ok(!events.some((e) => /^Academy\b/i.test(e.title)));

  // Year rollover inferred accurately and bracket metadata added cleanly
  assert.ok(events.some((e) => e.shoot_date === '2026-11-30' && e.title === 'Sarada (Rehearsal, 2026)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-02' && e.title === 'Sarada (Rehearsal, 2026)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-10' && e.notes === 'Rehearsal (Film Service)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-27' && e.notes === 'Rehearsal (to confirm with Benu)'));

  // Slash-separated afternoon/evening line creates two separate entries with clean single brackets
  assert.ok(events.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Shesh Proshno (Rehearsal, Afternoon, 2026)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Cholo Potol Tuli (Rehearsal, Evening, 2026)'));

  // Timed entry sorts before all-day duplicate on 13 Dec
  const dec13 = events.filter((e) => e.shoot_date === '2026-12-13');
  assert.equal(dec13.length, 2);
  assert.equal(dec13[0].start_time, '14:30');
  assert.equal(dec13[1].start_time, null);

  // Performance entry sorts before rehearsal repeat at identical time on 1 Jan
  const jan1At15 = events.filter((e) => e.shoot_date === '2027-01-01' && e.start_time === '15:00');
  assert.equal(jan1At15.length, 2);
  assert.equal(jan1At15[0].title, 'Shesh Proshno (Academy, 2027)');
  assert.equal(jan1At15[0].venue, 'Academy');
  assert.equal(jan1At15[1].title, 'Shesh Proshno (Rehearsal, Academy, 2027)');
  assert.equal(jan1At15[1].venue, 'Academy');

  // Re-parsing produces identical deterministic UIDs
  const second = parseScheduleText(text, { now: new Date('2026-12-20T12:00:00Z') });
  assert.deepEqual(
    events.map((e) => e.uid),
    second.events.map((e) => e.uid)
  );
});

test('parseScheduleText handles numeric dates, time ranges, and rejects empty or oversized text', () => {
  const { events } = parseScheduleText(
    [
      '25/12/2026 — Gyan Manch, 3:00 pm - 5:30 pm — Winter Play',
      '2027-01-05 — 18:15 — Evening Shoot'
    ].join('\n'),
    { now: new Date('2026-12-20T12:00:00Z') }
  );
  assert.equal(events.length, 2);
  assert.equal(events[0].shoot_date, '2026-12-25');
  assert.equal(events[0].start_time, '15:00');
  assert.equal(events[0].end_time, '17:30');
  assert.equal(events[0].venue, 'Gyan Manch');
  assert.equal(events[0].title, 'Winter Play (Gyan Manch, 2026)');

  assert.equal(events[1].shoot_date, '2027-01-05');
  assert.equal(events[1].start_time, '18:15');
  assert.equal(events[1].title, 'Evening Shoot (2027)');

  assert.throws(() => parseScheduleText('   '), /paste a schedule message/i);
  assert.throws(() => parseScheduleText('No dates here at all'), /dated schedule entries/i);
  assert.throws(() => parseScheduleText('a'.repeat(MAX_SCHEDULE_TEXT_BYTES + 1)), /too large/i);
});

test('parseScheduleText converts Bengali WhatsApp schedules to English with notes, continuation lines, times, and originalText', () => {
  const bengali = [
    'ডিসেম্বরে বেশ কয়েকটি শো রয়েছে, তাই বিস্তারিত রিহার্সাল তালিকা দেওয়া হল',
    'নভেম্বর ৩০ -সারদা',
    '  ডিসেম্বর ',
    '২- সারদা',
    '৪-শেষ প্রশ্ন',
    '৭-সারদা',
    '১০-দুধ খেয়েছে ম্যাঁও(ফিল্ম সার্ভিস )',
    '১৩-শো একাডেমি, দুধ খেয়েছে ম্যাঁও',
    '১৬-সারদা',
    '১৯-চলো পটল তুলি',
    '২০-শো, তপন থিয়েটার',
    'চলো পটল তুলি',
    '২১-শেষ প্রশ্ন',
    '২৩-শেষ প্রশ্ন ',
    '২৭-দুধ খেয়েছে ম্যাঁও',
    '(বেণুর থেকে জানতে হবে)',
    '২৮-শেষ প্রশ্ন',
    '২৯-শো-সোনারপুর, দুধ খেয়েছে ম্যাঁও',
    '৩০-বিকেল- শেষ প্রশ্ন/সন্ধে-চলো পটল তুলি',
    '৩১-শো- মধুসূদন, চলো পটল তুলি',
    '১ জানুয়ারি ২০২৭, একাডেমি ',
    'দুপুর ৩টে- শেষ প্রশ্ন',
    'সন্ধে ৬-৩০-দুধ খেয়েছে ম্যাঁও'
  ].join('\n');

  const { events, sourceLanguage, unrecognizedLines } = parseScheduleText(bengali, { now: new Date('2026-12-19T12:00:00Z') });
  assert.equal(sourceLanguage, 'bn');
  assert.equal(events.length, 19);
  assert.deepEqual(unrecognizedLines, []);

  const byKey = (date, match) => events.find((e) => e.shoot_date === date && match(e));

  assert.equal(byKey('2026-11-30', (e) => e.title === 'Sarada (Rehearsal, 2026)')?.notes, 'Rehearsal');
  assert.equal(byKey('2026-12-10', (e) => e.title === 'Dudh Kheyechhe Myao (Rehearsal, 2026)')?.notes, 'Rehearsal (Film Service)');
  assert.deepEqual(
    {
      title: byKey('2026-12-13', () => true)?.title,
      venue: byKey('2026-12-13', () => true)?.venue,
      notes: byKey('2026-12-13', () => true)?.notes
    },
    { title: 'Dudh Kheyechhe Myao (Academy, 2026)', venue: 'Academy', notes: 'Show' }
  );
  // Wrapped title on line after "২০-শো, তপন থিয়েটার"
  const dec20 = byKey('2026-12-20', () => true);
  assert.equal(dec20?.title, 'Cholo Potol Tuli (Tapan Theatre, 2026)');
  assert.equal(dec20?.venue, 'Tapan Theatre');
  assert.equal(dec20?.notes, 'Show');
  assert.match(dec20?.originalText || '', /২০-শো/);
  assert.match(dec20?.originalText || '', /চলো পটল তুলি/);

  // Standalone parenthetical note merged onto 27 Dec
  const dec27 = byKey('2026-12-27', () => true);
  assert.equal(dec27?.title, 'Dudh Kheyechhe Myao (Rehearsal, 2026)');
  assert.equal(dec27?.notes, 'Rehearsal (to confirm with Benu)');
  assert.match(dec27?.originalText || '', /বেণুর থেকে জানতে হবে/);

  assert.equal(byKey('2026-12-29', () => true)?.venue, 'Sonarpur');
  assert.equal(byKey('2026-12-29', () => true)?.title, 'Dudh Kheyechhe Myao (Sonarpur, 2026)');
  assert.ok(byKey('2026-12-30', (e) => e.title === 'Shesh Proshno (Rehearsal, Afternoon, 2026)' && e.notes === 'Afternoon rehearsal'));
  assert.ok(byKey('2026-12-30', (e) => e.title === 'Cholo Potol Tuli (Rehearsal, Evening, 2026)' && e.notes === 'Evening rehearsal'));
  assert.equal(byKey('2026-12-31', () => true)?.venue, 'Madhusudan');
  assert.equal(byKey('2026-12-31', () => true)?.title, 'Cholo Potol Tuli (Madhusudan, 2026)');

  const jan1At15 = byKey('2027-01-01', (e) => e.start_time === '15:00');
  assert.equal(jan1At15?.venue, 'Academy');
  assert.equal(jan1At15?.title, 'Shesh Proshno (Rehearsal, Academy, 2027)');
  const jan1At1830 = byKey('2027-01-01', (e) => e.start_time === '18:30');
  assert.equal(jan1At1830?.venue, 'Academy');
  assert.equal(jan1At1830?.title, 'Dudh Kheyechhe Myao (Rehearsal, Academy, 2027)');

  // Ensure deterministic UIDs for Bengali text as well
  const second = parseScheduleText(bengali, { now: new Date('2026-12-19T12:00:00Z') });
  assert.deepEqual(events.map((e) => e.uid), second.events.map((e) => e.uid));
});

test('parseScheduleText handles decomposed Bengali nukta, colloquial times, and unseen transliterated words', () => {
  // Use decomposed য + ় (\u09AF\u09BC) inside "খেয়েছে" and colloquial Bengali times
  const decomposed = [
    'আসন্ন পারফরম্যান্স তালিকা',
    '৫ জানুয়ারি ২০২৭ — পানিহাটি, সন্ধ্যা সাড়ে ৬টা — রক্তকরবী',
    '৬ জানুয়ারি ২০২৭ — নৈহাটি, বিকেল পৌনে ৫টা — নটীর পূজা',
    '৭ জানুয়ারি ২০২৭ — দুধ খে\u09AF\u09BCেছে ম্যাঁও'
  ].join('\n');

  const { events, sourceLanguage } = parseScheduleText(decomposed, { now: new Date('2026-12-19T12:00:00Z') });
  assert.equal(sourceLanguage, 'bn');
  assert.equal(events.length, 3);
  assert.equal(events[0].start_time, '18:30');
  assert.equal(events[0].venue, 'Panihati');
  assert.equal(events[0].title, 'Roktokorobi (Panihati, 2027)');
  assert.equal(events[1].start_time, '16:45');
  assert.equal(events[1].venue, 'Naihati');
  assert.equal(events[1].title, 'Notir Puja (Naihati, 2027)');
  assert.equal(events[2].title, 'Dudh Kheyechhe Myao (2027)');
});

test('parseScheduleText highlights unrecognized, invalid, orphan-note, and titleless lines', () => {
  const messy = [
    '(orphan note at top)',
    'maybe call Benu later',
    '32 December 2026 — Academy',
    '14 December 2026',
    '29 December 2026 — Sonarpur, 6:30 pm — Dudh Kheyechhe Myao',
    'random line without date'
  ].join('\n');

  const { events, unrecognizedLines, invalidCount } = parseScheduleText(messy, { now: new Date('2026-12-19T12:00:00Z') });
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Dudh Kheyechhe Myao (Sonarpur, 2026)');
  assert.equal(invalidCount, unrecognizedLines.length);
  assert.equal(unrecognizedLines.length, 5);
  assert.deepEqual(
    unrecognizedLines.map((l) => [l.lineNumber, l.reason]),
    [
      [1, 'Note has no preceding entry'],
      [2, 'No recognizable date found'],
      [3, 'Invalid date'],
      [4, 'Date found without title or venue'],
      [6, 'No recognizable date found']
    ]
  );
});

test('parseScheduleText parses comma-separated Bengali performance schedule with bare times, space-separated child lines, wrapped titles, and invited notes', () => {
  const perf = [
    'আগামী অভিনয়ের নতুন তালিকা ',
    '',
    '১৩ ডিসেম্বর ২০২৬, একাডেমি, দুপুর ২-৩০, দুধ খেয়েছে ম্যাঁও',
    '২০ ডিসেম্বর, ২০২৬, তপন থিয়েটার, সন্ধে ৬-৪৫, চলো পটল তুলি ( আমন্ত্রিত )',
    '২৯ ডিসেম্বর, ২০২৬, সোনারপুর, সন্ধে ৬-৩০, দুধ খেয়েছে ম্যাঁও (আমন্ত্রিত )',
    '৩১ ডিসেম্বর, ২০২৬, মধুসূদন, ৬-৩০, চলো পটল তুলি',
    '১ জানুয়ারি, ২০২৭, একাডেমি ',
    'দুপুর ৩-০০ শেষ প্রশ্ন',
    'সন্ধে ৬-৩০ দুধ খেয়েছে ম্যাঁও',
    '১০ জানুয়ারি, ২০২৭, পাটুলি,৬-৩০',
    'চলো পটল তুলি (আমন্ত্রিত )',
    '১১ জানুয়ারি, ২০২৭, বারাকপুর, ৬-৩০, দুধ খেয়েছে ম্যাঁও (আমন্ত্রিত )',
    '১৩ জানুয়ারি, ২০২৭, বৈদ্যবাটী, ৬-৩০, চলো পটল তুলি (আমন্ত্রিত )',
    '১৭ জানুয়ারি, ২০২৭, বিরাটি, ৬-৩০, দুধ খেয়েছে ম্যাঁও (আমন্ত্রিত )',
    '২৩ জানুয়ারি, ২০২৭, তপন থিয়েটার, ৬-৩০, চলো পটল তুলি',
    '১৩ এপ্রিল, ২০২৭, বেহালা শরৎ সদন, ৬-৩০, দুধ খেয়েছে ম্যাঁও (আমন্ত্রিত )'
  ].join('\n');

  const { events, sourceLanguage, unrecognizedLines } = parseScheduleText(perf, { now: new Date('2026-12-20T00:33:00Z') });
  assert.equal(sourceLanguage, 'bn');
  assert.deepEqual(unrecognizedLines, []);
  assert.equal(events.length, 12);

  assert.deepEqual(
    events.map((e) => [e.shoot_date, e.start_time, e.title, e.venue, e.notes]),
    [
      ['2026-12-13', '14:30', 'Dudh Kheyechhe Myao (Academy, 2026)', 'Academy', 'Show'],
      ['2026-12-20', '18:45', 'Cholo Potol Tuli (Tapan Theatre, 2026)', 'Tapan Theatre', 'invited show'],
      ['2026-12-29', '18:30', 'Dudh Kheyechhe Myao (Sonarpur, 2026)', 'Sonarpur', 'invited show'],
      ['2026-12-31', '18:30', 'Cholo Potol Tuli (Madhusudan, 2026)', 'Madhusudan', 'Show'],
      ['2027-01-01', '15:00', 'Shesh Proshno (Academy, 2027)', 'Academy', null],
      ['2027-01-01', '18:30', 'Dudh Kheyechhe Myao (Academy, 2027)', 'Academy', null],
      ['2027-01-10', '18:30', 'Cholo Potol Tuli (Patuli, 2027)', 'Patuli', 'invited show'],
      ['2027-01-11', '18:30', 'Dudh Kheyechhe Myao (Barrackpore, 2027)', 'Barrackpore', 'invited show'],
      ['2027-01-13', '18:30', 'Cholo Potol Tuli (Baidyabati, 2027)', 'Baidyabati', 'invited show'],
      ['2027-01-17', '18:30', 'Dudh Kheyechhe Myao (Birati, 2027)', 'Birati', 'invited show'],
      ['2027-01-23', '18:30', 'Cholo Potol Tuli (Tapan Theatre, 2027)', 'Tapan Theatre', 'Show'],
      ['2027-04-13', '18:30', 'Dudh Kheyechhe Myao (Behala Sarat Sadan, 2027)', 'Behala Sarat Sadan', 'invited show']
    ]
  );
});

test('parseScheduleText parses space-separated date and title entries without dashes or commas', () => {
  const { events, unrecognizedLines } = parseScheduleText(
    [
      '1 jan 2027 deb',
      'Jan 2 2027 Evening Shoot',
      '3 jan 2027: Rehearsal Call',
      '04/01/2027 Patuli Show',
      '2027-01-05 Studio',
      '1 jan 2027 rehearsal',
      '১ জানুয়ারি ২০২৭ দেব'
    ].join('\n'),
    { now: new Date('2026-12-20T00:00:00Z') }
  );
  assert.deepEqual(unrecognizedLines, []);
  assert.deepEqual(
    events.map((e) => [e.shoot_date, e.title]),
    [
      ['2027-01-01', 'deb (2027)'],
      ['2027-01-01', 'Deb (2027)'],
      ['2027-01-01', 'rehearsal (2027)'],
      ['2027-01-02', 'Evening Shoot (2027)'],
      ['2027-01-03', 'Rehearsal Call (2027)'],
      ['2027-01-04', 'Patuli Show (2027)'],
      ['2027-01-05', 'Studio (2027)']
    ]
  );

  assert.throws(
    () => parseScheduleText('15 may be rescheduled', { now: new Date('2026-12-20T00:00:00Z') }),
    /dated schedule entries/i
  );
});

test('parseScheduleText parses tight day-month tokens (1jan 2027) and trailing dates at end of line', () => {
  const { events, unrecognizedLines } = parseScheduleText(
    [
      'Deb show 1jan 2027',
      'Deb show on 2 jan 2027',
      '3jan 2027 Deb show',
      'Deb show - 4 jan 2027',
      'Deb show, 5 jan 2027',
      'Rehearsal 6jan 2027',
      'Evening Shoot 2027-01-07',
      'Winter Play 25/12/2026'
    ].join('\n'),
    { now: new Date('2026-12-20T00:00:00Z') }
  );
  assert.deepEqual(unrecognizedLines, []);
  assert.deepEqual(
    events.map((e) => [e.shoot_date, e.title]),
    [
      ['2026-12-25', 'Winter Play (2026)'],
      ['2027-01-01', 'Deb show (2027)'],
      ['2027-01-02', 'Deb show (2027)'],
      ['2027-01-03', 'Deb show (2027)'],
      ['2027-01-04', 'Deb show (2027)'],
      ['2027-01-05', 'Deb show (2027)'],
      ['2027-01-06', 'Rehearsal (2027)'],
      ['2027-01-07', 'Evening Shoot (2027)']
    ]
  );
});
