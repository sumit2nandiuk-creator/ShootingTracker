'use strict';

const { ShootFilter } = require('../domain/shoot-filter');

/**
 * Assembles the dashboard payload.
 *
 * One filter is parsed once and handed to every aggregate, which is what makes
 * "every widget respects the filter bar" true by construction instead of by
 * repetition.
 */
class DashboardService {
  /**
   * @param {{ analyticsRepository: import('../repositories/analytics-repository').AnalyticsRepository,
   *           expenseRepository?: import('../repositories/expense-repository').ExpenseRepository }} deps
   */
  constructor({ analyticsRepository, expenseRepository = null }) {
    this.analyticsRepository = analyticsRepository;
    this.expenseRepository = expenseRepository;
  }

  /**
   * @param {Record<string, string>} query
   * @param {import('../domain/data-scope').DataScope} scope the account whose data the dashboard shows
   */
  async summarize(query, scope) {
    const filter = ShootFilter.fromQuery({ ...query, owner: scope.filterOwner });
    const today = validDateKey(query.today);
    const month = validMonth(query.month);
    // The tiles always speak for one month: the one picked in the filter bar,
    // or — when that is "All" — the current one, so "Completed" is this month's
    // work and not a running total since the account was opened.
    const kpiMonth = validMonth(query.kpiMonth) || month || monthOf(today) || null;
    const [kpi, monthly, byCoordinator, byType, byStatus, upcoming, attention, expenseTotals] = await Promise.all([
      this.analyticsRepository.kpis(filter, kpiMonth),
      this.analyticsRepository.monthlyTotals(filter, today),
      this.analyticsRepository.totalsByCoordinator(filter),
      this.analyticsRepository.totalsByType(filter),
      this.analyticsRepository.countsByStatus(filter),
      this.analyticsRepository.upcoming(filter, 8, today),
      this.analyticsRepository.needsAttention(filter, 8, today),
      this.expenseRepository
        ? this.expenseRepository.monthlyTotals({ ownerId: scope.targetId, month, through: today })
        : Promise.resolve([])
    ]);
    return {
      kpi,
      monthly,
      byCoordinator,
      byType,
      byStatus,
      upcoming,
      attention,
      netMonthly: buildNetMonthly(monthly, expenseTotals)
    };
  }
}

function validMonth(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}$/.test(value) ? value : null;
}

/** The month a `YYYY-MM-DD` day falls in. */
function monthOf(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(0, 7) : null;
}

/**
 * Combine received income (`paid`) and expenses per month into the net chart
 * series. Income is money actually received, not booked expected fees, so net
 * answers "how much did I keep?".
 *
 * @param {{ ym: string, paid?: number }[]} monthly
 * @param {{ ym: string, amount?: number }[]} expenseTotals
 * @returns {{ ym: string, income: number, expense: number, net: number }[]}
 */
function buildNetMonthly(monthly, expenseTotals) {
  const byMonth = new Map();
  const num = (v) => Number(v) || 0;
  for (const row of monthly || []) {
    const entry = byMonth.get(row.ym) || { ym: row.ym, income: 0, expense: 0 };
    entry.income = num(row.paid);
    byMonth.set(row.ym, entry);
  }
  for (const row of expenseTotals || []) {
    const entry = byMonth.get(row.ym) || { ym: row.ym, income: 0, expense: 0 };
    entry.expense = num(row.amount);
    byMonth.set(row.ym, entry);
  }
  return [...byMonth.values()]
    .sort((a, b) => (a.ym < b.ym ? 1 : -1))
    .map((entry) => ({
      ...entry,
      net: Math.round((entry.income - entry.expense) * 100) / 100
    }));
}

function validDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : value;
}

module.exports = { DashboardService, validDateKey, buildNetMonthly };
