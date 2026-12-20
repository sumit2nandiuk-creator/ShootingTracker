import { $, $$, escapeHtml, text } from '../core/dom.js';
import { dayKey, formatDate, formatLongDateWithDay, formatMoney, formatTime } from '../core/format.js';
import { appStatus, paymentLabel, statusPill } from '../domain/shoot-status.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

/* The settle buttons wear the same two glyphs as the dashboard row toggles. */
const BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.6"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="3.6" y="3.6" width="16.8" height="16.8" rx="4.6" fill="currentColor" stroke="none"/><path d="M8.3 12.2l2.6 2.6 5-5.5" stroke="var(--accent-fill)" stroke-width="2.1" stroke-linecap="round"/></svg>';
const DETAIL_LOADER = '<div class="detail-loader" role="status"><span class="detail-loader-spinner" aria-hidden="true"></span><span>Loading entry…</span></div>';

/** One key/value row; rows without a value are dropped by the caller. */
const kvRow = (label, value, attrs = '') =>
  value ? `<span class="k">${label}</span><span${attrs ? ' ' + attrs : ''}>${value}</span>` : '';

/**
 * The slide-over detail panel.
 *
 * Owns `#drawer` and `#drawer-backdrop` and nothing else; it asks the mediator
 * to edit, refresh or add, so it never reaches into the table or the calendar.
 */
export class ShootDrawer {
  constructor({ api, actions, confirm = async () => false, today = () => new Date() }) {
    this.api = api;
    this.actions = actions;
    this.confirm = confirm;
    this.today = today;
    this.element = $('#drawer');
    this.backdrop = $('#drawer-backdrop');
  }

  mount() {
    this.backdrop.addEventListener('click', (event) => {
      if (event.target.id === 'drawer-backdrop') this.close();
    });
  }

  open() {
    this.element.scrollTop = 0;   // never inherit the last visit's scroll
    const body = this.element.querySelector('.drawer-body');
    if (body) body.scrollTop = 0;
    openOverlay(this.backdrop);
  }

  close() {
    closeOverlay(this.backdrop);
  }

  /** Load a shoot and render its detail panel. */
  async showShoot(id) {
    this.element.innerHTML = DETAIL_LOADER;
    this.open();
    let shoot;
    try {
      shoot = await this.api.getShoot(id);
    } catch (error) {
      this.element.innerHTML = `<div class="drawer-body"><div class="empty">Could not load entry: ${escapeHtml(error.message)}</div></div>`;
      return;
    }

    const paid = +shoot.paid_amount;
    const fee = +shoot.fee;
    const balance = Math.max(0, Math.round((fee - paid) * 100) / 100);
    const canCollect = balance > 0;

    const completed = appStatus(shoot.status) === 'completed';
    const settled = fee > 0 && !canCollect;
    this.element.innerHTML = this.#shootHtml(shoot, { paid, fee, balance, settled, completed });
    this.#bindShoot(shoot, { balance, canCollect, completed, settled });
  }

  /** The "+N more" panel for a calendar day. */
  showDay(dateKey, shoots) {
    this.element.innerHTML = `
    ${drawerHead(formatLongDateWithDay(dateKey), `${shoots.length} entr${shoots.length === 1 ? 'y' : 'ies'} on this day`)}
    <div class="drawer-body">
      ${shoots
        .map(
          (shoot) => `
        <div class="pay-row" data-id="${shoot.id}" style="cursor:pointer">
          ${statusPill(shoot.status)}
          <span>${escapeHtml(shoot.title)}</span>
          <span class="amt">${formatMoney(shoot.fee)}</span>
        </div>`
        )
        .join('')}
      <div class="drawer-actions">
        <button class="btn btn-primary" id="dp-add">+ Add Entry on ${formatDate(dateKey)}</button>
        <button class="btn btn-ghost" data-close>Close</button>
      </div>
    </div>`;
    this.open();

    $$('#drawer .pay-row[data-id]').forEach((row) =>
      row.addEventListener('click', () => this.showShoot(+row.dataset.id))
    );
    this.#bindClose();
    const add = $('#dp-add');
    if (add) {
      add.addEventListener('click', () => {
        this.close();
        this.actions.newShoot(dateKey);
      });
    }
  }

