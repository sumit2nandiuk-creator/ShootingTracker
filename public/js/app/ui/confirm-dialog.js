import { $, $$ } from '../core/dom.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

/** Promise-based, in-app replacement for native browser confirmations. */
export class ConfirmDialog {
  constructor() {
    this.modal = $('#confirm-modal');
    this.title = $('#confirm-title');
    this.message = $('#confirm-message');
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

  ask(message, { title = 'Please confirm', confirmLabel = 'Confirm', cancelLabel = 'Cancel' } = {}) {
    if (this.resolve) this.#finish(false);
    this.mode = 'confirm';
    this.title.textContent = title;
    this.message.textContent = message;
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
    this.message.textContent = message;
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
    if (this.amountInput) {
      this.amountInput.focus();
      this.amountInput.select();
    } else {
      this.confirmButton.focus();
    }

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
