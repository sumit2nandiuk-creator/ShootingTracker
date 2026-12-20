import { $, $$, escapeHtml } from '../core/dom.js';
import { dayKey, formatDate, formatDayMonthWithDay, formatMoney, formatMonth, daySpan } from '../core/format.js';
import { paymentLabel, statusPill } from '../domain/shoot-status.js';
import { animateDisclosure } from '../core/motion.js';

const TRASH_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

export const SWIPE_ACTION_WIDTH = 84;
export const SWIPE_OPEN_THRESHOLD = 42;
export const SWIPE_LOCK_PX = 10;

/** Clamp a row's horizontal swipe offset into `[-SWIPE_ACTION_WIDTH, 0]`. */
export function clampSwipeOffset(deltaX, baseOffset = 0) {
  return Math.max(-SWIPE_ACTION_WIDTH, Math.min(0, baseOffset + deltaX));
}

/** Whether releasing at `offset` should snap the Delete button open. */
export function shouldOpenSwipe(offset) {
  return offset <= -SWIPE_OPEN_THRESHOLD;
}

/**
 * Apply the current horizontal swipe state to a row via CSS variables so the
 * Date and Title cells stay pinned, Coordinator fades out, and Amount (plus
 * trailing desktop columns) slides left to make room for the Delete button.
 */
function setRowSwipe(row, offset) {
  const progress = Math.min(1, Math.max(0, Math.abs(offset) / SWIPE_ACTION_WIDTH));
  // Fade Coordinator out slightly ahead of the sliding Amount cell to prevent overlap.
  const coordFade = Math.min(1, progress * 1.4);
  if (offset === 0) {
    row.style.removeProperty('--swipe-x');
    row.style.removeProperty('--swipe-fade');
  } else {
    row.style.setProperty('--swipe-x', `${offset}px`);
    row.style.setProperty('--swipe-fade', String(coordFade));
  }
}

/**
 * The shoots list, grouped into collapsible months.
 *
 * Holds the rows it last rendered so the CSV export and the "n shown" counter
 * do not each refetch.
 */
export class ShootsView {
  constructor({ api, actions, confirm = async () => false, today = () => new Date() }) {
    this.api = api;
    this.actions = actions;
    this.confirm = confirm;
    this.today = today;
    this.rows = [];
    this.expandAll = false;
    this.openSwipe = null;
  }

