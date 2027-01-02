import { $, $$, escapeHtml } from '../core/dom.js';
import { dayKey, formatDateWithDay, formatMoney, formatMoneyShort, formatMonth, MONTH_SHORT } from '../core/format.js';
import { STATUS_COLORS, STATUS_ORDER, appStatus, statusLabel } from '../domain/shoot-status.js';
import { isWrapUpTime, outstandingAmount, zonedNow } from '../domain/wrap-up.js';
import { buildNetChart, netDetail } from '../domain/net-chart.js';

/** KPI tiles, charts and breakdowns. Reads data, writes HTML, emits actions. */
export class DashboardView {
  constructor({ api, actions, confirmPayment = null, now = () => new Date() }) {
    this.api = api;
    this.actions = actions;
    this.confirmPayment = confirmPayment;
    this.now = now;
    // the month the six tiles speak for: the filter's month, else this one
    this.kpiMonth = dayKey(this.now()).slice(0, 7);
    this.kpiMonthFromFilter = false;
  }

  mount() {
    const kpiRow = $('#kpi-row');
    if (kpiRow) {
      kpiRow.addEventListener('click', (event) => this.#onTileActivated(event));
      kpiRow.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const tile = event.target.closest('.kpi[data-goto]');
        if (tile) {
          event.preventDefault();
          tile.click();
        }
      });
    }
    const chart = $('#chart-monthly');
    if (chart) {
      chart.addEventListener('click', (event) => {
        const bar = event.target.closest('.bar[data-val]');
        if (bar) this.actions.notify(`${bar.dataset.lbl}: ${formatMoney(bar.dataset.val)}`);
      });
    }
    const expenseChart = $('#chart-expense');
    if (expenseChart) {
      const activate = (event) => {
        const bar = event.target.closest('.bar[data-lbl]');
        if (!bar) return;
        this.actions.notify(`${bar.dataset.lbl}: ${formatMoney(bar.dataset.val)} in expenses`);
      };
      expenseChart.addEventListener('click', activate);
      expenseChart.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        activate(event);
      });
    }
    const netChart = $('#chart-net');
    if (netChart) {
      const activate = (event) => {
        const column = event.target.closest('.net-col[data-lbl]');
        if (column) {
          this.actions.notify(
            netDetail({
              ym: column.dataset.ym,
              income: column.dataset.income,
              expense: column.dataset.expense,
              net: column.dataset.val
            })
          );
        }
      };
      netChart.addEventListener('click', activate);
      netChart.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        if (event.target.closest('.net-col[data-lbl]')) {
          event.preventDefault();
          activate(event);
        }
      });
    }
    const avgChart = $('#chart-monthly-avg');
    if (avgChart) {
      avgChart.addEventListener('click', (event) => {
        const point = event.target.closest('.line-point[data-val]');
        if (!point) return;
        const suffix = point.dataset.note ? ` (${point.dataset.note})` : '';
        this.actions.notify(`${point.dataset.lbl}: ${formatMoney(point.dataset.val)} avg${suffix}`);
      });
      avgChart.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const point = event.target.closest('.line-point[data-val]');
        if (!point) return;
        event.preventDefault();
        const suffix = point.dataset.note ? ` (${point.dataset.note})` : '';
        this.actions.notify(`${point.dataset.lbl}: ${formatMoney(point.dataset.val)} avg${suffix}`);
      });
    }
  }

  /** @param {import('../domain/filter-criteria.js').FilterCriteria} filters */
  async load(filters) {
    const query = filters.toQueryString();
    // The tiles are always a single month: the one in the filter bar, or the
    // current one when the filter says "All".
    const kpiMonth = filters.month || dayKey(this.now()).slice(0, 7);
    this.kpiMonth = kpiMonth;
    this.kpiMonthFromFilter = Boolean(filters.month);
    // Use the browser's local date for dashboard date windows. PostgreSQL's
    // CURRENT_DATE follows the server timezone, which can still be yesterday.
    const dashboardQuery = [query, `today=${encodeURIComponent(dayKey(this.now()))}`, `kpiMonth=${kpiMonth}`]
      .filter(Boolean)
      .join('&');
    const summary = await this.api.dashboard(dashboardQuery);
    // With a month selected the earnings chart switches to a per-day view.
    const daily = filters.month ? groupFeesByDay(await this.api.listShoots(query)) : null;
    this.render(summary, daily);
  }

  render(summary, daily) {
    const kpi = summary.kpi || {};
    // Every tile opens the matching shoots, scoped to the very month the tile
    // is counting, so the number and the list it leads to always agree.
    const goto = (extra = {}) => escapeHtml(JSON.stringify({ month: this.kpiMonth, ...extra }));
    const scope = this.kpiMonthFromFilter ? 'selected month' : 'this month';
    // Unquoted SQL aliases come back lowercased, hence `paidshoots`.
    $('#kpi-row').innerHTML = `
    <div class="kpi-scope">${escapeHtml(formatMonth(this.kpiMonth))} <span>· ${scope}</span></div>
    <div class="kpi accent" data-goto='${goto()}' role="button" tabindex="0"><div class="kpi-label">Total Entries</div><div class="kpi-value">${kpi.shoots ?? 0}</div><div class="kpi-sub">${kpi.active ?? 0} Planned · ${kpi.completed ?? 0} Completed</div></div>
    <div class="kpi violet" data-goto='${goto()}' role="button" tabindex="0"><div class="kpi-label">Expected Income</div><div class="kpi-value">${formatMoney(kpi.total_fee)}</div><div class="kpi-sub">Booked Earnings</div></div>
    <div class="kpi green" data-goto='${goto({ status: 'completed' })}' role="button" tabindex="0"><div class="kpi-label">Completed</div><div class="kpi-value">${kpi.completed ?? 0}</div><div class="kpi-sub">Of ${kpi.shoots ?? 0} Total</div></div>
    <div class="kpi green" data-goto='${goto({ paymentStatus: 'paid' })}' role="button" tabindex="0"><div class="kpi-label">Total Received</div><div class="kpi-value">${formatMoney(kpi.total_paid)}</div><div class="kpi-sub">${kpi.paidshoots ?? 0} Entries Fully Paid</div></div>
    <div class="kpi" data-goto='${goto({ status: 'planned' })}' role="button" tabindex="0"><div class="kpi-label">Planned</div><div class="kpi-value">${kpi.active ?? 0}</div><div class="kpi-sub">Still to Come</div></div>
    <div class="kpi amber" data-goto='${goto({ paymentStatus: 'outstanding' })}' role="button" tabindex="0"><div class="kpi-label">Outstanding</div><div class="kpi-value">${formatMoney(kpi.outstanding)}</div><div class="kpi-sub">${kpi.outstandingshoots ?? 0} Entries with a Balance</div></div>`;

    this.#renderEarnings(summary.monthly || [], daily);
    this.#renderExpenseChart(summary.netMonthly || []);
    this.#renderNetChart(summary.netMonthly || []);
    this.#renderAveragePayments(summary.monthly || []);
    this.#renderStatusDonut(summary.byStatus || []);
    this.#renderCoordinators(summary.byCoordinator || []);
    this.#renderTypes(summary.byType || []);
    this.#renderShootList($('#upcoming-table'), summary.upcoming || []);
    this.#renderShootList($('#attention-table'), summary.attention || [], {
      alwaysActions: true,   // these have already slipped; no need to wait for the evening
      reason: true,
      tone: 'attention'
    });
  }

  #onTileActivated(event) {
    const tile = event.target.closest('.kpi[data-goto]');
    if (!tile) return;
    let extra = {};
    try {
      extra = JSON.parse(tile.dataset.goto || '{}');
    } catch {
      extra = {};
    }
    this.actions.showShootsFiltered(extra);
  }

  #renderEarnings(monthly, daily) {
    const wrap = $('#chart-monthly');
    const title = $('#chart-title');
    const range = $('#chart-range');

    if (daily) {
      title.textContent = 'Earnings by Day';
      if (!daily.length) {
        wrap.innerHTML = '<div class="empty">No entries in this month</div>';
        range.textContent = '';
        return;
      }
      const max = Math.max(...daily.map((entry) => entry.fee), 1);
      const label = (date) => {
        const [, month, day] = date.split('-').map(Number);
        return `${MONTH_SHORT[month - 1]} ${day}`;
      };
      wrap.innerHTML = barChart(daily.map((entry) => ({
        label: label(entry.date),
        axis: String(+entry.date.slice(8, 10)),
        value: entry.fee,
        max
      })));
      range.textContent = `${label(daily[0].date)} – ${label(daily[daily.length - 1].date)}`;
      return;
    }

    title.textContent = 'Earnings by Month';
    if (!monthly || !monthly.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      range.textContent = '';
      return;
    }
    const viewportWidth = window.innerWidth;
    // clientWidth is the space the chart really has; a hidden dashboard
    // reports 0, so fall back to the screen minus the surrounding chrome.
    const chartWidth = wrap.clientWidth || Math.max(0, viewportWidth - CARD_CHROME_PX);
    const currentMonth = dayKey(this.now()).slice(0, 7);
    const months = visibleMonths(monthly, chartWidth, viewportWidth, currentMonth);
    if (!months.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      range.textContent = '';
      return;
    }
    const max = Math.max(...months.map((month) => month.fee), 1);
    const label = (ym) => {
      const [year, month] = ym.split('-').map(Number);
      return `${MONTH_SHORT[month - 1]} ${String(year).slice(2)}`;
    };
    wrap.innerHTML = barChart(months.map((month) => ({
      label: label(month.ym),
      axis: label(month.ym),
      value: month.fee,
      max
    })));
    range.textContent = `${label(months[0].ym)} – ${label(months[months.length - 1].ym)}`;
  }

  /**
   * Monthly spending, drawn in red so it reads as the mirror image of the
   * earnings chart. Data comes from `netMonthly`, the only per-month series
   * that carries expenses (booked fees have no expense counterpart).
   */
  #renderExpenseChart(monthly) {
    const wrap = $('#chart-expense');
    const range = $('#chart-expense-range');
    if (!wrap) return;
    const label = (ym) => {
      const [year, month] = String(ym).split('-').map(Number);
      return `${MONTH_SHORT[month - 1]} ${String(year).slice(2)}`;
    };

    if (!monthly || !monthly.length) {
      wrap.innerHTML = '<div class="empty">No expenses yet</div>';
      if (range) range.textContent = '';
      return;
    }

    const viewportWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
    const chartWidth = wrap.clientWidth || Math.max(0, viewportWidth - CARD_CHROME_PX);
    const currentMonth = dayKey(this.now()).slice(0, 7);
    const months = expenseMonths(monthly, chartWidth, viewportWidth, currentMonth);
    if (!months.length) {
      wrap.innerHTML = '<div class="empty">No expenses yet</div>';
      if (range) range.textContent = '';
      return;
    }

    const max = Math.max(...months.map((month) => month.amount), 1);
    wrap.innerHTML = barChart(
      months.map((month) => ({
        label: label(month.ym),
        axis: label(month.ym),
        value: month.amount,
        max,
        detail: `${label(month.ym)} — ${formatMoney(month.amount)} in expenses`
      })),
      'expense'
    );
    if (range) {
      range.textContent =
        months.length === 1 ? label(months[0].ym) : `${label(months[0].ym)} – ${label(months[months.length - 1].ym)}`;
    }
  }

  #renderNetChart(monthly) {
    const wrap = $('#chart-net');
    const range = $('#chart-net-range');
    if (!wrap) return;
    if (!monthly || !monthly.length) {
      wrap.innerHTML = '<div class="empty">No income or expenses yet</div>';
      if (range) range.textContent = '';
      return;
    }
    const rows = [...monthly].sort((a, b) => (String(a.ym) < String(b.ym) ? -1 : 1)).slice(-12);
    const label = (ym) => {
      const [year, month] = String(ym).split('-').map(Number);
      return `${MONTH_SHORT[month - 1]} ${String(year).slice(2)}`;
    };
    wrap.innerHTML = buildNetChart(rows);
    if (range) {
      range.textContent =
        rows.length === 1 ? label(rows[0].ym) : `${label(rows[0].ym)} – ${label(rows[rows.length - 1].ym)}`;
    }
  }

  #renderAveragePayments(monthly) {
    const wrap = $('#chart-monthly-avg');
    const range = $('#chart-avg-range');
    if (!wrap) return;
    if (!monthly || !monthly.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      if (range) range.textContent = '';
      return;
    }
    const viewportWidth = window.innerWidth;
    const chartWidth = wrap.clientWidth || Math.max(0, viewportWidth - CARD_CHROME_PX);
    const currentMonth = dayKey(this.now()).slice(0, 7);
    const months = averageMonths(monthly, chartWidth, viewportWidth, currentMonth);
    if (!months.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      if (range) range.textContent = '';
      return;
    }
    const max = Math.max(...months.map((month) => month.avg), 1);
    const label = (ym) => {
      const [year, month] = ym.split('-').map(Number);
      return `${MONTH_SHORT[month - 1]} ${String(year).slice(2)}`;
    };
    wrap.innerHTML = lineChart(
      months.map((month) => {
        const daysLabel = `${month.paidDays} ${month.paidDays === 1 ? 'day' : 'days'}`;
        const paidLabel = `${month.paidShoots} ${month.paidShoots === 1 ? 'paid shoot' : 'paid shoots'}`;
        return {
          label: label(month.ym),
          axis: label(month.ym),
          value: month.avg,
          max,
          note: daysLabel,
          detail: `${label(month.ym)} — ${formatMoney(month.avg)}/day (${daysLabel}, ${paidLabel})`
        };
      }),
      chartWidth
    );
    if (range) {
      range.textContent =
        months.length === 1
          ? label(months[0].ym)
          : `${label(months[0].ym)} – ${label(months[months.length - 1].ym)}`;
    }
  }

  #renderStatusDonut(byStatus) {
    const wrap = $('#chart-status');
    const totals = new Map();
    for (const row of byStatus) {
      const key = appStatus(row.status);
      totals.set(key, (totals.get(key) || 0) + row.n);
    }
    const rows = STATUS_ORDER.filter((status) => totals.has(status)).map((status) => ({ status, n: totals.get(status) }));
    const total = rows.reduce((sum, row) => sum + row.n, 0);
    if (!total) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      return;
    }

    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const segments = rows.map((row) => {
      const fraction = row.n / total;
      const segment = {
        color: STATUS_COLORS[row.status] || '#888',
        dash: `${fraction * circumference} ${circumference}`,
        offset: -offset * circumference
      };
      offset += fraction;
      return segment;
    });

    wrap.innerHTML = `
    <svg width="160" height="160" viewBox="0 0 160 160">
      <g transform="rotate(-90 80 80)">
        ${segments.map((segment) => `<circle cx="80" cy="80" r="${radius}" fill="none" stroke="${segment.color}" stroke-width="22" stroke-dasharray="${segment.dash}" stroke-dashoffset="${segment.offset}"></circle>`).join('')}
      </g>
      <text x="80" y="76" text-anchor="middle" style="fill:var(--text)" font-size="26" font-weight="700">${total}</text>
      <text x="80" y="97" text-anchor="middle" style="fill:var(--muted)" font-size="11">entries</text>
    </svg>
    <div class="donut-legend">
      ${rows.map((row) => `<div class="row"><i style="background:${STATUS_COLORS[row.status] || '#888'}"></i>${escapeHtml(statusLabel(row.status))}<span class="n">${row.n}</span></div>`).join('')}
    </div>`;
  }

  #renderCoordinators(list) {
    const wrap = $('#list-coordinators');
    if (!list.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      return;
    }
    const max = Math.max(...list.map((row) => +row.paid), 1);
    wrap.innerHTML =
      '<div class="coord-list">' +
      list
        .map(
          (row) => `
    <div class="coord-row">
      <div class="coord-top"><span>${escapeHtml(row.name)}</span><span class="amt">${row.shoots} entries · ${formatMoney(row.paid)} · avg ${formatMoney(row.avg_fee)}</span></div>
      <div class="coord-track"><div class="coord-fill" style="width:${Math.max(2, (+row.paid / max) * 100)}%"></div></div>
    </div>`
        )
        .join('') +
      '</div>';
  }

  #renderTypes(list) {
    const wrap = $('#list-types');
    if (!list.length) {
      wrap.innerHTML = '<div class="empty">No data for this filter</div>';
      return;
    }
    wrap.innerHTML = list
      .map((row) => `<div class="type-chip"><b>${row.shoots}</b> ${escapeHtml(row.type)} <span class="amt">${formatMoney(row.fee)}</span></div>`)
      .join('');
  }

  /**
   * The two "what now?" lists — Upcoming Entries and Needs Attention — are the
   * same table: date, title and the two closing actions.
   *
   * A card with nothing in it is noise, so an empty list hides the whole card.
   *
   * @param {Element} wrap
   * @param {object[]} list
   * @param {{ alwaysActions?: boolean, reason?: boolean, tone?: string }} [options]
   */
  #renderShootList(wrap, list, { alwaysActions = false, reason = false, tone = '' } = {}) {
    if (!wrap) return;
    const card = wrap.closest('.card');
    if (card) card.classList.toggle('hidden', list.length === 0);
    if (!list.length) {
      wrap.innerHTML = '';
      return;
    }
    const today = zonedNow(this.now()).date;
    wrap.innerHTML = `
    <table class="upcoming-table${tone ? ` tone-${tone}` : ''}">
      <colgroup><col class="col-date" /><col class="col-title" /><col class="col-actions" /></colgroup>
      <tbody>${list
      .map((shoot) => {
        const actionsHtml = this.#rowActions(shoot, alwaysActions);
        const titleCell = `${escapeHtml(shoot.title)}${reason ? `<span class="row-reason">${this.#reasonFor(shoot)}</span>` : ''}`;
        return `
      <tr data-id="${shoot.id}"${String(shoot.shoot_date).slice(0, 10) === today ? ' class="is-today"' : ''}>
        <td class="td-mono td-date">${formatDateWithDay(shoot.shoot_date)}</td>
        ${actionsHtml
          ? `<td class="td-upcoming-title">${titleCell}</td><td class="td-actions">${actionsHtml}</td>`
          : `<td class="td-upcoming-title is-wide" colspan="2" title="${escapeHtml(shoot.title)}">${titleCell}</td>`}
      </tr>`;
      })
      .join('')}</tbody></table>`;

    $$('tbody tr', wrap).forEach((row) =>
      row.addEventListener('click', () => this.actions.openShoot(+row.dataset.id))
    );
    $$('.row-btn', wrap).forEach((button) =>
      button.addEventListener('click', (event) => {
        event.stopPropagation(); // the row itself opens the shoot
        this.#runWrapUp(button);
      })
    );
  }

  /** Why a shoot ended up on the attention list. */
  #reasonFor(shoot) {
    if (appStatus(shoot.status) !== 'completed') return 'Not marked complete';
    return `${formatMoney(outstandingAmount(shoot))} still to collect`;
  }

  /**
   * Two toggles per row: completed, and paid. Both are always drawn — an empty
   * outline while the job is open, filled once it is done — and both stay
   * clickable, so a mis-tap can be undone on the spot.
   */
  #rowActions(shoot, always) {
    if (!always && !isWrapUpTime(shoot.shoot_date, this.now())) return '';
    const completed = appStatus(shoot.status) === 'completed';
    const fee = Number(shoot.fee) || 0;
    const balance = outstandingAmount(shoot);
    const settled = fee > 0 && balance <= 0;

    return `
      <button type="button" class="row-btn check${completed ? ' is-on' : ''}" data-act="complete" data-id="${shoot.id}"
              aria-pressed="${completed}"
              title="${completed ? 'Completed — tap to undo' : 'Mark Complete'}" aria-label="Mark Complete">
        ${completed ? CHECK_FILLED : CHECK_EMPTY}
      </button>
      <button type="button" class="row-btn note${settled ? ' is-on' : ''}" data-act="paid" data-id="${shoot.id}"
              data-amount="${balance}" data-title="${escapeHtml(shoot.title || 'this entry')}" aria-pressed="${settled}" ${fee ? '' : 'disabled'}
              title="${settled ? 'Paid — tap to undo' : fee ? `Mark Paid — ${formatMoney(balance)}` : 'Set an amount first'}" aria-label="Mark Paid">
        ${settled ? NOTE_FILLED : NOTE_EMPTY}
      </button>`;
  }

  /**
   * Apply — or undo — one of the row toggles.
   *
   * Marking an entry paid first opens the editable-amount confirmation popup
   * so the user can verify or adjust the rupee amount (e.g. partial payment).
   * Once confirmed (or for instant toggles), the glyph flips optimistically.
   */
  async #runWrapUp(button) {
    const id = Number(button.dataset.id);
    const isPayment = button.dataset.act === 'paid';
    const undo = button.classList.contains('is-on');
    let amountToPay = Number(button.dataset.amount);

    if (isPayment && !undo && typeof this.confirmPayment === 'function') {
      const title = button.dataset.title || 'this entry';
      const chosen = await this.confirmPayment(
        `Confirm payment for "${title}". You can edit the amount below if only part was received.`,
        {
          title: 'Mark entry paid',
          amount: amountToPay,
          label: 'Amount received (₹)',
          confirmLabel: 'Confirm Paid'
        }
      );
      if (chosen === null) return;
      amountToPay = chosen;
    }

    const isPartial = isPayment && !undo && amountToPay < Number(button.dataset.amount);
    if (!isPartial) this.#paintToggle(button, !undo);
    button.disabled = true;
    try {
      if (isPayment && undo) {
        const removed = await this.api.undoLastPayment(id);
        this.actions.notify(removed ? `Removed ${formatMoney(removed.amount)} from the ledger` : 'Nothing to undo');
      } else if (isPayment) {
        const balance = Number(button.dataset.amount);
        await this.api.addPayment(id, {
          amount: amountToPay,
          paid_on: dayKey(this.now()),
          note: 'Collected'
        });
        this.actions.notify(
          amountToPay < balance
            ? `Recorded ${formatMoney(amountToPay)} payment`
            : `Marked ${formatMoney(amountToPay)} as paid`
        );
      } else {
        await this.api.updateShoot(id, { status: undo ? 'planned' : 'completed' });
        this.actions.notify(undo ? 'Entry moved back to planned' : 'Entry marked complete');
      }
      this.actions.dataChanged({ reloadMeta: false });
    } catch (error) {
      this.#paintToggle(button, undo); // put it back the way it was
      button.disabled = false;
      this.actions.notifyError(`Could not update: ${error.message}`);
    }
  }

  /** Swap a row toggle between its empty and filled glyph. */
  #paintToggle(button, on) {
    const isPayment = button.dataset.act === 'paid';
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', String(on));
    button.innerHTML = isPayment ? (on ? NOTE_FILLED : NOTE_EMPTY) : on ? CHECK_FILLED : CHECK_EMPTY;
  }
}

