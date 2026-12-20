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

  // No bogus "Rehearsal: Academy" row created for the parent venue header
  assert.ok(!events.some((e) => /Rehearsal:\s*Academy/i.test(e.title)));

  // Year rollover inferred accurately for month/day lines without explicit year
  assert.ok(events.some((e) => e.shoot_date === '2026-11-30' && e.title === 'Rehearsal: Sarada'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-02' && e.title === 'Rehearsal: Sarada'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-10' && e.notes === 'Rehearsal (Film Service)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-27' && e.notes === 'Rehearsal (to confirm with Benu)'));

  // Slash-separated afternoon/evening line creates two separate entries
  assert.ok(events.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Rehearsal: Shesh Proshno (Afternoon)'));
  assert.ok(events.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Rehearsal: Cholo Potol Tuli (Evening)'));

  // Timed entry sorts before all-day duplicate on 13 Dec
  const dec13 = events.filter((e) => e.shoot_date === '2026-12-13');
  assert.equal(dec13.length, 2);
  assert.equal(dec13[0].start_time, '14:30');
  assert.equal(dec13[1].start_time, null);

  // Performance entry sorts before rehearsal repeat at identical time on 1 Jan
  const jan1At15 = events.filter((e) => e.shoot_date === '2027-01-01' && e.start_time === '15:00');
  assert.equal(jan1At15.length, 2);
  assert.equal(jan1At15[0].title, 'Shesh Proshno');
  assert.equal(jan1At15[0].venue, 'Academy');
  assert.equal(jan1At15[1].title, 'Rehearsal: Shesh Proshno');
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
  assert.equal(events[0].title, 'Winter Play');

  assert.equal(events[1].shoot_date, '2027-01-05');
  assert.equal(events[1].start_time, '18:15');
  assert.equal(events[1].title, 'Evening Shoot');

  assert.throws(() => parseScheduleText('   '), /paste a schedule message/i);
  assert.throws(() => parseScheduleText('No dates here at all'), /dated schedule entries/i);
  assert.throws(() => parseScheduleText('a'.repeat(MAX_SCHEDULE_TEXT_BYTES + 1)), /too large/i);
});
