import { $, $$ } from '../core/dom.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

/**
 * The + button now asks what kind of entry to add: an income/shoot entry or a
 * simple expense. Both destinations are one tap away from the chooser.
 *
 * The same popup also takes a pasted message (a whole expense list, a schedule,
 * or both) and hands it to the import preview — so a chat message can be logged
 * without going to Profile first.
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
    $('#btn-choose-income')?.addEventListener('click', () => {
      this.close();
      this.actions.newShoot();
    });
    $('#btn-choose-expense')?.addEventListener('click', () => {
      this.close();
      this.actions.newExpense();
    });
    this.text?.addEventListener('input', () => this.syncPasteButton());
    this.pasteButton?.addEventListener('click', () => this.previewPasted());
    $$('#choose-entry-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.close())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'choose-entry-modal') this.close();
    });
  }

  /** The "Read pasted message" button is only live once something is pasted. */
  syncPasteButton() {
    if (!this.pasteButton) return;
    this.pasteButton.disabled = !this.pastedText();
  }

  pastedText() {
    return String(this.text?.value || '').trim();
  }

  /** Hand the pasted message to the import preview, which opens over this popup. */
  previewPasted() {
    const raw = this.pastedText();
    if (!raw) {
      this.syncPasteButton();
      return;
    }
    if (this.text) this.text.value = ''; // the text lives on in the preview
    this.syncPasteButton();
    this.close();
    this.actions.previewPastedMessage(raw);
  }

  open() {
    openOverlay(this.modal);
    this.syncPasteButton();
  }

  close() {
    closeOverlay(this.modal);
  }
}