/* Row toggles: an empty outline, and the same glyph filled once it is done. */
const CHECK_EMPTY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.6"/></svg>`;
const CHECK_FILLED = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.6" fill="currentColor" stroke="none"/><path d="M8.3 12.2l2.6 2.6 5-5.5" stroke="var(--surface)" stroke-width="2.1" stroke-linecap="round"/></svg>`;
const NOTE_EMPTY = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.3" y="6.3" width="19.4" height="11.4" rx="2.6"/><path d="M9.9 9.9h4.2M9.9 12.1h4.2M12.6 9.9c1.3 0 2 .8 2 1.7 0 1.1-.9 1.8-2.4 1.8h-2.3l3.6 3.3" stroke-width="1.5"/></svg>`;
const NOTE_FILLED = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.3" y="6.3" width="19.4" height="11.4" rx="2.6" fill="currentColor" stroke="none"/><path d="M9.9 9.9h4.2M9.9 12.1h4.2M12.6 9.9c1.3 0 2 .8 2 1.7 0 1.1-.9 1.8-2.4 1.8h-2.3l3.6 3.3" stroke="var(--surface)" stroke-width="1.5"/></svg>`;

/** Matches the CSS breakpoint where `.bars` stops shrinking and starts
 *  `min-width: max-content` — the point past which a chart scrolls at all. */
