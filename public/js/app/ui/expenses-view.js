import { $, $$, escapeHtml } from '../core/dom.js';
import { dayKey, formatMoney, formatMonth, formatShortDate } from '../core/format.js';
import { cancelOverlayClose, closeOverlay, openOverlay } from '../core/motion.js';

const EDIT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const DELETE_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>';
const CHEVRON_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
const EXPAND_MS = 260;

/**
 * The simple expense ledger: a date, details and an amount — nothing to do
 * with shoots. Owns `#view-expenses` and `#expense-modal`.
 */
export class ExpensesView {
  constructor({ api, actions, confirm = async () => false, today = () => new Date() }) {
    this.api = api;
    this.actions = actions;
    this.confirm = confirm;
    this.today = today;
    this.modal = $('#expense-modal');
    this.form = $('#expense-form');
    this.list = $('#expenses-list');
    this.saving = false;
    this.expenses = [];
    // which dates are open, kept across re-renders so an edit does not slam
    // the day shut under the user's finger
    this.openDays = new Set();
  }

  mount() {
    $('#btn-expenses-add')?.addEventListener('click', () => this.openCreate());
    $$('#expense-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.close())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'expense-modal') this.close();
    });
    $('#btn-save-expense')?.addEventListener('click', () => this.save());
    $('#btn-delete-expense')?.addEventListener('click', () => this.deleteCurrent());
    this.form?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.save();
    });
    this.list?.addEventListener('click', (event) => {
      const day = event.target.closest('[data-expense-day-toggle]');
      if (day) {
        this.toggleDay(day.dataset.expenseDayToggle);
        return;
      }
      const edit = event.target.closest('[data-edit-expense]');
      if (edit) {
        const expense = this.expenses.find((e) => String(e.id) === edit.dataset.editExpense);
        if (expense) this.openEdit(expense);
        return;
      }
      const del = event.target.closest('[data-delete-expense]');
      if (del) {
        const expense = this.expenses.find((e) => String(e.id) === del.dataset.deleteExpense);
        if (expense) this.delete(expense);
      }
    });
  }

  async load() {
    this.expenses = await this.api.listExpenses();
    this.render(this.expenses);
  }

  render(expenses = []) {
    this.expenses = expenses;
    const currentMonth = dayKey(this.today()).slice(0, 7);
    const total = expenses.reduce((sum, e) => sum + (+e.amount || 0), 0);
    const monthTotal = expenses
      .filter((e) => String(e.expense_date).slice(0, 7) === currentMonth)
      .reduce((sum, e) => sum + (+e.amount || 0), 0);

    const summary = $('#expenses-summary');
    if (summary) {
      summary.innerHTML = `
        <div class="kpi amber"><div class="kpi-label">Total Expenses</div><div class="kpi-value">${formatMoney(total)}</div><div class="kpi-sub">${expenses.length} ${expenses.length === 1 ? 'entry' : 'entries'}</div></div>
        <div class="kpi"><div class="kpi-label">This Month</div><div class="kpi-value">${formatMoney(monthTotal)}</div><div class="kpi-sub">${formatMonth(currentMonth)}</div></div>`;
    }

    const count = $('#expenses-count');
    if (count) count.textContent = `${expenses.length} ${expenses.length === 1 ? 'entry' : 'entries'}`;

    if (!this.list) return;
    if (!expenses.length) {
      this.list.innerHTML = '<div class="empty">No expenses yet. Tap + to add one.</div>';
      return;
    }

    // one row per date, with that day's total; the entries hide under it
    const months = new Map();
    for (const expense of expenses) {
      const key = String(expense.expense_date || '').slice(0, 10);
      const ym = key.slice(0, 7);
      if (!months.has(ym)) months.set(ym, new Map());
      const days = months.get(ym);
      if (!days.has(key)) days.set(key, []);
      days.get(key).push(expense);
    }

    this.list.innerHTML = [...months.entries()]
      .map(([ym, days]) => {
        const monthSum = [...days.values()]
          .flat()
          .reduce((sum, e) => sum + (+e.amount || 0), 0);
        const dayRows = [...days.entries()]
          .map(([key, rows]) => this.#dayHtml(key, rows))
          .join('');
        return `<div class="expense-group">
          <div class="expense-group-head"><span>${escapeHtml(formatMonth(ym))}</span><span>${formatMoney(monthSum)}</span></div>
          ${dayRows}
        </div>`;
      })
      .join('');

    // whatever was open before the re-render opens again, without animating
    for (const key of this.openDays) {
      const day = this.#dayElement(key);
      if (!day) continue;
      day.classList.add('is-open');
      const panel = day.querySelector('.expense-day-panel');
      if (panel) {
        panel.style.maxHeight = 'none';
        panel.inert = false;
      }
      const button = day.querySelector('[data-expense-day-toggle]');
      if (button) button.setAttribute('aria-expanded', 'true');
    }
  }

  /** One date's row and the entries that unfold under it. */
  #dayHtml(key, rows) {
    const total = rows.reduce((sum, e) => sum + (+e.amount || 0), 0);
    const open = this.openDays.has(key);
    const count = `${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}`;
    const entries = rows
      .map(
        (expense) => `<div class="expense-day-entry">
            <span class="expense-details">${escapeHtml(expense.details)}</span>
            <span class="expense-amount">${formatMoney(expense.amount)}</span>
            <span class="expense-actions">
              <button type="button" class="btn btn-ghost icon-btn" data-edit-expense="${expense.id}" title="Edit expense" aria-label="Edit expense">${EDIT_ICON}</button>
              <button type="button" class="btn btn-ghost icon-btn" data-delete-expense="${expense.id}" title="Delete expense" aria-label="Delete expense">${DELETE_ICON}</button>
            </span>
          </div>`
      )
      .join('');
    return `<div class="expense-day${open ? ' is-open' : ''}" data-expense-day="${key}">
        <button type="button" class="expense-day-row" data-expense-day-toggle="${key}"
                aria-expanded="${open}" aria-controls="expense-day-${key}">
          <span class="expense-day-date">${escapeHtml(formatShortDate(key))}</span>
          <span class="expense-day-meta">${count}</span>
          <span class="expense-day-total">${formatMoney(total)}</span>
          <span class="expense-day-chevron" aria-hidden="true">${CHEVRON_ICON}</span>
        </button>
        <div class="expense-day-panel" id="expense-day-${key}" role="region" aria-label="${escapeHtml(
          formatShortDate(key)
        )} expenses"${open ? '' : ' inert'}>
          <div class="expense-day-entries">${entries}</div>
        </div>
      </div>`;
  }

  #dayElement(key) {
    return this.list?.querySelector(`.expense-day[data-expense-day="${key}"]`) || null;
  }

  /**
   * Open or close one date, growing the panel to its own height so the slide
   * matches what is inside it rather than a guessed maximum.
   *
   * @param {string} key `YYYY-MM-DD`
   */
  toggleDay(key) {
    const day = this.#dayElement(key);
    if (!day) return;
    const panel = day.querySelector('.expense-day-panel');
    const button = day.querySelector('[data-expense-day-toggle]');
    const open = !day.classList.contains('is-open');
    if (button) button.setAttribute('aria-expanded', String(open));
    if (open) this.openDays.add(key);
    else this.openDays.delete(key);
    if (!panel) return;

    if (open) {
      panel.inert = false;
      day.classList.add('is-open');
      const height = panel.scrollHeight || 0;
      panel.style.maxHeight = `${height}px`;
      // once it is fully open let it size itself, so a later reflow is not
      // clipped by a height measured earlier
      this.#settle(panel, () => day.classList.contains('is-open'));
    } else {
      panel.inert = true;
      panel.style.maxHeight = `${panel.scrollHeight || 0}px`;
      requestAnimationFrame(() => {
        day.classList.remove('is-open');
        panel.style.maxHeight = '0px';
      });
    }
  }

  /** After the slide, drop the measured height (with a timer as a fallback). */
  #settle(panel, stillOpen) {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      panel.removeEventListener('transitionend', onEnd);
      clearTimeout(timer);
      if (stillOpen()) panel.style.maxHeight = 'none';
    };
    const onEnd = (event) => {
      if (!event || !event.propertyName || event.propertyName === 'max-height') finish();
    };
    const timer = setTimeout(finish, EXPAND_MS + 90);
    panel.addEventListener('transitionend', onEnd);
  }

  openCreate(dateKey = null) {
    if (!this.form) return;
    this.form.reset();
    this.form.elements.id.value = '';
    this.form.elements.expense_date.value = dateKey || dayKey(this.today());
    this.#showError('');
    $('#expense-modal-title').textContent = 'Add Expense';
    $('#btn-delete-expense').hidden = true;
    openOverlay(this.modal);
  }

  openEdit(expense) {
    if (!this.form) return;
    this.form.reset();
    this.form.elements.id.value = expense.id;
    this.form.elements.expense_date.value = String(expense.expense_date).slice(0, 10);
    this.form.elements.details.value = expense.details || '';
    this.form.elements.amount.value = expense.amount;
    this.#showError('');
    $('#expense-modal-title').textContent = 'Edit Expense';
    $('#btn-delete-expense').hidden = false;
    openOverlay(this.modal);
  }

  close() {
    closeOverlay(this.modal);
  }

  async save() {
    if (this.saving) return;
    const form = this.form;
    const date = form.elements.expense_date.value;
    const details = String(form.elements.details.value || '').trim();
    const amount = Number(form.elements.amount.value);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return this.#showError('Choose an expense date');
    if (!details) return this.#showError('Enter expense details');
    if (!Number.isFinite(amount) || amount <= 0) return this.#showError('Enter an amount greater than zero');

    this.saving = true;
    const saveBtn = $('#btn-save-expense');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    this.#showError('');
    const id = form.elements.id.value;
    const payload = { expense_date: date, details, amount };
    try {
      if (id) await this.api.updateExpense(id, payload);
      else await this.api.createExpense(payload);
      cancelOverlayClose(this.modal); // saved: do not bounce back to the + popup
      this.close();
      this.actions.notify(id ? 'Expense updated' : 'Expense added');
      await this.actions.dataChanged({ reloadMeta: false });
    } catch (error) {
      this.#showError(error.message || 'Could not save expense');
    } finally {
      this.saving = false;
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Expense';
    }
  }

  async delete(expense) {
    const ok = await this.confirm(
      'Delete expense?',
      `Remove "${expense.details}" (${formatMoney(expense.amount)})? This cannot be undone.`,
      'Delete'
    );
    if (!ok) return;
    try {
      await this.api.deleteExpense(expense.id);
      if (String(this.form.elements.id.value) === String(expense.id)) {
        cancelOverlayClose(this.modal);
        this.close();
      }
      this.actions.notify('Expense deleted');
      await this.actions.dataChanged({ reloadMeta: false });
    } catch (error) {
      this.actions.notifyError(error.message || 'Could not delete expense');
    }
  }

  deleteCurrent() {
    const id = this.form.elements.id.value;
    const expense = this.expenses.find((e) => String(e.id) === id);
    if (expense) this.delete(expense);
  }

  #showError(message) {
    const el = $('#expense-error');
    if (el) {
      el.textContent = message;
      el.hidden = !message;
    }
  }
}
