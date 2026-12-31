import { $, $$, escapeHtml } from '../core/dom.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

/** The disc at the top of the dialog, one drawing per kind of question. */
const CONFIRM_ICONS = {
  danger:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4 7h16"/><path d="M9.5 7V5.4A1.4 1.4 0 0 1 10.9 4h2.2a1.4 1.4 0 0 1 1.4 1.4V7"/>' +
    '<path d="M6.3 7l.9 12.1A1.9 1.9 0 0 0 9.1 21h5.8a1.9 1.9 0 0 0 1.9-1.9L17.7 7"/>' +
    '<path d="M10.4 11v6M13.6 11v6"/></svg>',
  money:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="8.6"/>' +
    '<path d="M9 8.6h6M9 11.4h6M9.4 8.6c3.3 0 4.6 1.2 4.6 2.8s-1.3 2.8-4.6 2.8H8.6l4.6 4.2"/></svg>',
  default:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
    '<circle cx="12" cy="12" r="8.6"/>' +
    '<path d="M9.6 9.4a2.5 2.5 0 1 1 3.7 2.3c-.8.4-1.3 1-1.3 1.9v.2"/><path d="M12 16.8h.01"/></svg>'
};

/** Promise-based, in-app replacement for native browser confirmations. */
export class ConfirmDialog {
  constructor() {
    this.modal = $('#confirm-modal');
    this.title = $('#confirm-title');
    this.message = $('#confirm-message');
    this.iconEl = $('#confirm-icon');
    this.dialog = this.modal ? this.modal.querySelector('.confirm-dialog') : null;
    this.amountWrap = $('#confirm-amount-wrap');
    this.amountLabel = $('#confirm-amount-label');
    this.amountInput = $('#confirm-amount');
    this.errorEl = $('#confirm-error');
    this.cancelButton = $('#confirm-cancel');
    this.confirmButton = $('#confirm-accept');
    this.resolve = null;
    this.mode = 'confirm'; // 'confirm' | 'amount'
    this.previousFocus = null;
    this.onKeydown = (event) => this.#onKeydown(event);
  }

  /** Validate an edited payment amount string (returns a finite number >= 0, or null). */
  static parsePaymentAmount(raw) {
    const text = String(raw ?? '').trim();
    if (!text) return null;
    const value = Number(text);
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 100) / 100;
  }

  mount() {
    this.cancelButton.addEventListener('click', () => this.#cancel());
    this.confirmButton.addEventListener('click', () => this.#accept());
    this.modal.addEventListener('click', (event) => {
      if (event.target === this.modal) this.#cancel();
    });
    this.amountInput?.addEventListener('input', () => {
      if (this.errorEl) this.errorEl.hidden = true;
    });
    this.amountInput?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.#accept();
      }
    });
  }

  /**
   * Write the message, with the quoted subject (usually an entry's title)
   * picked out in bold so the question reads at a glance.
   */
  #writeMessage(message) {
    const safe = escapeHtml(String(message ?? ''));
    this.message.innerHTML = safe.replace(/“([^”]+)”/, '<b>“$1”</b>');
  }

  /**
   * Colour the disc and draw its icon.
   *
   * @param {'danger'|'money'|'default'} tone
   */
  #setTone(tone = 'danger') {
    const safe = CONFIRM_ICONS[tone] ? tone : 'default';
    if (this.dialog) this.dialog.dataset.tone = safe;
    if (this.iconEl) this.iconEl.innerHTML = CONFIRM_ICONS[safe];
  }

  ask(message, { title = 'Please confirm', confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'danger' } = {}) {
    if (this.resolve) this.#finish(false);
    this.mode = 'confirm';
    this.title.textContent = title;
    this.#writeMessage(message);
    this.#setTone(tone);
    if (this.amountWrap) this.amountWrap.hidden = true;
    if (this.errorEl) this.errorEl.hidden = true;
    this.confirmButton.textContent = confirmLabel;
    this.cancelButton.textContent = cancelLabel;
    this.confirmButton.classList.add('btn-danger');
    this.confirmButton.classList.remove('btn-primary');
    this.previousFocus = document.activeElement;
    openOverlay(this.modal);
    document.addEventListener('keydown', this.onKeydown);
    this.cancelButton.focus();

    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  /**
   * Confirmation dialog with an editable rupee amount input.
   * Resolves to the validated number (>= 0), or `null` if cancelled.
   */
  askAmount(
    message,
    { title = 'Confirm payment', amount = 0, label = 'Amount received (₹)', confirmLabel = 'Mark Paid', cancelLabel = 'Cancel' } = {}
  ) {
    if (this.resolve) this.#finish(null);
    this.mode = 'amount';
    this.title.textContent = title;
    this.#writeMessage(message);
    this.#setTone('money');
    if (this.amountLabel) this.amountLabel.textContent = label;
    if (this.amountInput) {
      const num = Number(amount);
      this.amountInput.value = Number.isFinite(num) && num >= 0 ? String(Math.round(num * 100) / 100) : '';
    }
    if (this.amountWrap) this.amountWrap.hidden = false;
    if (this.errorEl) this.errorEl.hidden = true;
    this.confirmButton.textContent = confirmLabel;
    this.cancelButton.textContent = cancelLabel;
    this.confirmButton.classList.remove('btn-danger');
    this.confirmButton.classList.add('btn-primary');
    this.previousFocus = document.activeElement;
    openOverlay(this.modal);
    document.addEventListener('keydown', this.onKeydown);
    this.cancelButton.focus();

    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  #accept() {
    if (this.mode === 'amount') {
      const parsed = ConfirmDialog.parsePaymentAmount(this.amountInput?.value);
      if (parsed === null) {
        if (this.errorEl) {
          this.errorEl.textContent = 'Enter a valid amount (0 or more).';
          this.errorEl.hidden = false;
        }
        this.amountInput?.focus();
        return;
      }
      this.#finish(parsed);
      return;
    }
    this.#finish(true);
  }

  #cancel() {
    this.#finish(this.mode === 'amount' ? null : false);
  }

  #onKeydown(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.#cancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = $$('.confirm-dialog button:not(:disabled), .confirm-dialog input:not(:disabled)', this.modal)
      .filter((el) => !el.closest('[hidden]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  #finish(result) {
    if (!this.resolve) return;
    const resolve = this.resolve;
    this.resolve = null;
    document.removeEventListener('keydown', this.onKeydown);
    closeOverlay(this.modal);
    resolve(result);
    this.previousFocus?.focus?.();
  }
}
