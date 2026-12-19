'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildCalendarFeedIcs,
  classifyCalendarClient,
  computeFeedEtag,
  generateFeedToken,
  isCalendarImportedShoot,
  isValidFeedToken
} = require('../../server/domain/ics-feed');
const { CalendarFeedService } = require('../../server/services/calendar-feed-service');
const { SchemaInitializer } = require('../../server/persistence/schema-initializer');
const { DataScope } = require('../../server/domain/data-scope');
const { NotFoundError, ValidationError } = require('../../server/core/errors');

function makeFakeFeedRepo() {
  const byOwner = new Map();
  const activeUsers = new Map([[1, { name: 'Sushmita Das', email: 'sushmita@example.com', is_active: true }]]);
  return {
    activeUsers,
    async findByOwnerId(ownerId) {
      return byOwner.get(Number(ownerId)) || null;
    },
    async findByToken(token) {
      for (const row of byOwner.values()) {
        if (row.token !== token) continue;
        const user = activeUsers.get(row.owner_id);
        if (!user || !user.is_active) return null;
        return { ...row, owner_name: user.name, owner_email: user.email };
      }
      return null;
    },
    async upsertForOwner(ownerId, { token, includePrivate, excludeImported = true }) {
      const now = new Date().toISOString();
      const prev = byOwner.get(Number(ownerId));
      const row = {
        owner_id: Number(ownerId),
        token,
        include_private: Boolean(includePrivate),
        exclude_imported: Boolean(excludeImported),
        last_polled_at: null,
        last_polled_agent: null,
        poll_count: 0,
        created_at: prev ? prev.created_at : now,
        updated_at: now
      };
      byOwner.set(Number(ownerId), row);
      return row;
    },
    async updatePreferences(ownerId, patch = {}) {
      const prev = byOwner.get(Number(ownerId));
      if (!prev) return null;
      const row = {
        ...prev,
        include_private: typeof patch.includePrivate === 'boolean' ? patch.includePrivate : prev.include_private,
        exclude_imported: typeof patch.excludeImported === 'boolean' ? patch.excludeImported : prev.exclude_imported,
        updated_at: new Date().toISOString()
      };
      byOwner.set(Number(ownerId), row);
      return row;
    },
    async recordPoll(ownerId, { clientLabel }) {
      const prev = byOwner.get(Number(ownerId));
      if (!prev) return;
      byOwner.set(Number(ownerId), {
        ...prev,
        last_polled_at: new Date().toISOString(),
        last_polled_agent: clientLabel,
        poll_count: (prev.poll_count || 0) + 1
      });
    },
    async deleteByOwnerId(ownerId) {
      return byOwner.delete(Number(ownerId));
    }
  };
}

function unfold(ics) {
  return ics.replace(/\r\n[ \t]/g, '');
}

test('generateFeedToken emits unguessable base64url tokens passing validation', () => {
  const a = generateFeedToken();
  const b = generateFeedToken();
  assert.notEqual(a, b);
  assert.equal(isValidFeedToken(a), true);
  assert.equal(isValidFeedToken(b), true);
  assert.equal(isValidFeedToken('short'), false);
  assert.equal(isValidFeedToken('bad/token+with=chars'.repeat(2)), false);
  assert.equal(isValidFeedToken('../etc/passwd'.repeat(3)), false);
});