  mount() {
    $('#btn-shoots-reset').addEventListener('click', () => this.actions.resetFilters());
    $('#btn-shoots-filter').addEventListener('click', () => this.actions.toggleFilters());
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', () => this.#closeSwipe({ animate: false }), { passive: true });
    }
  }

  /** @param {import('../domain/filter-criteria.js').FilterCriteria} filters */
  async load(filters) {
    this.filters = filters;
    this.rows = await this.api.listShoots(filters.toQueryString());
    this.render();
  }

  /** Arriving from a dashboard tile means "show me everything", so open every group. */
  setExpandAll(expandAll) {
    this.expandAll = expandAll;
  }

  syncResetButton(filters = this.filters) {
    const button = $('#btn-shoots-reset');
    if (button) button.hidden = !(filters && filters.isActive);
  }

  render() {
    this.#closeSwipe({ animate: false });
    $('#shoots-count').textContent = `${this.rows.length} shown`;
    this.syncResetButton();

    const wrap = $('#shoots-table');
    if (!this.rows.length) {
      wrap.innerHTML =
        this.filters && this.filters.isActive
          ? '<div class="empty">No entries match this filter — tap “Show All” to clear it.</div>'
          : '<div class="empty">No entries yet — add one with “+ Add Entry”.</div>';
      return;
    }

    const now = this.today();
    const todayKey = dayKey(now);
    const currentMonth = todayKey.slice(0, 7);
    const groups = groupByMonth(this.rows);
    const byId = new Map(this.rows.map((shoot) => [Number(shoot.id), shoot]));

    wrap.innerHTML = [...groups.entries()]
      .map(
        ([yearMonth, monthRows]) => `
    <details class="shoot-month" ${this.expandAll || yearMonth === currentMonth ? 'open' : ''}>
      <summary><span>${escapeHtml(yearMonth === 'undated' ? 'Undated' : formatMonth(yearMonth))}</span><span class="month-count">${monthRows.length} entr${monthRows.length === 1 ? 'y' : 'ies'}</span></summary>
      <div class="shoot-month-body">${monthTable(monthRows, todayKey)}</div>
    </details>`
      )
      .join('');

    $$('#shoots-table tbody tr').forEach((row) => {
      const shoot = byId.get(Number(row.dataset.id));
      const body = row.closest ? row.closest('.shoot-month-body') : null;
      row.addEventListener('click', () => {
        if (row.dataset.swipedAt && Date.now() - Number(row.dataset.swipedAt) < 350) return;
        if (this.openSwipe && this.openSwipe.row === row) {
          this.#closeSwipe();
          return;
        }
        if (this.openSwipe) this.#closeSwipe();
        this.actions.openShoot(+row.dataset.id);
      });
      if (shoot && body && row.addEventListener) this.#attachSwipe(row, body, shoot);
    });
    $$('#shoots-table details.shoot-month').forEach((group) => {
      animateDisclosure(group);
      if (group.addEventListener) {
        group.addEventListener('toggle', () => {
          if (!group.open) this.#closeSwipe({ animate: false });
        });
      }
    });
  }

  #createDeleteButton(row, body, shoot) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swipe-delete-action';
    button.setAttribute('aria-label', `Delete ${shoot.title}`);
    button.innerHTML = `${TRASH_ICON}<span>Delete</span>`;

    const rowRect = row.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    button.style.top = `${rowRect.top - bodyRect.top}px`;
    button.style.height = `${rowRect.height}px`;
    button.style.width = '0px';

    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (button.disabled) return;
      button.disabled = true;
      const confirmed = await this.confirm(`Delete “${shoot.title}”? Its payments will be removed too.`, {
        title: 'Delete this entry?',
        confirmLabel: 'Delete'
      });
      if (!confirmed) {
        button.disabled = false;
        this.#closeSwipe();
        return;
      }
      try {
        await this.api.deleteShoot(shoot.id);
        this.#closeSwipe({ animate: false });
        this.actions.notify('Entry deleted');
        this.actions.dataChanged();
      } catch (error) {
        button.disabled = false;
        this.actions.notifyError('Delete failed: ' + error.message);
      }
    });
    body.appendChild(button);
    return button;
  }

  #closeSwipe({ animate = true } = {}) {
    const active = this.openSwipe;
    if (!active) return;
    this.openSwipe = null;
    const { row, button } = active;
    row.classList.remove('is-swiping');
    button.classList.remove('is-swiping');
    if (animate) {
      row.classList.add('is-swiped-reset');
      setRowSwipe(row, 0);
      button.style.width = '0px';
      setTimeout(() => {
        if (!this.openSwipe || this.openSwipe.row !== row) {
          row.classList.remove('is-swiped-reset');
        }
        button.remove();
      }, 200);
    } else {
      row.classList.remove('is-swiped-reset');
      setRowSwipe(row, 0);
      button.remove();
    }
  }

  #attachSwipe(row, body, shoot) {
    let startX = 0;
    let startY = 0;
    let baseOffset = 0;
    let offset = 0;
    let locked = null;
    let moved = false;
    let button = null;

    row.addEventListener(
      'touchstart',
      (event) => {
        if (!event.touches || event.touches.length !== 1) return;
        if (this.openSwipe && this.openSwipe.row !== row) this.#closeSwipe();
        startX = event.touches[0].clientX;
        startY = event.touches[0].clientY;
        baseOffset = this.openSwipe && this.openSwipe.row === row ? -SWIPE_ACTION_WIDTH : 0;
        offset = baseOffset;
        locked = null;
        moved = false;
        button = this.openSwipe && this.openSwipe.row === row ? this.openSwipe.button : null;
      },
      { passive: true }
    );

    row.addEventListener(
      'touchmove',
      (event) => {
        if (!event.touches || event.touches.length !== 1 || locked === 'y') return;
        const dx = event.touches[0].clientX - startX;
        const dy = event.touches[0].clientY - startY;
        if (!locked) {
          if (Math.abs(dx) < SWIPE_LOCK_PX && Math.abs(dy) < SWIPE_LOCK_PX) return;
          locked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          if (locked === 'y') return;
        }
        const nextOffset = clampSwipeOffset(dx, baseOffset);
        if (nextOffset === 0 && baseOffset === 0 && dx > 0) return;
        if (event.cancelable) event.preventDefault();
        moved = true;
        offset = nextOffset;
        if (!button) button = this.#createDeleteButton(row, body, shoot);
        row.classList.remove('is-swiped-reset');
        row.classList.add('is-swiping');
        button.classList.add('is-swiping');
        setRowSwipe(row, offset);
        button.style.width = `${Math.abs(offset)}px`;
      },
      { passive: false }
    );

    const finish = () => {
      if (!moved) return;
      row.dataset.swipedAt = String(Date.now());
      row.classList.remove('is-swiping');
      if (button) button.classList.remove('is-swiping');
      if (shouldOpenSwipe(offset) && button) {
        row.classList.add('is-swiped-reset');
        setRowSwipe(row, -SWIPE_ACTION_WIDTH);
        button.style.width = `${SWIPE_ACTION_WIDTH}px`;
        this.openSwipe = { row, body, button, shoot };
      } else if (button) {
        this.openSwipe = { row, body, button, shoot };
        this.#closeSwipe();
      }
      button = null;
      moved = false;
    };

    row.addEventListener('touchend', finish, { passive: true });
    row.addEventListener('touchcancel', finish, { passive: true });
  }
}