const NARROW_SCREEN_PX = 700;
/** Widest month label ("Sep 26") at 10px plus the 3px gap between columns. */
const MONTH_COLUMN_PX = 39;
/** Never trim the chart down to a stub — a couple of months read as an error. */
const MIN_MONTH_COLUMNS = 3;
/** `main` padding (32) + card border and padding (34), when the card is hidden. */
const CARD_CHROME_PX = 66;

/**
 * The months the tile shows: at most the most recent twelve (the API returns
 * them newest first), and on narrow screens only as many of the newest as fit
 * the card — the grid never scrolls sideways, so an over-long chart would
 * stretch the tile past the edge of the screen.
 *
 * Pure: widths are arguments so the fit is unit-tested instead of eyeballed.
 *
 * @param {{ ym: string, paid: number|string }[]} monthly newest-first rows from `GET /api/dashboard`
 * @param {number} chartWidth usable pixels inside the chart card (0 when hidden)
 * @param {number} viewportWidth `window.innerWidth` at render time
 * @param {string} [currentMonth] `YYYY-MM` cutoff so future months are omitted
 * @returns {{ ym: string, fee: number }[]} ascending, most recent last
 */
function sliceVisibleMonths(monthly, chartWidth, viewportWidth, currentMonth, mapRow) {
  const rows = currentMonth
    ? (monthly || []).filter((row) => String(row.ym) <= currentMonth)
    : (monthly || []);
  const months = rows.slice(0, 12).reverse().map(mapRow);
  if (viewportWidth > NARROW_SCREEN_PX || chartWidth <= 0) return months;
  const columns = Math.max(MIN_MONTH_COLUMNS, Math.floor((chartWidth + 3) / MONTH_COLUMN_PX));
  return months.slice(-Math.min(months.length, columns));
}