test('buildCalendarFeedIcs emits a valid empty VCALENDAR when all shoots are deleted', () => {
  const ics = buildCalendarFeedIcs([], { calName: 'Test Schedule', now: new Date('2026-12-19T12:00:00Z') });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.includes('X-WR-CALNAME:Test Schedule\r\n'));
  assert.ok(ics.includes('REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n'));
  assert.ok(ics.includes('X-PUBLISHED-TTL:PT1H\r\n'));
  assert.ok(ics.includes('BEGIN:VTIMEZONE\r\n'));
  assert.equal(ics.includes('BEGIN:VEVENT'), false);
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('buildCalendarFeedIcs emits stable UID, LAST-MODIFIED, incrementing SEQUENCE, and respects includePrivate', () => {
  const v1 = [
    {
      id: 42,
      title: 'Wedding Film — Priya & Arjun',
      client_name: 'Priya',
      shoot_type: 'Wedding',
      shoot_date: '2026-12-25',
      end_date: '2026-12-26',
      start_time: '09:00',
      end_time: '18:30',
      venue: 'Taj Bengal',
      location: 'Kolkata',
      coordinator: 'Rohan',
      fee: 45000,
      paid_amount: 20000,
      payment_status: 'partial',
      status: 'planned',
      contact_name: 'Priya Sen',
      contact_phone: '9876543210',
      notes: 'Bring drone batteries',
      extra: { advance_note: 'NEFT ref 123' },
      updated_at: '2026-12-19T10:00:00Z'
    }
  ];
  const v2 = [{ ...v1[0], venue: 'ITC Royal Bengal', updated_at: '2026-12-19T10:05:00Z' }];

  const privateIcs = buildCalendarFeedIcs(v1, { includePrivate: false });
  const privateText = unfold(privateIcs);
  assert.ok(privateText.includes('UID:42@shootingtracker\r\n'));
  assert.ok(privateText.includes('LAST-MODIFIED:20261219T100000Z\r\n'));
  assert.ok(privateText.includes('DTSTART;TZID=Asia/Kolkata:20261225T090000\r\n'));
  assert.ok(privateText.includes('DTEND;TZID=Asia/Kolkata:20261226T183000\r\n'));
  assert.equal(privateText.includes('Coordinator: Rohan'), false);
  assert.equal(privateText.includes('Fee:'), false);
  assert.equal(privateText.includes('45,000'), false);
  assert.equal(privateText.includes('advance_note'), false);
  assert.ok(privateText.includes('Client: Priya'));
  assert.ok(privateText.includes('Bring drone batteries'));

  const fullIcs = buildCalendarFeedIcs(v2, { includePrivate: true });
  const fullText = unfold(fullIcs);
  assert.ok(fullText.includes('UID:42@shootingtracker\r\n'));
  assert.ok(fullText.includes('LAST-MODIFIED:20261219T100500Z\r\n'));
  assert.ok(fullText.includes('Coordinator: Rohan'));
  assert.ok(fullText.includes('Fee: Rs. 45\\,000 (Partial — Paid Rs. 20\\,000)'));
  assert.ok(fullText.includes('advance_note: NEFT ref 123'));

  const seq1 = Number(privateText.match(/SEQUENCE:(\d+)/)[1]);
  const seq2 = Number(fullText.match(/SEQUENCE:(\d+)/)[1]);
  assert.ok(seq2 > seq1, `expected SEQUENCE to advance (${seq2} > ${seq1})`);

  for (const line of fullIcs.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line exceeded 75 octets: ${line}`);
  }
});

test('CalendarFeedService covers enable, privacy toggle, rotation, revocation, and inactive owner', async () => {
  const calendarFeedRepository = makeFakeFeedRepo();
  const shoots = [
    {
      id: 7,
      title: 'Portrait Session',
      shoot_date: '2026-12-22',
      coordinator: 'Meera',
      fee: 15000,
      payment_status: 'unpaid',
      status: 'planned',
      updated_at: '2026-12-19T08:00:00Z'
    },
    {
      id: 8,
      title: 'From iPhone Shoots Calendar',
      shoot_date: '2026-12-23',
      status: 'planned',
      extra: { ical_source: 'calendar_url', ical_uid: 'apple-8@icloud.com' },
      updated_at: '2026-12-19T09:00:00Z'
    }
  ];
  let ensureCalls = 0;
  const service = new CalendarFeedService({
    calendarFeedRepository,
    shootRepository: {
      findAllByOwner: async (ownerId) => (ownerId === 1 ? shoots : [])
    },
    schemaInitializer: {
      ensureApplied: async () => {
        ensureCalls += 1;
      }
    }
  });
  const scope = DataScope.forSelf(1);

  // initially off
  const initial = await service.getStatus(scope);
  assert.equal(initial.enabled, false);
  await assert.rejects(() => service.updateSettings(scope, { includePrivate: true }), NotFoundError);
  await assert.rejects(() => service.updateSettings(scope, { includePrivate: 'yes' }), ValidationError);

  // enable (default private + hide imported events)
  const enabled = await service.enableOrReset(scope);
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.includePrivate, false);
  assert.equal(enabled.excludeImported, true);
  assert.equal(enabled.feedPath, `/api/calendar/${enabled.token}.ics`);

  const renderedPrivate = await service.renderFeedByToken(enabled.token, {
    userAgent: 'iOS/18.1 (22B83) dataaccessd/1.0'
  });
  assert.ok(renderedPrivate);
  assert.equal(unfold(renderedPrivate.ics).includes('Fee:'), false);
  assert.equal(unfold(renderedPrivate.ics).includes('From iPhone Shoots Calendar'), false);
  assert.equal(renderedPrivate.etag, computeFeedEtag(renderedPrivate.ics));

  const polledOnce = await service.getStatus(scope);
  assert.ok(polledOnce.lastPolledAt);
  assert.equal(polledOnce.lastPolledAgent, 'Apple Calendar');
  assert.equal(polledOnce.pollCount, 1);

  // toggle privacy without rotating URL or losing poll telemetry
  const updated = await service.updateSettings(scope, { includePrivate: true });
  assert.equal(updated.token, enabled.token);
  assert.equal(updated.includePrivate, true);
  assert.equal(updated.pollCount, 1);
  const renderedFull = await service.renderFeedByToken(enabled.token, {
    userAgent: 'Google-Calendar-Importer'
  });
  assert.ok(unfold(renderedFull.ics).includes('Coordinator: Meera'));
  assert.notEqual(renderedFull.etag, renderedPrivate.etag);
  const polledTwice = await service.getStatus(scope);
  assert.equal(polledTwice.lastPolledAgent, 'Google Calendar');
  assert.equal(polledTwice.pollCount, 2);

  // include imported events without rotating URL or losing poll telemetry
  const withImported = await service.updateSettings(scope, { excludeImported: false });
  assert.equal(withImported.token, enabled.token);
  assert.equal(withImported.excludeImported, false);
  assert.equal(withImported.pollCount, 2);
  const renderedWithImported = await service.renderFeedByToken(enabled.token);
  assert.ok(unfold(renderedWithImported.ics).includes('From iPhone Shoots Calendar'));

  // reset rotates token, revokes old link immediately, preserves preferences, clears poll telemetry
  const rotated = await service.enableOrReset(scope);
  assert.notEqual(rotated.token, enabled.token);
  assert.equal(rotated.includePrivate, true);
  assert.equal(rotated.excludeImported, false);
  assert.equal(rotated.lastPolledAt, null);
  assert.equal(rotated.pollCount, 0);
  assert.equal(await service.renderFeedByToken(enabled.token), null);
  assert.ok(await service.renderFeedByToken(rotated.token));

  // telemetry failures must never break delivering the calendar feed
  const origRecordPoll = calendarFeedRepository.recordPoll;
  calendarFeedRepository.recordPoll = async () => {
    throw new Error('transient write error');
  };
  assert.ok(await service.renderFeedByToken(rotated.token));
  calendarFeedRepository.recordPoll = origRecordPoll;

  // inactive owner immediately loses feed access
  calendarFeedRepository.activeUsers.get(1).is_active = false;
  assert.equal(await service.renderFeedByToken(rotated.token), null);
  calendarFeedRepository.activeUsers.get(1).is_active = true;
  assert.ok(await service.renderFeedByToken(rotated.token));

  // delete/revoke
  const off = await service.revoke(scope);
  assert.equal(off.enabled, false);
  assert.equal(await service.renderFeedByToken(rotated.token), null);
  assert.ok(ensureCalls >= 6);
});

test('SchemaInitializer.inspect detects missing calendar_feeds, sync columns, calendar_imports, and exclude_imported for auto-migration', async () => {
  const mk = (row) =>
    new SchemaInitializer({
      database: { query: async () => ({ rows: [row] }) }
    });
  assert.deepEqual(
    await mk({ has_users: false, has_owner: 0, has_feeds: false, has_feed_sync: 0, has_imports: false, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'fresh' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 0, has_feeds: false, has_feed_sync: 0, has_imports: false, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'pre-per-user' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 1, has_feeds: false, has_feed_sync: 0, has_imports: false, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'missing-calendar-feeds' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 1, has_feeds: true, has_feed_sync: 0, has_imports: false, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'missing-calendar-feed-sync' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 1, has_feeds: true, has_feed_sync: 1, has_imports: false, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'missing-calendar-imports' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 1, has_feeds: true, has_feed_sync: 1, has_imports: true, has_feed_exclude_imported: 0 }).inspect(),
    { needed: true, reason: 'missing-calendar-feed-exclude-imported' }
  );
  assert.deepEqual(
    await mk({ has_users: true, has_owner: 1, has_feeds: true, has_feed_sync: 1, has_imports: true, has_feed_exclude_imported: 1 }).inspect(),
    { needed: false, reason: 'current' }
  );
});

test('isCalendarImportedShoot identifies imported calendar events only', () => {
  assert.equal(isCalendarImportedShoot({ extra: { ical_source: 'calendar_url' } }), true);
  assert.equal(isCalendarImportedShoot({ extra: { ical_uid: 'abc@icloud.com' } }), true);
  assert.equal(isCalendarImportedShoot({ dedupe_hash: 'ical:123456' }), true);
  assert.equal(isCalendarImportedShoot({ extra: {}, dedupe_hash: 'abc123' }), false);
  assert.equal(isCalendarImportedShoot({ title: 'Manual Shoot' }), false);
});

test('classifyCalendarClient maps raw User-Agent headers to short privacy-safe labels', () => {
  assert.equal(classifyCalendarClient('Google-Calendar-Importer'), 'Google Calendar');
  assert.equal(classifyCalendarClient('iOS/18.1 (22B83) dataaccessd/1.0'), 'Apple Calendar');
  assert.equal(classifyCalendarClient('macOS/15.0 CalendarAgent/990'), 'Apple Calendar');
  assert.equal(classifyCalendarClient('Microsoft Outlook 16.0'), 'Outlook');
  assert.equal(classifyCalendarClient('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) AppleWebKit/605.1.15 Safari/604.1'), 'Browser');
  assert.equal(classifyCalendarClient('curl/8.5.0'), 'Script / test');
  assert.equal(classifyCalendarClient('SomeCustomApp/1.0'), 'Calendar app');
  assert.equal(classifyCalendarClient(''), null);
});

test('buildCalendarFeedIcs handles all-day multi-day, overnight, and open-ended timed events', () => {
  const ics = unfold(
    buildCalendarFeedIcs(
      [
        { id: 1, title: 'Multi-day Shoot', shoot_date: '2026-12-20', end_date: '2026-12-22', updated_at: '2026-12-19T00:00:00Z' },
        { id: 2, title: 'Night Event', shoot_date: '2026-12-21', start_time: '22:00', end_time: '02:00', updated_at: '2026-12-19T00:00:00Z' },
        { id: 3, title: 'Quick Meeting', shoot_date: '2026-12-22', start_time: '10:30', updated_at: '2026-12-19T00:00:00Z' }
      ],
      { includePrivate: false }
    )
  );
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261220\r\nDTEND;VALUE=DATE:20261223\r\n'));
  assert.ok(ics.includes('DTSTART;TZID=Asia/Kolkata:20261221T220000\r\nDTEND;TZID=Asia/Kolkata:20261222T020000\r\n'));
  assert.ok(ics.includes('DTSTART;TZID=Asia/Kolkata:20261222T103000\r\nDTEND;TZID=Asia/Kolkata:20261222T113000\r\n'));
});