/** Group rows by `YYYY-MM`, preserving the order the API returned. */
export function groupByMonth(rows) {
  const groups = new Map();
  for (const shoot of rows) {
    const yearMonth = String(shoot.shoot_date || '').slice(0, 7) || 'undated';
    if (!groups.has(yearMonth)) groups.set(yearMonth, []);
    groups.get(yearMonth).push(shoot);
  }
  return groups;
}

/**
 * Whether a shoot falls on `todayKey` (`YYYY-MM-DD`), including multi-day
 * entries whose `shoot_date`–`end_date` range spans that date.
 */
export function isShootOnDate(shoot, todayKey) {
  if (!todayKey || !shoot || !shoot.shoot_date) return false;
  const start = String(shoot.shoot_date).slice(0, 10);
  const end = shoot.end_date ? String(shoot.end_date).slice(0, 10) : start;
  return start <= todayKey && todayKey <= (end >= start ? end : start);
}

function monthTable(rows, todayKey) {
  return `
    <table class="shoots-table">
      <thead><tr><th>Date</th><th>Title</th><th>Coordinator</th><th class="num">Amount</th><th class="col-pay">Payment</th><th class="col-status">Status</th></tr></thead>
      <tbody>${rows.map((shoot) => shootRow(shoot, todayKey)).join('')}</tbody>
    </table>`;
}

function shootRow(shoot, todayKey) {
  const paid = shoot.payment_status === 'paid';
  const payment = paymentLabel(shoot.payment_status);
  const isToday = isShootOnDate(shoot, todayKey);
  const multiDay = shoot.end_date && shoot.end_date !== shoot.shoot_date;
  const span = multiDay ? daySpan(shoot.shoot_date, shoot.end_date) : 0;
  const fullDate = multiDay
    ? `${formatDate(shoot.shoot_date)} → ${formatDate(shoot.end_date)}`
    : formatDate(shoot.shoot_date);
  const shortDate = formatDayMonthWithDay(shoot.shoot_date);

  return `
          <tr${isToday ? ' class="is-today" aria-current="date"' : ''} data-id="${shoot.id}" title="${escapeHtml(fullDate)}">
            <td class="td-mono cell-date"><span class="d-full">${escapeHtml(shortDate)}</span><span class="d-short">${escapeHtml(shortDate)}</span>${multiDay ? `<span class="cell-range"> → ${escapeHtml(formatDayMonthWithDay(shoot.end_date))}</span>` : ''}${span > 1 ? `<span class="cell-days" title="${span}-day entry">+${span - 1}d</span>` : ''}</td>
            <td class="cell-title">${escapeHtml(shoot.title)}</td>
            <td class="cell-coord">${escapeHtml(shoot.coordinator || '—')}</td>
            <td class="num td-mono">
              <span class="fee-bubble ${paid ? 'paid' : 'due'}" title="${escapeHtml(payment)}" aria-label="${escapeHtml(formatMoney(shoot.fee))}, ${escapeHtml(payment)}">${formatMoney(shoot.fee)}</span>
            </td>
            <td class="col-pay"><span class="pill ${shoot.payment_status}">${escapeHtml(payment)}</span></td>
            <td class="col-status">${statusPill(shoot.status)}</td>
          </tr>`;
}
