'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calendarDedupeHash,
  isPrivateIpAddress,
  normalizeCalendarSourceUrl,
  parseIcsCalendar
} = require('../../server/domain/ics-parser');
const { CalendarImportService } = require('../../server/services/calendar-import-service');
const { DataScope } = require('../../server/domain/data-scope');
const { ValidationError } = require('../../server/core/errors');

test('normalizeCalendarSourceUrl converts webcal:// to https:// and blocks unsafe or looping URLs', () => {
  assert.equal(
    normalizeCalendarSourceUrl('webcal://p123-caldav.icloud.com/published/2/abc123'),
    'https://p123-caldav.icloud.com/published/2/abc123'
  );
  assert.equal(
    normalizeCalendarSourceUrl('webcals://calendar.google.com/calendar/ical/x/basic.ics'),
    'https://calendar.google.com/calendar/ical/x/basic.ics'
  );
  assert.throws(() => normalizeCalendarSourceUrl('http://example.com/cal.ics'), /https:\/\/ or webcal:\/\//);
  assert.throws(() => normalizeCalendarSourceUrl('https://localhost/cal.ics'), /Local or private/);
  assert.throws(() => normalizeCalendarSourceUrl('https://127.0.0.1/cal.ics'), /Private IP/);
  assert.throws(() => normalizeCalendarSourceUrl('https://192.168.1.5/cal.ics'), /Private IP/);
  assert.throws(
    () => normalizeCalendarSourceUrl('https://app.example.com/api/calendar/token123.ics', { selfHosts: ['app.example.com'] }),
    /Financial Tracker sync link/
  );
  assert.throws(() => normalizeCalendarSourceUrl('https://user:pass@icloud.com/a.ics'), /credentials/);
});

test('isPrivateIpAddress rejects loopback, RFC1918, link-local, CGNAT, and IPv6 private ranges', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '172.16.0.1', '192.168.0.10', '169.254.169.254', '100.64.0.1', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1']) {
    assert.equal(isPrivateIpAddress(ip), true, `expected ${ip} to be private`);
  }
  for (const ip of ['17.57.144.8', '142.250.195.46', '2606:2800:220:1:248:1893:25c8:1946']) {
    assert.equal(isPrivateIpAddress(ip), false, `expected ${ip} to be public`);
  }
});

test('parseIcsCalendar parses iCloud/Google folded lines, UTC->IST times, all-day exclusive ends, and skips cancelled & self events', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Apple Inc.//iOS 18//EN',
    'BEGIN:VEVENT',
    'UID:apple-evt-1@icloud.com',
    'DTSTART;VALUE=DATE:20261224',
    'DTEND;VALUE=DATE:20261226',
    'SUMMARY:Pre-Wedding Shoot — Ananya & Kabir',
    'LOCATION:Victoria Memorial\\, Kolkata',
    'DESCRIPTION:Morning golden hour\\nBring 85mm',
    '  and spare batteries',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:utc-evt-2@google.com',
    'DTSTART:20261225T033000Z',
    'DTEND:20261225T070000Z',
    'SUMMARY:Reception',
    'SEQUENCE:2',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:cancelled-3@icloud.com',
    'DTSTART;VALUE=DATE:20261228',
    'SUMMARY:Cancelled Booking',
    'STATUS:CANCELLED',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:42@shootingtracker',
    'DTSTART;VALUE=DATE:20261229',
    'SUMMARY:Own Exported Shoot',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const parsed = parseIcsCalendar(ics);
  assert.equal(parsed.events.length, 2);
  assert.equal(parsed.cancelledCount, 1);
  assert.equal(parsed.selfSkippedCount, 1);

  const [allDay, timed] = parsed.events;
  assert.equal(allDay.shoot_date, '2026-12-24');
  assert.equal(allDay.end_date, '2026-12-25'); // exclusive 26th → inclusive 25th
  assert.equal(allDay.start_time, null);
  assert.equal(allDay.venue, 'Victoria Memorial, Kolkata');
  assert.equal(allDay.notes, 'Morning golden hour\nBring 85mm and spare batteries');

  assert.equal(timed.shoot_date, '2026-12-25');
  assert.equal(timed.start_time, '09:00'); // 03:30 UTC → 09:00 IST
  assert.equal(timed.end_time, '12:30'); // 07:00 UTC → 12:30 IST
  assert.equal(timed.sequence, 2);
});

