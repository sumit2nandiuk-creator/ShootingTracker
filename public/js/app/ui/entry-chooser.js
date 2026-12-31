import { $, $$ } from '../core/dom.js';
import { closeOverlay, onOverlayClose, openOverlay } from '../core/motion.js';

/**
 * The + button now asks what kind of entry to add: an income/shoot entry or a
 * simple expense. Both destinations are one tap away from the chooser.
 *
 * Above those choices sit two paste boxes — one for a shooting schedule, one
 * for expenses — so a chat message can be logged without going to Profile
 * first.
 *
 * Whatever it opens comes back to it: dismiss the income form, the expense form
 * or the preview, and this popup is waiting underneath.
 */
export class EntryChooser {
  constructor({ actions }) {
    this.actions = actions;
    this.modal = $('#choose-entry-modal');
    this.fields = {
      shoot: $('#choose-entry-shoot-text'),
      expense: $('#choose-entry-expense-text')
    };
  }

  mount() {
    $$('#btn-new-shoot, #btn-new-shoot-fab').forEach((button) =>
      button.addEventListener('click', () => this.open())
    );
    $('#btn-choose-income')?.addEventListener('click', () => this.chooseIncome());
    $('#btn-choose-expense')?.addEventListener('click', () => this.chooseExpense());
    $$('#choose-entry-modal [data-paste-kind]').forEach((button) =>
      button.addEventListener('click', () => this.previewPasted(button.dataset.pasteKind))
    );
    $$('#choose-entry-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.close())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'choose-entry-modal') this.close();
    });
  }

  /** The text sitting in one of the two boxes. */
  pastedText(kind = 'shoot') {
    return String(this.fields[kind]?.value || '').trim();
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
   * Hand a pasted message to the import preview, which opens over this popup.
   *
   * The buttons are always live — their colour says so — and an empty tap asks
   * for the text instead of doing nothing at all.
   *
   * @param {'shoot'|'expense'} kind which of the two boxes to read
   */
  previewPasted(kind = 'shoot') {
    const field = this.fields[kind] || this.fields.shoot;
    const raw = String(field?.value || '').trim();
    if (!raw) {
      // no autofocus: on a phone the keyboard would cover the Income / Expense
      // buttons that are the whole point of this popup
      if (this.actions && typeof this.actions.notifyError === 'function') {
        const what = kind === 'expense' ? 'an expense' : 'a shooting entry';
        this.actions.notifyError(`Paste ${what} first, or tap Income / Expense below.`);
      }
      return;
    }
    this.#returnHere($('#cal-import-modal'));
    this.close();
    // the shooting-entry box reads entries only, the expense box expenses only
    const mode = kind === 'expense' ? 'expenses' : 'entries';
    const pending = this.actions.previewPastedMessage(raw, mode);
    // the box is only emptied once the message was actually read, so a failed
    // read leaves the text there to try again
    if (pending && typeof pending.then === 'function') {
      pending.then((ok) => {
        if (ok && field) field.value = '';
      });
    } else if (field) {
      field.value = '';
    }
  }

  open() {
    openOverlay(this.modal);
  }

  close() {
    closeOverlay(this.modal);
  }
}
