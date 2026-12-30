import { formatMoney, formatMoneyShort, MONTH_SHORT } from '../core/format.js';
import { escapeHtml } from '../core/dom.js';

/** Label a `YYYY-MM` key the same way as the other dashboard charts. */
function monthLabel(ym) {
  const [year, month] = String(ym || '').split('-').map(Number);
  if (!year || !month || !MONTH_SHORT[month - 1]) return String(ym || '');
  return `${MONTH_SHORT[month - 1]} ${String(year).slice(2)}`;
}

/** Totals across the whole net series, useful for a card heading or toast. */
export function netTotals(months) {
  return (months || []).reduce(
    (sum, row) => {
      sum.income += Number(row.income) || 0;
      sum.expense += Number(row.expense) || 0;
      sum.net += Number(row.net) || 0;
      return sum;
    },
    { income: 0, expense: 0, net: 0 }
  );
}

/** Full overview of one bar for the tap/click toast. */
export function netDetail(month) {
  const label = monthLabel(month.ym);
  const income = Number(month.income) || 0;
  const expense = Number(month.expense) || 0;
  const net = Number(month.net) || 0;
  const netText = net < 0 ? `−${formatMoney(Math.abs(net))}` : formatMoney(net);
  return `${label} — Received ${formatMoney(income)} · Expenses ${formatMoney(expense)} · Net ${netText}`;
}

/**
 * Diverging monthly net chart: positive net grows up from a zero baseline in
 * green, negative net grows down in red. Each column carries the income,
 * expense and net figures in data attributes so the view can show a full
 * breakdown on tap without overcrowding the chart.
 *
 * @param {{ ym: string, income: number, expense: number, net: number }[]} months
 * @param {number} [maxMonths]
 * @returns {string} HTML
 */
export function buildNetChart(months, maxMonths = 12) {
  const rows = [...(months || [])]
    .sort((a, b) => (String(a.ym) < String(b.ym) ? -1 : 1))
    .slice(-maxMonths);
  if (!rows.length) return '<div class="empty">No income or expenses yet</div>';

  const maxAbs = Math.max(...rows.map((row) => Math.abs(Number(row.net) || 0)), 1);
  const columns = rows
    .map((row) => {
      const net = Math.round((Number(row.net) || 0) * 100) / 100;
      const income = Number(row.income) || 0;
      const expense = Number(row.expense) || 0;
      const label = monthLabel(row.ym);
      const pct = (Math.abs(net) / maxAbs) * 96;
      const side = net < 0 ? 'negative' : 'positive';
      const value = net ? formatMoneyShort(Math.abs(net)) : '';
      const sign = net < 0 ? '−' : '';
      return `<div class="net-col" role="button" tabindex="0"
        data-ym="${escapeHtml(String(row.ym))}" data-lbl="${escapeHtml(label)}" data-val="${net}" data-income="${income}" data-expense="${expense}"
        title="${escapeHtml(netDetail(row))}">
        <div class="net-plot">
          <div class="net-zero"></div>
          <div class="net-bar-wrap ${side}">
            <div class="net-bar" style="height:${pct.toFixed(1)}%">
              ${value ? `<span class="net-val">${sign}${escapeHtml(value)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="net-label">${escapeHtml(label)}</div>
      </div>`;
    })
    .join('');

  return `<div class="net-chart">
    <div class="net-bars">${columns}</div>
    <div class="chart-legend">
      <span><i class="net-legend-positive"></i>Net gain</span>
      <span><i class="net-legend-negative"></i>Net loss</span>
      <span class="muted">Received − Expenses</span>
    </div>
  </div>`;
}