  #shootHtml(shoot, { paid, fee, balance, settled, completed }) {
    const contact = [text(shoot.contact_name), text(shoot.contact_phone)].filter(Boolean).join(' · ');
    const hasMoney = fee > 0 || paid > 0; // nothing booked → leave the money rows out
    const detailRows = [
      kvRow('Coordinator', text(shoot.coordinator)),
      hasMoney ? kvRow('Expected Income', formatMoney(fee), 'class="td-mono"') : '',
      hasMoney ? kvRow('Collected', formatMoney(paid), 'class="td-mono" style="color:var(--green)"') : '',
      hasMoney ? kvRow('Balance', formatMoney(Math.max(0, fee - paid)), 'class="td-mono"') : '',
      kvRow('Client', text(shoot.client_name)),
      kvRow('Type', text(shoot.shoot_type)),
      kvRow('Venue', text(shoot.venue)),
      kvRow('Location', text(shoot.location)),
      kvRow('Contact', contact)
    ].join('');
    const extraRows = Object.entries(shoot.extra || {})
      .filter(([, value]) => text(value))
      .map(([key, value]) => kvRow(escapeHtml(key), text(value)))
      .join('');

    const subtitle =
      formatLongDateWithDay(shoot.shoot_date) +
      (shoot.end_date && shoot.end_date !== shoot.shoot_date ? ` → ${formatLongDateWithDay(shoot.end_date)}` : '') +
      (shoot.start_time ? ` · ${formatTime(shoot.start_time)}` : '');