test('CalendarImportService previews new/updated/possible-duplicate events and applies without overwriting money fields', async () => {
  const saved = new Map();
  const shoots = [
    {
      id: 101,
      title: 'Haldi Ceremony',
      shoot_date: '2026-12-20',
      end_date: null,
      start_time: '10:00',
      end_time: '13:00',
      venue: 'Old Hall',
      notes: 'Keep fee',
      fee: 25000,
      status: 'planned',
      owner_id: 1,
      dedupe_hash: calendarDedupeHash(1, 'uid-haldi'),
      extra: { ical_uid: 'uid-haldi', ical_source: 'calendar_url', ical_sequence: 0 }
    },
    {
      id: 102,
      title: 'Portfolio Shoot',
      shoot_date: '2026-12-22',
      end_date: null,
      start_time: null,
      end_time: null,
      venue: 'Studio',
      notes: null,
      fee: 12000,
      status: 'planned',
      owner_id: 1,
      dedupe_hash: null,
      extra: {}
    }
  ];
  let nextId = 200;

  const icsBody = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:uid-haldi',
    'DTSTART;TZID=Asia/Kolkata:20261220T100000',
    'DTEND;TZID=Asia/Kolkata:20261220T130000',
    'SUMMARY:Haldi Ceremony',
    'LOCATION:ITC Royal Bengal',
    'DESCRIPTION:Keep fee',
    'SEQUENCE:3',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:uid-portfolio-dup',
    'DTSTART;VALUE=DATE:20261222',
    'SUMMARY:Portfolio Shoot',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:uid-brand-new',
    'DTSTART;TZID=Asia/Kolkata:20261230T140000',
    'DTEND;TZID=Asia/Kolkata:20261230T180000',
    'SUMMARY:Fashion Lookbook',
    'LOCATION:Park Street',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const service = new CalendarImportService({
    calendarImportRepository: {
      findByOwnerId: async (ownerId) => saved.get(ownerId) || null,
      upsertSource: async (ownerId, { sourceUrl }) => {
        const row = { owner_id: ownerId, source_url: sourceUrl, last_synced_at: null, last_summary: null };
        saved.set(ownerId, row);
        return row;
      },
      recordSync: async (ownerId, { summary }) => {
        const prev = saved.get(ownerId);
        const row = { ...prev, last_synced_at: '2026-12-19T19:00:00Z', last_summary: summary };
        saved.set(ownerId, row);
        return row;
      },
      deleteByOwnerId: async (ownerId) => saved.delete(ownerId)
    },
    shootRepository: {
      findForCalendarCompare: async () => shoots,
      insertCalendarShoot: async (record) => {
        const id = nextId++;
        shoots.push({ id, fee: 0, status: 'planned', ...record });
        return id;
      },
      updateCalendarShoot: async (id, ownerId, fields) => {
        const target = shoots.find((s) => s.id === id && s.owner_id === ownerId);
        if (!target) return false;
        Object.assign(target, {
          title: fields.title,
          shoot_date: fields.shoot_date,
          end_date: fields.end_date,
          start_time: fields.start_time,
          end_time: fields.end_time,
          venue: fields.venue,
          notes: fields.notes,
          extra: { ...(target.extra || {}), ...fields.extraPatch }
        });
        return true;
      }
    },
    schemaInitializer: { ensureApplied: async () => {} },
    lookupImpl: async () => [{ address: '17.57.144.8' }],
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'text/calendar' },
      text: async () => icsBody
    })
  });

  const scope = DataScope.forSelf(1);
  const stored = await service.saveSource(scope, {
    sourceUrl: 'webcal://p123-caldav.icloud.com/published/2/abc123'
  });
  assert.equal(stored.configured, true);
  assert.equal(stored.sourceUrl, 'https://p123-caldav.icloud.com/published/2/abc123');

  const preview = await service.preview(scope, { fromDate: '2026-12-01' });
  assert.equal(preview.counts.new, 2);
  assert.equal(preview.counts.updated, 1);
  const haldi = preview.events.find((e) => e.uid === 'uid-haldi');
  assert.equal(haldi.status, 'updated');
  assert.deepEqual(haldi.changedFields, ['Venue']);
  const dup = preview.events.find((e) => e.uid === 'uid-portfolio-dup');
  assert.equal(dup.possibleDuplicate, true);

  // Apply only Haldi update + Fashion Lookbook (leave possible duplicate out)
  const applied = await service.apply(scope, { selectedUids: ['uid-haldi', 'uid-brand-new'], fromDate: '2026-12-01' });
  assert.equal(applied.added, 1);
  assert.equal(applied.updated, 1);
  assert.equal(applied.lastSummary.added, 1);

  const haldiAfter = shoots.find((s) => s.id === 101);
  assert.equal(haldiAfter.venue, 'ITC Royal Bengal');
  assert.equal(haldiAfter.fee, 25000); // untouched!

  const added = shoots.find((s) => s.title === 'Fashion Lookbook');
  assert.ok(added);
  assert.equal(added.fee, 0);
  assert.equal(added.venue, 'Park Street');

  // Re-preview sees Haldi + Fashion Lookbook as unchanged
  const afterPreview = await service.preview(scope, { fromDate: '2026-12-01' });
  assert.equal(afterPreview.counts.unchanged, 2);
  assert.equal(afterPreview.counts.new, 1); // only the unselected dup

  // Disconnect keeps shoots intact
  const disconnected = await service.disconnect(scope);
  assert.equal(disconnected.configured, false);
  assert.equal(shoots.length, 3);
});

