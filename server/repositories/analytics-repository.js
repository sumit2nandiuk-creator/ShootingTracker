'use strict';

const { BASE_CTE } = require('./shoot-queries');

/** Rows imported before the two-state model may still say 'confirmed'. */
const STILL_OPEN = `b.status IN ('planned','confirmed')`;
const OWES_MONEY = `b.fee > 0 AND b.paid_amount < b.fee`;

/**
 * The next seven days: everything still to happen, plus *everything* booked for
 * today whatever state it is in — today's schedule stays on screen all day, so
 * a shoot ticked off in the evening does not vanish mid-tap.
 */
const UPCOMING_WINDOW =
  `b.shoot_date >= CURRENT_DATE AND b.shoot_date < (CURRENT_DATE + 7)
   AND (${STILL_OPEN} OR b.shoot_date = CURRENT_DATE)`;

/**
 * Work that has slipped: a past shoot nobody closed, or a finished shoot whose
 * fee is still outstanding.
 */
const ATTENTION_WINDOW =
  `(b.shoot_date < CURRENT_DATE AND ${STILL_OPEN})
   OR (b.status = 'completed' AND ${OWES_MONEY} AND b.shoot_date <> CURRENT_DATE)`;

function upcomingWindow(today) {
  if (!today) return UPCOMING_WINDOW;
  return {
    sql: `b.shoot_date >= ?::date AND b.shoot_date < (?::date + interval '7 days')
          AND (${STILL_OPEN} OR b.shoot_date = ?::date)`,
    params: [today, today, today]
  };
}

function attentionWindow(today) {
  if (!today) return `(${ATTENTION_WINDOW})`;
  return {
    sql: `((b.shoot_date < ?::date AND ${STILL_OPEN})
          OR (b.status = 'completed' AND ${OWES_MONEY} AND b.shoot_date <> ?::date))`,
    params: [today, today]
  };
}

/** Excludes future months relative to the viewer's local day (or CURRENT_DATE). */
function throughCurrentMonth(today) {
  if (!today) return `b.shoot_date < (date_trunc('month', CURRENT_DATE) + interval '1 month')::date`;
  return {
    sql: `b.shoot_date < (date_trunc('month', ?::date) + interval '1 month')::date`,
    params: [today]
  };
}

/**
 * Read-only aggregate queries behind the dashboard.
 *
 * Separate from {@link ShootRepository} because the reasons to change differ:
 * this one follows the dashboard widgets, that one follows the shoot record.
 */
class AnalyticsRepository {
  /** @param {{ database: import('../persistence/postgres-database').Database }} deps */
  constructor({ database }) {
    this.database = database;
  }

