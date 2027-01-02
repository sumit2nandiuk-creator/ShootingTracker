'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RecordingDatabase } = require('../helpers/fakes');
const { AnalyticsRepository } = require('../../server/repositories/analytics-repository');
const { ShootFilter } = require('../../server/domain/shoot-filter');

test('dashboard date windows bind the viewer-local day instead of the database day', async () => {
  const database = new RecordingDatabase();
  const repository = new AnalyticsRepository({ database });
  const filter = ShootFilter.fromQuery({ month: '2026-09', owner: '9' });

  await repository.upcoming(filter, 8, '2026-09-29');
  assert.match(database.calls[0].text, /b\.shoot_date >= \$4::date/);
  assert.match(database.calls[0].text, /b\.shoot_date < \(\$5::date \+ interval '7 days'\)/);
  assert.match(database.calls[0].text, /b\.shoot_date = \$6::date/);
  assert.deepEqual(database.calls[0].params, ['2026-09-01', '2026-09-01', '9', '2026-09-29', '2026-09-29', '2026-09-29']);

  await repository.needsAttention(filter, 8, '2026-09-29');
  assert.match(database.calls[1].text, /b\.shoot_date < \$4::date/);
  assert.match(database.calls[1].text, /b\.shoot_date <> \$5::date/);
  assert.deepEqual(database.calls[1].params, ['2026-09-01', '2026-09-01', '9', '2026-09-29', '2026-09-29']);
});

test('dashboard date windows retain a server-side fallback when no local day is provided', async () => {
  const database = new RecordingDatabase();
  const repository = new AnalyticsRepository({ database });

  await repository.upcoming(ShootFilter.empty());
  assert.match(database.calls[0].text, /b\.shoot_date >= CURRENT_DATE/);

  await repository.monthlyTotals(ShootFilter.empty());
  assert.match(
    database.calls[1].text,
    /b\.shoot_date < \(date_trunc\('month', CURRENT_DATE\) \+ interval '1 month'\)::date/
  );
});

test('monthlyTotals excludes future months and computes unique calendar days for paid shoots', async () => {
  const database = new RecordingDatabase();
  const repository = new AnalyticsRepository({ database });
  const filter = ShootFilter.fromQuery({ owner: '9' });

  await repository.monthlyTotals(filter, '2026-12-19');
  assert.match(database.calls[0].text, /CROSS JOIN LATERAL generate_series\(/);
  assert.match(database.calls[0].text, /COUNT\(DISTINCT gs\.work_date::date\)::int AS paid_days/);
  assert.match(
    database.calls[0].text,
    /COUNT\(\*\) FILTER \(WHERE f\.payment_status = 'paid'\)::int AS paid_shoots/
  );
  assert.match(
    database.calls[0].text,
    /COALESCE\(d\.paid_days, 0\)::int AS paid_days/
  );
  assert.match(
    database.calls[0].text,
    /COALESCE\(SUM\(f\.paid_amount\) FILTER \(WHERE f\.payment_status = 'paid'\),0\)::numeric AS paid_shoots_total/
  );
  assert.match(
    database.calls[0].text,
    /b\.shoot_date < \(date_trunc\('month', \$2::date\) \+ interval '1 month'\)::date/
  );
  assert.deepEqual(database.calls[0].params, ['9', '2026-12-19']);
});

test('the KPI tiles are counted inside one month, not since the account began', async () => {
  const database = new RecordingDatabase();
  const repository = new AnalyticsRepository({ database });
  const filter = ShootFilter.fromQuery({ owner: '9' });

  await repository.kpis(filter, '2027-01');
  assert.match(
    database.calls[0].text,
    /b\.shoot_date >= \$2::date AND b\.shoot_date < \(\$3::date \+ interval '1 month'\)/,
    'the tiles carry the month window'
  );
  assert.deepEqual(database.calls[0].params, ['9', '2027-01-01', '2027-01-01']);
  assert.match(database.calls[0].text, /COUNT\(\*\) FILTER \(WHERE status = 'completed'\)/, 'and still count the same things');

  // no month (or a malformed one) leaves the old all-time behaviour alone
  await repository.kpis(filter);
  assert.doesNotMatch(database.calls[1].text, /interval '1 month'/);
  await repository.kpis(filter, 'not-a-month');
  assert.doesNotMatch(database.calls[2].text, /interval '1 month'/);

  // a month already in the filter is not added twice
  const withMonth = ShootFilter.fromQuery({ owner: '9', month: '2027-01' });
  await repository.kpis(withMonth, '2027-01');
  assert.equal((database.calls[3].text.match(/interval '1 month'/g) || []).length, 2, 'one from the filter, one from the tiles');
});