test('CalendarImportService blocks private DNS resolution and redirect targets', async () => {
  const makeService = (overrides) =>
    new CalendarImportService({
      calendarImportRepository: { findByOwnerId: async () => ({ source_url: 'https://public.example.com/cal.ics' }) },
      shootRepository: { findForCalendarCompare: async () => [] },
      schemaInitializer: { ensureApplied: async () => {} },
      ...overrides
    });

  const privDns = makeService({
    lookupImpl: async () => [{ address: '169.254.169.254' }],
    fetchImpl: async () => {
      throw new Error('fetch should not be called');
    }
  });
  await assert.rejects(() => privDns.preview(DataScope.forSelf(1)), ValidationError);

  const redirectToLocal = makeService({
    lookupImpl: async () => [{ address: '17.57.144.8' }],
    fetchImpl: async () => ({
      status: 302,
      ok: false,
      headers: { get: (k) => (k.toLowerCase() === 'location' ? 'https://127.0.0.1/secret' : null) }
    })
  });
  await assert.rejects(() => redirectToLocal.preview(DataScope.forSelf(1)), ValidationError);
});

test('CalendarImportService previews and imports uploaded .ics content without touching saved URL state', async () => {
  const shoots = [];
  let recordSyncCalled = false;
  const savedRow = { source_url: 'https://p123-caldav.icloud.com/published/2/abc', last_synced_at: null, last_summary: null };
  const service = new CalendarImportService({
    calendarImportRepository: {
      findByOwnerId: async () => savedRow,
      recordSync: async () => {
        recordSyncCalled = true;
        return savedRow;
      }
    },
    shootRepository: {
      findForCalendarCompare: async () => shoots,
      insertCalendarShoot: async (payload) => {
        const id = shoots.length + 1;
        shoots.push({ id, fee: 0, ...payload });
        return id;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} },
    fetchImpl: async () => {
      throw new Error('fetch must not be called for file uploads');
    }
  });

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Test//Test//EN',
    'BEGIN:VEVENT',
    'UID:show-1@theatre-schedule',
    'DTSTART;TZID=Asia/Kolkata:20261229T183000',
    'DTEND;TZID=Asia/Kolkata:20261229T203000',
    'SUMMARY:Dudh Kheyechhe Myao',
    'LOCATION:Sonarpur',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const scope = DataScope.forSelf(7);
  const preview = await service.preview(scope, { icsContent: ics, fromDate: '2026-12-21' });
  assert.equal(preview.sourceType, 'file');
  assert.equal(preview.sourceUrl, null);
  assert.equal(preview.counts.new, 1);
  assert.equal(preview.events[0].title, 'Dudh Kheyechhe Myao');

  const applied = await service.apply(scope, {
    selectedUids: ['show-1@theatre-schedule'],
    icsContent: ics,
    fromDate: '2026-12-21'
  });
  assert.equal(applied.added, 1);
  assert.equal(recordSyncCalled, false, 'file import must not overwrite URL sync timestamp');
  assert.equal(shoots[0].extra.ical_source, 'calendar_file');

  // Oversized inline file rejected cleanly
  await assert.rejects(
    () => service.preview(scope, { icsContent: 'x'.repeat(2 * 1024 * 1024 + 1) }),
    ValidationError
  );
});