export function visibleMonths(monthly, chartWidth, viewportWidth, currentMonth) {
  return sliceVisibleMonths(monthly, chartWidth, viewportWidth, currentMonth, (row) => ({
    ym: row.ym,
    fee: +row.paid
  }));
}

/**
 * Monthly expense totals for the "Expenses by Month" tile, sharing the same
 * future-month cutoff, twelve-month cap and narrow-screen column fitting as
 * `visibleMonths`. The API returns `netMonthly` newest first.
 *
 * Only months that actually carry a spend are plotted: an expense chart full
 * of zero-height columns would read as a broken earnings chart.
 *
 * @param {{ ym: string, expense?: number|string }[]} netMonthly rows from `GET /api/dashboard`
 * @param {number} chartWidth usable pixels inside the chart card (0 when hidden)
 * @param {number} viewportWidth `window.innerWidth` at render time
 * @param {string} [currentMonth] `YYYY-MM` cutoff so future months are omitted
 * @returns {{ ym: string, amount: number }[]} ascending, most recent last
 */
export function expenseMonths(netMonthly, chartWidth, viewportWidth, currentMonth) {
  const months = sliceVisibleMonths(
    (netMonthly || []).filter((row) => +row.expense > 0),
    chartWidth,
    viewportWidth,
    currentMonth,
    (row) => ({ ym: row.ym, amount: +row.expense || 0 })
  );
  return months.filter((month) => month.amount > 0);
}