  /**
   * The six dashboard tiles.
   *
   * @param {import('../domain/shoot-filter').ShootFilter} filter
   * @param {string|null} [month] `YYYY-MM` — the month the tiles speak for, so
   *   "Completed" means *this month's* completed shoots rather than all of them
   */
  async kpis(filter, month = null) {
    const extraConditions = [];
    if (month && /^\d{4}-\d{2}$/.test(month)) {
      const first = `${month}-01`;
      extraConditions.push({
        sql: `b.shoot_date >= ?::date AND b.shoot_date < (?::date + interval '1 month')`,
        params: [first, first]
      });
    }
    const { where, params } = filter.toSql({ extraConditions });
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT COUNT(*)::int AS shoots,
             COALESCE(SUM(fee),0)::numeric AS total_fee,
             COALESCE(SUM(paid_amount),0)::numeric AS total_paid,
             COALESCE(SUM(fee - LEAST(paid_amount, fee)),0)::numeric AS outstanding,
             COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
             COUNT(*) FILTER (WHERE status = 'planned')::int AS active,
             COUNT(*) FILTER (WHERE payment_status = 'paid')::int AS paidShoots,
             COUNT(*) FILTER (WHERE payment_status = 'unpaid')::int AS unpaidShoots,
             COUNT(*) FILTER (WHERE fee > 0 AND paid_amount < fee)::int AS outstandingShoots
      FROM base b ${where}`,
      params
    );
    return result.rows[0];
  }

  async monthlyTotals(filter, today) {
    const { where, params } = filter.toSql({ extraConditions: [throughCurrentMonth(today)] });
    const result = await this.database.query(
      `${BASE_CTE},
      filtered AS (
        SELECT b.* FROM base b ${where}
      ),
      paid_day_counts AS (
        SELECT to_char(f.shoot_date, 'YYYY-MM') AS ym,
               COUNT(DISTINCT gs.work_date::date)::int AS paid_days
        FROM filtered f
        CROSS JOIN LATERAL generate_series(
          f.shoot_date::timestamp,
          GREATEST(f.shoot_date, COALESCE(f.end_date, f.shoot_date))::timestamp,
          interval '1 day'
        ) AS gs(work_date)
        WHERE f.payment_status = 'paid'
        GROUP BY 1
      )
      SELECT to_char(f.shoot_date, 'YYYY-MM') AS ym,
             COUNT(*)::int AS shoots,
             COUNT(*) FILTER (WHERE f.payment_status = 'paid')::int AS paid_shoots,
             COALESCE(d.paid_days, 0)::int AS paid_days,
             COALESCE(SUM(f.fee),0)::numeric AS fee,
             COALESCE(SUM(f.paid_amount),0)::numeric AS paid,
             COALESCE(SUM(f.paid_amount) FILTER (WHERE f.payment_status = 'paid'),0)::numeric AS paid_shoots_total
      FROM filtered f
      LEFT JOIN paid_day_counts d ON d.ym = to_char(f.shoot_date, 'YYYY-MM')
      GROUP BY 1, d.paid_days ORDER BY 1 DESC LIMIT 36`,
      params
    );
    return result.rows;
  }

  async totalsByCoordinator(filter) {
    const { where, params } = filter.toSql();
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT COALESCE(NULLIF(coordinator,''), 'Unassigned') AS name,
             COUNT(*)::int AS shoots,
             COALESCE(SUM(fee),0)::numeric AS fee,
             COALESCE(SUM(paid_amount),0)::numeric AS paid,
             COALESCE(AVG(fee),0)::numeric AS avg_fee
      FROM base b ${where}
      GROUP BY 1 ORDER BY fee DESC LIMIT 25`,
      params
    );
    return result.rows;
  }

  async totalsByType(filter) {
    const { where, params } = filter.toSql();
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT COALESCE(NULLIF(shoot_type,''), 'Other') AS type,
             COUNT(*)::int AS shoots,
             COALESCE(SUM(fee),0)::numeric AS fee
      FROM base b ${where}
      GROUP BY 1 ORDER BY shoots DESC LIMIT 25`,
      params
    );
    return result.rows;
  }

  async countsByStatus(filter) {
    const { where, params } = filter.toSql();
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT status, COUNT(*)::int AS n
      FROM base b ${where}
      GROUP BY 1 ORDER BY n DESC`,
      params
    );
    return result.rows;
  }

  /** Upcoming entries, using the viewer's local calendar day when supplied. */
  async upcoming(filter, limit = 8, today) {
    const { where, params } = filter.toSql({ extraConditions: [upcomingWindow(today)] });
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT b.id, b.title, b.client_name, b.shoot_date, b.venue, b.location,
             b.coordinator, b.fee, b.paid_amount, b.status, b.payment_status
      FROM base b ${where}
      ORDER BY b.shoot_date ASC LIMIT ${Number(limit) || 8}`,
      params
    );
    return result.rows;
  }

  /** Overdue or unpaid entries, relative to the viewer's local calendar day. */
  async needsAttention(filter, limit = 8, today) {
    const { where, params } = filter.toSql({ extraConditions: [attentionWindow(today)] });
    const result = await this.database.query(
      `${BASE_CTE}
      SELECT b.id, b.title, b.client_name, b.shoot_date, b.venue, b.location,
             b.coordinator, b.fee, b.paid_amount, b.status, b.payment_status
      FROM base b ${where}
      ORDER BY b.shoot_date DESC LIMIT ${Number(limit) || 8}`,
      params
    );
    return result.rows;
  }
}

module.exports = { AnalyticsRepository, UPCOMING_WINDOW, ATTENTION_WINDOW };