test('CalendarImportService detects already-present fuzzy duplicates and intra-file duplicates without false positives', async () => {
  const existing = [
    { id: 10, title: 'Tapan Theatre Show', shoot_date: '2026-12-20', end_date: null, start_time: null, venue: null, dedupe_hash: null, extra: {} },
    { id: 11, title: 'Shesh Proshno', shoot_date: '2026-12-21', end_date: '2026-12-22', start_time: null, venue: null, dedupe_hash: null, extra: {} },
    { id: 12, title: 'Evening Event', shoot_date: '2026-12-25', end_date: null, start_time: '18:30:00', venue: null, dedupe_hash: null, extra: {} }
  ];
  const inserted = [];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: {
      findForCalendarCompare: async () => existing,
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Test//Test//EN',
    // Matches existing #10 via venue <-> title cross-match
    'BEGIN:VEVENT',
    'UID:u-tapan',
    'DTSTART;TZID=Asia/Kolkata:20261220T184500',
    'SUMMARY:Cholo Potol Tuli',
    'LOCATION:Tapan Theatre',
    'END:VEVENT',
    // Matches existing multi-day #11 via core title similarity on overlapping date
    'BEGIN:VEVENT',
    'UID:u-shesh-reh',
    'DTSTART;VALUE=DATE:20261222',
    'DTEND;VALUE=DATE:20261223',
    'SUMMARY:Rehearsal: Shesh Proshno',
    'END:VEVENT',
    // Matches existing #12 via same date & start time
    'BEGIN:VEVENT',
    'UID:u-time-clash',
    'DTSTART;TZID=Asia/Kolkata:20261225T183000',
    'SUMMARY:Different Title',
    'END:VEVENT',
    // Distinct double-header at Academy (MUST NOT be flagged)
    'BEGIN:VEVENT',
    'UID:u-acad-1',
    'DTSTART;TZID=Asia/Kolkata:20270101T150000',
    'SUMMARY:Shesh Proshno',
    'LOCATION:Academy',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:u-acad-2',
    'DTSTART;TZID=Asia/Kolkata:20270101T183000',
    'SUMMARY:Dudh Kheyechhe Myao',
    'LOCATION:Academy',
    'END:VEVENT',
    // Intra-file duplicate (different UID, same date & title)
    'BEGIN:VEVENT',
    'UID:u-birati-1',
    'DTSTART;TZID=Asia/Kolkata:20270117T183000',
    'SUMMARY:Dudh Kheyechhe Myao',
    'LOCATION:Birati',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:u-birati-2',
    'DTSTART;TZID=Asia/Kolkata:20270117T183000',
    'SUMMARY:Dudh Kheyechhe Myao',
    'LOCATION:Birati',
    'END:VEVENT',
    // Intra-file exact duplicate UID
    'BEGIN:VEVENT',
    'UID:u-same-uid',
    'DTSTART;VALUE=DATE:20270120',
    'DTEND;VALUE=DATE:20270121',
    'SUMMARY:Unique Rehearsal',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:u-same-uid',
    'DTSTART;VALUE=DATE:20270120',
    'DTEND;VALUE=DATE:20270121',
    'SUMMARY:Unique Rehearsal',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const scope = DataScope.forSelf(1);
  const preview = await service.preview(scope, { icsContent: ics, fromDate: '2026-12-20' });
  assert.equal(preview.counts.existingDuplicates, 3);
  assert.equal(preview.counts.fileDuplicates, 2);
  assert.equal(preview.counts.duplicates, 5);

  const byUid = (uid) => preview.events.filter((e) => e.uid === uid);
  assert.equal(byUid('u-tapan')[0].duplicateSource, 'existing');
  assert.equal(byUid('u-tapan')[0].duplicateMatchTitle, 'Tapan Theatre Show');
  assert.equal(byUid('u-shesh-reh')[0].duplicateSource, 'existing');
  assert.equal(byUid('u-time-clash')[0].duplicateSource, 'existing');

  assert.equal(byUid('u-acad-1')[0].possibleDuplicate, false);
  assert.equal(byUid('u-acad-2')[0].possibleDuplicate, false);

  assert.equal(byUid('u-birati-1')[0].possibleDuplicate, false);
  assert.equal(byUid('u-birati-2')[0].duplicateSource, 'file');

  const sameUidRows = byUid('u-same-uid');
  assert.equal(sameUidRows.length, 2);
  assert.equal(sameUidRows[0].possibleDuplicate, false);
  assert.equal(sameUidRows[1].duplicateSource, 'file');

  // Applying u-same-uid inserts only once despite duplicate VEVENT in the file
  const res = await service.apply(scope, { selectedUids: ['u-same-uid'], icsContent: ics, fromDate: '2026-12-20' });
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.equal(inserted.length, 1);
});

test('CalendarImportService parses pasted WhatsApp schedules, keeps richest entries, and flags duplicate mentions', async () => {
  const inserted = [];
  const existing = [
    { id: 1, title: 'Tapan Theatre Show', shoot_date: '2026-12-20', end_date: null, start_time: null, venue: null, dedupe_hash: null, extra: {} }
  ];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: {
      findForCalendarCompare: async () => existing,
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const whatsapp = [
    '**Upcoming performance schedule**',
    '- **20 December 2026** — Tapan Theatre, 6:45 pm — *Cholo Potol Tuli* (invited show)',
    '- **29 December 2026** — Sonarpur, 6:30 pm — *Dudh Kheyechhe Myao* (invited show)',
    '- **31 December 2026** — Madhusudan, 6:30 pm — *Cholo Potol Tuli*',
    '- **1 January 2027** — Academy',
    '  - 3:00 pm — *Shesh Proshno*',
    '  - 6:30 pm — *Dudh Kheyechhe Myao*',
    '- **13 April 2027** — Behala Sarat Sadan, 6:30 pm — *Dudh Kheyechhe Myao* (invited show)',
    '',
    '**Rehearsal schedule**',
    '- **December**',
    '  - 21 — *Shesh Proshno*',
    '  - 27 — *Dudh Kheyechhe Myao* (to confirm with Benu)',
    '  - 29 — Show at Sonarpur, *Dudh Kheyechhe Myao*',
    '  - 30 — Afternoon: *Shesh Proshno* / Evening: *Cholo Potol Tuli*',
    '  - 31 — Show at Madhusudan, *Cholo Potol Tuli*',
    '- **1 January 2027** — Academy',
    '  - 3:00 pm — *Shesh Proshno*',
    '  - 6:30 pm — *Dudh Kheyechhe Myao*'
  ].join('\n');

  const scope = DataScope.forSelf(2);
  const preview = await service.preview(scope, { scheduleText: whatsapp, fromDate: '2026-12-20' });
  assert.equal(preview.sourceType, 'text');
  assert.equal(preview.counts.existingDuplicates, 1, '20 Dec Tapan Theatre matches existing');
  assert.equal(preview.counts.fileDuplicates, 4, '29 Dec, 31 Dec, and both 1 Jan repeats caught as file duplicates');

  const uniqueNew = preview.events.filter((e) => e.status === 'new' && !e.possibleDuplicate);
  assert.equal(uniqueNew.length, 9);
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2026-12-29' && e.start_time === '18:30' && e.venue === 'Sonarpur'));
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Shesh Proshno (Rehearsal, Afternoon)'));
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2026-12-30' && e.title === 'Cholo Potol Tuli (Rehearsal, Evening)'));
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2027-01-01' && e.start_time === '15:00' && e.venue === 'Academy' && e.title === 'Shesh Proshno (Academy)'));
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2027-01-01' && e.start_time === '18:30' && e.venue === 'Academy' && e.title === 'Dudh Kheyechhe Myao (Academy)'));
  assert.ok(uniqueNew.some((e) => e.shoot_date === '2027-04-13' && e.start_time === '18:30' && e.venue === 'Behala Sarat Sadan'));

  const applied = await service.apply(scope, {
    selectedUids: uniqueNew.map((e) => e.uid),
    scheduleText: whatsapp,
    fromDate: '2026-12-20'
  });
  assert.equal(applied.added, 9);
  assert.equal(inserted[0].extra.ical_source, 'text_import');
});

test('CalendarImportService converts Bengali schedule preview to English and detects duplicates against existing English entries', async () => {
  const inserted = [];
  const existing = [
    { id: 10, title: 'Cholo Potol Tuli', shoot_date: '2026-12-20', end_date: null, start_time: '18:45', venue: 'Tapan Theatre', dedupe_hash: null, extra: {} },
    { id: 11, title: 'Shesh Proshno', shoot_date: '2027-01-01', end_date: null, start_time: '15:00', venue: 'Academy', dedupe_hash: null, extra: {} }
  ];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: {
      findForCalendarCompare: async () => existing,
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const bengali = [
    'ডিসেম্বরে বেশ কয়েকটি শো রয়েছে, তাই বিস্তারিত রিহার্সাল তালিকা দেওয়া হল',
    '  ডিসেম্বর ',
    '২০-শো, তপন থিয়েটার',
    'চলো পটল তুলি',
    '২৭-দুধ খেয়েছে ম্যাঁও',
    '(বেণুর থেকে জানতে হবে)',
    '১ জানুয়ারি ২০২৭, একাডেমি ',
    'দুপুর ৩টে- শেষ প্রশ্ন',
    'সন্ধে ৬-৩০-দুধ খেয়েছে ম্যাঁও'
  ].join('\n');

  const scope = DataScope.forSelf(2);
  const preview = await service.preview(scope, { scheduleText: bengali, fromDate: '2026-12-19' });
  assert.equal(preview.sourceType, 'text');
  assert.equal(preview.sourceLanguage, 'bn');
  assert.equal(preview.counts.existingDuplicates, 2, '20 Dec Tapan Theatre and 1 Jan 15:00 match existing English entries');

  const nonDup = preview.events.filter((e) => e.status === 'new' && !e.possibleDuplicate);
  assert.equal(nonDup.length, 2);
  assert.ok(nonDup.every((e) => Boolean(e.originalText)));
  assert.ok(nonDup.some((e) => e.shoot_date === '2026-12-27' && e.notes === 'Rehearsal (to confirm with Benu)'));
  assert.ok(nonDup.some((e) => e.shoot_date === '2027-01-01' && e.start_time === '18:30' && e.venue === 'Academy'));

  const applied = await service.apply(scope, {
    selectedUids: nonDup.map((e) => e.uid),
    scheduleText: bengali,
    fromDate: '2026-12-19'
  });
  assert.equal(applied.added, 2);
  assert.equal(inserted[0].title, 'Dudh Kheyechhe Myao (Rehearsal)');
  assert.equal(inserted[0].notes, 'Rehearsal (to confirm with Benu)');
  assert.equal(inserted[0].extra.ical_source, 'text_import');
  assert.equal(inserted[1].start_time, '18:30');
  assert.equal(inserted[1].venue, 'Academy');
  assert.equal(inserted[1].title, 'Dudh Kheyechhe Myao (Rehearsal, Academy)');
});

test('CalendarImportService applies per-event popup edits including payment amount, coordinator, and status', async () => {
  const inserted = [];
  const updated = [];
  const upsertedCoordinators = [];
  const existing = [
    {
      id: 42,
      title: 'Existing Show',
      shoot_date: '2026-12-28',
      end_date: null,
      start_time: '18:00',
      end_time: null,
      venue: 'Academy',
      notes: 'Old note',
      status: 'planned',
      fee: 4000,
      dedupe_hash: null,
      extra: { ical_uid: 'u-upd' }
    }
  ];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    coordinatorRepository: {
      upsertByName: async (name) => {
        upsertedCoordinators.push(name);
        return 7;
      }
    },
    shootRepository: {
      findForCalendarCompare: async () => existing,
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async (id, ownerId, patch) => {
        updated.push({ id, ownerId, patch });
        return true;
      }
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:u-new',
    'SUMMARY:New Show',
    'DTSTART;VALUE=DATE:20261229',
    'LOCATION:Sonarpur',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:u-upd',
    'SUMMARY:Existing Show (2026)',
    'DTSTART;VALUE=DATE:20261228',
    'LOCATION:Academy',
    'DESCRIPTION:Updated note',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');

  const scope = DataScope.forSelf(2);
  const res = await service.apply(scope, {
    selectedUids: ['u-new', 'u-upd'],
    icsContent: ics,
    fromDate: '2026-12-19',
    overrides: {
      'u-new': {
        title: 'New Show (Sonarpur)',
        shoot_date: '2026-12-30',
        start_time: '18:30',
        venue: 'Sonarpur Hall',
        coordinator: 'Benu Da',
        fee: '5500.50',
        status: 'completed',
        notes: 'Confirmed fee'
      },
      'u-upd': {
        title: 'Existing Show (Academy)',
        fee: '', // blank leaves existing fee untouched!
        notes: 'Updated note'
      }
    }
  });
  assert.equal(res.added, 1);
  assert.equal(res.updated, 1);
  assert.deepEqual(upsertedCoordinators, ['Benu Da']);
  assert.equal(inserted[0].title, 'New Show (Sonarpur)');
  assert.equal(inserted[0].shoot_date, '2026-12-30');
  assert.equal(inserted[0].start_time, '18:30');
  assert.equal(inserted[0].venue, 'Sonarpur Hall');
  assert.equal(inserted[0].fee, 5500.5);
  assert.equal(inserted[0].status, 'completed');
  assert.equal(inserted[0].coordinator_id, 7);
  assert.equal(updated[0].patch.fee, undefined, 'blank fee override keeps existing DB fee');
  assert.equal(updated[0].patch.status, undefined, 'omitted status override keeps existing DB status');

  // Negative payment amount rejected server-side
  await assert.rejects(
    () =>
      service.apply(scope, {
        selectedUids: ['u-new'],
        icsContent: ics,
        fromDate: '2026-12-19',
        overrides: { 'u-new': { fee: -100 } }
      }),
    /payment amount/i
  );
});

test('CalendarImportService preview forwards unrecognizedLines from pasted text', async () => {
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: { findForCalendarCompare: async () => [] },
    schemaInitializer: { ensureApplied: async () => {} }
  });
  const preview = await service.preview(DataScope.forSelf(2), {
    scheduleText: '29 Dec 2026 — Sonarpur — Dudh Kheyechhe Myao\nunclear text line',
    fromDate: '2026-12-19'
  });
  assert.equal(preview.unrecognizedLines.length, 1);
  assert.equal(preview.unrecognizedLines[0].lineNumber, 2);
  assert.equal(preview.counts.invalid, 1);
});

test('CalendarImportService lists all existing entries present on the same or overlapping date', async () => {
  const existing = [
    { id: 1, title: 'Wedding Shoot', shoot_date: '2026-12-20', end_date: null, start_time: '11:00', end_time: '14:00', venue: 'Salt Lake', fee: 12000, status: 'planned', dedupe_hash: null, extra: {} },
    { id: 2, title: 'Multi-day Festival', shoot_date: '2026-12-19', end_date: '2026-12-21', start_time: null, end_time: null, venue: 'Park Street', fee: 0, status: 'planned', dedupe_hash: null, extra: {} },
    { id: 3, title: 'Tapan Theatre Show', shoot_date: '2026-12-20', end_date: null, start_time: '18:45', end_time: null, venue: 'Tapan Theatre', fee: 5000, status: 'planned', dedupe_hash: null, extra: {} },
    { id: 4, title: 'Unrelated Day Show', shoot_date: '2026-12-25', end_date: null, start_time: '19:00', end_time: null, venue: 'Gyan Manch', fee: 3000, status: 'planned', dedupe_hash: null, extra: {} }
  ];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: { findForCalendarCompare: async () => existing },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const schedule = [
    '20 Dec 2026 — Tapan Theatre, 6:45 pm — Cholo Potol Tuli',
    '21 Dec 2026 — Academy, 6:30 pm — Shesh Proshno',
    '26 Dec 2026 — Patuli, 6:30 pm — Sarada'
  ].join('\n');

  const preview = await service.preview(DataScope.forSelf(2), { scheduleText: schedule, fromDate: '2026-12-19' });
  const dec20 = preview.events.find((e) => e.shoot_date === '2026-12-20');
  const dec21 = preview.events.find((e) => e.shoot_date === '2026-12-21');
  const dec26 = preview.events.find((e) => e.shoot_date === '2026-12-26');

  // On 20 Dec, ALL existing entries on that date are shown, including Tapan Theatre Show (id 3)
  assert.equal(dec20.possibleDuplicate, true);
  assert.equal(dec20.duplicateMatchTitle, 'Tapan Theatre Show');
  assert.deepEqual(dec20.sameDateEntries.map((e) => e.id), [1, 3, 2]);

  // On 21 Dec, Shesh Proshno is NOT a duplicate, and Multi-day Festival (id 2) still overlaps
  assert.equal(dec21.possibleDuplicate, false);
  assert.deepEqual(dec21.sameDateEntries.map((e) => e.id), [2]);

  // On 26 Dec, nothing exists on that date
  assert.deepEqual(dec26.sameDateEntries, []);
  assert.equal(preview.counts.sameDate, 2);
});

test('a pasted message yields both calendar entries and simple expenses', async () => {
  const inserted = [];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: {
      findForCalendarCompare: async () => [],
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const message = ['Bazar 320 12 dec', '1 jan 2027 Show Academy 8000', 'spent 450 lights'].join('\n');
  const scope = DataScope.forSelf(2);
  const preview = await service.preview(scope, { scheduleText: message, fromDate: '2026-12-01' });

  assert.equal(preview.expenses.length, 2, 'the two money lines are expenses, not entries');
  assert.deepEqual(
    preview.expenses.map((expense) => [expense.details, expense.amount]),
    [
      ['Bazar', 320],
      ['Lights', 450]
    ]
  );
  assert.match(preview.expenses[0].expense_date, /-12-12$/, 'the date is read from the message');
  assert.equal(preview.expenses[1].assumedToday, true, 'no date → today, and the row says so');

  assert.equal(preview.events.length, 1, 'the show stays an entry');
  assert.equal(preview.events[0].shoot_date, '2027-01-01');
  assert.equal(preview.counts.expenses, 2);

  // Importing the entry must not create shoots for the expense lines.
  await service.apply(scope, {
    selectedUids: preview.events.map((event) => event.uid),
    scheduleText: message,
    fromDate: '2026-12-01'
  });
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].shoot_date, '2027-01-01');
});

test('CalendarImportService honours the box a message came from (mode: entries / expenses)', async () => {
  const inserted = [];
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: {
      findForCalendarCompare: async () => [],
      insertCalendarShoot: async (payload) => {
        inserted.push(payload);
        return inserted.length;
      },
      updateCalendarShoot: async () => false
    },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const message = ['31/12/27 xyz 1000', 'spent 450 lights'].join('\n');
  const scope = DataScope.forSelf(7);

  const entries = await service.preview(scope, { scheduleText: message, fromDate: '2026-12-01', mode: 'entries' });
  assert.equal(entries.mode, 'entries');
  assert.equal(entries.events.length, 1);
  assert.deepEqual(entries.expenses, [], 'the shooting-entry box produces no expenses');
  assert.equal(entries.events[0].shoot_date, '2027-12-31');
  assert.equal(entries.events[0].fee, 1000, 'the price on the line becomes the payment amount');
  assert.match(entries.events[0].title, /^xyz/);

  const expenses = await service.preview(scope, { scheduleText: message, fromDate: '2026-12-01', mode: 'expenses' });
  assert.equal(expenses.mode, 'expenses');
  assert.deepEqual(expenses.events, [], 'the expense box produces no entries');
  assert.deepEqual(
    expenses.expenses.map((e) => [e.details, e.amount, e.expense_date]),
    // the dated line the entry box reads as a show is money spent that day
    // when it was pasted into the expense box
    [
      ['Xyz', 1000, '2027-12-31'],
      ['Lights', 450, expenses.expenses[1].expense_date]
    ]
  );

  // the payment survives the apply step, not just the preview
  const applied = await service.apply(scope, {
    selectedUids: [entries.events[0].uid],
    scheduleText: message,
    fromDate: '2026-12-01',
    mode: 'entries'
  });
  assert.equal(applied.added, 1);
  assert.equal(inserted[0].fee, 1000);
  assert.match(inserted[0].title, /^xyz/);
});

test('a dated expense keeps the date written on its line', async () => {
  const service = new CalendarImportService({
    calendarImportRepository: { findByOwnerId: async () => null },
    shootRepository: { findForCalendarCompare: async () => [], insertCalendarShoot: async () => 1, updateCalendarShoot: async () => false },
    schemaInitializer: { ensureApplied: async () => {} }
  });

  const preview = await service.preview(DataScope.forSelf(7), {
    scheduleText: ['20/12 Hhh 555', 'Bhh45', 'Hj55'].join('\n'),
    fromDate: '2026-12-01',
    mode: 'expenses'
  });

  assert.deepEqual(
    preview.expenses.map((expense) => [expense.details, expense.amount, expense.expense_date]),
    [
      ['Hhh', 555, '2026-12-20'],
      ['Bhh', 45, preview.expenses[1].expense_date],
      ['Hj', 55, preview.expenses[2].expense_date]
    ],
    'the first row carries 20 December from the text; the others default to today'
  );
  assert.ok(
    preview.expenses[0].warnings.every((warning) => !/no date/i.test(warning)),
    'a dated row does not warn about assuming today'
  );
});