    return `
      ${drawerHead(escapeHtml(shoot.title), subtitle, `${statusPill(shoot.status)}<span class="pill ${shoot.payment_status}">${escapeHtml(paymentLabel(shoot.payment_status))}</span>`)}
      <div class="drawer-body">
        ${detailRows ? `<div class="section"><h4>Details</h4><div class="kv kv-lead">${detailRows}</div></div>` : ''}
        ${shoot.notes ? `<div class="section"><h4>Notes</h4><div>${escapeHtml(shoot.notes)}</div></div>` : ''}
        ${extraRows ? `<div class="section"><h4>Extra Fields (From Import)</h4><div class="kv">${extraRows}</div></div>` : ''}
        <div class="section"><h4>Payment</h4>
          <div class="pay-list">
            ${(shoot.payments || [])
              .map(
                (payment) => `
              <div class="pay-row">
                <span class="muted small">${formatDate(payment.paid_on)}</span>
                <span>${[payment.method, payment.note].filter(Boolean).map(escapeHtml).join(' <span class="muted small">· </span>')}</span>
                <span class="amt">${formatMoney(payment.amount)}</span>
                <button data-pay-id="${payment.id}" title="Delete payment">✕</button>
              </div>`
              )
              .join('') || `<div class="muted small">${fee ? 'Nothing collected yet.' : 'Set an expected amount to start collecting.'}</div>`}
          </div>
          <div class="pay-total">Collected <b style="color:var(--green)">${formatMoney(paid)}</b> of ${formatMoney(fee)} (${fee ? Math.round((paid / fee) * 100) : 0}%)</div>
          <div class="quick-actions">
            <button class="btn btn-settle${completed ? ' is-on' : ''}" id="mark-complete" aria-pressed="${completed}"
                    title="${completed ? 'Completed — tap to move it back to planned' : 'Mark this entry complete'}">
              ${completed ? TICK : BOX}
              ${completed ? 'Completed' : 'Mark Complete'}
            </button>
            <button class="btn btn-settle${settled ? ' is-on' : ''}" id="pay-mark" aria-pressed="${settled}" ${fee ? '' : 'disabled'}
                    title="${settled ? 'Paid — tap to undo the last payment' : fee ? `Collect ${formatMoney(balance)}` : 'Set an amount first'}">
              ${settled ? TICK : BOX}
              ${settled ? 'Paid' : 'Mark Paid'}
            </button>
          </div>
          <div class="muted small pay-hint">${!fee ? 'Set an amount for this entry first — then it can be marked paid.' : settled ? 'Paid in full — tap Paid again to undo the last payment.' : `Books the remaining ${formatMoney(balance)} as collected today.`}</div>
        </div>
        <div class="drawer-actions">
          <button class="btn" id="dr-edit">✏️ Edit</button>
          <button class="btn btn-danger" id="dr-delete">🗑 Delete</button>
          <button class="btn btn-ghost" data-close>Close</button>
        </div>
      </div>`;
  }

  #bindShoot(shoot, { balance, canCollect, completed, settled }) {
    this.#bindClose();

    const markComplete = $('#mark-complete');
    markComplete.addEventListener('click', async () => {
      markComplete.disabled = true;
      try {
        await this.api.updateShoot(shoot.id, { status: completed ? 'planned' : 'completed' });
        this.actions.notify(completed ? 'Entry moved back to planned' : 'Entry marked complete');
        this.showShoot(shoot.id);
        this.actions.dataChanged({ reloadMeta: false });
      } catch (error) {
        markComplete.disabled = false;
        this.actions.notifyError('Could not update: ' + error.message);
      }
    });

    $('#dr-edit').addEventListener('click', () => {
      this.close();
      this.actions.editShoot(shoot);
    });

    $('#dr-delete').addEventListener('click', async () => {
      if (!(await this.confirm(`Delete “${shoot.title}”? Its payments will be removed too.`, {
        title: 'Delete this entry?', confirmLabel: 'Delete'
      }))) return;
      try {
        await this.api.deleteShoot(shoot.id);
        this.actions.notify('Entry deleted');
        this.close();
        this.actions.dataChanged();
      } catch (error) {
        this.actions.notifyError('Delete failed: ' + error.message);
      }
    });

    const markPaid = $('#pay-mark');
    markPaid.addEventListener('click', async () => {
      markPaid.disabled = true;
      try {
        if (settled) {
          const removed = await this.api.undoLastPayment(shoot.id);
          this.actions.notify(removed ? `Removed ${formatMoney(removed.amount)} from the ledger` : 'Nothing to undo');
        } else {
          await this.api.addPayment(shoot.id, {
            amount: balance,
            paid_on: dayKey(this.today()),
            note: 'Collected'
          });
          this.actions.notify(`Marked ${formatMoney(balance)} as paid`);
        }
        this.showShoot(shoot.id);
        this.actions.dataChanged({ reloadMeta: false });
      } catch (error) {
        markPaid.disabled = false;
        this.actions.notifyError('Could not save: ' + error.message);
      }
    });

    $$('#drawer [data-pay-id]').forEach((button) =>
      button.addEventListener('click', async () => {
        if (!(await this.confirm('This payment will be permanently removed.', {
          title: 'Remove payment?', confirmLabel: 'Remove'
        }))) return;
        try {
          await this.api.deletePayment(button.dataset.payId);
          this.actions.notify('Payment removed');
          this.showShoot(shoot.id);
          this.actions.dataChanged({ reloadMeta: false });
        } catch (error) {
          this.actions.notifyError('Failed: ' + error.message);
        }
      })
    );
  }

  #bindClose() {
    $$('#drawer [data-close]').forEach((button) => button.addEventListener('click', () => this.close()));
  }
}

function drawerHead(title, subtitle, status = '') {
  return `
      <div class="drawer-head">
        <div class="drawer-head-txt">
          <h2>${title}</h2>
          <div class="sub">${subtitle}</div>
          ${status ? `<div class="drawer-status">${status}</div>` : ''}
        </div>
        <button class="btn popup-close" data-close aria-label="Close" title="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
      </div>`;
}
