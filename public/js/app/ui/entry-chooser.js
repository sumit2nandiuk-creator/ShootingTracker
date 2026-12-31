import { $, $$ } from '../core/dom.js';
import { closeOverlay, onOverlayClose, openOverlay } from '../core/motion.js';

/**
 * The + button now asks what kind of entry to add: an income/shoot entry or a
 * simple expense. Both destinations are one tap away from the chooser.
 *
 * The same popup also takes a pasted message (a whole expense list, a schedule,
 * or both) and hands it to the import preview — so a chat message can be logged
 * without going to Profile first.
 *
 * Whatever it opens comes back to it: dismiss the income form, the expense form
 * or the preview, and this popup is waiting underneath.
 */
export class EntryChooser {
  constructor({ actions }) {
    this.actions = actions;
    this.modal = $('#choose-entry-modal');
    this.text = $('#choose-entry-text');
    this.pasteButton = $('#btn-choose-text-preview');
  }

  mount() {
    $$('#btn-new-shoot, #btn-new-shoot-fab').forEach((button) =>
      button.addEventListener('click', () => this.open())
    );
    $('#btn-choose-income')?.addEventListener('click', () => this.chooseIncome());
    $('#btn-choose-expense')?.addEventListener('click', () => this.chooseExpense());
    this.pasteButton?.addEventListener('click', () => this.previewPasted());
    $$('#choose-entry-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.close())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'choose-entry-modal') this.close();
    });
  }

  pastedText() {
    return String(this.text?.value || '').trim();
  }

  /** Come back to this popup once `element` is dismissed. */
  #returnHere(element) {
    onOverlayClose(element, () => this.open());
  }

  chooseIncome() {
    this.#returnHere($('#shoot-modal'));
    this.close();
    this.actions.newShoot();
  }

  chooseExpense() {
    this.#returnHere($('#expense-modal'));
    this.close();
    this.actions.newExpense();
  }

  /**
   * Hand the pasted message to the import preview, which opens over this popup.
   *
   * The button is always live — its colour says so — and an empty tap asks for
   * the text instead of doing nothing at all.
   */
  previewPasted() {
    const raw = this.pastedText();
    if (!raw) {
      // no autofocus: on a phone the keyboard would cover the Income / Expense
      // buttons that are the whole point of this popup
      if (this.actions && typeof this.actions.notifyError === 'function') {
        this.actions.notifyError('Paste a message first, or tap Income / Expense below.');
      }
      return;
    }
    this.#returnHere($('#cal-import-modal'));
    this.close();
    const pending = this.actions.previewPastedMessage(raw);
    // the box is only emptied once the message was actually read, so a failed
    // read leaves the text there to try again
    if (pending && typeof pending.then === 'function') {
      pending.then((ok) => {
        if (ok && this.text) this.text.value = '';
      });
    } else if (this.text) {
      this.text.value = '';
    }
  }

  open() {
    openOverlay(this.modal);
  }

  close() {
    closeOverlay(this.modal);
  }
}
