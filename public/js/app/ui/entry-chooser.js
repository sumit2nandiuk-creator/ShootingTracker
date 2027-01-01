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
    // ✕ or a tap outside abandons the draft — closing the popup is not the same
    // as closing the preview over it, which comes back with the text intact
    $$('#choose-entry-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.dismiss())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'choose-entry-modal') this.dismiss();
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
    // the box keeps what was typed: closing the preview brings this popup back
    // with the same text in place, ready to fix or read again
    this.actions.previewPastedMessage(raw, mode);
  }

  /**
   * Come back with one box already holding some text — the lines the preview
   * could not read, so they can be fixed and read again.
   *
   * @param {'shoot'|'expense'} kind which box to fill
   * @param {string} text what to put in it
   */
  openWith(kind = 'shoot', text = '') {
    const field = this.fields[kind] || this.fields.shoot;
    if (field) field.value = String(text || '');
    this.open();
  }

  /**
   * The message was added, so the box starts empty next time the + button is
   * tapped. A message that was only partly added keeps its leftovers instead
   * (see openWith), and a cancelled preview keeps everything.
   *
   * @param {'entries'|'expenses'|'both'} mode which box was read
   */
  clearRead(mode = 'both') {
    const kinds = mode === 'expenses' ? ['expense'] : mode === 'entries' ? ['shoot'] : ['shoot', 'expense'];
    for (const kind of kinds) {
      const field = this.fields[kind];
      if (field) field.value = '';
    }
  }

  /** Empty both boxes — the next + tap starts fresh. */
  clearDraft() {
    for (const field of Object.values(this.fields)) {
      if (field) field.value = '';
    }
  }

  /**
   * The visitor shut this popup themselves (✕, tap outside): the draft goes
   * with it. Handing off to a child popup and coming back keeps it.
   */
  dismiss() {
    this.clearDraft();
    this.close();
  }

  open() {
    openOverlay(this.modal);
  }

  close() {
    closeOverlay(this.modal);
  }
}