/**
 * Average payment per unique calendar day worked across fully paid shoots
 * (`payment_status = 'paid'`) for each visible month (rounded to whole rupees),
 * sharing the exact same future-month cutoff, 12-month cap and narrow-screen
 * column fitting as `visibleMonths`.
 *
 * @param {{ ym: string, paid_shoots?: number|string, paid_days?: number|string, paid_shoots_total?: number|string }[]} monthly
 * @param {number} chartWidth usable pixels inside the chart card (0 when hidden)
 * @param {number} viewportWidth `window.innerWidth` at render time
 * @param {string} [currentMonth] `YYYY-MM` cutoff so future months are omitted
 * @returns {{ ym: string, paidShoots: number, paidDays: number, avg: number }[]}
 */
export function averageMonths(monthly, chartWidth, viewportWidth, currentMonth) {
  return sliceVisibleMonths(monthly, chartWidth, viewportWidth, currentMonth, (row) => {
    const paidShoots = +row.paid_shoots || 0;
    const paidDays = +row.paid_days || 0;
    const paidShootsTotal = +row.paid_shoots_total || 0;
    return {
      ym: row.ym,
      paidShoots,
      paidDays,
      avg: paidDays > 0 ? Math.round(paidShootsTotal / paidDays) : 0
    };
  });
}

