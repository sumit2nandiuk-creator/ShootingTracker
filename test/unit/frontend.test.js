'use strict';

/**
 * The browser modules are plain ES modules with their dependencies injected, so
 * the pure ones (formatting, filters, CSV, transport) can be imported and
 * tested in Node — no browser, no build step, no DOM.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const appDir = path.join(__dirname, '..', '..', 'public', 'js', 'app');
const load = (relative) => import(pathToFileURL(path.join(appDir, relative)).href);

test('money and dates are formatted for the Indian locale', async () => {
  const { formatMoney, formatMoneyShort, formatDate, formatShortDate, formatDateWithDay, formatLongDateWithDay, formatDayMonthWithDay, formatTime, formatMonth, daySpan, dayKey } =
    await load('core/format.js');

  assert.equal(formatMoney(45000), '₹45,000');
  assert.equal(formatMoney(null), '₹0');
  assert.equal(formatMoneyShort(25000000), '₹2.5Cr');
  assert.equal(formatMoneyShort(250000), '₹2.5L');
  assert.equal(formatMoneyShort(45000), '₹45k');
  assert.equal(formatMoneyShort(38500), '₹38.5k');
  assert.equal(formatMoneyShort(3500), '₹3.5k');
  assert.equal(formatMoneyShort(2000), '₹2k');
  assert.equal(formatMoneyShort(3333), '₹3.3k');
  assert.equal(formatMoneyShort(800), '₹800');

  assert.equal(formatDate('2026-04-02'), '2 Apr 2026');
  assert.equal(formatDate(''), '—');
  assert.equal(formatShortDate('2026-04-02'), '2 Apr');
  assert.equal(formatLongDateWithDay('2026-12-30'), '30 Dec 2026 (Wed)');
  assert.equal(formatLongDateWithDay('2026-04-02T00:00:00.000Z'), '2 Apr 2026 (Thu)');
  assert.equal(formatLongDateWithDay(''), '—');
  assert.equal(formatLongDateWithDay('tbd'), 'tbd');
  assert.equal(formatDayMonthWithDay('2026-12-30'), '30/12 (Wed)');
  assert.equal(formatDayMonthWithDay('2026-04-02T00:00:00.000Z'), '02/04 (Thu)');
  assert.equal(formatDayMonthWithDay(''), '—');
  assert.equal(formatDayMonthWithDay('tbd'), 'tbd');
  assert.equal(formatDateWithDay('2026-12-19'), '19-12-26 (Sat)');
  assert.equal(formatDateWithDay('2026-04-02T00:00:00.000Z'), '02-04-26 (Thu)');
  assert.equal(formatDateWithDay(''), '—');
  assert.equal(formatDateWithDay('tbd'), 'tbd');
  assert.equal(formatTime('14:30:00'), '2:30 pm');
  assert.equal(formatTime('00:15:00'), '12:15 am');
  assert.equal(formatMonth('2026-04'), 'Apr 2026');

  assert.equal(daySpan('2026-04-02', '2026-04-05'), 4);
  assert.equal(daySpan('2026-04-02', null), 1);
  assert.equal(dayKey(new Date(2026, 3, 2)), '2026-04-02', 'local date, never UTC-shifted');
});

test('markup helpers escape user content', async () => {
  const { escapeHtml, text } = await load('core/dom.js');
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(escapeHtml("O'Brien & Co"), 'O&#39;Brien &amp; Co');
  assert.equal(text('  '), '');
  assert.equal(text(null), '');
});

test('legacy statuses fold into the two the app knows', async () => {
  const { appStatus, statusPill, statusLabel, paymentLabel } = await load('domain/shoot-status.js');
  assert.equal(appStatus('confirmed'), 'planned');
  assert.equal(appStatus('postponed'), 'planned');
  assert.equal(appStatus('cancelled'), 'completed');
  assert.equal(appStatus('completed'), 'completed');
  assert.equal(statusLabel('planned'), 'Planned');
  assert.equal(paymentLabel('partial'), 'Partially Paid');
  assert.match(statusPill('cancelled'), /class="pill completed">Completed</);
});

test('filter criteria serialize to a query string', async () => {
  const { FilterCriteria, FILTER_KEYS } = await load('domain/filter-criteria.js');

  const empty = FilterCriteria.empty();
  assert.equal(empty.toQueryString(), '');
  assert.equal(empty.isActive, false);

  const filters = new FilterCriteria({ month: '2026-04', q: 'beach wedding', ignored: 'nope' });
  assert.equal(filters.toQueryString(), 'month=2026-04&q=beach+wedding');
  assert.equal(filters.isActive, true);
  assert.equal(filters.ignored, undefined, 'only known keys are kept');
  assert.deepEqual(Object.keys(filters.toJSON()), [...FILTER_KEYS]);

  const narrowed = filters.with({ status: 'planned' });
  assert.equal(narrowed.status, 'planned');
  assert.equal(filters.status, '', 'criteria are immutable');
});

test('the CSV export includes all migration columns and child records', async () => {
  const { buildExportCsv, EXPORT_COLUMNS } = await load('domain/csv-export.js');

  const csv = buildExportCsv([
    {
      id: 2,
      shoot_date: '2026-05-10',
      title: 'Second, with comma',
      coordinator: 'Riya',
      fee: 1000,
      status: 'planned'
    },
    {
      id: 1,
      shoot_date: '2026-04-02',
      end_date: '2026-04-04',
      start_time: '10:00:00',
      end_time: '18:30:00',
      title: 'First "Deluxe"',
      client_name: 'Ananya & Vikram',
      shoot_type: 'Wedding',
      venue: 'Studio 8',
      location: 'Kolkata',
      fee: '45000.00',
      paid_amount: '20000.00',
      payment_status: 'partial',
      status: 'completed',
      coordinator_id: 7,
      coordinator: 'Arjun',
      coordinator_email: 'arjun@example.com',
      coordinator_phone: '9876543210',
      coordinator_notes: 'Lead shooter',
      coordinator_created_at: '2026-01-10T08:00:00.000Z',
      contact_name: 'Ananya',
      contact_phone: '9000000001',
      notes: 'Line 1\nLine 2',
      owner_id: 2,
      owner_email: 'member@example.com',
      owner_name: 'Member',
      owner_role: 'member',
      owner_is_active: true,
      owner_tour_completed: false,
      owner_created_at: '2026-01-01T00:00:00.000Z',
      payments: [
        { id: 10, shoot_id: 1, amount: '20000.00', paid_on: '2026-04-01', method: 'UPI', note: 'Advance', created_at: '2026-04-01T10:00:00.000Z' }
      ],
      media: [
        { id: 5, shoot_id: 1, file_url: 'https://example.com/album', caption: 'Full album', created_at: '2026-04-05T12:00:00.000Z' }
      ],
      extra: { call_sheet: 'v2' },
      dedupe_hash: 'abc123',
      created_at: '2026-03-01T09:00:00.000Z',
      updated_at: '2026-04-05T12:00:00.000Z'
    }
  ]);

  const parsed = parseCsv(csv);
  assert.deepEqual(parsed[0], [...EXPORT_COLUMNS]);
  assert.equal(parsed.length, 3, 'header + 2 sorted rows');

  const first = Object.fromEntries(EXPORT_COLUMNS.map((col, idx) => [col, parsed[1][idx]]));
  assert.equal(first.id, '1');
  assert.equal(first.shoot_date, '2026-04-02');
  assert.equal(first.end_date, '2026-04-04');
  assert.equal(first.start_time, '10:00:00');
  assert.equal(first.end_time, '18:30:00');
  assert.equal(first.title, 'First "Deluxe"');
  assert.equal(first.client_name, 'Ananya & Vikram');
  assert.equal(first.shoot_type, 'Wedding');
  assert.equal(first.venue, 'Studio 8');
  assert.equal(first.location, 'Kolkata');
  assert.equal(first.fee, '45000');
  assert.equal(first.paid_amount, '20000');
  assert.equal(first.balance, '25000');
  assert.equal(first.payment_status, 'partial');
  assert.equal(first.status, 'completed');
  assert.equal(first.coordinator_id, '7');
  assert.equal(first.coordinator, 'Arjun');
  assert.equal(first.coordinator_email, 'arjun@example.com');
  assert.equal(first.coordinator_phone, '9876543210');
  assert.equal(first.coordinator_notes, 'Lead shooter');
  assert.equal(first.coordinator_created_at, '2026-01-10T08:00:00.000Z');
  assert.equal(first.notes, 'Line 1\nLine 2');
  assert.equal(first.owner_id, '2');
  assert.equal(first.owner_email, 'member@example.com');
  assert.equal(first.owner_is_active, 'true');
  assert.equal(first.owner_tour_completed, 'false');
  assert.deepEqual(JSON.parse(first.payments), [
    { id: 10, amount: 20000, paid_on: '2026-04-01', method: 'UPI', note: 'Advance', created_at: '2026-04-01T10:00:00.000Z' }
  ]);
  assert.deepEqual(JSON.parse(first.media), [
    { id: 5, file_url: 'https://example.com/album', caption: 'Full album', created_at: '2026-04-05T12:00:00.000Z' }
  ]);
  assert.deepEqual(JSON.parse(first.extra), { call_sheet: 'v2' });
  assert.equal(first.dedupe_hash, 'abc123');
  assert.equal(first.created_at, '2026-03-01T09:00:00.000Z');
  assert.equal(first.updated_at, '2026-04-05T12:00:00.000Z');

  const second = Object.fromEntries(EXPORT_COLUMNS.map((col, idx) => [col, parsed[2][idx]]));
  assert.equal(second.id, '2');
  assert.equal(second.title, 'Second, with comma');
  assert.equal(second.fee, '1000');
  assert.equal(second.paid_amount, '0');
  assert.equal(second.balance, '1000');
  assert.equal(second.payment_status, 'unpaid');
  assert.equal(second.status, 'planned');
  assert.equal(second.payments, '[]');
  assert.equal(second.media, '[]');
  assert.equal(second.extra, '{}');

  assert.equal(buildExportCsv([]), '');
});

/** Minimal RFC 4180 CSV parser for round-trip assertions in tests. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

test('the ICS export builds all-day and timed calendar events', async () => {
  const { buildExportIcs } = await load('domain/ics-export.js');
  const now = new Date('2026-12-18T12:00:00Z');

  const ics = buildExportIcs(
    [
      {
        id: 2,
        shoot_date: '2026-05-10',
        title: 'Second, with; special \\ chars',
        coordinator: 'Riya',
        fee: 1000,
        status: 'planned',
        payment_status: 'unpaid',
        venue: 'Studio 8',
        location: 'Salt Lake'
      },
      {
        id: 1,
        shoot_date: '2026-04-02',
        end_date: '2026-04-04',
        start_time: '10:00:00',
        end_time: '18:30:00',
        title: 'First',
        client_name: 'Ananya & Vikram',
        shoot_type: 'Wedding',
        coordinator: 'Arjun',
        fee: 45000,
        paid_amount: 45000,
        payment_status: 'paid',
        status: 'completed',
        notes: '4 days, 2 venues'
      }
    ],
    { now }
  );

  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'), 'CRLF line endings');
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.match(ics, /VERSION:2\.0/);
  assert.match(ics, /TZID:Asia\/Kolkata/, 'timed events carry the app timezone');
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);

  // long logical lines are folded; unfold them the way a calendar parser does
  const unfolded = ics.replace(/\r\n[ \t]/g, '');

  // sorted by date: the timed multi-day shoot comes first
  assert.match(unfolded, /UID:1@shootingtracker/);
  assert.match(unfolded, /DTSTAMP:20261218T120000Z/);
  assert.match(unfolded, /DTSTART;TZID=Asia\/Kolkata:20260402T100000/);
  assert.match(unfolded, /DTEND;TZID=Asia\/Kolkata:20260404T183000/);
  assert.match(unfolded, /SUMMARY:First/);
  assert.match(unfolded, /Client: Ananya & Vikram/);
  assert.match(unfolded, /Fee: ₹45\\,000 \(Paid\)/, 'the rupee comma is escaped per RFC 5545');
  assert.match(unfolded, /Status: Completed/);

  // no times → all-day, with the exclusive end a day after the shoot date
  assert.match(unfolded, /UID:2@shootingtracker/);
  assert.match(unfolded, /DTSTART;VALUE=DATE:20260510/);
  assert.match(unfolded, /DTEND;VALUE=DATE:20260511/);
  assert.match(unfolded, /SUMMARY:Second\\, with\\; special \\\\ chars/, 'TEXT is escaped');
  assert.match(unfolded, /LOCATION:Studio 8\\, Salt Lake/);

  assert.equal(buildExportIcs([], { now }), '');
});

test('the ICS export folds long lines and defaults a timed end to one hour', async () => {
  const { buildExportIcs } = await load('domain/ics-export.js');
  const now = new Date('2026-12-18T12:00:00Z');
  const longTitle = 'A very long shoot title that definitely runs past seventy five octets in the calendar file';

  const ics = buildExportIcs(
    [{ id: 7, shoot_date: '2026-06-01', start_time: '23:30:00', title: longTitle, fee: 0, status: 'planned' }],
    { now }
  );

  for (const line of ics.split('\r\n')) {
    assert.ok(Buffer.byteLength(line, 'utf8') <= 75, `line is folded: ${line}`);
  }
  assert.match(ics, /\r\n /, 'a continuation line starts with a space');
  // 23:30 with no end time ends at 00:30 the next day
  assert.match(ics, /DTSTART;TZID=Asia\/Kolkata:20260601T233000/);
  assert.match(ics, /DTEND;TZID=Asia\/Kolkata:20260602T003000/);
});

test('the earnings tile shows only the months that fit on a phone', async () => {
  const { visibleMonths } = await load('ui/dashboard-view.js');
  const monthly = [   // newest first, exactly as the dashboard API returns them
    '2027-02', '2027-01', '2026-12', '2026-11', '2026-10', '2026-09',
    '2026-08', '2026-07', '2026-06', '2026-05', '2026-04', '2026-03'
  ].map((ym, index) => ({ ym, paid: String((index + 1) * 100) }));

  // Desktop: the most recent twelve, oldest → newest left to right
  const desktop = visibleMonths(monthly, 640, 1280);
  assert.equal(desktop.length, 12);
  assert.equal(desktop[0].ym, '2026-03');
  assert.equal(desktop[11].ym, '2027-02');
  assert.equal(desktop[0].fee, 1200, 'paid is coerced to a number');

  // A phone card (309 px of chart inside a 375 px screen) fits eight columns;
  // the oldest months drop so the tile never stretches past the screen
  const phone = visibleMonths(monthly, 309, 375);
  assert.equal(phone.length, 8);
  assert.equal(phone[0].ym, '2026-07', 'only the newest months stay');
  assert.equal(phone[7].ym, '2027-02');

  // More history than the tile ever shows: the most recent twelve win
  const deep = [...monthly, { ym: '2026-02', paid: '10' }, { ym: '2026-01', paid: '10' }];
  const recent = visibleMonths(deep, 640, 1280);
  assert.equal(recent.length, 12);
  assert.equal(recent[0].ym, '2026-03');
  assert.equal(recent[11].ym, '2027-02');

  // Unmeasurable (hidden) layout keeps everything; a tiny screen keeps three
  assert.equal(visibleMonths(monthly, 0, 375).length, 12);
  assert.equal(visibleMonths(monthly, 60, 375).length, 3);
  assert.equal(visibleMonths([], 309, 375).length, 0);

  // Future months after currentMonth are excluded while the current month stays
  const upToDec = visibleMonths(monthly, 640, 1280, '2026-12');
  assert.equal(upToDec.length, 10);
  assert.equal(upToDec[0].ym, '2026-03');
  assert.equal(upToDec[upToDec.length - 1].ym, '2026-12');
  assert.deepEqual(visibleMonths([{ ym: '2027-01', paid: '2000' }], 640, 1280, '2026-12'), []);
});

test('the average shoot payment chart divides paid shoot totals by unique paid days and omits future months', async () => {
  const { averageMonths } = await load('ui/dashboard-view.js');
  const rows = [
    { ym: '2027-01', shoots: 2, paid_shoots: 2, paid_days: 2, paid: '6000', paid_shoots_total: '6000' },
    // 2 paid shoots sharing the same calendar date -> 1 unique day -> ₹5,000/day
    { ym: '2026-12', shoots: 4, paid_shoots: 2, paid_days: 1, paid: '6000', paid_shoots_total: '5000' },
    // 3 paid shoots spanning 3 unique days totalling ₹10,000 -> rounded to ₹3,333/day
    { ym: '2026-11', shoots: 4, paid_shoots: 3, paid_days: 3, paid: '11500', paid_shoots_total: '10000' },
    // partial/unpaid only -> 0 paid days, avg is 0
    { ym: '2026-10', shoots: 2, paid_shoots: 0, paid_days: 0, paid: '500', paid_shoots_total: '0' }
  ];

  const desktop = averageMonths(rows, 640, 1280, '2026-12');
  assert.deepEqual(desktop, [
    { ym: '2026-10', paidShoots: 0, paidDays: 0, avg: 0 },
    { ym: '2026-11', paidShoots: 3, paidDays: 3, avg: 3333 },
    { ym: '2026-12', paidShoots: 2, paidDays: 1, avg: 5000 }
  ]);

  // Narrow screens fit only the newest months identically to Earnings by Month
  const phoneRows = Array.from({ length: 12 }, (_, index) => ({
    ym: `2026-${String(12 - index).padStart(2, '0')}`,
    shoots: 3,
    paid_shoots: 2,
    paid_days: 2,
    paid: String((index + 1) * 1500),
    paid_shoots_total: String((index + 1) * 1000)
  }));
  const phone = averageMonths(phoneRows, 309, 375, '2026-12');
  assert.equal(phone.length, 8);
  assert.equal(phone[0].ym, '2026-05');
  assert.equal(phone[7].ym, '2026-12');
  assert.deepEqual(
    averageMonths([{ ym: '2027-01', shoots: 1, paid_shoots: 1, paid_days: 1, paid: '2000', paid_shoots_total: '2000' }], 640, 1280, '2026-12'),
    []
  );
});

test('lineChart renders SVG paths, centered single points, zero baselines and escaped tooltips', async () => {
  const { lineChart } = await load('ui/dashboard-view.js');

  const multi = lineChart([
    { label: 'Oct 26', axis: 'Oct 26', value: 0, max: 5000, note: '0 paid shoots', detail: 'Oct 26 — ₹0 avg (0 paid shoots)' },
    { label: 'Nov 26', axis: 'Nov 26', value: 3500, max: 5000, note: '3 paid shoots', detail: 'Nov 26 — ₹3,500 avg (3 paid shoots)' },
    { label: 'Dec 26', axis: 'Dec 26', value: 2000, max: 5000, note: '1 paid shoot', detail: 'Dec 26 — ₹2,000 avg (1 paid shoot)' }
  ], 400);
  assert.match(multi, /<svg class="line-chart"/);
  assert.match(multi, /<path class="line-area"/);
  assert.match(multi, /<path class="line-path" d="M /);
  assert.equal((multi.match(/class="line-point"/g) || []).length, 3);
  assert.doesNotMatch(multi, /NaN/);
  assert.match(multi, /data-lbl="Nov 26" data-val="3500" data-note="3 paid shoots"/);
  assert.match(multi, />₹3\.5k</);
  assert.match(multi, />₹2k</);

  const single = lineChart([
    { label: 'Dec 26', axis: 'Dec 26', value: 2500, max: 2500, note: '1 paid shoot', detail: 'Dec 26 — <tag> & "quote"' }
  ], 300);
  assert.doesNotMatch(single, /class="line-path"/);
  assert.doesNotMatch(single, /class="line-area"/);
  assert.match(single, /cx="150\.0"/);
  assert.match(single, /&lt;tag&gt; &amp; &quot;quote&quot;/);

  const allZero = lineChart([
    { label: 'Nov 26', axis: 'Nov 26', value: 0, max: 1 },
    { label: 'Dec 26', axis: 'Dec 26', value: 0, max: 1 }
  ], 300);
  assert.doesNotMatch(allZero, /NaN/);
  assert.doesNotMatch(allZero, /class="line-val"/);
  assert.equal(lineChart([]), '');
});

test('the api client sends JSON, unwraps errors and reports 401 once', async () => {
  const { ApiClient } = await load('data/api-client.js');
  const calls = [];
  const respond = (status, body, json = true) => ({
    ok: status < 400,
    status,
    headers: { get: () => (json ? 'application/json' : 'text/plain') },
    json: async () => body,
    text: async () => body
  });

  let unauthorized = 0;
  const client = new ApiClient({
    onUnauthorized: () => unauthorized++,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.includes('/boom')) return respond(500, { error: 'Internal server error' });
      if (url.includes('/gone')) return respond(401, { error: 'Sign-in required' });
      return respond(200, { ok: true });
    }
  });

  assert.deepEqual(await client.get('/api/shoots', 'month=2026-04'), { ok: true });
  assert.equal(calls[0].url, '/api/shoots?month=2026-04');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'same-origin');

  await client.post('/api/shoots', { title: 'New' });
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[1].init.body, '{"title":"New"}');
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');

  await assert.rejects(client.get('/boom'), /Internal server error/);
  await assert.rejects(client.get('/gone'), /session has expired/);
  assert.equal(unauthorized, 1);
});

test('the API facade maps use cases onto endpoints', async () => {
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const calls = [];
  const record = (method) => (path, arg) => {
    calls.push([method, path, arg]);
    return Promise.resolve({ users: [], user: { email: 'a@example.com' } });
  };
  const api = new ShootingTrackerApi({
    client: { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') }
  });

  await api.listShootsBetween('2026-04-01', '2026-04-30');
  await api.addPayment(7, { amount: 100 });
  await api.deletePayment(3);
  await api.updateUser(2, { is_active: false });
  await api.currentUser();

  assert.deepEqual(calls[0], ['GET', '/api/shoots', 'from=2026-04-01&to=2026-04-30']);
  assert.deepEqual(calls[1], ['POST', '/api/shoots/7/payments', { amount: 100 }]);
  assert.deepEqual(calls[2], ['DELETE', '/api/payments/3', undefined]);
  assert.deepEqual(calls[3], ['PATCH', '/api/users/2', { is_active: false }]);
  assert.deepEqual(calls[4], ['GET', '/api/auth/me', undefined]);
});

test('the owner’s viewing choice rides along on reads and on writes', async () => {
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const calls = [];
  const record = (method) => (path, body, query) => {
    calls.push([method, path, body, query]);
    return Promise.resolve({ user: { email: 'a@example.com' }, users: [] });
  };
  const api = new ShootingTrackerApi({
    client: { get: record('GET'), post: record('POST'), put: record('PUT'), patch: record('PATCH'), delete: record('DELETE') }
  });

  assert.equal(api.withViewing('month=2026-04'), 'month=2026-04', 'no choice → the query is untouched');

  api.setViewingAs('Other@Example.com');
  const viewingAs = encodeURIComponent('other@example.com');
  await api.listShoots('month=2026-04');
  await api.exportShoots();
  await api.dashboard('');
  await api.listShootsBetween('2026-04-01', '2026-04-30');
  await api.meta();
  await api.getShoot(9);
  await api.createShoot({ title: 'X' });
  await api.updateShoot(7, { fee: 1 });

  assert.deepEqual(calls[0], ['GET', '/api/shoots', `month=2026-04&viewingAs=${viewingAs}`, undefined]);
  assert.deepEqual(calls[1], ['GET', '/api/export', `viewingAs=${viewingAs}`, undefined]);
  assert.deepEqual(calls[2], ['GET', '/api/dashboard', `viewingAs=${viewingAs}`, undefined]);
  assert.deepEqual(calls[3], ['GET', '/api/shoots', `from=2026-04-01&to=2026-04-30&viewingAs=${viewingAs}`, undefined]);
  assert.deepEqual(calls[4], ['GET', '/api/meta', `viewingAs=${viewingAs}`, undefined]);
  assert.deepEqual(calls[5], ['GET', '/api/shoots/9', `viewingAs=${viewingAs}`, undefined], 'the detail read follows the choice');
  assert.deepEqual(calls[6], ['POST', '/api/shoots', { title: 'X' }, `viewingAs=${viewingAs}`], 'a create follows the choice too');
  assert.deepEqual(calls[7], ['PUT', '/api/shoots/7', { fee: 1 }, `viewingAs=${viewingAs}`], '…and so does an update');

  api.setViewingAs(null);
  assert.equal(api.withViewing(''), undefined, 'and it can be switched back off');
  await api.createShoot({ title: 'Y' });
  assert.deepEqual(calls[8], ['POST', '/api/shoots', { title: 'Y' }, undefined], 'back on own data → plain write');
});

test('the tour-completion call hits the auth endpoint', async () => {
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const calls = [];
  const api = new ShootingTrackerApi({ client: { post: (path, body) => calls.push([path, body]) } });
  await api.markTourCompleted();
  assert.deepEqual(calls, [['/api/auth/me/tour-completed', undefined]]);
});

test('calendar grouping spreads multi-day shoots across their range', async () => {
  const { groupByDay, pageDelta } = await load('ui/calendar-view.js');

  const byDate = groupByDay([
    { id: 1, shoot_date: '2026-04-02', end_date: '2026-04-04', title: 'Wedding' },
    { id: 2, shoot_date: '2026-04-04', end_date: null, title: 'Portrait' }
  ]);
  assert.deepEqual(Object.keys(byDate), ['2026-04-02', '2026-04-03', '2026-04-04']);
  assert.equal(byDate['2026-04-04'].length, 2);
  assert.equal(groupByDay([{ id: 3, shoot_date: '2026-04-01', end_date: '2027-04-01' }])['2026-04-01'].length, 1);
  assert.equal(Object.keys(groupByDay([{ id: 3, shoot_date: '2026-04-01', end_date: '2027-04-01' }])).length, 30, 'runaway ranges are capped');

  assert.equal(pageDelta(0, 400), -1);
  assert.equal(pageDelta(400, 400), 0);
  assert.equal(pageDelta(800, 400), 1);
  assert.equal(pageDelta(100, 0), 0);
});

test('the shoots table groups rows by month in API order', async () => {
  const { groupByMonth } = await load('ui/shoots-view.js');
  const groups = groupByMonth([
    { id: 1, shoot_date: '2026-05-02' },
    { id: 2, shoot_date: '2026-04-30' },
    { id: 3, shoot_date: '2026-05-20' },
    { id: 4, shoot_date: null }
  ]);
  assert.deepEqual([...groups.keys()], ['2026-05', '2026-04', 'undated']);
  assert.equal(groups.get('2026-05').length, 2);
});

test('the shoots table highlights entries occurring on today including multi-day spans', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const { ShootsView, isShootOnDate } = await load('ui/shoots-view.js');

  assert.equal(isShootOnDate({ shoot_date: '2026-12-19' }, '2026-12-19'), true);
  assert.equal(isShootOnDate({ shoot_date: '2026-12-19T00:00:00.000Z' }, '2026-12-19'), true);
  assert.equal(isShootOnDate({ shoot_date: '2026-12-18', end_date: '2026-12-20' }, '2026-12-19'), true);
  assert.equal(isShootOnDate({ shoot_date: '2026-12-18', end_date: '2026-12-18' }, '2026-12-19'), false);
  assert.equal(isShootOnDate({ shoot_date: '2026-12-20' }, '2026-12-19'), false);
  assert.equal(isShootOnDate({ shoot_date: null }, '2026-12-19'), false);

  const count = { textContent: '' };
  const reset = { hidden: true };
  const table = { innerHTML: '' };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector(selector) {
        if (selector === '#shoots-count') return count;
        if (selector === '#btn-shoots-reset') return reset;
        if (selector === '#shoots-table') return table;
        return null;
      },
      querySelectorAll() {
        return [];
      }
    }
  });

  try {
    const view = new ShootsView({
      api: {},
      actions: { openShoot() {} },
      today: () => new Date(2026, 11, 19, 12, 0, 0)
    });
    view.rows = [
      { id: 1, title: 'Yesterday', shoot_date: '2026-12-18', fee: 1000, payment_status: 'paid', status: 'completed' },
      { id: 2, title: 'Today', shoot_date: '2026-12-19', fee: 2000, payment_status: 'unpaid', status: 'planned' },
      { id: 3, title: 'Spanning', shoot_date: '2026-12-18', end_date: '2026-12-20', fee: 3000, payment_status: 'unpaid', status: 'planned' }
    ];
    view.render();

    assert.doesNotMatch(table.innerHTML, /<tr[^>]*class="is-today"[^>]*data-id="1"/);
    assert.match(table.innerHTML, /<tr class="is-today" aria-current="date" data-id="2"/);
    assert.match(table.innerHTML, /<tr class="is-today" aria-current="date" data-id="3"/);
    assert.match(table.innerHTML, /<span class="d-full">19\/12 \(Sat\)<\/span><span class="d-short">19\/12 \(Sat\)<\/span>/);
    assert.match(table.innerHTML, /<span class="cell-range"> → 20\/12 \(Sun\)<\/span>/);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('open popups lock background scrolling until the last stacked popup closes', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  class ClassList {
    values = new Set();
    add(value) { this.values.add(value); }
    remove(value) { this.values.delete(value); }
    contains(value) { return this.values.has(value); }
    toggle(value, force) {
      const enabled = force === undefined ? !this.contains(value) : force;
      if (enabled) this.add(value);
      else this.remove(value);
      return enabled;
    }
  }
  const root = { classList: new ClassList() };
  const body = { classList: new ClassList() };
  globalThis.document = { documentElement: root, body };
  globalThis.window = { matchMedia: () => ({ matches: true }) };

  try {
    const { openOverlay, closeOverlay } = await load('core/motion.js');
    const overlay = () => ({
      classList: new ClassList(),
      firstElementChild: null
    });
    const drawer = overlay();
    const confirm = overlay();

    openOverlay(drawer);
    openOverlay(confirm);
    assert.equal(root.classList.contains('overlay-open'), true);
    assert.equal(body.classList.contains('overlay-open'), true);

    closeOverlay(confirm);
    assert.equal(root.classList.contains('overlay-open'), true, 'the underlying drawer remains locked');
    closeOverlay(drawer);
    assert.equal(root.classList.contains('overlay-open'), false);
    assert.equal(body.classList.contains('overlay-open'), false);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('a shoot can be wrapped up from the dashboard after 7 pm on its own date', async () => {
  const { isWrapUpTime, zonedNow, outstandingAmount, WRAP_UP_HOUR, userTimeZone } = await load('domain/wrap-up.js');
  const timeZone = 'Asia/Kolkata';

  // 13:35 UTC is 19:05 in Kolkata (+5:30)
  const evening = new Date('2026-04-02T13:35:00Z');
  const lateAfternoon = new Date('2026-04-02T13:25:00Z'); // 18:55 IST

  assert.equal(WRAP_UP_HOUR, 19);
  assert.ok(userTimeZone(), 'the user timezone is available from the device');
  assert.deepEqual(zonedNow(evening, timeZone), { date: '2026-04-02', hour: 19 });
  assert.equal(isWrapUpTime('2026-04-02', evening, timeZone), true, 'past 7 pm on the shoot’s date');
  assert.equal(isWrapUpTime('2026-04-02', lateAfternoon, timeZone), false, 'not before 7 pm on that date');
  assert.equal(isWrapUpTime('2026-04-03', evening, timeZone), false, 'the shoot’s 7 pm has not come yet');
  assert.equal(isWrapUpTime('2026-04-01', evening, timeZone), true, 'a past shoot’s 7 pm has already passed');
  assert.equal(isWrapUpTime('', evening, timeZone), false);

  // 19:00 UTC is already past midnight in Kolkata, so it is the next day at 00:30
  const pastMidnightIst = new Date('2026-04-02T19:00:00Z');
  assert.deepEqual(zonedNow(pastMidnightIst, timeZone), { date: '2026-04-03', hour: 0 });
  assert.equal(isWrapUpTime('2026-04-03', pastMidnightIst, timeZone), false, '00:30 on the shoot’s day is before its 7 pm');

  assert.equal(outstandingAmount({ fee: '45000.00', paid_amount: '20000.00' }), 25000);
  assert.equal(outstandingAmount({ fee: 1000, paid_amount: 1000 }), 0);
  assert.equal(outstandingAmount({ fee: 1000, paid_amount: 1500 }), 0, 'never negative');
});

test('the store notifies subscribers on every update', async () => {
  const { Store } = await load('core/store.js');
  const store = new Store({ view: 'dashboard' });
  const seen = [];
  const unsubscribe = store.subscribe((state) => seen.push(state.view));

  store.update({ view: 'shoots' });
  store.update({ user: { email: 'a@example.com' } });
  unsubscribe();
  store.update({ view: 'calendar' });

  assert.deepEqual(seen, ['shoots', 'shoots']);
  assert.equal(store.get().view, 'calendar');
  assert.deepEqual(store.get().user, { email: 'a@example.com' });
});

test('the profile avatar falls back through name, email and a placeholder', async () => {
  const { ProfileView } = await load('ui/profile-view.js');
  assert.equal(ProfileView.initial({ name: 'Sumit Nandi', email: 'a@b.c' }), 'S');
  assert.equal(ProfileView.initial({ email: 'zoe@example.com' }), 'Z');
  assert.equal(ProfileView.initial({ name: '  ' }), '?');
  assert.equal(ProfileView.initial(null), '?');
  assert.deepEqual(ProfileView.feedUrls('/api/calendar/abc123.ics', 'https://tracker.example.com/'), {
    httpsUrl: 'https://tracker.example.com/api/calendar/abc123.ics',
    webcalUrl: 'webcal://tracker.example.com/api/calendar/abc123.ics'
  });
  assert.deepEqual(ProfileView.feedUrls(null, 'https://tracker.example.com'), {
    httpsUrl: '',
    webcalUrl: ''
  });
  const nowMs = Date.parse('2026-12-19T18:00:00Z');
  assert.equal(ProfileView.formatSyncSummary({ lastPolledAt: null }, nowMs).state, 'waiting');
  const appleOk = ProfileView.formatSyncSummary(
    { lastPolledAt: '2026-12-19T17:52:00Z', lastPolledAgent: 'Apple Calendar', pollCount: 3 },
    nowMs
  );
  assert.equal(appleOk.state, 'ok');
  assert.equal(appleOk.text, 'Last synced: 8 min ago · Apple Calendar');
  assert.equal(appleOk.detail, '3 checks recorded');
  const appleStale = ProfileView.formatSyncSummary(
    { lastPolledAt: '2026-12-19T12:00:00Z', lastPolledAgent: 'Apple Calendar', pollCount: 1 },
    nowMs
  );
  assert.equal(appleStale.state, 'stale');
  const googleOk = ProfileView.formatSyncSummary(
    { lastPolledAt: '2026-12-18T22:00:00Z', lastPolledAgent: 'Google Calendar', pollCount: 5 },
    nowMs
  );
  assert.equal(googleOk.state, 'ok');
  assert.equal(googleOk.text, 'Last synced: 20 hr ago · Google Calendar');
});

test('the API facade maps calendar subscription feed calls with viewing scope', async () => {
  const calls = [];
  const client = {
    get: (path, query) => calls.push(['GET', path, query]),
    post: (path, body, query) => calls.push(['POST', path, body, query]),
    put: (path, body, query) => calls.push(['PUT', path, body, query]),
    patch: (path, body, query) => calls.push(['PATCH', path, body, query]),
    delete: (path, query) => calls.push(['DELETE', path, query])
  };
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const api = new ShootingTrackerApi({ client });
  api.setViewingAs('Member@Example.com');
  api.getCalendarFeed();
  api.enableOrResetCalendarFeed({ includePrivate: false });
  api.updateCalendarFeed({ includePrivate: true });
  api.revokeCalendarFeed();
  api.getCalendarImport();
  api.saveCalendarImport('webcal://p123-caldav.icloud.com/published/2/abc');
  api.previewCalendarImport({ fromDate: '2026-12-01' });
  api.applyCalendarImport({ selectedUids: ['u1'], fromDate: '2026-12-01' });
  api.deleteCalendarImport();
  assert.deepEqual(calls, [
    ['GET', '/api/calendar-feed', 'viewingAs=member%40example.com'],
    ['POST', '/api/calendar-feed', { includePrivate: false }, 'viewingAs=member%40example.com'],
    ['PATCH', '/api/calendar-feed', { includePrivate: true }, 'viewingAs=member%40example.com'],
    ['DELETE', '/api/calendar-feed', 'viewingAs=member%40example.com'],
    ['GET', '/api/calendar-import', 'viewingAs=member%40example.com'],
    ['PUT', '/api/calendar-import', { sourceUrl: 'webcal://p123-caldav.icloud.com/published/2/abc' }, 'viewingAs=member%40example.com'],
    ['POST', '/api/calendar-import/preview', { fromDate: '2026-12-01' }, 'viewingAs=member%40example.com'],
    ['POST', '/api/calendar-import/apply', { selectedUids: ['u1'], fromDate: '2026-12-01' }, 'viewingAs=member%40example.com'],
    ['DELETE', '/api/calendar-import', 'viewingAs=member%40example.com']
  ]);
});

test('CalendarImportCard formats date ranges and event schedules cleanly', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const now = new Date('2026-12-19T12:00:00Z');
  assert.equal(CalendarImportCard.fromDateForRange('all', now), null);
  assert.equal(CalendarImportCard.fromDateForRange('upcoming', now), '2026-12-19');
  assert.equal(CalendarImportCard.fromDateForRange('recent30', now), '2026-11-19');
  assert.equal(
    CalendarImportCard.formatEventWhen({ shoot_date: '2026-12-24', end_date: '2026-12-25' }),
    '24-12-26 → 25-12-26 · All day'
  );
  assert.equal(
    CalendarImportCard.formatEventWhen({ shoot_date: '2026-12-25', start_time: '09:00', end_time: '12:30' }),
    '25-12-26 · 09:00–12:30'
  );
  assert.equal(CalendarImportCard.todayYmd(new Date(2026, 11, 19, 23, 30)), '2026-12-19');
  assert.equal(CalendarImportCard.isPastEvent({ shoot_date: '2026-12-18' }, '2026-12-19'), true);
  assert.equal(CalendarImportCard.isPastEvent({ shoot_date: '2026-12-19' }, '2026-12-19'), false);
  assert.equal(CalendarImportCard.isPastEvent({ shoot_date: '2026-12-18', end_date: '2026-12-20' }, '2026-12-19'), false);
  assert.deepEqual(CalendarImportCard.parseOverrideFee(''), { ok: true, value: undefined });
  assert.deepEqual(CalendarImportCard.parseOverrideFee('₹5,500.50'), { ok: true, value: 5500.5 });
  assert.equal(CalendarImportCard.parseOverrideFee('-50').ok, false);
  assert.equal(CalendarImportCard.parseOverrideFee('abc').ok, false);
  assert.equal(CalendarImportCard.formatSameDateNote([]), '');
  assert.equal(CalendarImportCard.renderSameDateNote([]), '');
  assert.equal(
    CalendarImportCard.formatSameDateNote([
      { title: 'Wedding Shoot', start_time: '11:00', end_time: '14:00', venue: 'Salt Lake', fee: 12000 }
    ]),
    'Also on this date in app:\nWedding Shoot (11:00–14:00 · Salt Lake · ₹12,000)'
  );
  assert.equal(
    CalendarImportCard.formatSameDateNote([
      { title: 'Morning Event', start_time: '09:00', venue: 'Studio A', fee: 0 },
      { title: 'Festival', start_time: null, venue: 'Park Street', fee: 0 }
    ]),
    'Also on this date in app (2):\nMorning Event (09:00 · Studio A)\nFestival (All day · Park Street)'
  );
  assert.equal(
    CalendarImportCard.renderSameDateNote([
      { title: 'Kheyali Dastidar Theatre', start_time: null, venue: null, fee: 2000 },
      { title: 'Riju Da <Workshop> Ad', start_time: null, venue: null, fee: 2000 }
    ]),
    '<div class="cal-import-samedate-note" data-samedate-line>' +
      '<span class="cal-import-samedate-head">Also on this date in app (2):</span>' +
      '<ul class="cal-import-samedate-list">' +
      '<li class="cal-import-samedate-item"><b class="cal-import-samedate-title">Kheyali Dastidar Theatre</b> <span class="cal-import-samedate-meta">(All day · ₹2,000)</span></li>' +
      '<li class="cal-import-samedate-item"><b class="cal-import-samedate-title">Riju Da &lt;Workshop&gt; Ad</b> <span class="cal-import-samedate-meta">(All day · ₹2,000)</span></li>' +
      '</ul></div>'
  );
});

test('a preview enables the Import Selected button immediately when rows are checked', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-text': { value: '29 Dec 2027 — Sonarpur — Show', disabled: false },
    '#cal-import-range': { value: 'recent30' },
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-text': { disabled: false },
    '#btn-cal-import-apply': { disabled: true, textContent: 'Import Selected' },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-import-check:checked') return [];
        const matches = [...this.innerHTML.matchAll(/class="cal-import-check" data-uid="([^"]+)" checked/g)];
        return matches.map((m) => ({ dataset: { uid: m[1] } }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              { uid: 'ev-1', status: 'new', title: 'Show (Sonarpur)', shoot_date: '2027-12-29', possibleDuplicate: false, sameDateEntries: [] }
            ]
          };
        }
      },
      actions: { notify() {}, notifyError() {} }
    });
    await card.previewRawText('29 Dec 2027 — Sonarpur — Show');
    assert.equal(card.busy, false);
    assert.equal(els['#btn-cal-import-apply'].textContent, 'Import Selected (1)');
    assert.equal(els['#btn-cal-import-apply'].disabled, false, 'Import Selected must be enabled right after preview loads');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the event bus supports unsubscription', async () => {
  const { EventBus } = await load('core/events.js');
  const bus = new EventBus();
  let count = 0;
  const off = bus.on('ping', () => count++);
  bus.emit('ping');
  off();
  bus.emit('ping');
  assert.equal(count, 1);
});

test('overlays wait for their exit animation before hiding', async () => {
  const { openOverlay, closeOverlay, prefersReducedMotion } = await load('core/motion.js');
  const overlay = () => {
    const classes = new Set(['hidden']);
    return {
      classes,
      firstElementChild: null,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) }
    };
  };

  global.window = { matchMedia: () => ({ matches: false }) };
  assert.equal(prefersReducedMotion(), false);

  const animated = overlay();
  openOverlay(animated);
  assert.equal(animated.classes.has('hidden'), false);

  closeOverlay(animated);
  assert.equal(animated.classes.has('closing'), true, 'it plays the exit animation first');
  assert.equal(animated.classes.has('hidden'), false);
  await new Promise((resolve) => setTimeout(resolve, 420));
  assert.deepEqual([...animated.classes], ['hidden'], 'and only then leaves the screen');

  // someone who asked for less motion gets the same result, immediately
  global.window = { matchMedia: () => ({ matches: true }) };
  assert.equal(prefersReducedMotion(), true);
  const instant = overlay();
  openOverlay(instant);
  closeOverlay(instant);
  assert.equal(instant.classes.has('hidden'), true);
  assert.equal(instant.classes.has('closing'), false);
  delete global.window;
});

test('a disclosure without the animation API keeps working natively', async () => {
  const { animateDisclosure } = await load('core/motion.js');
  const details = { dataset: {}, querySelector: () => null, children: [] };
  assert.doesNotThrow(() => animateDisclosure(details));
  assert.equal(details.dataset.motion, undefined, 'no listener is attached when it cannot animate');
});

test('the theme follows storage first and the OS second', async () => {
  const { ThemeController } = await load('core/theme.js');
  const attributes = {};
  const store = new Map();
  const controller = new ThemeController({
    root: { setAttribute: (name, value) => (attributes[name] = value) },
    storage: { get: (key) => store.get(key) ?? null, set: (key, value) => store.set(key, value) },
    media: { matches: true, addEventListener() {} }
  });

  assert.equal(controller.current, 'dark', 'no stored choice → follow the OS');
  controller.toggle();
  assert.equal(attributes['data-theme'], 'light');
  assert.equal(controller.current, 'light', 'the stored choice now wins over the OS');
});

test('the shoot form blocks double-submits and keeps the same request key across retries', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  class ClassList {
    values = new Set(['hidden']);
    add(value) { this.values.add(value); }
    remove(value) { this.values.delete(value); }
    contains(value) { return this.values.has(value); }
    toggle(value, force) {
      const enabled = force === undefined ? !this.contains(value) : force;
      if (enabled) this.add(value);
      else this.remove(value);
      return enabled;
    }
  }
  const makeEl = () => ({
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    open: false,
    scrollTop: 0,
    attrs: {},
    classList: new ClassList(),
    firstElementChild: null,
    reset() {},
    focus() {},
    closest() { return null; },
    setAttribute(name, val) { this.attrs[name] = val; },
    removeAttribute(name) { delete this.attrs[name]; }
  });

  const fields = {
    id: makeEl(),
    title: makeEl(),
    client_name: makeEl(),
    shoot_type: makeEl(),
    shoot_date: makeEl(),
    end_date: makeEl(),
    start_time: makeEl(),
    end_time: makeEl(),
    venue: makeEl(),
    location: makeEl(),
    fee: makeEl(),
    status: makeEl(),
    contact_name: makeEl(),
    contact_phone: makeEl(),
    notes: makeEl()
  };
  const elements = {
    '#shoot-modal': makeEl(),
    '#shoot-form': { elements: { namedItem: (name) => fields[name] }, reset() {} },
    '#shoot-modal-title': makeEl(),
    '#btn-save-shoot': makeEl(),
    '#sel-coordinator': makeEl(),
    '#coord-new-input': makeEl(),
    '#sel-status': makeEl(),
    '.more-details': makeEl()
  };
  elements['.field'] = makeEl();
  const saveButton = elements['#btn-save-shoot'];
  const root = { classList: new ClassList() };
  const body = { classList: new ClassList() };
  globalThis.document = {
    documentElement: root,
    body,
    querySelector: (selector) => elements[selector] || null
  };
  globalThis.window = { matchMedia: () => ({ matches: true }) };

  try {
    const { ShootForm } = await load('ui/shoot-form.js');
    const created = [];
    const notices = [];
    let resolveCreate;
    let rejectCreate;
    let keys = 0;
    const api = {
      createShoot: (payload) => {
        created.push(payload);
        return new Promise((resolve, reject) => {
          resolveCreate = resolve;
          rejectCreate = reject;
        });
      }
    };
    const actions = {
      notify: (message) => notices.push(['ok', message]),
      notifyError: (message) => notices.push(['err', message]),
      dataChanged: () => {}
    };
    const form = new ShootForm({
      api,
      actions,
      newRequestKey: () => `req-key-000${++keys}`
    });
    form.titleSuggest = makeEl();

    form.open(null);
    assert.equal(saveButton.disabled, false);
    assert.equal(saveButton.textContent, 'Save Entry');

    // validation failure leaves Save enabled
    await form.save();
    assert.equal(saveButton.disabled, false);
    assert.equal(created.length, 0);
    assert.deepEqual(notices[0], ['err', 'Title and date are required']);

    fields.title.value = 'Show academy';
    fields.shoot_date.value = '2027-01-01';
    fields.fee.value = '2000';

    // double-tap while the first request is in flight sends only one POST
    const firstSave = form.save();
    await form.save();
    assert.equal(created.length, 1);
    assert.equal(created[0].client_request_id, 'req-key-0001');
    assert.equal(saveButton.disabled, true);
    assert.equal(saveButton.textContent, 'Saving…');
    assert.equal(saveButton.attrs['aria-busy'], 'true');

    // transient failure unlocks the button and preserves the request key for retry
    rejectCreate(new Error('network blip'));
    await firstSave;
    assert.equal(saveButton.disabled, false);
    assert.equal(saveButton.textContent, 'Save Entry');
    assert.equal(saveButton.attrs['aria-busy'], undefined);

    const retrySave = form.save();
    assert.equal(created.length, 2);
    assert.equal(created[1].client_request_id, 'req-key-0001', 'retry reuses the exact same key');
    resolveCreate({ id: 269 });
    await retrySave;
    assert.equal(saveButton.disabled, true, 'stays locked during the close transition');
    assert.equal(elements['#shoot-modal'].classList.contains('hidden'), true);

    // opening the form again gets a fresh key and re-enables the button
    form.open(null);
    assert.equal(saveButton.disabled, false);
    assert.equal(saveButton.textContent, 'Save Entry');
    assert.equal(form.createRequestKey, 'req-key-0002');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('pull-to-refresh damps drag distance and enforces the threshold', async () => {
  const { pullDistance, shouldTriggerRefresh, PULL_THRESHOLD, PULL_MAX } = await load('ui/pull-to-refresh.js');

  assert.equal(pullDistance(0), 0);
  assert.equal(pullDistance(-40), 0);
  assert.equal(pullDistance(Number.NaN), 0);
  assert.equal(pullDistance(100), 55);
  assert.equal(pullDistance(500), PULL_MAX, 'clamped to maximum travel');
  assert.equal(shouldTriggerRefresh(80), false);
  assert.equal(shouldTriggerRefresh(Math.ceil(PULL_THRESHOLD / 0.55)), true);
});

test('pull-to-refresh handles valid pulls, cancels swipes and guards concurrent refreshes', async () => {
  const { PullToRefresh } = await load('ui/pull-to-refresh.js');

  class FakeTarget {
    listeners = new Map();
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    removeEventListener(type) { this.listeners.delete(type); }
    emit(type, event = {}) { this.listeners.get(type)?.(event); }
  }
  class ClassList {
    values = new Set();
    add(...cs) { cs.forEach((c) => this.values.add(c)); }
    remove(...cs) { cs.forEach((c) => this.values.delete(c)); }
    contains(c) { return this.values.has(c); }
    toggle(c, force) {
      const on = force === undefined ? !this.contains(c) : force;
      if (on) this.add(c);
      else this.remove(c);
      return on;
    }
  }
  const makeIndicator = () => {
    const icon = { style: {} };
    return {
      style: {},
      attrs: {},
      classList: new ClassList(),
      querySelector: () => icon,
      setAttribute(name, val) { this.attrs[name] = val; }
    };
  };

  let scrollTop = 0;
  let blocked = false;
  let refreshes = 0;
  let resolveRefresh;
  let shouldFail = false;

  const target = new FakeTarget();
  const indicator = makeIndicator();
  const ptr = new PullToRefresh({
    target,
    element: indicator,
    getScrollTop: () => scrollTop,
    isBlocked: () => blocked,
    minSpinMs: 0,
    onRefresh: () => {
      refreshes++;
      return new Promise((resolve, reject) => {
        resolveRefresh = () => (shouldFail ? reject(new Error('offline')) : resolve());
      });
    }
  });
  ptr.mount();

  const touch = (x, y) => ({ touches: [{ clientX: x, clientY: y }], cancelable: true, prevented: false, preventDefault() { this.prevented = true; } });

  // Horizontal swipe (e.g. calendar month change) must not trigger refresh
  target.emit('touchstart', touch(100, 100));
  const swipe = touch(180, 120);
  target.emit('touchmove', swipe);
  target.emit('touchend');
  assert.equal(swipe.prevented, false);
  assert.equal(refreshes, 0);

  // Scrolled away from the top must not trigger refresh
  scrollTop = 120;
  target.emit('touchstart', touch(100, 100));
  target.emit('touchmove', touch(100, 260));
  target.emit('touchend');
  assert.equal(refreshes, 0);
  scrollTop = 0;

  // Open overlay must block refresh
  blocked = true;
  target.emit('touchstart', touch(100, 100));
  target.emit('touchmove', touch(100, 260));
  target.emit('touchend');
  assert.equal(refreshes, 0);
  blocked = false;

  // Short downward pull cancels without refreshing
  target.emit('touchstart', touch(100, 100));
  target.emit('touchmove', touch(100, 160));
  target.emit('touchend');
  assert.equal(refreshes, 0);
  assert.equal(indicator.classList.contains('is-refreshing'), false);

  // Full downward pull triggers refresh and ignores concurrent gestures
  target.emit('touchstart', touch(100, 100));
  const move = touch(104, 240);
  target.emit('touchmove', move);
  assert.equal(move.prevented, true);
  assert.equal(indicator.classList.contains('is-ready'), true);
  target.emit('touchend');
  assert.equal(refreshes, 1);
  assert.equal(indicator.classList.contains('is-refreshing'), true);

  // Second pull while refreshing is ignored
  target.emit('touchstart', touch(100, 100));
  target.emit('touchmove', touch(100, 260));
  target.emit('touchend');
  assert.equal(refreshes, 1);

  resolveRefresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ptr.refreshing, false);
  assert.equal(indicator.classList.contains('is-refreshing'), false);
  assert.equal(indicator.style.transform, '');

  // Failed refresh still clears state cleanly
  shouldFail = true;
  target.emit('touchstart', touch(100, 100));
  target.emit('touchmove', touch(100, 250));
  target.emit('touchend');
  assert.equal(refreshes, 2);
  resolveRefresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ptr.refreshing, false);
  assert.equal(indicator.classList.contains('is-refreshing'), false);

  ptr.unmount();
  assert.equal(target.listeners.size, 0);
});

test('calendar list view chooses today or the next upcoming date to scroll to', async () => {
  const { findListScrollDate } = await load('ui/calendar-view.js');

  assert.equal(findListScrollDate(['2026-12-02', '2026-12-19', '2026-12-25'], '2026-12-19'), '2026-12-19');
  assert.equal(findListScrollDate(['2026-12-02', '2026-12-21', '2026-12-25'], '2026-12-19'), '2026-12-21');
  assert.equal(findListScrollDate(['2026-12-02', '2026-12-10'], '2026-12-19'), null);
  assert.equal(findListScrollDate([], '2026-12-19'), null);
});

test('switching calendar to list view highlights and scrolls to today only in the current month', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');

  class ClassList {
    values = new Set();
    add(...cs) { cs.forEach((c) => this.values.add(c)); }
    remove(...cs) { cs.forEach((c) => this.values.delete(c)); }
    contains(c) { return this.values.has(c); }
    toggle(c, force) {
      const on = force === undefined ? !this.contains(c) : force;
      if (on) this.add(c);
      else this.remove(c);
      return on;
    }
  }
  const makeEl = () => ({
    innerHTML: '',
    classList: new ClassList(),
    setAttribute() {},
    addEventListener() {}
  });
  const listWrap = makeEl();
  const scrolled = [];
  const elements = {
    '#view-calendar': makeEl(),
    '#cal-list': listWrap,
    '#cal-view-grid': makeEl(),
    '#cal-view-list': makeEl()
  };

  globalThis.document = {
    querySelector: (selector) => {
      if (elements[selector]) return elements[selector];
      const match = selector.match(/^#cal-list \.cal-list-row\[data-date="([^"]+)"\]$/);
      if (match) {
        return {
          scrollIntoView: (opts) => scrolled.push({ date: match[1], opts })
        };
      }
      return null;
    },
    querySelectorAll: () => []
  };
  globalThis.window = { matchMedia: () => ({ matches: false }) };
  globalThis.requestAnimationFrame = (fn) => fn();

  try {
    const { CalendarView } = await load('ui/calendar-view.js');
    const calendar = new CalendarView({
      api: {},
      actions: {},
      today: () => new Date(2026, 11, 19)
    });
    calendar.byDate = {
      '2026-12-05': [{ id: 1, title: 'Earlier', fee: 1000, status: 'completed' }],
      '2026-12-19': [{ id: 2, title: 'Today Shoot', fee: 2000, status: 'planned' }],
      '2026-12-25': [{ id: 3, title: 'Later', fee: 3000, status: 'planned' }]
    };

    calendar.setMode('list');
    assert.match(listWrap.innerHTML, /class="cal-list-row is-today" data-date="2026-12-19" aria-current="date"/);
    assert.deepEqual(scrolled, [{ date: '2026-12-19', opts: { block: 'start', behavior: 'smooth' } }]);

    // Another month does not scroll even when switching to list mode
    scrolled.length = 0;
    calendar.year = 2026;
    calendar.month = 10; // November
    calendar.byDate = { '2026-11-10': [{ id: 4, title: 'Nov', fee: 1000, status: 'completed' }] };
    calendar.setMode('list');
    assert.doesNotMatch(listWrap.innerHTML, /is-today/);
    assert.deepEqual(scrolled, []);

    // Reduced motion scrolls immediately without smooth animation
    globalThis.window = { matchMedia: () => ({ matches: true }) };
    calendar.year = 2026;
    calendar.month = 11;
    calendar.byDate = { '2026-12-22': [{ id: 5, title: 'Upcoming', fee: 1500, status: 'planned' }] };
    calendar.setMode('list');
    assert.deepEqual(scrolled, [{ date: '2026-12-22', opts: { block: 'start', behavior: 'auto' } }]);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
    if (originalRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', originalRaf);
    else delete globalThis.requestAnimationFrame;
  }
});

test('toaster replaces the previous popup instead of stacking multiple toasts', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;

  const makeEl = () => {
    const classes = new Set();
    return {
      className: '',
      textContent: '',
      parent: null,
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        contains: (name) => classes.has(name)
      },
      remove() {
        if (!this.parent) return;
        const idx = this.parent.children.indexOf(this);
        if (idx >= 0) this.parent.children.splice(idx, 1);
        this.parent = null;
      }
    };
  };

  const container = {
    children: [],
    appendChild(child) {
      child.parent = this;
      this.children.push(child);
    },
    replaceChildren() {
      for (const child of this.children) child.parent = null;
      this.children = [];
    }
  };

  let nextId = 1;
  const timers = new Map();
  globalThis.setTimeout = (fn, ms) => {
    const id = nextId++;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector: () => container,
      createElement: () => makeEl()
    }
  });

  try {
    const { Toaster } = await load('ui/toaster.js');
    const toaster = new Toaster({ container, timeoutMs: 100 });

    toaster.success('Sep 26: ₹38,000');
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].textContent, 'Sep 26: ₹38,000');
    assert.equal(timers.size, 1);

    // Rapid second click replaces the first toast and cancels its timer
    toaster.success('Oct 26: ₹41,000');
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].textContent, 'Oct 26: ₹41,000');
    assert.equal(timers.size, 1);

    // Trigger expiry -> marks leaving, then click again mid-exit
    const [hideId, hideTimer] = [...timers.entries()][0];
    timers.delete(hideId);
    hideTimer.fn();
    assert.equal(container.children[0].classList.contains('leaving'), true);

    toaster.error('Nov 26: ₹44,000');
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].textContent, 'Nov 26: ₹44,000');
    assert.equal(container.children[0].className, 'toast err');
    assert.equal(timers.size, 1);

    // Full exit removes the active toast cleanly
    const [id2, t2] = [...timers.entries()][0];
    timers.delete(id2);
    t2.fn();
    const [id3, t3] = [...timers.entries()][0];
    timers.delete(id3);
    t3.fn();
    assert.equal(container.children.length, 0);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('shoots table swipe helpers clamp left drag and decide snap state', async () => {
  const { clampSwipeOffset, shouldOpenSwipe, SWIPE_ACTION_WIDTH } = await load('ui/shoots-view.js');
  assert.equal(clampSwipeOffset(-30), -30);
  assert.equal(clampSwipeOffset(-200), -SWIPE_ACTION_WIDTH);
  assert.equal(clampSwipeOffset(40), 0);
  assert.equal(clampSwipeOffset(30, -SWIPE_ACTION_WIDTH), -SWIPE_ACTION_WIDTH + 30);
  assert.equal(shouldOpenSwipe(-41), false);
  assert.equal(shouldOpenSwipe(-42), true);
  assert.equal(shouldOpenSwipe(-84), true);
});

test('swiping an entry left reveals Delete and deletes only after confirmation', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalSetTimeout = globalThis.setTimeout;

  const makeStyle = () => {
    const props = new Map();
    return {
      setProperty: (k, v) => props.set(k, v),
      getPropertyValue: (k) => props.get(k) || '',
      removeProperty: (k) => props.delete(k)
    };
  };

  const makeEl = (tag) => {
    const classes = new Set();
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      type: '',
      className: '',
      innerHTML: '',
      disabled: false,
      style: makeStyle(),
      dataset: {},
      parent: null,
      children: [],
      classList: {
        add: (...names) => names.forEach((n) => classes.add(n)),
        remove: (...names) => names.forEach((n) => classes.delete(n)),
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => attrs.set(k, v),
      getAttribute: (k) => attrs.get(k),
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) || []) fn(event);
      },
      getBoundingClientRect: () => ({ top: 40, height: 48 }),
      appendChild(child) {
        child.parent = this;
        this.children.push(child);
      },
      remove() {
        if (!this.parent) return;
        const idx = this.parent.children.indexOf(this);
        if (idx >= 0) this.parent.children.splice(idx, 1);
        this.parent = null;
      }
    };
    return el;
  };

  const count = { textContent: '' };
  const reset = { hidden: true };
  const table = { innerHTML: '' };
  const body = makeEl('div');
  body.getBoundingClientRect = () => ({ top: 0, height: 120 });
  const row = makeEl('tr');
  row.dataset.id = '7';
  row.closest = (selector) => (selector === '.shoot-month-body' ? body : null);

  globalThis.setTimeout = (fn) => { fn(); return 0; };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: (tag) => makeEl(tag),
      querySelector(selector) {
        if (selector === '#shoots-count') return count;
        if (selector === '#btn-shoots-reset') return reset;
        if (selector === '#shoots-table') return table;
        return null;
      },
      querySelectorAll(selector) {
        if (selector === '#shoots-table tbody tr') return [row];
        return [];
      }
    }
  });

  try {
    const deleted = [];
    const opened = [];
    const notices = [];
    let refreshed = 0;
    let confirmAnswer = false;
    const { ShootsView } = await load('ui/shoots-view.js');
    const view = new ShootsView({
      api: { deleteShoot: async (id) => deleted.push(id) },
      actions: {
        openShoot: (id) => opened.push(id),
        notify: (msg) => notices.push(msg),
        notifyError: (msg) => notices.push(msg),
        dataChanged: () => { refreshed += 1; }
      },
      confirm: async () => confirmAnswer,
      today: () => new Date(2026, 11, 19, 12, 0, 0)
    });
    view.rows = [{ id: 7, title: 'Brand Film', shoot_date: '2026-12-19', fee: 5000, payment_status: 'unpaid', status: 'planned' }];
    view.render();

    // Swipe left past the threshold -> reveals Delete button aligned to the row
    let prevented = false;
    row.dispatch('touchstart', { touches: [{ clientX: 250, clientY: 50 }] });
    row.dispatch('touchmove', {
      touches: [{ clientX: 180, clientY: 52 }],
      cancelable: true,
      preventDefault() { prevented = true; }
    });
    row.dispatch('touchend');
    assert.equal(prevented, true);
    assert.equal(row.style.getPropertyValue('--swipe-x'), '-84px');
    assert.equal(row.style.getPropertyValue('--swipe-fade'), '1');
    assert.equal(body.children.length, 1);
    const deleteBtn = body.children[0];
    assert.equal(deleteBtn.style.top, '40px');
    assert.equal(deleteBtn.style.height, '48px');
    assert.equal(deleteBtn.style.width, '84px');

    // Trailing click from swipe does not open the drawer
    row.dispatch('click');
    assert.deepEqual(opened, []);

    // Cancel confirmation -> keeps entry and closes swipe
    confirmAnswer = false;
    deleteBtn.dispatch('click', { stopPropagation() {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(deleted, []);
    assert.equal(body.children.length, 0);
    assert.equal(row.style.getPropertyValue('--swipe-x'), '');
    assert.equal(row.style.getPropertyValue('--swipe-fade'), '');

    // Swipe again and confirm -> deletes entry and refreshes data
    row.dispatch('touchstart', { touches: [{ clientX: 250, clientY: 50 }] });
    row.dispatch('touchmove', { touches: [{ clientX: 150, clientY: 50 }], cancelable: true, preventDefault() {} });
    row.dispatch('touchend');
    confirmAnswer = true;
    body.children[0].dispatch('click', { stopPropagation() {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(deleted, [7]);
    assert.equal(refreshed, 1);
    assert.deepEqual(notices, ['Entry deleted']);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('schedule PDF presets resolve exact date ranges and filenames', async () => {
  const { resolveScheduleRange, sanitizePdfText } = await load('domain/schedule-pdf.js');
  // 2026-12-19 is a Saturday -> week runs Mon 2026-12-14 .. Sun 2026-12-20
  const week = resolveScheduleRange('week', { today: '2026-12-19' });
  assert.equal(week.from, '2026-12-14');
  assert.equal(week.to, '2026-12-20');
  assert.equal(week.filename, 'Income-Tracker-Weekly-2026-12-14.pdf');

  // Specific chosen week date resolves that week's Mon-Sun
  const pickedWeek = resolveScheduleRange('week', { today: '2026-12-19', weekDate: '2026-11-04' });
  assert.equal(pickedWeek.from, '2026-11-02');
  assert.equal(pickedWeek.to, '2026-11-08');

  const nextWeek = resolveScheduleRange('next-week', { today: '2026-12-19' });
  assert.equal(nextWeek.from, '2026-12-21');
  assert.equal(nextWeek.to, '2026-12-27');

  const month = resolveScheduleRange('month', { today: '2026-12-19' });
  assert.equal(month.from, '2026-12-01');
  assert.equal(month.to, '2026-12-31');

  const selectedMonth = resolveScheduleRange('month', { today: '2026-12-19', selectedMonth: '2026-02', excludePrivate: true });
  assert.equal(selectedMonth.from, '2026-02-01');
  assert.equal(selectedMonth.to, '2026-02-28');
  assert.equal(selectedMonth.filename, 'Income-Tracker-Monthly-2026-02-Schedule.pdf');

  const year = resolveScheduleRange('year', { today: '2026-12-19', selectedYear: '2025' });
  assert.equal(year.from, '2025-01-01');
  assert.equal(year.to, '2025-12-31');

  const customRange = resolveScheduleRange('range', {
    today: '2026-12-19',
    fromDate: '2026-10-05',
    toDate: '2026-11-20'
  });
  assert.equal(customRange.from, '2026-10-05');
  assert.equal(customRange.to, '2026-11-20');
  assert.equal(customRange.filename, 'Income-Tracker-Range-2026-10-05-to-2026-11-20.pdf');
  assert.throws(() => resolveScheduleRange('range', { today: '2026-12-19', fromDate: '', toDate: '2026-11-20' }));
  assert.throws(() => resolveScheduleRange('range', { today: '2026-12-19', fromDate: '2026-12-01', toDate: '2026-11-01' }));

  const upcoming = resolveScheduleRange('upcoming', { today: '2026-12-19' });
  assert.equal(upcoming.from, '2026-12-19');
  assert.equal(upcoming.to, '2027-01-17');

  const all = resolveScheduleRange('all', { today: '2026-12-19' });
  assert.equal(all.from, null);
  assert.equal(all.to, null);

  assert.equal(sanitizePdfText('Fee ₹3,500 — “Shoot” → Done 🎬'), 'Fee Rs. 3,500 - "Shoot" -> Done');
});

test('buildSchedulePdf creates valid multi-page PDF 1.4 bytes with exact xref offsets', async () => {
  const { buildSchedulePdf, resolveScheduleRange } = await load('domain/schedule-pdf.js');
  const assertValidXref = (text) => {
    const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
    const lines = text.slice(startxref).split('\n');
    const count = Number(lines[1].split(' ')[1]);
    assert.ok(count >= 7);
    for (let i = 1; i < count; i += 1) {
      const offset = Number(lines[2 + i].slice(0, 10));
      assert.equal(text.slice(offset, offset + `${i} 0 obj`.length), `${i} 0 obj`, `bad xref offset for obj ${i}`);
    }
  };

  const rows = Array.from({ length: 34 }, (_, idx) => {
    const month = idx < 17 ? '11' : '12';
    const day = String((idx % 17) + 1).padStart(2, '0');
    const paid = idx % 3 === 0 ? 5000 : idx % 3 === 1 ? 2000 : 0;
    return {
      id: idx + 1,
      title: `Brand Shoot #${idx + 1} (Studio & Outdoor)`,
      client_name: 'Acme Studio',
      shoot_type: 'TVC Ad',
      venue: 'Salt Lake',
      shoot_date: `2026-${month}-${day}`,
      end_date: idx === 5 ? '2026-11-08' : null,
      start_time: idx % 2 === 0 ? '09:30:00' : null,
      coordinator: idx % 2 === 0 ? 'Simanta da' : 'Riju da',
      fee: 5000,
      paid_amount: paid,
      payment_status: paid >= 5000 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      status: idx < 17 ? 'completed' : 'planned'
    };
  });

  const range = resolveScheduleRange('year', { today: '2026-12-17', selectedYear: '2026' });
  const bytes = buildSchedulePdf(rows, {
    range,
    today: '2026-12-17',
    accountHolder: 'Sushmita Nandi',
    filterSummary: 'Coordinator: Simanta da'
  });

  assert.ok(bytes instanceof Uint8Array);
  const text = Buffer.from(bytes).toString('latin1');
  assert.match(text, /^%PDF-1\.4\n/);
  assert.match(text, /%%EOF\n$/);
  assert.match(text, /\(Sushmita Nandi\) Tj/);
  assert.match(text, /INCOME TRACKER/);
  assert.doesNotMatch(text, /Yearly Schedule/);
  assert.doesNotMatch(text, /Account: Sushmita Nandi/);
  assert.match(text, /NOVEMBER 2026/);
  assert.match(text, /DECEMBER 2026/);
  assert.match(text, /Filtered by: Coordinator: Simanta da/);
  assert.match(text, /Rs\. 1,70,000/);
  assert.match(text, /Page 1 of 2/);
  assert.match(text, /Page 2 of 2/);
  assert.doesNotMatch(text, /NaN/);
  assertValidXref(text);

  // Schedule-only mode uses the same branded header with a distinct event-card itinerary body
  const cleanBytes = buildSchedulePdf(rows.slice(0, 3), {
    range: resolveScheduleRange('month', { today: '2026-12-17', selectedMonth: '2026-11', excludePrivate: true }),
    today: '2026-12-17',
    accountHolder: 'Sushmita Nandi',
    excludePrivate: true
  });
  const cleanText = Buffer.from(cleanBytes).toString('latin1');
  assert.match(cleanText, /\(Sushmita Nandi\) Tj/);
  assert.match(cleanText, /\(INCOME TRACKER\) Tj/);
  assert.doesNotMatch(cleanText, /\(SCHEDULE\) Tj/);
  assert.match(cleanText, /3 Events/);
  assert.match(cleanText, /3 Completed/);
  assert.match(cleanText, /0 Planned/);
  assert.match(cleanText, /100% done/);
  assert.match(cleanText, /End of schedule/);
  assert.doesNotMatch(cleanText, /Monthly Schedule|Weekly Schedule|Yearly Schedule/);
  assert.doesNotMatch(cleanText, /ENTRY & DETAILS|COORDINATOR|TOTAL SCHEDULE/);
  assert.doesNotMatch(cleanText, /Simanta da|Riju da/);
  assert.doesNotMatch(cleanText, /Rs\./);
  assert.doesNotMatch(cleanText, /\(PAID\)|\(PARTIAL\)|\(UNPAID\)/);
  assert.doesNotMatch(cleanText, /TOTAL FEE|BALANCE DUE|RECEIVED/);
  assert.doesNotMatch(cleanText, /NaN/);
  assertValidXref(cleanText);

  // Single-entry, empty, and multi-page editorial schedule PDFs stay valid with exact xref tables
  const singleText = Buffer.from(
    buildSchedulePdf(rows.slice(0, 1), {
      range: resolveScheduleRange('week', { today: '2026-11-01', excludePrivate: true }),
      today: '2026-11-01',
      accountHolder: 'Sushmita Nandi',
      excludePrivate: true
    })
  ).toString('latin1');
  assert.match(singleText, /1 Event/);
  assert.match(singleText, /1 event/);
  assert.doesNotMatch(singleText, /NaN/);
  assertValidXref(singleText);

  const emptyText = Buffer.from(
    buildSchedulePdf([], {
      range: resolveScheduleRange('month', { today: '2026-12-17', excludePrivate: true }),
      today: '2026-12-17',
      accountHolder: 'Sushmita Nandi',
      excludePrivate: true
    })
  ).toString('latin1');
  assert.match(emptyText, /No events scheduled in this period\./);
  assertValidXref(emptyText);

  const multiCleanText = Buffer.from(
    buildSchedulePdf(rows.slice(0, 26), {
      range: resolveScheduleRange('year', { today: '2026-12-17', selectedYear: '2026', excludePrivate: true }),
      today: '2026-12-17',
      accountHolder: 'Sushmita Nandi',
      excludePrivate: true
    })
  ).toString('latin1');
  assert.match(multiCleanText, /Page 1 of 2/);
  assert.match(multiCleanText, /Page 2 of 2/);
  assert.match(multiCleanText, /\(INCOME TRACKER\) Tj/);
  assert.doesNotMatch(multiCleanText, /Rs\.|COORDINATOR|NaN/);
  assertValidXref(multiCleanText);
});

test('tax year report resolves Indian FY/AY ranges, reconciles cash vs accrual, and builds valid PDF', async () => {
  const { resolveScheduleRange, fyStartYearForDate, formatFyLabel, formatAyLabel } = await load('domain/schedule-pdf.js');
  const { computeTaxYearSummary, buildTaxReportPdf } = await load('domain/tax-report-pdf.js');

  assert.equal(fyStartYearForDate('2026-12-19'), 2026);
  assert.equal(fyStartYearForDate('2027-03-31'), 2026);
  assert.equal(fyStartYearForDate('2027-04-01'), 2027);
  assert.equal(formatFyLabel(2026), 'FY 2026-27');
  assert.equal(formatAyLabel(2026), 'AY 2027-28');

  const range = resolveScheduleRange('tax-year', { today: '2026-12-19', taxYear: 2026 });
  assert.equal(range.from, '2026-04-01');
  assert.equal(range.to, '2027-03-31');
  assert.equal(range.badge, 'FY 2026-27 | AY 2027-28');
  assert.equal(range.filename, 'Income-Tracker-Tax-Report-FY-2026-27.pdf');

  const shoots = [
    // Prior-FY shoot paid in FY 2026-27 (counts toward cash receipts, not billed turnover)
    {
      id: 1,
      title: 'March Campaign',
      client_name: 'Old Co',
      coordinator: 'Simanta da',
      shoot_date: '2026-03-28',
      fee: 10000,
      paid_amount: 10000,
      status: 'completed',
      payments: [{ id: 101, amount: 10000, paid_on: '2026-04-05', method: 'UPI' }]
    },
    // Current-FY shoot partially paid in FY and balance paid after FY end
    {
      id: 2,
      title: 'Winter TVC',
      client_name: 'Acme Studio',
      coordinator: 'Simanta da',
      shoot_date: '2026-12-10',
      fee: 20000,
      paid_amount: 20000,
      status: 'completed',
      payments: [
        { id: 102, amount: 12000, paid_on: '2026-12-15', method: 'Bank Transfer' },
        { id: 103, amount: 8000, paid_on: '2027-04-10', method: 'NEFT' }
      ]
    },
    // Current-FY shoot paid in cash with unpaid balance
    {
      id: 3,
      title: 'Catalog Shoot',
      client_name: 'Acme Studio',
      coordinator: 'Riju da',
      shoot_date: '2027-01-20',
      fee: 15000,
      paid_amount: 5000,
      status: 'planned',
      payments: [{ id: 104, amount: 5000, paid_on: '2027-01-22', method: 'Cash' }]
    },
    // Legacy row without child payments[] array
    {
      id: 4,
      title: 'Legacy Portrait',
      client_name: 'Studio X',
      coordinator: '',
      shoot_date: '2026-07-14',
      fee: 5000,
      paid_amount: 5000,
      status: 'completed',
      payments: []
    },
    // Next-FY shoot with advance paid in FY 2026-27
    {
      id: 5,
      title: 'Summer Retainer',
      client_name: 'Future Films',
      coordinator: 'Riju da',
      shoot_date: '2027-04-12',
      fee: 30000,
      paid_amount: 6000,
      status: 'planned',
      payments: [{ id: 105, amount: 6000, paid_on: '2027-03-25', method: 'IMPS' }]
    }
  ];

  const summary = computeTaxYearSummary(shoots, 2026);
  const t = summary.totals;
  assert.equal(t.billedTotal, 40000); // 20000 + 15000 + 5000
  assert.equal(t.billedEntries, 3);
  assert.equal(t.cashTotal, 38000); // 10000 + 12000 + 5000 + 5000 + 6000
  assert.equal(t.fyShootCash, 22000); // 12000 + 5000 + 5000
  assert.equal(t.priorFyCash, 10000);
  assert.equal(t.advanceNextFyCash, 6000);
  assert.equal(t.sameFyCash, 22000);
  assert.equal(t.postFyCash, 8000);
  assert.equal(t.billedBalanceTotal, 10000);
  assert.equal(t.cashTotal, t.fyShootCash + t.priorFyCash + t.advanceNextFyCash);
  assert.equal(t.billedTotal, t.sameFyCash + t.preFyCash + t.postFyCash + t.billedBalanceTotal);
  assert.equal(t.presumptive44Ada, 19000);
  assert.equal(t.digitalAmount, 28000); // 10000 + 12000 + 6000
  assert.equal(t.cashModeAmount, 5000);
  assert.equal(t.unspecifiedAmount, 5000);

  const bytes = buildTaxReportPdf(shoots, {
    range,
    today: '2026-12-19',
    accountHolder: 'Sushmita Nandi',
    accountEmail: 'sushmita@example.com'
  });
  const text = Buffer.from(bytes).toString('latin1');
  assert.match(text, /^%PDF-1\.4\n/);
  assert.match(text, /%%EOF\n$/);
  assert.match(text, /INCOME TRACKER \| TAX STATEMENT/);
  assert.match(text, /\(Sushmita Nandi\) Tj/);
  assert.match(text, /sushmita@example\.com/);
  assert.match(text, /FY 2026-27 \| AY 2027-28/);
  assert.match(text, /PART A \| ASSESSEE DETAILS/);
  assert.match(text, /QUARTERLY SUMMARY/);
  assert.match(text, /PART B \| COMPUTATION OF GROSS INCOME/);
  assert.match(text, /ANNEXURE A \| MONTH-BY-MONTH BREAKDOWN/);
  assert.match(text, /ANNEXURE B \| PAYER \/ CLIENT-WISE SUMMARY/);
  assert.match(text, /ANNEXURE C \| COORDINATOR-WISE SUMMARY/);
  assert.match(text, /ANNEXURE D \| RECEIPT MODE SUMMARY/);
  assert.match(text, /ANNEXURE E \| PAYMENT RECEIPTS REGISTER/);
  assert.match(text, /ANNEXURE F \| BILLED ENTRIES & RECEIVABLES/);
  assert.match(text, /VERIFICATION & DECLARATION/);
  assert.match(text, /Rs\. 38,000/);
  assert.match(text, /Rs\. 40,000/);
  assert.match(text, /\[Prior FY\]/);
  assert.match(text, /\[Advance\]/);
  assert.match(text, /Page 1 of 3/);
  assert.match(text, /Page 3 of 3/);
  assert.doesNotMatch(text, /NaN/);

  // Verify exact xref byte offsets
  const assertValidXref = (pdf) => {
    const startxref = Number(pdf.match(/startxref\n(\d+)\n%%EOF/)[1]);
    const lines = pdf.slice(startxref).split('\n');
    const count = Number(lines[1].split(' ')[1]);
    for (let i = 1; i < count; i += 1) {
      const offset = Number(lines[2 + i].slice(0, 10));
      assert.equal(pdf.slice(offset, offset + `${i} 0 obj`.length), `${i} 0 obj`, `bad xref offset for obj ${i}`);
    }
  };
  assertValidXref(text);

  // Empty FY still builds a clean, valid statement
  const emptyTax = Buffer.from(
    buildTaxReportPdf([], {
      range: resolveScheduleRange('tax-year', { today: '2026-12-19', taxYear: 2024 }),
      today: '2026-12-19',
      accountHolder: 'Sushmita Nandi'
    })
  ).toString('latin1');
  assert.match(emptyTax, /No payment receipts recorded in this financial year/);
  assert.match(emptyTax, /No billed entries in this financial year/);
  assert.doesNotMatch(emptyTax, /NaN/);
  assertValidXref(emptyTax);
});

test('ConfirmDialog.parsePaymentAmount validates editable rupee inputs safely', async () => {
  const { ConfirmDialog } = await load('ui/confirm-dialog.js');
  assert.equal(ConfirmDialog.parsePaymentAmount('15000'), 15000);
  assert.equal(ConfirmDialog.parsePaymentAmount(' 2500.567 '), 2500.57);
  assert.equal(ConfirmDialog.parsePaymentAmount('0'), 0);
  assert.equal(ConfirmDialog.parsePaymentAmount(''), null);
  assert.equal(ConfirmDialog.parsePaymentAmount('-100'), null);
  assert.equal(ConfirmDialog.parsePaymentAmount('abc'), null);
});

test('downloadBytes avoids same-tab navigation on non-Safari browsers and keeps blob URL alive', async () => {
  const { downloadBytes } = await load('domain/schedule-pdf.js');
  const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origURL = Object.getOwnPropertyDescriptor(globalThis, 'URL');
  const origSetTimeout = globalThis.setTimeout;

  const timers = [];
  const revoked = [];
  const created = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement() {
        const el = { style: {}, clicked: false, removed: false, click() { this.clicked = true; }, remove() { this.removed = true; } };
        created.push(el);
        return el;
      },
      body: { appendChild() {} }
    }
  });
  Object.defineProperty(globalThis, 'URL', {
    configurable: true,
    value: {
      createObjectURL: () => 'blob:mock-pdf',
      revokeObjectURL: (u) => revoked.push(u)
    }
  });
  globalThis.setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };

  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0 Mobile Safari/537.36' }
    });
    downloadBytes('test.pdf', new Uint8Array([37, 80, 68, 70]));
    assert.equal(created[0].target, '_blank');
    assert.equal(created[0].rel, 'noopener');
    assert.equal(created[0].style.position, 'fixed');
    assert.equal(created[0].clicked, true);
    assert.ok(timers.some((t) => t.ms === 60000));
    assert.equal(revoked.length, 0);

    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1' }
    });
    downloadBytes('safari.pdf', new Uint8Array([37, 80, 68, 70]));
    assert.equal(created[1].target, undefined);
    assert.equal(created[1].rel, 'noopener');
    assert.equal(created[1].clicked, true);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    if (origDocument) Object.defineProperty(globalThis, 'document', origDocument);
    else delete globalThis.document;
    if (origNavigator) Object.defineProperty(globalThis, 'navigator', origNavigator);
    else delete globalThis.navigator;
    if (origURL) Object.defineProperty(globalThis, 'URL', origURL);
    else delete globalThis.URL;
  }
});

test('custom select helpers clamp popover placement, resolve labels and match typeahead', async () => {
  const { computePopoverPosition, readSelectOptions, resolveSelectLabel, findTypeAheadMatch } =
    await load('ui/custom-select.js');

  const below = computePopoverPosition(
    { left: 20, top: 80, bottom: 118, width: 180 },
    { width: 1280, height: 800 },
    { menuHeight: 220, minWidth: 160 }
  );
  assert.equal(below.placement, 'bottom');
  assert.equal(below.left, 20);
  assert.equal(below.width, 180);
  assert.equal(below.top, 124);
  assert.equal(below.bottom, null);

  // Near bottom-right edge: clamps left and flips above trigger
  const flipped = computePopoverPosition(
    { left: 1180, top: 700, bottom: 738, width: 90 },
    { width: 1280, height: 760 },
    { menuHeight: 240, minWidth: 160 }
  );
  assert.equal(flipped.placement, 'top');
  assert.equal(flipped.width, 160);
  assert.equal(flipped.left, 1112);
  assert.equal(flipped.bottom, 66);
  assert.equal(flipped.top, null);

  const options = readSelectOptions({
    selectedIndex: 1,
    options: [
      { value: 'jan', textContent: 'January', disabled: false, selected: false },
      { value: 'jun', textContent: 'June', disabled: false, selected: true },
      { value: 'jul', textContent: 'July', disabled: true, selected: false },
      { value: 'dec', textContent: 'December', disabled: false, selected: false }
    ]
  });
  assert.equal(options.length, 4);
  assert.equal(options[1].selected, true);
  assert.equal(options[2].disabled, true);
  assert.equal(findTypeAheadMatch(options, 'ju', 1), 1, 'skips disabled July and wraps back to June');
  assert.equal(findTypeAheadMatch(options, 'jul', 1), -1, 'does not match disabled July');
  assert.equal(findTypeAheadMatch(options, 'd', 1), 3);
  assert.equal(findTypeAheadMatch(options, 'j', 1), 0, 'wraps around to January');

  assert.equal(resolveSelectLabel({ getAttribute: (name) => (name === 'aria-label' ? 'Month' : null) }), 'Month');
  assert.equal(
    resolveSelectLabel(
      { id: 'pdf-year', getAttribute: () => null },
      { querySelector: (sel) => (sel === 'label[for="pdf-year"]' ? { textContent: ' Select year ' } : null) }
    ),
    'Select year'
  );
  assert.equal(
    resolveSelectLabel({
      id: '',
      getAttribute: () => null,
      closest: () => ({ querySelector: () => ({ textContent: 'Coordinator' }) })
    }),
    'Coordinator'
  );
});

test('upcoming dashboard rows without action buttons span the full width without wrapping', async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const { DashboardView } = await load('ui/dashboard-view.js');

  const upcomingWrap = {
    innerHTML: '',
    closest: () => ({ classList: { toggle() {} } }),
    querySelectorAll: () => []
  };
  const noopEl = () => ({
    innerHTML: '',
    textContent: '',
    closest: () => ({ classList: { toggle() {} } }),
    querySelectorAll: () => []
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector: (selector) => (selector === '#upcoming-table' ? upcomingWrap : noopEl()),
      querySelectorAll: () => []
    }
  });

  try {
    const view = new DashboardView({
      api: {},
      actions: { openShoot() {} },
      now: () => new Date(2026, 11, 20, 20, 30, 0) // 20:30 local on 20 Dec 2026
    });
    view.render({
      kpi: {},
      monthly: [],
      byStatus: [],
      byCoordinator: [],
      byType: [],
      attention: [],
      upcoming: [
        { id: 1, title: 'Tapan Theatre Show', shoot_date: '2026-12-20', fee: 2000, paid_amount: 0, status: 'planned' },
        { id: 2, title: 'Kheyali Dastidar Theatre', shoot_date: '2026-12-21', fee: 2500, paid_amount: 0, status: 'planned' }
      ]
    }, null);

    assert.match(upcomingWrap.innerHTML, /<tr data-id="1" class="is-today">[\s\S]*?<td class="td-upcoming-title">Tapan Theatre Show<\/td><td class="td-actions">/);
    assert.match(upcomingWrap.innerHTML, /<tr data-id="2">[\s\S]*?<td class="td-upcoming-title is-wide" colspan="2" title="Kheyali Dastidar Theatre">Kheyali Dastidar Theatre<\/td>/);
    assert.doesNotMatch(upcomingWrap.innerHTML, /<tr data-id="2">[\s\S]*?td-actions/);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('the API facade exposes the simple expense endpoints with viewing scope', async () => {
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const calls = [];
  const record = (method) => (path, body, query) => {
    calls.push([method, path, body, query]);
    return Promise.resolve({});
  };
  const api = new ShootingTrackerApi({
    client: { get: record('GET'), post: record('POST'), put: record('PUT'), delete: record('DELETE') }
  });

  await api.listExpenses('from=2027-01-01');
  await api.getExpense(4);
  await api.createExpense({ expense_date: '2027-01-01', details: 'Tea', amount: 40 });
  await api.updateExpense(4, { amount: 50 });
  await api.deleteExpense(4);
  api.setViewingAs('member@example.com');
  await api.listExpenses();

  assert.deepEqual(calls[0], ['GET', '/api/expenses', 'from=2027-01-01', undefined]);
  assert.deepEqual(calls[1], ['GET', '/api/expenses/4', undefined, undefined]);
  assert.deepEqual(calls[2].slice(0, 3), ['POST', '/api/expenses', { expense_date: '2027-01-01', details: 'Tea', amount: 40 }]);
  assert.deepEqual(calls[3].slice(0, 3), ['PUT', '/api/expenses/4', { amount: 50 }]);
  assert.deepEqual(calls[4], ['DELETE', '/api/expenses/4', undefined, undefined]);
  assert.equal(calls[5][2], 'viewingAs=member%40example.com');
});

test('buildNetChart draws positive and negative net bars with full breakdown data', async () => {
  const { buildNetChart, netTotals, netDetail } = await load('domain/net-chart.js');
  assert.match(buildNetChart([]), /No income or expenses yet/);

  const html = buildNetChart([
    { ym: '2026-12', income: 15000, expense: 2000, net: 13000 },
    { ym: '2027-01', income: 8000, expense: 12000, net: -4000 }
  ]);
  assert.match(html, /class="net-bar-wrap positive"/);
  assert.match(html, /class="net-bar-wrap negative"/);
  assert.match(html, /data-ym="2027-01" data-lbl="Jan 27" data-val="-4000" data-income="8000" data-expense="12000"/);
  assert.match(html, /Dec 26/);
  assert.match(html, /Net gain/);
  assert.match(html, /Net loss/);
  assert.match(html, /Received − Expenses/);

  assert.deepEqual(netTotals([
    { income: 15000, expense: 2000, net: 13000 },
    { income: 8000, expense: 12000, net: -4000 }
  ]), { income: 23000, expense: 14000, net: 9000 });
  assert.equal(
    netDetail({ ym: '2027-01', income: 8000, expense: 12000, net: -4000 }),
    'Jan 27 — Received ₹8,000 · Expenses ₹12,000 · Net −₹4,000'
  );
});

test('the app shell offers an Expenses tab, a plus chooser, an expense form and a net chart', async () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /id="view-expenses"/);
  assert.match(html, /data-view="expenses"/);
  assert.match(html, /id="choose-entry-modal"/);
  assert.match(html, /id="btn-choose-income"/);
  assert.match(html, /id="btn-choose-expense"/);
  assert.match(html, /id="expense-form"/);
  assert.match(html, /name="expense_date" type="date" required/);
  assert.match(html, /id="chart-net"/);
});

test('the API facade sets a password through the auth endpoint without viewing scope', async () => {
  const { ShootingTrackerApi } = await load('data/shooting-tracker-api.js');
  const calls = [];
  const api = new ShootingTrackerApi({
    client: {
      get: (path, query) => calls.push(['GET', path, query]),
      put: (path, body, query) => calls.push(['PUT', path, body, query]),
      post: (path, body, query) => calls.push(['POST', path, body, query])
    }
  });
  api.setViewingAs('other@example.com');
  await api.setPassword({ currentPassword: 'old-password', newPassword: 'brand-new-pass' });
  // a password always belongs to the signed-in account, so an owner's
  // "viewing as" choice is deliberately not sent along
  assert.deepEqual(calls, [
    ['PUT', '/api/auth/password', { currentPassword: 'old-password', newPassword: 'brand-new-pass' }, undefined]
  ]);
});

test('the password card asks for a current password only once one exists, and saves through the API', async () => {
  const { ProfileView } = await load('ui/profile-view.js');
  const element = (overrides = {}) => ({
    value: '',
    hidden: false,
    disabled: false,
    textContent: '',
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {},
    removeAttribute() {},
    ...overrides
  });
  const elements = new Map();
  for (const selector of [
    '#password-status',
    '#password-current-field',
    '#password-current',
    '#password-new',
    '#password-confirm',
    '#btn-password-save',
    '#btn-password-save-label',
    '#password-desc'
  ]) {
    elements.set(selector, element());
  }
  globalThis.document = { querySelector: (selector) => elements.get(selector) || null };
  try {
    const calls = [];
    const notices = [];
    const view = new ProfileView({
      api: {
        setPassword: async (body) => {
          calls.push(body);
          return { ok: true, hasPassword: true };
        }
      },
      actions: {
        notify: (message) => notices.push(['ok', message]),
        notifyError: (message) => notices.push(['error', message])
      },
      confirm: async () => true
    });

    view.renderPassword({ hasPassword: false });
    assert.equal(elements.get('#password-status').textContent, 'Off');
    assert.equal(elements.get('#password-current-field').hidden, true, 'a first password needs no current one');
    assert.equal(elements.get('#btn-password-save-label').textContent, 'Set Password');

    elements.get('#password-new').value = 'short';
    await view.savePassword();
    assert.equal(calls.length, 0, 'too-short passwords never reach the server');
    assert.match(notices.pop()[1], /at least 8 characters/);

    elements.get('#password-new').value = 'brand-new-pass';
    elements.get('#password-confirm').value = 'different-pass';
    await view.savePassword();
    assert.equal(calls.length, 0, 'a mistyped confirmation never reaches the server');
    assert.match(notices.pop()[1], /do not match/);

    elements.get('#password-confirm').value = 'brand-new-pass';
    await view.savePassword();
    assert.deepEqual(calls, [{ currentPassword: undefined, newPassword: 'brand-new-pass' }]);
    assert.equal(notices.pop()[1], 'Password set — you can now sign in with your email and password.');
    assert.equal(elements.get('#password-status').textContent, 'On', 'the card flips to “On” after saving');
    assert.equal(elements.get('#password-current-field').hidden, false, 'changing a password now asks for the old one');
    assert.equal(elements.get('#btn-password-save-label').textContent, 'Change Password');

    elements.get('#password-new').value = 'another-pass';
    elements.get('#password-confirm').value = 'another-pass';
    await view.savePassword();
    assert.equal(calls.length, 1, 'a change without the current password is refused locally');
    assert.match(notices.pop()[1], /current password/i);

    elements.get('#password-current').value = 'brand-new-pass';
    await view.savePassword();
    assert.deepEqual(calls[1], { currentPassword: 'brand-new-pass', newPassword: 'another-pass' });
    assert.equal(notices.pop()[1], 'Password changed.');
  } finally {
    delete globalThis.document;
  }
});

test('a password card and a password form sit on the profile and sign-in pages', () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..', 'public');
  const profile = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const login = fs.readFileSync(path.join(root, 'login.html'), 'utf8');

  assert.match(profile, /id="password-card"/);
  assert.match(profile, /id="password-form"/);
  assert.match(profile, /id="password-current"/);
  assert.match(profile, /id="password-new"/);
  assert.match(profile, /id="password-confirm"/);
  assert.match(profile, /id="btn-password-save"/);

  assert.match(login, /id="password-form"/);
  assert.match(login, /id="login-email"[^>]*type="email"/);
  assert.match(login, /id="login-password"[^>]*type="password"/);
  assert.match(login, /id="password-submit"[^>]*type="submit"/);
  assert.match(login, /id="google-button"/);
  assert.match(login, /login\.js\?v=6/);
});

test('expenseMonths plots only the months that carry spending, newest last', async () => {
  const { expenseMonths } = await load('ui/dashboard-view.js');
  const rows = [
    { ym: '2027-01', income: 0, expense: 500 }, // future month → excluded
    { ym: '2026-12', income: 9000, expense: 0 }, // income only → no expense column
    { ym: '2026-11', income: 0, expense: 1200 },
    { ym: '2026-10', income: 100, expense: 300 }
  ];
  assert.deepEqual(expenseMonths(rows, 0, 1200, '2026-12'), [
    { ym: '2026-10', amount: 300 },
    { ym: '2026-11', amount: 1200 }
  ]);
  assert.deepEqual(expenseMonths([], 0, 1200, '2026-12'), []);
  assert.deepEqual(expenseMonths(null, 0, 1200), []);
  assert.deepEqual(
    expenseMonths([{ ym: '2026-05', expense: '450.50' }], 0, 1200, '2026-12'),
    [{ ym: '2026-05', amount: 450.5 }],
    'string amounts from the API become numbers'
  );
});

test('the dashboard adds an Expenses by Month chart next to the income charts', async () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');

  assert.match(html, /<h3>Expenses by Month<\/h3>/);
  assert.match(html, /id="chart-expense"/);
  assert.match(html, /id="chart-expense-range"/);
  assert.match(css, /\.bar\.expense \{/);
});

test('the expense modal is laid out like the entry modal and hides Delete while adding', async () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');

  // the same 18px insets as #shoot-form, so the fields line up
  assert.match(css, /#shoot-form, #expense-form \{ padding: 14px 18px 8px; \}/);
  // `hidden` must beat `.btn { display: inline-flex }`, or Delete shows while adding
  assert.match(css, /\[hidden\] \{ display: none !important; \}/);
  assert.match(html, /id="btn-delete-expense" hidden/);
  // the expense form uses the same field vocabulary as the entry form
  const form = html.slice(html.indexOf('id="expense-form"'), html.indexOf('id="expense-modal-title"') + 2000);
  assert.match(form, /class="field span-2"/);
  assert.match(form, /class="field"/);
});

test('the app is branded Financial Tracker wherever a member sees its name', async () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..', 'public');
  for (const file of ['index.html', 'login.html']) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.match(source, /Financial Tracker/, file);
    assert.doesNotMatch(source, /Income Tracker/, file);
  }
  const tour = fs.readFileSync(path.join(root, 'js', 'app', 'ui', 'tour.js'), 'utf8');
  assert.match(tour, /Welcome to Financial Tracker/);
});

test('the dashboard paints monthly expenses as red bars with a tap breakdown', async () => {
  const { DashboardView } = await load('ui/dashboard-view.js');
  const elements = new Map();
  const element = () => ({ innerHTML: '', textContent: '', hidden: false, closest: () => ({ classList: { toggle() {} } }), querySelectorAll: () => [] });
  const get = (selector) => {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  };

  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { querySelector: get, querySelectorAll: () => [] }
  });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { innerWidth: 1200 } });

  try {
    const notices = [];
    const view = new DashboardView({
      api: {},
      actions: { notify: (message) => notices.push(message), openShoot() {} },
      now: () => new Date(2026, 11, 20, 12, 0, 0)
    });
    view.render({
      kpi: {},
      monthly: [],
      netMonthly: [
        { ym: '2026-12', income: 9000, expense: 4000, net: 5000 },
        { ym: '2026-11', income: 0, expense: 1200, net: -1200 }
      ],
      byStatus: [],
      byCoordinator: [],
      byType: [],
      attention: [],
      upcoming: []
    });

    const html = get('#chart-expense').innerHTML;
    assert.match(html, /class="bar expense"/);
    assert.match(html, /data-lbl="Nov 26"/);
    assert.match(html, /data-val="1200"/);
    assert.match(html, /Dec 26 — ₹4,000 in expenses/, 'the tooltip spells the spend out');
    assert.equal(get('#chart-expense-range').textContent, 'Nov 26 – Dec 26');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the selected bottom-nav icon is marked by colour and its filled glyph only', async () => {
  const fs = require('node:fs');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  // no tinted disc behind the current destination
  assert.doesNotMatch(css, /--nav-chip/);
  assert.doesNotMatch(css, /\.tabbar \.tab::before/);
  // it still reads as selected: brand colour plus the solid icon
  assert.match(css, /\.tabbar \.tab\.active \{ color: var\(--accent\); \}/);
  assert.match(css, /\.tabbar \.tab\.active \.icon-filled \{ display: block; \}/);
  assert.match(css, /\.tabbar \.tab\.active \.icon-outline \{ display: none; \}/);
});

test('the paste box previews expenses from a message, with editable rows', async () => {
  const fs = require('node:fs');
  const root = path.join(__dirname, '..', '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');

  // the section exists in the preview modal, next to the event list
  assert.match(html, /id="cal-import-expenses"/);
  assert.match(html, /id="cal-import-expense-list"/);
  assert.match(html, /id="btn-cal-import-add-expenses"/);
  assert.doesNotMatch(html, /id="cal-import-text"/, 'the Profile paste box is gone — the + popup owns pasting');

  const row = CalendarImportCard.expenseRowHtml({
    uid: 'msg-exp-2',
    details: 'Lights <b>',
    expense_date: '2026-12-19',
    amount: 450,
    raw: 'spent 450 lights',
    warnings: ['no date in the message — using today']
  });
  assert.match(row, /data-exp-uid="msg-exp-2"/);
  assert.match(row, /class="cal-exp-check"[\s\S]*checked/, 'found expenses start ticked');
  assert.match(row, /Lights &lt;b&gt;/, 'details are escaped');
  assert.match(row, /data-exp-field="details"/);
  assert.match(row, /data-exp-field="expense_date" value="2026-12-19"/);
  assert.match(row, /data-exp-field="amount"[\s\S]*value="450"/);
  assert.match(row, /data-exp-today>today</, 'the assumed date is admitted with a small chip');
  assert.match(row, /from: spent 450 lights/, 'the original wording is kept');
  assert.doesNotMatch(row, /<label class="cal-import-row"/, 'the row is not a label wrapping its inputs');
});

test('ticked expenses are saved through the expense API with their edited fields', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const makeRow = ({ details, date, amount }) => {
    const fields = {
      details: { value: details },
      expense_date: { value: date },
      amount: { value: amount }
    };
    return {
      classList: { added: [], add(name) { this.added.push(name); } },
      added: false,
      querySelector: (selector) => {
        const field = selector.match(/\[data-exp-field="([^"]+)"\]/);
        if (field) return fields[field[1]] || null;
        if (selector === 'input.cal-exp-check') return { checked: true };
        return null;
      }
    };
  };
  const rowA = makeRow({ details: 'Lights', date: '2026-12-15', amount: '450' });
  const rowB = makeRow({ details: 'Bazar', date: '2026-12-20', amount: '320' });
  const block = { hidden: false };
  const button = { disabled: false, textContent: '' };
  const list = {
    querySelectorAll: () => [
      { closest: () => rowA },
      { closest: () => rowB }
    ]
  };

  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector: (selector) => {
        if (selector === '#cal-import-expense-list') return list;
        if (selector === '#cal-import-expenses') return block;
        if (selector === '#btn-cal-import-add-expenses') return button;
        return null;
      },
      querySelectorAll: () => []
    }
  });
  try {
    const calls = [];
    const notices = [];
    let reloads = 0;
    const view = new CalendarImportCard({
      api: { createExpense: async (payload) => calls.push(payload) },
      actions: {
        notify: (message) => notices.push(['ok', message]),
        notifyError: (message) => notices.push(['error', message]),
        dataChanged: async () => {
          reloads += 1;
        }
      },
      confirm: async () => true
    });
    view.previewState = { expenses: [{ uid: 'a' }, { uid: 'b' }] };

    await view.addExpenses();

    assert.deepEqual(calls, [
      { details: 'Lights', expense_date: '2026-12-15', amount: 450 },
      { details: 'Bazar', expense_date: '2026-12-20', amount: 320 }
    ]);
    assert.equal(notices[0][1], 'Added 2 expenses.');
    assert.equal(reloads, 1, 'the rest of the app refreshes');
    assert.equal(block.hidden, true, 'nothing left to add, so the section folds away');
    assert.deepEqual(rowA.classList.added, ['is-added']);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('an expense row without details or with a zero amount is refused before saving', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const makeRow = ({ details, date, amount }) => {
    const fields = { details: { value: details }, expense_date: { value: date }, amount: { value: amount } };
    return {
      classList: { add() {} },
      querySelector: (selector) => {
        const field = selector.match(/\[data-exp-field="([^"]+)"\]/);
        if (field) return fields[field[1]] || null;
        return null;
      }
    };
  };
  let row = makeRow({ details: '   ', date: '2026-12-15', amount: '450' });
  const list = { querySelectorAll: () => [{ closest: () => row }] };

  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      querySelector: (selector) => (selector === '#cal-import-expense-list' ? list : selector === '#btn-cal-import-add-expenses' ? { disabled: false, textContent: '' } : null),
      querySelectorAll: () => []
    }
  });
  try {
    const calls = [];
    const notices = [];
    const view = new CalendarImportCard({
      api: { createExpense: async (payload) => calls.push(payload) },
      actions: { notify: () => {}, notifyError: (message) => notices.push(message) },
      confirm: async () => true
    });

    await view.addExpenses();
    assert.equal(calls.length, 0);
    assert.match(notices.pop(), /needs details/);

    row = makeRow({ details: 'Lights', date: '2026-12-15', amount: '0' });
    await view.addExpenses();
    assert.equal(calls.length, 0);
    assert.match(notices.pop(), /greater than zero/);

    row = makeRow({ details: 'Lights', date: 'not-a-date', amount: '450' });
    await view.addExpenses();
    assert.equal(calls.length, 0);
    assert.match(notices.pop(), /Choose a date/);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('the + chooser has separate paste boxes for a shooting entry and an expense', async () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');
  const chooser = html.slice(html.indexOf('id="choose-entry-modal"'), html.indexOf('id="expense-modal"'));

  const shootBox = chooser.indexOf('id="choose-entry-shoot-text"');
  const shootButton = chooser.indexOf('id="btn-choose-shoot-text-preview"');
  const expenseBox = chooser.indexOf('id="choose-entry-expense-text"');
  const expenseButton = chooser.indexOf('id="btn-choose-expense-text-preview"');
  const income = chooser.indexOf('id="btn-choose-income"');
  const expense = chooser.indexOf('id="btn-choose-expense"');

  assert.ok(shootBox > -1 && expenseBox > -1, 'the popup has two paste boxes');
  assert.ok(shootBox < expenseBox, 'shooting entry comes first, expense second');
  assert.ok(shootButton > shootBox && shootButton < expenseBox, 'the shooting box has its own button');
  assert.ok(expenseButton > expenseBox, 'so does the expense box');
  assert.ok(expenseButton < income && expenseButton < expense, 'both pairs sit above the income / expense options');

  assert.match(chooser, /for="choose-entry-shoot-text">Shooting entry</);
  assert.match(chooser, /for="choose-entry-expense-text">Expense</);

  // each box carries its own example text
  const shootMarkup = chooser.slice(shootBox, shootButton);
  const expenseMarkup = chooser.slice(expenseBox, expenseButton);
  assert.match(shootMarkup, /placeholder="29 Dec 2026 — Sonarpur, 6:30 pm — Dudh Kheyechhe Myao/, 'the shooting box shows what a shooting line looks like');
  assert.match(expenseMarkup, /placeholder="20\/12 Hhh 555/, 'the expense box shows a dated line it now understands');
  assert.ok(shootMarkup.indexOf('placeholder=') > shootMarkup.indexOf('<textarea'), 'the example is the box hint, not a caption');
  assert.ok(expenseMarkup.indexOf('placeholder=') > expenseMarkup.indexOf('<textarea'));

  // filled primary buttons that are live from the start
  assert.match(chooser, /class="btn btn-primary choose-entry-paste-btn" id="btn-choose-shoot-text-preview" data-paste-kind="shoot"/);
  assert.match(chooser, /class="btn btn-primary choose-entry-paste-btn" id="btn-choose-expense-text-preview" data-paste-kind="expense"/);
  assert.doesNotMatch(chooser, /id="btn-choose-(shoot|expense)-text-preview"[^>]*disabled/);

  // the hint steps aside the moment the box is touched
  assert.match(css, /\.choose-entry-textarea:focus::placeholder \{ color: transparent; \}/);

  // a mic sits beside each Read button, with one language switch above the boxes
  assert.match(chooser, /class="choose-entry-paste-actions"/);
  assert.ok(
    chooser.indexOf('id="btn-mic-shoot"') > chooser.indexOf('id="btn-choose-shoot-text-preview"'),
    'the shooting mic is next to its Read button'
  );
  assert.ok(
    chooser.indexOf('id="btn-mic-expense"') > chooser.indexOf('id="btn-choose-expense-text-preview"'),
    'the expense mic is next to its Read button'
  );
  assert.ok(chooser.indexOf('id="choose-entry-dictate"') < shootBox, 'one language switch sits above both boxes');
  assert.match(chooser, /data-speech-lang="en-IN"/);
  assert.match(chooser, /data-speech-lang="bn-IN"/);
  assert.match(chooser, /id="choose-entry-dictate-status"/, 'the row says Listening… while the mic is live');
  assert.match(chooser, /id="btn-mic-shoot" data-mic-kind="shoot" aria-pressed="false"/);
  assert.match(css, /\.cal-mic\.is-listening \{/);
  assert.match(css, /\.choose-entry-dictate\[hidden\] \{ display: none; \}/);
});

test('EntryChooser hands a pasted message to the preview and stays out of the way', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const classList = () => {
    const values = new Set(['hidden']);
    return {
      values,
      add: (v) => values.add(v),
      remove: (v) => values.delete(v),
      contains: (v) => values.has(v)
    };
  };
  const listeners = new Map();
  const makeEl = (extra = {}) => ({
    addEventListener: (type, fn) => listeners.set(`${type}:${listeners.size}`, fn),
    ...extra
  });
  const elements = {
    '#choose-entry-modal': Object.assign(makeEl(), { classList: classList(), firstElementChild: null }),
    '#choose-entry-shoot-text': Object.assign(makeEl(), { value: '', focus() { this.focused = true; } }),
    '#choose-entry-expense-text': Object.assign(makeEl(), { value: '', focus() { this.focused = true; } })
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  const previews = [];
  const errors = [];
  try {
    const chooser = new EntryChooser({
      actions: {
        previewPastedMessage: (raw) => previews.push(raw),
        newShoot() {},
        newExpense() {},
        notifyError: (message) => errors.push(message)
      }
    });
    chooser.mount();

    // an empty box asks for the text instead of doing nothing
    chooser.previewPasted('shoot');
    assert.deepEqual(previews, []);
    assert.deepEqual(errors, ['Paste a shooting entry first, or tap Income / Expense below.']);
    errors.length = 0;
    chooser.previewPasted('expense');
    assert.deepEqual(errors, ['Paste an expense first, or tap Income / Expense below.']);
    assert.notEqual(elements['#choose-entry-shoot-text'].focused, true, 'no keyboard is thrown over the Income / Expense buttons');
    errors.length = 0;

    // a pasted shooting line → preview opens with that box's text only
    elements['#choose-entry-shoot-text'].value = '29 Dec 2026 — Sonarpur — Show';
    elements['#choose-entry-expense-text'].value = 'Rishkaw-30';
    chooser.previewPasted('shoot');
    assert.deepEqual(previews, ['29 Dec 2026 — Sonarpur — Show']);
    assert.equal(
      elements['#choose-entry-shoot-text'].value,
      '29 Dec 2026 — Sonarpur — Show',
      'the text stays in the box, so closing the preview shows it again'
    );
    assert.equal(elements['#choose-entry-expense-text'].value, 'Rishkaw-30', 'the other box is left alone');
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true, 'the chooser closes behind the preview');

    // …and the expense box is read on its own, keeping its text too
    chooser.previewPasted('expense');
    assert.deepEqual(previews, ['29 Dec 2026 — Sonarpur — Show', 'Rishkaw-30']);
    assert.equal(elements['#choose-entry-expense-text'].value, 'Rishkaw-30');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('CalendarImportCard.previewRawText can be driven from the + chooser', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const sent = [];
  const els = {
    '#cal-import-text': { value: '' },
    '#cal-import-range': { value: 'recent30' },
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-text': { disabled: false },
    '#btn-cal-import-apply': { disabled: true, textContent: 'Import Selected' },
    '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: 'Add Expenses' },
    '#cal-import-expense-summary': { textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-expense-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...this.innerHTML.matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport(payload) {
          sent.push(payload);
          return {
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 2 },
            events: [],
            expenses: [
              { uid: 'msg-exp-1', details: 'Rishkaw', expense_date: '2026-12-19', amount: 30, warnings: [] },
              { uid: 'msg-exp-2', details: 'Cha badam', expense_date: '2026-12-19', amount: 20, warnings: [] }
            ]
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    await card.previewRawText('Expenses today\nRishkaw-30\nCha badam -20');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].scheduleText, 'Expenses today\nRishkaw-30\nCha badam -20');
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), false, 'the preview opens');
    assert.equal(els['#cal-import-modal-title'].textContent, 'Preview Expenses');
    assert.equal(els['#btn-cal-import-add-expenses'].textContent, 'Add 2 Expenses');

    await card.previewRawText('   ');
    assert.equal(sent.length, 1, 'blank text is not sent to the server');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the preview sheet has one scrolling region so a long list never freezes the page', async () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  const modal = html.slice(html.indexOf('id="cal-import-modal"'), html.indexOf('id="toasts"'));
  const bodyOpen = modal.indexOf('class="cal-import-body"');
  assert.ok(bodyOpen > -1, 'the middle of the sheet is one container');
  assert.ok(modal.indexOf('class="cal-import-expenses"') > bodyOpen, 'expenses live inside it');
  assert.ok(modal.indexOf('id="cal-import-list"') > bodyOpen, 'so does the entry list');
  assert.ok(modal.indexOf('class="modal-foot"') > modal.indexOf('id="cal-import-list"'), 'the footer stays outside, pinned');
  assert.ok(modal.indexOf('class="cal-import-select-bar"') < bodyOpen, 'the header controls do not scroll away');

  // the container scrolls, its children do not try to scroll again
  const bodyRule = css.slice(css.indexOf('.cal-import-body {'), css.indexOf('.cal-import-body {') + 400);
  assert.match(bodyRule, /overflow-y:\s*auto/);
  assert.match(bodyRule, /min-height:\s*0/);
  const listRule = css.slice(css.indexOf('.cal-import-list {'), css.indexOf('.cal-import-list {') + 500);
  assert.match(listRule, /overflow:\s*visible/, 'the entry list no longer owns a scrollbar');
  assert.doesNotMatch(listRule, /overflow-y:\s*auto/);
});

test('an expense row looks like an entry row: tick, name, badge, then one muted line', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const fs = require('node:fs');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  const row = CalendarImportCard.expenseRowHtml({
    uid: 'msg-exp-1',
    details: 'Kfc',
    expense_date: '2026-12-31',
    amount: 154,
    raw: 'Kfc - 154',
    warnings: []
  });

  // the same bones as an entry row
  assert.match(row, /class="cal-import-row cal-import-exp-row"/);
  assert.match(row, /class="pdf-check"[\s\S]{0,220}class="cal-exp-check"/, 'a tick in the same place');
  assert.match(row, /data-exp-title>Kfc</, 'the name is the bold title');
  assert.match(row, /cal-import-badge new[^>]*>New</, 'with the same New badge');
  assert.match(row, /class="cal-import-edit-btn" data-exp-edit[^>]*>Edit</, 'and an Edit button');

  const meta = row.slice(row.indexOf('cal-import-row-meta'), row.indexOf('cal-import-edit-panel'));
  assert.match(meta, /data-exp-when>31 Dec 2026</, 'one muted line carries the date');
  assert.match(meta, /class="cal-import-fee-pill" data-exp-pill[^>]*>₹154</, 'and the amount pill');

  // the fields are not shouting from the row — they sit in the panel Edit opens
  const panel = row.slice(row.indexOf('class="cal-import-edit-panel"'));
  assert.match(panel, /^class="cal-import-edit-panel" data-exp-panel hidden/, 'it starts folded away');
  assert.match(panel, /<label>Details \*<\/label>[\s\S]{0,220}data-exp-field="details"/);
  assert.match(panel, /<label>Date \*<\/label>/);
  assert.match(panel, /<label>Amount \(₹\) \*<\/label>/);
  assert.match(panel, /form-grid cal-import-edit-form/, 'the panel uses the same form grid as the entry editor');

  assert.match(
    css,
    /\.cal-import-expenses \.btn \{[\s\S]{0,200}position:\s*sticky/,
    'the save button stays reachable while the list scrolls'
  );
});

test('an expenses-only preview hides the entry controls and adds from the footer', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-text': { value: '' },
    '#cal-import-range': { value: 'recent30' },
    '.cal-import-select-bar': { hidden: false },
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-text': { disabled: false },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: 'Import Selected' },
    '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: 'Add Expenses' },
    '#cal-import-expense-summary': { textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-expense-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...this.innerHTML.matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  const api = {
    async previewCalendarImport() {
      return {
        sourceLanguage: 'en',
        unrecognizedLines: [],
        counts: { new: 0, duplicates: 0, updated: 0, expenses: 1 },
        events: [],
        expenses: [{ uid: 'msg-exp-1', details: 'Kfc', expense_date: '2026-12-31', amount: 154, warnings: [] }]
      };
    }
  };
  try {
    const card = new CalendarImportCard({ api, actions: { notify() {}, notifyError() {}, dataChanged() {} } });
    await card.previewRawText('Expenses today\nKfc - 154');
    assert.equal(els['.cal-import-select-bar'].hidden, true, 'Select all / Clear mean nothing without entries');
    assert.equal(
      els['#btn-cal-import-apply'].hidden,
      false,
      'the footer button stays — it adds the expenses instead of importing entries'
    );
    assert.equal(els['#btn-cal-import-apply'].textContent, 'Add 1 Expense');
    assert.equal(els['#btn-cal-import-add-expenses'].hidden, false);
    assert.equal(els['#btn-cal-import-add-expenses'].textContent, 'Add 1 Expense');

    // the same modal reopens with entries and the controls come back
    api.previewCalendarImport = async () => ({
      sourceLanguage: 'en',
      unrecognizedLines: [],
      counts: { new: 1, duplicates: 0, updated: 0 },
      events: [{ uid: 'ev-1', status: 'new', title: 'Show', shoot_date: '2027-01-05', possibleDuplicate: false, sameDateEntries: [] }],
      expenses: []
    });
    await card.previewRawText('5 Jan 2027 — Show');
    assert.equal(els['.cal-import-select-bar'].hidden, false);
    assert.equal(els['#btn-cal-import-apply'].hidden, false, 'the import button is back');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('reading a pasted message shows a spinner, and Add Expenses is live afterwards', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-text': { value: '' },
    '#cal-import-range': { value: 'recent30' },
    '.cal-import-select-bar': { hidden: false },
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-text': { disabled: false },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: 'Import Selected' },
    '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: 'Add Expenses' },
    '#cal-import-expense-summary': { textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-expense-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...this.innerHTML.matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const card = new CalendarImportCard({
      api: {
        previewCalendarImport: async () => {
          await pending;
          return {
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 1 },
            events: [],
            expenses: [{ uid: 'msg-exp-1', details: 'Kfc', expense_date: '2026-12-31', amount: 154, warnings: [] }]
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    const settled = card.previewRawText('Expenses today\nKfc - 154');
    // the sheet answers the tap straight away
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), false, 'the sheet opens while reading');
    assert.match(els['#cal-import-list'].innerHTML, /cal-import-spinner/, 'a spinner says the message is being read');
    assert.match(els['#cal-import-list'].innerHTML, /Reading…/);
    assert.equal(els['.cal-import-select-bar'].hidden, true, 'no entry controls during the read');

    release();
    assert.equal(await settled, true);

    assert.doesNotMatch(els['#cal-import-list'].innerHTML, /cal-import-spinner/, 'the spinner gives way to the rows');
    assert.equal(
      els['#btn-cal-import-add-expenses'].disabled,
      false,
      'Add Expenses is tappable as soon as the rows appear (it used to stay greyed out and inert)'
    );
    assert.equal(els['#btn-cal-import-add-expenses'].textContent, 'Add 1 Expense');
    assert.equal(els['#cal-import-modal-title'].textContent, 'Preview Expenses');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('a failed read closes the sheet and keeps the text for another try', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  const errors = [];
  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          throw new Error('Server said no');
        }
      },
      actions: { notify() {}, notifyError: (m) => errors.push(m), dataChanged() {} }
    });
    assert.equal(await card.previewRawText('Rishkaw-30'), false, 'the caller is told the read failed');
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), true, 'the sheet closes again');
    assert.deepEqual(errors, ['Server said no']);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the + popup comes back when what it opened is dismissed, but not after a save', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const { closeOverlay, cancelOverlayClose, openOverlay } = await load('core/motion.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const overlay = () => {
    const values = new Set(['hidden']);
    return {
      classList: {
        add: (v) => values.add(v),
        remove: (v) => values.delete(v),
        contains: (v) => values.has(v)
      },
      addEventListener() {},
      firstElementChild: null
    };
  };
  const elements = {
    '#choose-entry-modal': overlay(),
    '#shoot-modal': overlay(),
    '#expense-modal': overlay(),
    '#cal-import-modal': overlay(),
    '#choose-entry-shoot-text': { value: '', addEventListener() {} },
    '#choose-entry-expense-text': { value: '', addEventListener() {} }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const opened = [];
    const chooser = new EntryChooser({
      actions: {
        newShoot: () => opened.push('shoot'),
        newExpense: () => opened.push('expense'),
        previewPastedMessage: () => opened.push('preview'),
        notifyError() {}
      }
    });
    chooser.mount();
    chooser.open();
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // pick Income → the chooser steps aside, the form opens
    chooser.chooseIncome();
    assert.deepEqual(opened, ['shoot']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true);

    // cancelling the form brings the chooser back
    openOverlay(elements['#shoot-modal']);
    closeOverlay(elements['#shoot-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false, 'back to the + popup');

    // …and picking Expense does the same
    chooser.chooseExpense();
    openOverlay(elements['#expense-modal']);
    closeOverlay(elements['#expense-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // the pasted-message preview too
    elements['#choose-entry-shoot-text'].value = '29 Dec 2026 — Sonarpur — Show';
    chooser.previewPasted('shoot');
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true);
    openOverlay(elements['#cal-import-modal']);
    closeOverlay(elements['#cal-import-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // but a save (which cancels the pending return) leaves the chooser closed
    chooser.chooseIncome();
    cancelOverlayClose(elements['#shoot-modal']);
    openOverlay(elements['#shoot-modal']);
    closeOverlay(elements['#shoot-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true, 'a saved entry returns to the list, not here');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('reading a pasted message shows a spinner, and Add Expenses is live afterwards', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-text': { value: '' },
    '#cal-import-range': { value: 'recent30' },
    '.cal-import-select-bar': { hidden: false },
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-text': { disabled: false },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: 'Import Selected' },
    '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: 'Add Expenses' },
    '#cal-import-expense-summary': { textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-expense-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...this.innerHTML.matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  try {
    const card = new CalendarImportCard({
      api: {
        previewCalendarImport: async () => {
          await pending;
          return {
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 1 },
            events: [],
            expenses: [{ uid: 'msg-exp-1', details: 'Kfc', expense_date: '2026-12-31', amount: 154, warnings: [] }]
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    const settled = card.previewRawText('Expenses today\nKfc - 154');
    // the sheet answers the tap straight away
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), false, 'the sheet opens while reading');
    assert.match(els['#cal-import-list'].innerHTML, /cal-import-spinner/, 'a spinner says the message is being read');
    assert.match(els['#cal-import-list'].innerHTML, /Reading…/);
    assert.equal(els['.cal-import-select-bar'].hidden, true, 'no entry controls during the read');

    release();
    assert.equal(await settled, true);

    assert.doesNotMatch(els['#cal-import-list'].innerHTML, /cal-import-spinner/, 'the spinner gives way to the rows');
    assert.equal(
      els['#btn-cal-import-add-expenses'].disabled,
      false,
      'Add Expenses is tappable as soon as the rows appear (it used to stay greyed out and inert)'
    );
    assert.equal(els['#btn-cal-import-add-expenses'].textContent, 'Add 1 Expense');
    assert.equal(els['#cal-import-modal-title'].textContent, 'Preview Expenses');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('a failed read closes the sheet and keeps the text for another try', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  const errors = [];
  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          throw new Error('Server said no');
        }
      },
      actions: { notify() {}, notifyError: (m) => errors.push(m), dataChanged() {} }
    });
    assert.equal(await card.previewRawText('Rishkaw-30'), false, 'the caller is told the read failed');
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), true, 'the sheet closes again');
    assert.deepEqual(errors, ['Server said no']);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the + popup comes back when what it opened is dismissed, but not after a save', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const { closeOverlay, cancelOverlayClose, openOverlay } = await load('core/motion.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const overlay = () => {
    const values = new Set(['hidden']);
    return {
      classList: {
        add: (v) => values.add(v),
        remove: (v) => values.delete(v),
        contains: (v) => values.has(v)
      },
      addEventListener() {},
      firstElementChild: null
    };
  };
  const elements = {
    '#choose-entry-modal': overlay(),
    '#shoot-modal': overlay(),
    '#expense-modal': overlay(),
    '#cal-import-modal': overlay(),
    '#choose-entry-shoot-text': { value: '', addEventListener() {} },
    '#choose-entry-expense-text': { value: '', addEventListener() {} }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const opened = [];
    const chooser = new EntryChooser({
      actions: {
        newShoot: () => opened.push('shoot'),
        newExpense: () => opened.push('expense'),
        previewPastedMessage: () => opened.push('preview'),
        notifyError() {}
      }
    });
    chooser.mount();
    chooser.open();
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // pick Income → the chooser steps aside, the form opens
    chooser.chooseIncome();
    assert.deepEqual(opened, ['shoot']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true);

    // cancelling the form brings the chooser back
    openOverlay(elements['#shoot-modal']);
    closeOverlay(elements['#shoot-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false, 'back to the + popup');

    // …and picking Expense does the same
    chooser.chooseExpense();
    openOverlay(elements['#expense-modal']);
    closeOverlay(elements['#expense-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // the pasted-message preview too
    elements['#choose-entry-shoot-text'].value = '29 Dec 2026 — Sonarpur — Show';
    chooser.previewPasted('shoot');
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true);
    openOverlay(elements['#cal-import-modal']);
    closeOverlay(elements['#cal-import-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false);

    // but a save (which cancels the pending return) leaves the chooser closed
    chooser.chooseIncome();
    cancelOverlayClose(elements['#shoot-modal']);
    openOverlay(elements['#shoot-modal']);
    closeOverlay(elements['#shoot-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), true, 'a saved entry returns to the list, not here');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('dismissing the sheet while it is still reading does not let the reply reopen it', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const modal = {
    classList: {
      values: new Set(['hidden']),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); }
    },
    firstElementChild: null
  };
  const els = {
    '#cal-import-modal': modal,
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': { innerHTML: '', querySelectorAll: () => [] }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          await pending;
          return { sourceLanguage: 'en', unrecognizedLines: [], counts: { new: 0 }, events: [], expenses: [] };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    const settled = card.previewRawText('Rishkaw-30');
    card.closePreview(); // the user gives up waiting
    release();
    assert.equal(await settled, false);
    assert.equal(modal.classList.contains('hidden'), true, 'the dismissed sheet stays dismissed');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('each + popup box asks the server for its own half of the message', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const elements = {
    '#choose-entry-modal': { classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {} },
    '#shoot-modal': { classList: { add() {}, remove() {}, contains: () => true } },
    '#expense-modal': { classList: { add() {}, remove() {}, contains: () => true } },
    '#cal-import-modal': { classList: { add() {}, remove() {}, contains: () => true } },
    '#choose-entry-shoot-text': { value: '31/12/27 xyz 1000' },
    '#choose-entry-expense-text': { value: 'Kfc 154' }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: () => []
    }
  });

  const sent = [];
  try {
    const chooser = new EntryChooser({
      actions: {
        previewPastedMessage: (raw, mode) => sent.push({ raw, mode }),
        newShoot() {},
        newExpense() {},
        notifyError() {}
      }
    });
    chooser.mount();

    chooser.previewPasted('shoot');
    chooser.previewPasted('expense');
    assert.deepEqual(sent, [
      { raw: '31/12/27 xyz 1000', mode: 'entries' },
      { raw: 'Kfc 154', mode: 'expenses' }
    ]);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('the preview keeps to the box it came from and says so', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-expense-summary': { textContent: '' },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '#cal-import-expense-list': { innerHTML: '', querySelectorAll: () => [] },
    '.cal-import-select-bar': { hidden: false },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  const sent = [];
  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport(payload) {
          sent.push(payload);
          return {
            mode: payload.mode,
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 0 },
            events: [],
            expenses: []
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    await card.previewRawText('31/12/27 xyz 1000', { mode: 'entries' });
    assert.equal(sent[0].mode, 'entries');
    assert.equal(els['#cal-import-modal-title'].textContent, 'Preview Shooting Entries');
    assert.match(els['#cal-import-list'].innerHTML, /No dated entries found/, 'an entries-only read does not invent expenses');

    await card.previewRawText('Kfc 154', { mode: 'expenses' });
    assert.equal(sent[1].mode, 'expenses');
    assert.equal(els['#cal-import-modal-title'].textContent, 'Preview Expenses');
    assert.match(els['#cal-import-list'].innerHTML, /No expenses found/);
    assert.match(
      els['#cal-import-summary'].textContent,
      /Nothing readable as an expense/,
      'the summary says outright that nothing could be added'
    );
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('an expense row cannot spill past the right edge', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const fs = require('node:fs');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  // Nothing sits side by side in the row any more, so the old field-pinning
  // fight with the global `input { width: 100% }` rule is gone with it.
  const row = CalendarImportCard.expenseRowHtml({
    uid: 'msg-exp-1',
    details: 'A rather long expense description that must wrap inside the card',
    expense_date: '2026-12-31',
    amount: 1540,
    warnings: []
  });
  assert.match(row, /class="cal-import-row cal-import-exp-row"/, 'the row is the shared entry-row layout');
  assert.doesNotMatch(row, /cal-exp-line|cal-exp-body|cal-exp-meta/, 'no hand-tuned side-by-side fields');
  assert.doesNotMatch(css, /\.cal-exp-(line|body|meta|details|amount|date)\b/, 'and no orphaned rules for them');

  // every shrinkable box is allowed to shrink
  assert.match(css, /\.cal-import-row-body \{[^}]*min-width:\s*0/, 'the row body may shrink');
  assert.match(css, /\.cal-import-row-main \{[^}]*width:\s*100%/, 'the tick + body span the row');
  assert.match(css, /\.cal-import-row-meta \{[^}]*flex-wrap:\s*wrap/, 'the meta line wraps instead of overflowing');
  const form = css.slice(css.indexOf('.cal-import-edit-form {'), css.indexOf('.cal-import-edit-form {') + 400);
  assert.match(form, /min-width:\s*0/, 'the editor fields may shrink');
});

test('closing the preview brings the + popup back with the text still in the box', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const { closeOverlay, openOverlay } = await load('core/motion.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const overlay = () => {
    const values = new Set(['hidden']);
    return {
      classList: {
        add: (v) => values.add(v),
        remove: (v) => values.delete(v),
        contains: (v) => values.has(v)
      },
      addEventListener() {},
      firstElementChild: null
    };
  };
  const elements = {
    '#choose-entry-modal': overlay(),
    '#shoot-modal': overlay(),
    '#expense-modal': overlay(),
    '#cal-import-modal': overlay(),
    '#choose-entry-shoot-text': { value: '', addEventListener() {} },
    '#choose-entry-expense-text': { value: '', addEventListener() {} }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const chooser = new EntryChooser({
      actions: {
        previewPastedMessage: async () => true,
        newShoot() {},
        newExpense() {},
        notifyError() {}
      }
    });
    chooser.mount();

    elements['#choose-entry-expense-text'].value = 'Ssh 28\nDndn 88';
    chooser.open();
    chooser.previewPasted('expense');
    await Promise.resolve(); // let any pending promise handlers run
    assert.equal(elements['#choose-entry-expense-text'].value, 'Ssh 28\nDndn 88', 'reading does not eat the text');

    // the preview opens, is closed again — the popup returns with the text intact
    openOverlay(elements['#cal-import-modal']);
    closeOverlay(elements['#cal-import-modal']);
    assert.equal(elements['#choose-entry-modal'].classList.contains('hidden'), false, 'back to the + popup');
    assert.equal(elements['#choose-entry-expense-text'].value, 'Ssh 28\nDndn 88', 'and the message is still there to edit');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('a payment written on the line reaches the preview row', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const els = {
    '#cal-import-modal-title': { textContent: '' },
    '#cal-import-summary': { textContent: '' },
    '#cal-import-unparsed': { hidden: true, innerHTML: '' },
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '' },
    '#cal-import-expenses': { hidden: true },
    '#cal-import-list': {
      innerHTML: '',
      querySelectorAll(selector) {
        if (selector !== 'input.cal-exp-check:checked') return [];
        return [...String(this.innerHTML).matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
          checked: true,
          dataset: { expUid: m[1] },
          closest: () => ({ dataset: { expUid: m[1] } })
        }));
      }
    },
    '.cal-import-select-bar': { hidden: false },
    '#cal-import-modal': {
      classList: {
        values: new Set(['hidden']),
        add(v) { this.values.add(v); },
        remove(v) { this.values.delete(v); },
        contains(v) { return this.values.has(v); }
      }
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => []
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'entries',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              {
                uid: 'wa-djdj',
                status: 'new',
                title: 'djdj',
                shoot_date: '2027-01-31',
                end_date: null,
                start_time: null,
                end_time: null,
                venue: null,
                notes: null,
                fee: 7000,
                possibleDuplicate: false,
                sameDateEntries: []
              }
            ],
            expenses: []
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    await card.previewRawText('31/01 djdj 7000', { mode: 'entries' });
    const html = els['#cal-import-list'].innerHTML;
    assert.match(html, /data-row-title>djdj</, 'the title has no year in brackets');
    assert.match(html, /data-fee-pill>₹7,000</, 'the ₹7,000 from the line is shown on the row');
    assert.match(html, /data-edit-field="fee" value="7000"/, 'and sits in the Payment Amount field');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

// --- the sheet after a read: rows where the user can see them, and the way out

const importHost = () => ({
  innerHTML: '',
  querySelectorAll(selector) {
    const html = String(this.innerHTML);
    if (selector === 'input.cal-exp-check:checked') {
      return [...html.matchAll(/class="cal-exp-check" data-exp-uid="([^"]+)"/g)].map((m) => ({
        checked: true,
        dataset: { expUid: m[1] },
        closest: () => ({
          dataset: { expUid: m[1] },
          classList: { add() {} },
          querySelector: () => null
        })
      }));
    }
    if (selector === 'input.cal-import-check:checked') {
      return [...html.matchAll(/class="cal-import-check" data-uid="([^"]+)"/g)].map((m) => ({
        checked: true,
        dataset: { uid: m[1] }
      }));
    }
    return [];
  }
});

const withImportDocument = (els, run) =>
  (async () => {
    const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
        body: { classList: { add() {}, remove() {}, toggle() {} } },
        createElement: () => ({
          className: '',
          id: '',
          setAttribute() {},
          set innerHTML(value) { this.html = value; },
          get innerHTML() { return this.html || ''; },
          remove() { this.removed = true; }
        }),
        querySelector: (sel) => els[sel] || null,
        querySelectorAll: () => []
      }
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { matchMedia: () => ({ matches: true }) }
    });
    try {
      await run();
    } finally {
      if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
      else delete globalThis.document;
      if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
      else delete globalThis.window;
    }
  })();

const importEls = () => {
  const modal = {
    appended: [],
    appendChild(node) { this.appended.push(node); },
    classList: {
      values: new Set(),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); }
    }
  };
  const sheet = { appended: [], appendChild(node) { this.appended.push(node); } };
  modal.querySelector = (sel) => (sel === '.modal' ? sheet : null);
  return {
    els: {
      '.cal-import-select-bar': { hidden: false },
      '#cal-import-modal-title': { textContent: '' },
      '#cal-import-summary': { textContent: '' },
      '#cal-import-unparsed': { hidden: true, innerHTML: '' },
      '#cal-import-expenses': { hidden: true },
      '#cal-import-expense-list': importHost(),
      '#cal-import-expense-summary': { textContent: '' },
      '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: 'Add Expenses' },
      '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: 'Import Selected' },
      '#cal-import-list': importHost(),
      '#cal-import-modal': modal
    },
    sheet
  };
};

test('an expenses-only read puts its rows in the list, not behind an empty note', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els, sheet } = importEls();

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'expenses',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 2 },
            events: [],
            expenses: [
              { uid: 'e1', details: 'Ghh', expense_date: '2026-12-31', amount: 43, warnings: [] },
              { uid: 'e2', details: 'Hhg', expense_date: '2026-12-31', amount: 45, warnings: [] }
            ]
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    await card.previewRawText('Ghh 43\nHhg 45', { mode: 'expenses' });

    assert.match(els['#cal-import-list'].innerHTML, /data-exp-uid="e1"/, 'the expense rows are in the list');
    assert.match(els['#cal-import-list'].innerHTML, /Ghh/);
    assert.doesNotMatch(
      els['#cal-import-list'].innerHTML,
      /No new entries in this message/,
      'no note pointing at rows that are not on screen'
    );
    assert.equal(els['#cal-import-expenses'].hidden, true, 'the duplicate block stays folded away');
    assert.equal(els['#btn-cal-import-apply'].textContent, 'Add 2 Expenses', 'the footer button does the work');
    assert.equal(sheet.appended.length, 0);
  });
});

test('a finished entry import ticks, closes and goes home', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els, sheet, modal } = (() => {
    const out = importEls();
    return { ...out, modal: out.els['#cal-import-modal'] };
  })();
  const left = { homes: 0, reopened: [] };
  const calls = [];

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'entries',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              {
                uid: 'wa-1',
                status: 'new',
                title: 'djdj',
                shoot_date: '2027-01-31',
                possibleDuplicate: false,
                sameDateEntries: []
              }
            ],
            expenses: []
          };
        },
        async applyCalendarImport(payload) {
          calls.push({ payload, veils: modal.appended.map((node) => node.className) });
          return { added: 1, updated: 0, configured: false, sourceUrl: null, lastSyncedAt: null, lastSummary: {} };
        }
      },
      actions: {
        notify() {},
        notifyError() {},
        dataChanged: async () => {},
        goHome: () => { left.homes += 1; },
        reopenPasteChooser: (arg) => left.reopened.push(arg)
      }
    });

    await card.previewRawText('31/01 djdj 7000', { mode: 'entries' });
    await card.applySelected();
  });

  assert.equal(calls.length, 1, 'the import was sent once');
  assert.ok(
    calls[0].veils.includes('cal-import-working'),
    'a loader covers the whole popup while the entries are being written'
  );
  assert.equal(sheet.appended.length, 1, 'a tick is drawn over the sheet');
  assert.match(sheet.appended[0].html, /cal-import-tick/, 'the tick is the drawn checkmark');
  assert.deepEqual(left.reopened, [], 'nothing was left unread, so no popup comes back');
  assert.equal(left.homes, 1, 'and the app goes home');
});

test('a partial import comes back to the + popup carrying only the lines it could not read', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els } = importEls();
  const left = { homes: 0, reopened: [] };

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'entries',
            sourceLanguage: 'en',
            unrecognizedLines: [
              { lineNumber: 2, text: 'Hh43', reason: 'Just an amount' },
              { lineNumber: 3, text: 'Hhg 45', reason: 'No date found' }
            ],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              {
                uid: 'wa-1',
                status: 'new',
                title: 'djdj',
                shoot_date: '2027-01-31',
                possibleDuplicate: false,
                sameDateEntries: []
              }
            ],
            expenses: []
          };
        },
        async applyCalendarImport() {
          return { added: 1, updated: 0, configured: false, sourceUrl: null, lastSyncedAt: null, lastSummary: {} };
        }
      },
      actions: {
        notify() {},
        notifyError() {},
        dataChanged: async () => {},
        goHome: () => { left.homes += 1; },
        reopenPasteChooser: (arg) => left.reopened.push(arg)
      }
    });

    await card.previewRawText('31/01 djdj 7000\nHh43\nHhg 45', { mode: 'entries' });
    await card.applySelected();
  });

  assert.equal(left.homes, 0, 'a half-done import does not jump home');
  assert.equal(left.reopened.length, 1, 'the + popup comes back');
  assert.equal(left.reopened[0].mode, 'entries', 'in the same box it was read from');
  assert.equal(left.reopened[0].text, 'Hh43\nHhg 45', 'holding only the text that was left behind');
});

test('the + popup can be reopened with one box already filled', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const modal = {
    classList: {
      values: new Set(['hidden']),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); }
    },
    addEventListener() {}
  };
  const shoot = { value: 'old shooting text' };
  const expense = { value: '' };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) =>
        sel === '#choose-entry-modal'
          ? modal
          : sel === '#choose-entry-shoot-text'
            ? shoot
            : sel === '#choose-entry-expense-text'
              ? expense
              : null,
      querySelectorAll: () => []
    }
  });
  try {
    const chooser = new EntryChooser({ actions: { notifyError() {} } });

    chooser.openWith('expense', 'Kfc');
    assert.equal(expense.value, 'Kfc', 'the expense box takes the text');
    assert.equal(shoot.value, 'old shooting text', 'the other box is left alone');
    assert.equal(modal.classList.contains('hidden'), false, 'and the popup is on screen');

    chooser.close();
    chooser.openWith('shoot', 'Hh43\nHhg 45');
    assert.equal(shoot.value, 'Hh43\nHhg 45');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('the two paste boxes are tinted: green for entries, red for expenses', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  assert.match(html, /class="choose-entry-paste shoot"[\s\S]{0,260}id="choose-entry-shoot-text"/);
  assert.match(html, /class="choose-entry-paste expense"[\s\S]{0,260}id="choose-entry-expense-text"/);

  const shootRule = css.slice(css.indexOf('.choose-entry-paste.shoot {'), css.indexOf('.choose-entry-paste.shoot {') + 200);
  assert.match(shootRule, /rgba\(34,\s*197,\s*94/, 'a green wash on the shooting box');
  const expenseRule = css.slice(css.indexOf('.choose-entry-paste.expense {'), css.indexOf('.choose-entry-paste.expense {') + 200);
  assert.match(expenseRule, /rgba\(239,\s*68,\s*68/, 'a red wash on the expense box');
});

test('the footer button adds an expenses-only read through the expense API', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els } = importEls();
  const created = [];
  const left = { homes: 0, reopened: [] };
  let notices = [];

  await withImportDocument(els, async () => {
    // the rows carry their editable fields, like the real ones
    const rowHtml = () =>
      '<div class="cal-import-exp-row" data-exp-row>' +
      '<input type="checkbox" class="cal-exp-check" data-exp-uid="e1" checked>' +
      '<input data-exp-field="details" value="Ghh">' +
      '<input data-exp-field="expense_date" value="2026-12-31">' +
      '<input data-exp-field="amount" value="43">' +
      '</div>';
    els['#cal-import-list'].querySelectorAll = (selector) => {
      if (selector !== 'input.cal-exp-check:checked') return [];
      const row = {
        classList: { add() {} },
        querySelector(sel) {
          const field = sel.match(/\[data-exp-field="([^"]+)"\]/);
          if (!field) return null;
          return { value: { details: 'Ghh', expense_date: '2026-12-31', amount: '43' }[field[1]] };
        }
      };
      return [{ checked: true, dataset: { expUid: 'e1' }, closest: () => row }];
    };

    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'expenses',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 1 },
            events: [],
            expenses: [{ uid: 'e1', details: 'Ghh', expense_date: '2026-12-31', amount: 43, warnings: [] }]
          };
        },
        async createExpense(payload) {
          created.push(payload);
          return {};
        }
      },
      actions: {
        notify: (message) => notices.push(message),
        notifyError() {},
        dataChanged: async () => {},
        goHome: () => { left.homes += 1; },
        reopenPasteChooser: (arg) => left.reopened.push(arg)
      }
    });

    els['#cal-import-list'].innerHTML = rowHtml();
    await card.previewRawText('Ghh 43', { mode: 'expenses' });
    await card.applySelected();
  });

  assert.deepEqual(created, [{ details: 'Ghh', expense_date: '2026-12-31', amount: 43 }], 'saved once');
  assert.ok(notices.includes('Added 1 expense.'), 'and said so');
  assert.equal(left.homes, 1, 'then home');
  assert.deepEqual(left.reopened, []);
});

test('a half-done import hands the popup back at once, without waiting on the refresh', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els, sheet } = importEls();
  const left = { reopened: [], homes: 0 };
  let refreshStarted = 0;

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'entries',
            sourceLanguage: 'en',
            unrecognizedLines: [{ lineNumber: 2, text: 'Hh43', reason: 'No date found' }],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              {
                uid: 'wa-1',
                status: 'new',
                title: 'djdj',
                shoot_date: '2027-01-31',
                possibleDuplicate: false,
                sameDateEntries: []
              }
            ],
            expenses: []
          };
        },
        async applyCalendarImport() {
          return { added: 1, updated: 0, configured: false, sourceUrl: null, lastSyncedAt: null, lastSummary: {} };
        }
      },
      actions: {
        notify() {},
        notifyError() {},
        // a refresh that never finishes must not hold the popup back
        dataChanged: () => {
          refreshStarted += 1;
          return new Promise(() => {});
        },
        goHome: () => { left.homes += 1; },
        reopenPasteChooser: (arg) => left.reopened.push(arg)
      }
    });

    await card.previewRawText('31/01 djdj 7000\nHh43', { mode: 'entries' });
    await card.applySelected();

    assert.equal(left.reopened.length, 1, 'the popup is back before the refresh lands');
    assert.equal(els['#cal-import-modal'].classList.contains('hidden'), true, 'the sheet is gone, not sliding');
    assert.equal(sheet.appended.length, 0, 'no tick animation in the way of the popup');
  });

  assert.equal(left.homes, 0);
  assert.equal(refreshStarted, 1, 'the refresh still runs, just behind the popup');
});

test('a tick stays ticked while its expense is being saved', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els } = importEls();
  const check = { checked: true };
  const row = {
    classList: { add() {} },
    querySelector(sel) {
      if (sel === 'input.cal-exp-check') return check;
      const field = sel.match(/\[data-exp-field="([^"]+)"\]/);
      if (!field) return null;
      return { value: { details: 'Ghh', expense_date: '2026-12-31', amount: '43' }[field[1]] };
    }
  };
  els['#cal-import-list'].querySelectorAll = (selector) =>
    selector === 'input.cal-exp-check:checked' ? [{ checked: true, dataset: { expUid: 'e1' }, closest: () => row }] : [];

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'expenses',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 0, duplicates: 0, updated: 0, expenses: 1 },
            events: [],
            expenses: [{ uid: 'e1', details: 'Ghh', expense_date: '2026-12-31', amount: 43, warnings: [] }]
          };
        },
        createExpense: async () => ({})
      },
      actions: { notify() {}, notifyError() {}, dataChanged: async () => {}, goHome() {}, reopenPasteChooser() {} }
    });

    await card.previewRawText('Ghh 43', { mode: 'expenses' });
    await card.applySelected();
  });

  assert.equal(check.checked, true, 'the row keeps its tick from the moment it is saved');
});

test('the working veil sits over the whole popup', () => {
  const fs = require('node:fs');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');
  const card = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app', 'ui', 'calendar-import-card.js'), 'utf8');

  const rule = css.slice(css.indexOf('.cal-import-working {'), css.indexOf('.cal-import-working {') + 400);
  assert.match(rule, /position:\s*absolute/);
  assert.match(rule, /inset:\s*0/, 'it covers the sheet from corner to corner');
  assert.match(rule, /z-index:\s*40/, 'and sits above the rows and the footer');
  assert.match(card, /veil\.className = 'cal-import-working'/, 'the sheet adds it while it works');
  assert.match(card, /#clearWorking\(\)/, 'and takes it down again');
});

test('an added message leaves its box empty for the next + tap', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const modal = {
    classList: {
      values: new Set(['hidden']),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); }
    },
    addEventListener() {}
  };
  const shoot = { value: '31/01 djdj 7000' };
  const expense = { value: 'Ghh 43' };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) =>
        sel === '#choose-entry-modal'
          ? modal
          : sel === '#choose-entry-shoot-text'
            ? shoot
            : sel === '#choose-entry-expense-text'
              ? expense
              : null,
      querySelectorAll: () => []
    }
  });
  try {
    const chooser = new EntryChooser({ actions: { notifyError() {} } });

    chooser.clearRead('entries');
    assert.equal(shoot.value, '', 'the shooting box is empty');
    assert.equal(expense.value, 'Ghh 43', 'the expense box is untouched');

    shoot.value = 'again';
    chooser.clearRead('expenses');
    assert.equal(shoot.value, 'again');
    assert.equal(expense.value, '', 'the expense box is empty');

    chooser.clearRead('both');
    assert.equal(shoot.value, '');

    // and an empty box shows its example text again
    assert.equal(chooser.pastedText('shoot'), '');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('a fully added message clears its box, a half-added one keeps the leftovers', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');

  const runImport = async (unrecognizedLines) => {
    const { els } = importEls();
    const cleared = [];
    const reopened = [];
    await withImportDocument(els, async () => {
      const card = new CalendarImportCard({
        api: {
          async previewCalendarImport() {
            return {
              mode: 'entries',
              sourceLanguage: 'en',
              unrecognizedLines,
              counts: { new: 1, duplicates: 0, updated: 0 },
              events: [
                {
                  uid: 'wa-1',
                  status: 'new',
                  title: 'djdj',
                  shoot_date: '2027-01-31',
                  possibleDuplicate: false,
                  sameDateEntries: []
                }
              ],
              expenses: []
            };
          },
          async applyCalendarImport() {
            return { added: 1, updated: 0, configured: false, sourceUrl: null, lastSyncedAt: null, lastSummary: {} };
          }
        },
        actions: {
          notify() {},
          notifyError() {},
          dataChanged: async () => {},
          goHome() {},
          reopenPasteChooser: (arg) => reopened.push(arg),
          clearPastedBox: (mode) => cleared.push(mode)
        }
      });
      await card.previewRawText('31/01 djdj 7000', { mode: 'entries' });
      await card.applySelected();
    });
    return { cleared, reopened };
  };

  const clean = await runImport([]);
  assert.deepEqual(clean.cleared, ['entries'], 'the box the message came from is emptied');

  const partial = await runImport([{ lineNumber: 2, text: 'Hh43', reason: 'No date found' }]);
  assert.deepEqual(partial.cleared, [], 'nothing is thrown away while something is left to fix');
  assert.deepEqual(partial.reopened, [{ mode: 'entries', text: 'Hh43' }], 'the popup gets the leftovers instead');
});

test('the inline editor offers the same fields as the New Entry form', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const { els } = importEls();

  await withImportDocument(els, async () => {
    const card = new CalendarImportCard({
      api: {
        async previewCalendarImport() {
          return {
            mode: 'entries',
            sourceLanguage: 'en',
            unrecognizedLines: [],
            counts: { new: 1, duplicates: 0, updated: 0 },
            events: [
              {
                uid: 'wa-1',
                status: 'new',
                title: 'sndn',
                shoot_date: '2027-01-31',
                fee: 777,
                coordinator: 'Simanta da',
                possibleDuplicate: false,
                sameDateEntries: []
              }
            ],
            expenses: []
          };
        }
      },
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });

    card.populate({ coordinators: [{ name: 'Amit da' }, { name: 'Simanta da' }] });
    await card.previewRawText('31/01 sndn 777', { mode: 'entries' });
    const html = els['#cal-import-list'].innerHTML;

    // the five fields the New Entry form shows first, in its order
    const order = ['Title *', 'Date *', 'Expected Income (₹)', 'Coordinator', 'Status'];
    let cursor = -1;
    for (const label of order) {
      const at = html.indexOf(`<label>${label}</label>`);
      assert.ok(at > cursor, `${label} comes after the field before it`);
      cursor = at;
    }

    assert.match(html, /<select data-edit-field="coordinator">/, 'coordinator is a picker, not a bare text box');
    assert.match(html, /— none —/, 'with a way to clear it');
    assert.match(html, /value="Simanta da" selected/, 'and the event\'s own coordinator chosen');
    assert.match(html, /<option value="Amit da"/, 'the account\'s coordinators are offered too');
    assert.match(html, /<select data-edit-field="status">/);

    // everything else sits under More Details
    const details = html.slice(html.indexOf('class="field span-2 more-details"'));
    for (const label of ['Start Time', 'End Time', 'End Date', 'Venue', 'Notes']) {
      assert.ok(details.includes(`<label>${label}</label>`), `${label} lives under More Details`);
    }
    assert.match(details, /<summary>More Details<\/summary>/);
  });
});

test('the confirmation card is a designed dialog, not a bare box', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app', 'ui', 'confirm-dialog.js'), 'utf8');

  const modal = html.slice(html.indexOf('id="confirm-modal"'), html.indexOf('id="drawer-backdrop"'));
  assert.match(modal, /class="confirm-head"[\s\S]{0,220}id="confirm-icon"/, 'an icon sits beside the question');
  assert.match(modal, /class="confirm-body"/);
  assert.match(modal, /class="modal-foot confirm-foot"/, 'the actions have their own footer');
  assert.doesNotMatch(modal, /class="modal-head"/, 'no plain modal header any more');

  const icon = css.slice(css.indexOf('.confirm-icon {'), css.indexOf('.confirm-icon {') + 320);
  assert.match(icon, /width: 44px/);
  assert.match(icon, /border-radius: 15px/);
  const danger = css.slice(css.indexOf('.confirm-foot .btn-danger {'), css.indexOf('.confirm-foot .btn-danger {') + 200);
  assert.match(danger, /background: var\(--red\)/, 'the destructive choice is the filled one');
  assert.match(danger, /color: #fff/);
  const foot = css.slice(css.indexOf('.confirm-foot {'), css.indexOf('.confirm-foot {') + 260);
  assert.match(foot, /min-height: 44px|flex: 1 1 0/);

  assert.match(js, /CONFIRM_ICONS/, 'each tone has its own drawing');
  assert.match(js, /#setTone\(tone\)|this\.#setTone\(tone\)/, 'ask() colours the dialog');
  assert.match(js, /#setTone\('money'\)/, 'a payment question gets the rupee disc');
});

test('the confirmation bolds the name being deleted, and cancelling resolves false', async () => {
  const { ConfirmDialog } = await load('ui/confirm-dialog.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const mk = (extra = {}) => ({
    textContent: '',
    innerHTML: '',
    hidden: true,
    value: '',
    dataset: {},
    handlers: {},
    classList: {
      set: new Set(['hidden']),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); }
    },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    focus() { this.focused = true; },
    querySelectorAll: () => [],
    ...extra
  });

  const dialogEl = mk();
  const els = {
    '#confirm-modal': mk({ querySelector: (sel) => (sel === '.confirm-dialog' ? dialogEl : null) }),
    '#confirm-title': mk(),
    '#confirm-message': mk(),
    '#confirm-icon': mk(),
    '#confirm-amount-wrap': mk(),
    '#confirm-amount-label': mk(),
    '#confirm-amount': mk(),
    '#confirm-error': mk(),
    '#confirm-cancel': mk(),
    '#confirm-accept': mk()
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      activeElement: { focus() {} }
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const dialog = new ConfirmDialog();
    dialog.mount();

    const answer = dialog.ask('Delete “djdj”? Its payments will be removed too.', {
      title: 'Delete this entry?',
      confirmLabel: 'Delete'
    });

    assert.equal(els['#confirm-title'].textContent, 'Delete this entry?');
    assert.match(els['#confirm-message'].innerHTML, /<b>“djdj”<\/b>/, 'the entry being deleted stands out');
    assert.equal(dialogEl.dataset.tone, 'danger', 'a delete reads as dangerous');
    assert.match(els['#confirm-icon'].innerHTML, /svg/, 'and carries its own icon');
    assert.equal(els['#confirm-accept'].textContent, 'Delete');
    assert.equal(els['#confirm-modal'].classList.contains('hidden'), false, 'the dialog is open');

    els['#confirm-cancel'].handlers.click();
    assert.equal(await answer, false, 'Cancel resolves false');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the entry drawer keeps its import bookkeeping to itself', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'public', 'js', 'app', 'ui', 'shoot-drawer.js'),
    'utf8'
  );
  assert.doesNotMatch(source, /Extra Fields/i, 'raw ical_* columns are not shown to the user');
  assert.doesNotMatch(source, /shoot\.extra/, 'nothing reads the import bag any more');
});

test('the + popup has no Cancel footer — the ✕ is the way out', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');
  const chooser = html.slice(html.indexOf('id="choose-entry-modal"'), html.indexOf('id="expense-modal"'));

  assert.doesNotMatch(chooser, /modal-foot/, 'the footer is gone');
  assert.doesNotMatch(chooser, />\s*Cancel\s*</, 'so is the Cancel button');
  assert.match(chooser, /class="btn popup-close" data-close/, 'the ✕ still closes it');
  assert.match(chooser, /id="btn-choose-income"[\s\S]*id="btn-choose-expense"/, 'the two options are the last thing on the sheet');

  const options = css.slice(css.indexOf('.choose-entry-options {'), css.indexOf('.choose-entry-options {') + 260);
  assert.match(options, /env\(safe-area-inset-bottom\)/, 'the options clear the home bar themselves now');
});

test('shutting the + popup itself throws the draft away', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });
  const modal = {
    handlers: {},
    classList: {
      values: new Set(['hidden']),
      add(v) { this.values.add(v); },
      remove(v) { this.values.delete(v); },
      contains(v) { return this.values.has(v); }
    },
    addEventListener(type, fn) { this.handlers[type] = fn; }
  };
  const closeButton = { dataset: { close: '' }, handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } };
  const shoot = { value: '23/12 dhdh 3333' };
  const expense = { value: 'Dh dh 33' };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) =>
        sel === '#choose-entry-modal'
          ? modal
          : sel === '#choose-entry-shoot-text'
            ? shoot
            : sel === '#choose-entry-expense-text'
              ? expense
              : null,
      querySelectorAll: (sel) =>
        String(sel).includes('[data-close]') ? [closeButton] : []
    }
  });
  try {
    const chooser = new EntryChooser({ actions: { notifyError() {} } });
    chooser.mount();
    chooser.open();

    closeButton.handlers.click();
    assert.equal(shoot.value, '', 'the shooting box is empty');
    assert.equal(expense.value, '', 'so is the expense box');
    assert.equal(modal.classList.contains('hidden'), true, 'and the popup is shut');

    // tapping the backdrop is the same thing
    shoot.value = 'again';
    modal.handlers.click({ target: { id: 'choose-entry-modal' } });
    assert.equal(shoot.value, '', 'a tap outside discards the draft too');

    // but coming back from the preview keeps it (that is the cancel path)
    shoot.value = '23/12 dhdh 3333';
    chooser.close();
    assert.equal(shoot.value, '23/12 dhdh 3333', 'a programmatic close leaves the text alone');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('Edit opens an expense row\'s fields and the summary follows what is typed', async () => {
  const { CalendarImportCard } = await load('ui/calendar-import-card.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  const fields = { details: 'Kfc', expense_date: '2026-12-31', amount: '154' };
  const panel = { hidden: true, querySelector: () => null };
  const title = { textContent: 'Kfc' };
  const when = { textContent: '31 Dec 2026' };
  const pill = { textContent: '₹154', hidden: false };
  const editBtn = {
    textContent: 'Edit',
    aria: {},
    setAttribute(name, value) { this.aria[name] = value; },
    classList: { contains: (cls) => cls === 'cal-import-edit-btn' },
    closest: (sel) => (sel === '.cal-import-exp-row' ? row : null)
  };
  const row = {
    querySelector(sel) {
      if (sel === '[data-exp-panel]') return panel;
      const field = String(sel).match(/\[data-exp-field="([^"]+)"\]/);
      if (field) return { value: fields[field[1]] };
      if (sel === '[data-exp-title]') return title;
      if (sel === '[data-exp-when]') return when;
      if (sel === '[data-exp-pill]') return pill;
      return null;
    },
    querySelectorAll: () => [editBtn]
  };

  const host = () => ({
    handlers: {},
    addEventListener(type, fn) {
      (this.handlers[type] = this.handlers[type] || []).push(fn);
    },
    fire(type, event) {
      for (const fn of this.handlers[type] || []) fn(event);
    },
    querySelectorAll: () => []
  });
  const list = host();
  const expList = host();
  const modal = Object.assign(host(), { classList: { contains: () => true } });
  const els = {
    '#calendar-import-card': host(),
    '#cal-import-modal': modal,
    '#cal-import-list': list,
    '#cal-import-expense-list': expList,
    '#btn-cal-import-apply': { disabled: true, hidden: false, textContent: '', addEventListener() {} },
    '#btn-cal-import-add-expenses': { disabled: true, hidden: false, textContent: '', addEventListener() {} }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => els[sel] || null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {}
    }
  });

  try {
    const card = new CalendarImportCard({
      api: {},
      actions: { notify() {}, notifyError() {}, dataChanged() {} }
    });
    card.mount();

    // Edit opens the fields
    list.fire('click', {
      target: { closest: (sel) => (sel === '[data-exp-edit]' ? editBtn : null) },
      preventDefault() {},
      stopPropagation() {}
    });
    assert.equal(panel.hidden, false, 'the fields open under the row');
    assert.equal(editBtn.textContent, 'Done', 'the button becomes Done');
    assert.equal(editBtn.aria['aria-expanded'], 'true');

    // typing keeps the row's summary honest
    fields.details = 'Kfc bucket';
    fields.amount = '999';
    list.fire('input', { target: { dataset: { expField: 'amount' }, closest: () => row } });
    assert.equal(title.textContent, 'Kfc bucket');
    assert.equal(pill.textContent, '₹999');
    assert.equal(pill.hidden, false);

    fields.amount = '';
    list.fire('change', { target: { dataset: { expField: 'amount' }, closest: () => row } });
    assert.equal(pill.hidden, true, 'no amount, no pill');

    // and the same handlers are wired on the expenses block
    assert.ok((expList.handlers.click || []).length, 'the expenses block wires the same click handler');
    assert.ok((expList.handlers.input || []).length, 'and the same input handler');
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
  }
});

test('the "viewing as" banner is one slim line: whose data, and the way back', () => {
  const fs = require('node:fs');
  const js = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app', 'main.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');

  assert.match(js, /Viewing \$\{escapeHtml\(name\)\}'s data</, 'the banner names the account and nothing more');
  assert.doesNotMatch(js, /new shoots and edits are saved to/, 'the long explanation is gone');
  assert.doesNotMatch(js, /saved to \$\{name\}'s account/, 'and its second clause with it');

  const text = css.slice(css.indexOf('.viewing-banner-text {'), css.indexOf('.viewing-banner-text {') + 400);
  assert.match(text, /white-space:\s*nowrap/, 'a long name is elided, not wrapped onto three lines');
  assert.match(text, /text-overflow:\s*ellipsis/);
  const banner = css.slice(css.indexOf('.viewing-banner {'), css.indexOf('.viewing-banner {') + 320);
  assert.match(banner, /justify-content:\s*space-between/);
  assert.match(banner, /padding:\s*5px 14px/, 'compact padding');
  assert.match(banner, /min-height:\s*34px/);
});

test('the app is locked to one scale', async () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8');
  const login = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'login.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'css', 'app.css'), 'utf8');
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'js', 'app', 'main.js'), 'utf8');

  for (const [page, source] of [['index.html', html], ['login.html', login]]) {
    const meta = source.match(/<meta name="viewport" content="([^"]+)"/);
    assert.ok(meta, `${page} has a viewport tag`);
    assert.match(meta[1], /user-scalable=no/, `${page} refuses pinch zoom`);
    assert.match(meta[1], /maximum-scale=1/, `${page} caps the scale at 1`);
    assert.match(meta[1], /width=device-width/);
  }

  const reset = css.slice(0, css.indexOf(':root {'));
  assert.match(reset, /html \{[^}]*touch-action:\s*pan-x pan-y/, 'touch-action rules out pinch and double-tap zoom');
  assert.match(reset, /-webkit-text-size-adjust:\s*100%/, 'and no text inflation either');
  assert.match(main, /lockZoom\(\)/, 'main.js installs the iOS gesture guard');

  // the guard itself
  const { lockZoom } = await load('core/zoom-lock.js');
  const fired = [];
  const doc = {
    addEventListener(type, handler) { fired.push(['add', type]); },
    removeEventListener(type) { fired.push(['remove', type]); }
  };
  const unlock = lockZoom(doc);
  const types = fired.filter(([kind]) => kind === 'add').map(([, type]) => type);
  for (const type of ['gesturestart', 'gesturechange', 'gestureend', 'touchmove', 'dblclick']) {
    assert.ok(types.includes(type), `${type} is watched`);
  }
  unlock();
  assert.ok(fired.some(([kind, type]) => kind === 'remove' && type === 'touchmove'), 'and can be undone');

  // two fingers down is cancelled, one finger scrolls
  let prevented = 0;
  const listeners = {};
  lockZoom({ addEventListener(type, handler) { listeners[type] = handler; }, removeEventListener() {} });
  const event = (touches) => ({ touches, preventDefault: () => (prevented += 1) });
  listeners.touchmove(event([{}, {}]));
  assert.equal(prevented, 1, 'a pinch is cancelled');
  listeners.touchmove(event([{}]));
  assert.equal(prevented, 1, 'a normal scroll is left alone');
  listeners.gesturestart(event([]));
  assert.equal(prevented, 2, 'iOS gesture events are cancelled too');
});

test('the + popup can be dictated into, in English or Bengali', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const classList = () => {
    const values = new Set();
    return {
      values,
      add: (v) => values.add(v),
      remove: (v) => values.delete(v),
      contains: (v) => values.has(v),
      toggle: (v, on) => (on ? values.add(v) : values.delete(v))
    };
  };
  const makeEl = (extra = {}) => {
    const handlers = new Map();
    return {
      handlers,
      classList: classList(),
      setAttribute(name, value) { this[name] = value; },
      addEventListener(type, fn) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      fire(type, event) {
        (handlers.get(type) || []).forEach((fn) => fn(event));
      },
      ...extra
    };
  };

  const micShoot = makeEl({ dataset: { micKind: 'shoot' }, hidden: false, title: '' });
  const micExpense = makeEl({ dataset: { micKind: 'expense' }, hidden: false, title: '' });
  const langEnglish = makeEl({ dataset: { speechLang: 'en-IN' }, hidden: false });
  const langBengali = makeEl({ dataset: { speechLang: 'bn-IN' }, hidden: false });
  const dictateRow = makeEl({ hidden: false });
  const elements = {
    '#choose-entry-modal': Object.assign(makeEl(), { classList: classList(), firstElementChild: null }),
    '#choose-entry-shoot-text': Object.assign(makeEl(), { value: '', focus() { this.focused = true; } }),
    '#choose-entry-expense-text': Object.assign(makeEl(), { value: '', focus() { this.focused = true; } }),
    '#choose-entry-dictate': dictateRow
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: (sel) => {
        if (sel === '#choose-entry-modal [data-mic-kind]') return [micShoot, micExpense];
        if (sel === '#choose-entry-modal [data-speech-lang]') return [langEnglish, langBengali];
        return [];
      }
    }
  });

  // a stand-in for the browser's recogniser: records how it was started
  const started = [];
  class FakeRecognition {
    constructor() {
      this.started = false;
      started.push(this);
    }
    start() {
      this.started = true;
      if (this.onstart) this.onstart();
    }
    stop() { this.started = false; }
    abort() { this.started = false; }
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }), SpeechRecognition: FakeRecognition }
  });

  const errors = [];
  try {
    const chooser = new EntryChooser({
      actions: { previewPastedMessage() {}, newShoot() {}, newExpense() {}, notifyError: (m) => errors.push(m) }
    });
    chooser.mount();
    assert.equal(EntryChooser.canDictate, true);
    assert.equal(dictateRow.hidden, false, 'the language switch is there');
    assert.equal(langEnglish.classList.contains('is-on'), true, 'English is the default');

    // speaking into the shooting box adds to what is already typed
    elements['#choose-entry-shoot-text'].value = '29/12 Sonarpur';
    micShoot.fire('click');
    const recognition = started[0];
    assert.equal(recognition.lang, 'en-IN');
    assert.equal(recognition.continuous, true, 'it keeps listening instead of stopping after one phrase');
    assert.equal(recognition.interimResults, true, 'words show up as they are spoken');
    assert.equal(micShoot.classList.contains('is-listening'), true);
    assert.equal(micShoot['aria-pressed'], 'true');
    assert.equal(micExpense.classList.contains('is-listening'), false, 'only one box listens');

    recognition.onresult({ results: [{ 0: { transcript: 'Dudh kheyechhe myao' }, isFinal: true }] });
    assert.equal(
      elements['#choose-entry-shoot-text'].value,
      '29/12 Sonarpur\nDudh kheyechhe myao',
      'what was typed is kept and the words are added below it'
    );
    assert.equal(elements['#choose-entry-expense-text'].value, '', 'the other box stays empty');

    // tapping again stops it
    micShoot.fire('click');
    assert.equal(recognition.started, false);
    assert.equal(micShoot.classList.contains('is-listening'), false);

    // switching to Bengali restarts the recogniser in Bengali
    langBengali.fire('click');
    assert.equal(langBengali.classList.contains('is-on'), true);
    assert.equal(langEnglish.classList.contains('is-on'), false);
    micExpense.fire('click');
    const bengali = started[started.length - 1];
    assert.equal(bengali.lang, 'bn-IN', 'it listens in the chosen language');
    bengali.onresult({ results: [{ 0: { transcript: 'Chhobir jonno 500 taka' }, isFinal: true }] });
    assert.equal(elements['#choose-entry-expense-text'].value, 'Chhobir jonno 500 taka');
    assert.equal(elements['#choose-entry-shoot-text'].value, '29/12 Sonarpur\nDudh kheyechhe myao', 'shooting text is untouched');

    // a microphone the browser refuses says so instead of failing silently
    assert.equal(chooser.dictating, 'expense');
    bengali.onerror({ error: 'not-allowed' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /microphone/i);
    assert.equal(micExpense.classList.contains('is-listening'), false, 'the mic turns itself off');

    // leaving the popup stops the microphone
    micShoot.fire('click');
    const last = started[started.length - 1];
    assert.equal(last.started, true);
    chooser.dismiss();
    assert.equal(last.started, false, 'closing the + popup stops dictation');
    assert.equal(micShoot.classList.contains('is-listening'), false);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('where speech is not offered, the + popup shows no dictation controls', async () => {
  const { EntryChooser } = await load('ui/entry-chooser.js');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

  const classList = () => {
    const values = new Set();
    return {
      values,
      add: (v) => values.add(v),
      remove: (v) => values.delete(v),
      contains: (v) => values.has(v),
      toggle: (v, on) => (on ? values.add(v) : values.delete(v))
    };
  };
  const makeEl = (extra = {}) => {
    const handlers = new Map();
    return {
      handlers,
      classList: classList(),
      setAttribute(name, value) { this[name] = value; },
      addEventListener(type, fn) {
        if (!handlers.has(type)) handlers.set(type, []);
        handlers.get(type).push(fn);
      },
      ...extra
    };
  };

  const micShoot = makeEl({ dataset: { micKind: 'shoot' }, hidden: false });
  const langEnglish = makeEl({ dataset: { speechLang: 'en-IN' }, hidden: false });
  const dictateRow = makeEl({ hidden: false });
  const elements = {
    '#choose-entry-modal': Object.assign(makeEl(), { classList: classList(), firstElementChild: null }),
    '#choose-entry-shoot-text': Object.assign(makeEl(), { value: '' }),
    '#choose-entry-expense-text': Object.assign(makeEl(), { value: '' }),
    '#choose-entry-dictate': dictateRow
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { classList: { add() {}, remove() {}, toggle() {} } },
      body: { classList: { add() {}, remove() {}, toggle() {} } },
      querySelector: (sel) => elements[sel] || null,
      querySelectorAll: (sel) => {
        if (sel === '#choose-entry-modal [data-mic-kind]') return [micShoot];
        if (sel === '#choose-entry-modal [data-speech-lang]') return [langEnglish];
        return [];
      }
    }
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { matchMedia: () => ({ matches: true }) }
  });

  try {
    const chooser = new EntryChooser({
      actions: { previewPastedMessage() {}, newShoot() {}, newExpense() {}, notifyError() {} }
    });
    chooser.mount();
    assert.equal(EntryChooser.canDictate, false, 'Firefox on a desktop has no recogniser');
    assert.equal(dictateRow.hidden, true, 'the language switch is put away');
    assert.equal(micShoot.hidden, true, 'no dead mic button is left behind');
    assert.equal(langEnglish.hidden, true);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else delete globalThis.document;
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else delete globalThis.window;
  }
});

test('the microphone keeps listening when the browser stops on its own', async () => {
  const { Dictation, canDictate } = await load('core/speech.js');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const sessions = [];
  class FakeRecognition {
    constructor() {
      this.started = false;
      this.aborted = false;
      sessions.push(this);
    }
    start() {
      if (FakeRecognition.throwOnce) {
        FakeRecognition.throwOnce = false;
        throw new Error('InvalidStateError');
      }
      this.started = true;
      if (this.onstart) this.onstart();
    }
    stop() { this.started = false; }
    abort() { this.started = false; this.aborted = true; }
  }
  const docHandlers = new Map();
  const doc = {
    hidden: false,
    addEventListener: (type, fn) => docHandlers.set(type, fn),
    removeEventListener: (type) => docHandlers.delete(type)
  };
  const win = { SpeechRecognition: FakeRecognition, document: doc };
  const hearing = (recognition, text, isFinal = true) =>
    recognition.onresult({ results: [{ 0: { transcript: text }, isFinal }] });

  assert.equal(canDictate(win), true);
  assert.equal(canDictate({}), false, 'a browser without a recogniser says so');

  const texts = [];
  const states = [];
  const errors = [];
  const dictation = new Dictation({
    win,
    onText: ({ finalText, interim }) => texts.push({ finalText, interim }),
    onState: (on) => states.push(on),
    onError: (message) => errors.push(message)
  });

  // speaking: words land while they are still being heard
  dictation.begin('en-IN');
  assert.equal(dictation.active, true);
  const first = sessions[0];
  assert.equal(first.started, true);
  assert.equal(first.lang, 'en-IN');
  assert.equal(first.continuous, true);
  assert.deepEqual(states, [true]);
  hearing(first, 'Dudh kheyechhe', false);
  assert.deepEqual(texts.at(-1), { finalText: '', interim: 'Dudh kheyechhe' });
  hearing(first, 'Dudh kheyechhe myao', true);
  assert.deepEqual(texts.at(-1), { finalText: 'Dudh kheyechhe myao', interim: '' });

  // the browser ends the session after a silence: it must start itself again,
  // keeping what was already heard — this is what "worked once" used to break
  first.onend();
  assert.equal(dictation.active, true, 'the mic is still on');
  await wait(320);
  assert.ok(sessions.length >= 2, 'a fresh session was started');
  const second = sessions.at(-1);
  assert.equal(second.started, true);
  assert.equal(second.lang, 'en-IN');
  hearing(second, 'Sonarpur');
  assert.equal(texts.at(-1).finalText, 'Dudh kheyechhe myao Sonarpur', 'earlier words are kept');

  // a phrase that was still interim when the session died is not lost
  hearing(second, 'kal', false);
  second.onend();
  await wait(320);
  const third = sessions.at(-1);
  third.onstart();
  assert.equal(texts.at(-1).finalText, 'Dudh kheyechhe myao Sonarpur kal');

  // switching language mid-sentence restarts it in the new one
  dictation.setLang('bn-IN');
  await wait(60);
  assert.equal(sessions.at(-1).lang, 'bn-IN');

  // tapping the mic off really releases it
  dictation.end();
  assert.equal(dictation.active, false);
  assert.equal(states.at(-1), false);
  const countAfterStop = sessions.length;
  await wait(320);
  assert.equal(sessions.length, countAfterStop, 'nothing restarts once the mic is off');
  assert.equal(sessions.at(-1).started, false, 'the microphone is let go');

  // a start() that is refused (the previous session still closing) is retried
  sessions.length = 0;
  FakeRecognition.throwOnce = true;
  const retried = new Dictation({ win, onText() {}, onState() {}, onError() {} });
  retried.begin('en-IN');
  await wait(320);
  assert.ok(sessions.length >= 2, 'it tried again instead of going quiet');
  assert.equal(sessions.at(-1).started, true, 'and the retry is listening');
  retried.end();

  // in the background the microphone is let go, and coming back starts again
  sessions.length = 0;
  const returning = new Dictation({ win, onText() {}, onState() {}, onError() {} });
  returning.begin('en-IN');
  const background = sessions.at(-1);
  assert.equal(background.started, true);
  doc.hidden = true;
  docHandlers.get('visibilitychange')();
  assert.equal(background.started, false, 'the mic is released while the app is in the background');
  doc.hidden = false;
  docHandlers.get('visibilitychange')();
  await wait(40);
  assert.equal(sessions.at(-1).started, true, 'back in the app it listens again without a second tap');
  returning.end();

  // a refusal that lands on an automatic restart is not "access blocked": it
  // just needs the user's tap, so it is a quiet hint and never a toast
  sessions.length = 0;
  doc.addEventListener = (type, fn) => docHandlers.set(type, fn);
  const hints = [];
  const toast = [];
  const autoRefused = new Dictation({
    win,
    onText() {},
    onState() {},
    onError: (m) => toast.push(m),
    onHint: (text) => hints.push(text)
  });
  autoRefused.begin('en-IN');
  const firstTap = sessions.at(-1);
  firstTap.onend(); // the browser stops on its own…
  await wait(850);
  assert.notEqual(sessions.at(-1), firstTap, '…and listening starts again by itself');
  sessions.at(-1).onerror({ error: 'not-allowed' }); // …then refuses that restart
  assert.deepEqual(toast, [], 'a refused restart does not accuse the user of blocking the mic');
  assert.equal(hints.at(-1), 'The mic was refused — tap it to try again');
  assert.equal(autoRefused.active, false);
  const countAfterAuto = sessions.length;
  await wait(320);
  assert.equal(sessions.length, countAfterAuto, 'and it stops asking until the next tap');

  // a tap that is refused says why, judged by what the permission store knows
  const refusalFor = async (state) => {
    sessions.length = 0;
    const messages = [];
    const permissions = {
      query: async ({ name }) => (name === 'microphone' ? { state } : { state: 'prompt' })
    };
    const tapped = new Dictation({
      win: { SpeechRecognition: FakeRecognition, document: doc, navigator: { permissions } },
      onText() {},
      onState() {},
      onError: (m) => messages.push(m)
    });
    tapped.begin('en-IN');
    sessions.at(-1).onerror({ error: 'not-allowed' });
    await wait(20);
    return { messages, dictation: tapped };
  };

  const denied = await refusalFor('denied');
  assert.equal(denied.messages.length, 1);
  assert.match(denied.messages[0], /Microphone access is blocked for this site/, 'a truly blocked mic is named as such');
  assert.equal(denied.dictation.active, false, 'it does not keep trying a refused microphone');

  const granted = await refusalFor('granted');
  assert.equal(granted.messages.length, 1);
  assert.doesNotMatch(granted.messages[0], /blocked/i, 'a permitted mic is never called blocked');
  assert.match(granted.messages[0], /stopped listening — tap the mic to start again/);

  // …and with no permission store to ask, it stays honest rather than guessing
  sessions.length = 0;
  const unsure = [];
  const guessed = new Dictation({ win, onText() {}, onState() {}, onError: (m) => unsure.push(m) });
  guessed.begin('en-IN');
  sessions.at(-1).onerror({ error: 'not-allowed' });
  await wait(20);
  assert.match(unsure[0], /did not take the microphone/);

  // "no speech" is not an error — it just starts listening again
  sessions.length = 0;
  const quiet = [];
  const patient = new Dictation({ win, onText() {}, onState() {}, onError: (m) => quiet.push(m) });
  patient.begin('en-IN');
  sessions.at(-1).onerror({ error: 'no-speech' });
  assert.deepEqual(quiet, [], 'silence is never reported as a failure');
  sessions.at(-1).onend();
  await wait(800);
  assert.equal(sessions.at(-1).started, true, 'it is listening again');
  patient.end();

  // a microphone that keeps coming back empty is left alone instead of hammered
  sessions.length = 0;
  const tired = [];
  const empty = new Dictation({ win, onText() {}, onState() {}, onError: (m) => tired.push(m), onHint: (t) => tired.push(t) });
  empty.begin('en-IN');
  for (let i = 0; i < 4; i += 1) {
    const live = sessions.at(-1);
    assert.equal(live.started, true, `session ${i + 1} is listening`);
    live.onend();
    // each silent ending waits a little longer before the next try
    await wait(i === 0 ? 800 : i === 1 ? 1200 : 1600);
  }
  assert.equal(empty.active, false, 'it stops restarting a silent microphone');
  assert.match(tired.at(-1), /Tap the mic when you are ready/);

  // a phone with no Bengali engine falls back to English and says so
  sessions.length = 0;
  const langs = [];
  const fallbackHints = [];
  const fallback = new Dictation({
    win,
    onText() {},
    onState() {},
    onError() {},
    onHint: (t) => fallbackHints.push(t),
    onLang: (l) => langs.push(l)
  });
  fallback.begin('bn-IN');
  sessions.at(-1).onerror({ error: 'language-not-supported' });
  assert.deepEqual(langs, ['en-IN'], 'the switch moves itself to English');
  assert.match(fallbackHints.at(-1), /Bengali is not on this device/);
  await wait(40);
  assert.equal(sessions.at(-1).lang, 'en-IN', 'and it listens in English');
  fallback.end();
});

test('a refused microphone is asked for properly, once, before giving up', async () => {
  const { Dictation } = await load('core/speech.js');
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const sessions = [];
  class FakeRecognition {
    constructor() { this.started = false; sessions.push(this); }
    start() { this.started = true; if (this.onstart) this.onstart(); }
    stop() { this.started = false; }
    abort() { this.started = false; }
  }
  const doc = { hidden: false, addEventListener() {}, removeEventListener() {} };

  const run = async ({ getUserMedia }) => {
    sessions.length = 0;
    const errors = [];
    const hints = [];
    const win = {
      SpeechRecognition: FakeRecognition,
      document: doc,
      navigator: { mediaDevices: { getUserMedia } }
    };
    const dictation = new Dictation({
      win,
      onText() {},
      onState() {},
      onError: (m) => errors.push(m),
      onHint: (t) => hints.push(t)
    });
    dictation.begin('en-IN');
    sessions.at(-1).onerror({ error: 'not-allowed' });
    await wait(30);
    return { errors, hints, dictation };
  };

  // the recogniser was being precious but the microphone is fine: listen again
  const stopped = [];
  const allowed = await run({
    getUserMedia: async () => ({ getTracks: () => [{ stop: () => stopped.push('track') }] })
  });
  assert.deepEqual(allowed.errors, [], 'a permission the browser then grants is not reported as a failure');
  assert.equal(stopped.length, 1, 'the probe lets go of the microphone straight away');
  assert.equal(allowed.dictation.active, true, 'and dictation is listening again');
  assert.equal(sessions.at(-1).started, true);

  // truly denied: say it is blocked, with no second probe
  const denial = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  const blocked = await run({ getUserMedia: async () => Promise.reject(denial) });
  assert.equal(blocked.errors.length, 1);
  assert.match(blocked.errors[0], /Microphone access is blocked for this site/);
  assert.equal(blocked.dictation.active, false);
  assert.match(blocked.hints.at(-1), /mic key on your keyboard/, 'a keyboard still dictates into the box');

  // no microphone on the device
  const missingError = Object.assign(new Error('missing'), { name: 'NotFoundError' });
  const missing = await run({ getUserMedia: async () => Promise.reject(missingError) });
  assert.match(missing.errors[0], /No microphone was found/);

  // inside another app's built-in browser there is nothing to grant, so the
  // message points at Chrome / Safari instead of at settings
  sessions.length = 0;
  const inAppErrors = [];
  let inAppProbes = 0;
  const inApp = new Dictation({
    win: {
      SpeechRecognition: FakeRecognition,
      document: doc,
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-A546E; wv) AppleWebKit/537.36 Chrome/120 Instagram',
        mediaDevices: { getUserMedia: async () => { inAppProbes += 1; return Promise.reject(denial); } }
      }
    },
    onText() {},
    onState() {},
    onError: (m) => inAppErrors.push(m)
  });
  inApp.begin('en-IN');
  sessions.at(-1).onerror({ error: 'not-allowed' });
  await wait(30);
  assert.equal(inAppProbes, 0, 'no pointless permission prompt inside an app');
  assert.match(inAppErrors[0], /Open this page in Chrome or Safari/);

  // and the probe is only ever made once per tap, so a phone that refuses
  // cannot be looped through permission prompts
  let probes = 0;
  sessions.length = 0;
  const win = {
    SpeechRecognition: FakeRecognition,
    document: doc,
    navigator: {
      mediaDevices: {
        getUserMedia: async () => {
          probes += 1;
          return Promise.reject(denial);
        }
      }
    }
  };
  const dictation = new Dictation({ win, onText() {}, onState() {}, onError() {} });
  dictation.begin('en-IN');
  sessions.at(-1).onerror({ error: 'not-allowed' });
  await wait(30);
  assert.equal(probes, 1, 'one prompt, not a stream of them');
  assert.equal(dictation.active, false);
});