export function lineChart(points, chartWidth = 420) {
  if (!points || !points.length) return '';
  const height = 205;
  const padTop = 30;
  const padBottom = 26;
  const padX = 26;
  const width = Math.max(260, Math.round(chartWidth) || 420);
  const plotW = Math.max(1, width - padX * 2);
  const plotH = height - padTop - padBottom;
  const baseY = padTop + plotH;
  const max = Math.max(...points.map((point) => +point.max || +point.value || 0), 1);
  const fmt = (n) => Number(n).toFixed(1);

  const coords = points.map((point, index) => {
    const x = points.length === 1 ? padX + plotW / 2 : padX + (plotW * index) / (points.length - 1);
    const value = Math.max(0, +point.value || 0);
    const y = baseY - (value / max) * plotH;
    return { ...point, value, x, y };
  });

  const gridYs = [padTop, padTop + plotH / 2, baseY];
  const linePath =
    coords.length > 1
      ? `M ${coords.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' L ')}`
      : '';
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${fmt(coords[coords.length - 1].x)},${fmt(baseY)} L ${fmt(coords[0].x)},${fmt(baseY)} Z`
      : '';

  return `<svg class="line-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Average payment per paid shoot by month">
    <defs>
      <linearGradient id="avg-line-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--green)" stop-opacity="0.26"></stop>
        <stop offset="100%" stop-color="var(--green)" stop-opacity="0.02"></stop>
      </linearGradient>
    </defs>
    ${gridYs
      .map(
        (y, i) =>
          `<line class="line-grid${i === gridYs.length - 1 ? ' is-base' : ''}" x1="${padX}" y1="${fmt(y)}" x2="${width - padX}" y2="${fmt(y)}"></line>`
      )
      .join('')}
    ${areaPath ? `<path class="line-area" d="${areaPath}" fill="url(#avg-line-grad)"></path>` : ''}
    ${linePath ? `<path class="line-path" d="${linePath}"></path>` : ''}
    ${coords
      .map((p) => {
        const detail = p.detail || `${p.label} — ${formatMoney(p.value)}`;
        const valText = p.value ? formatMoneyShort(p.value) : '';
        return `<g class="line-point" tabindex="0" role="button" aria-label="${escapeHtml(detail)}" data-lbl="${escapeHtml(p.label)}" data-val="${p.value}"${p.note ? ` data-note="${escapeHtml(p.note)}"` : ''}>
          <title>${escapeHtml(detail)}</title>
          <circle class="line-hit" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="16"></circle>
          <circle class="line-dot" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="4.5"></circle>
          ${valText ? `<text class="line-val" x="${fmt(p.x)}" y="${fmt(Math.max(12, p.y - 10))}" text-anchor="middle">${escapeHtml(valText)}</text>` : ''}
        </g>
        <text class="line-axis" x="${fmt(p.x)}" y="${height - 8}" text-anchor="middle">${escapeHtml(p.axis)}</text>`;
      })
      .join('')}
  </svg>`;
}

function barChart(bars, barClass = 'fee') {
  return `<div class="bars">${bars
    .map(
      (bar) => `
      <div class="bar-col">
        <div class="bar-pair">
          <div class="bar ${barClass}" style="height:${(bar.value / bar.max) * 100}%" title="${bar.detail || `${bar.label} — ${formatMoney(bar.value)}`}" data-lbl="${bar.label}" data-val="${bar.value}"${bar.note ? ` data-note="${escapeHtml(bar.note)}"` : ''}><span class="bar-val">${bar.value ? formatMoneyShort(bar.value) : ''}</span></div>
        </div>
        <div class="bar-label">${bar.axis}</div>
      </div>`
    )
    .join('')}</div>`;
}

function groupFeesByDay(shoots) {
  const byDay = {};
  for (const shoot of shoots) {
    const key = String(shoot.shoot_date).slice(0, 10);
    byDay[key] = (byDay[key] || 0) + (+shoot.paid_amount || 0);
  }
  return Object.entries(byDay)
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, fee]) => ({ date, fee }));
}
