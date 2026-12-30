import { $, $$ } from '../core/dom.js';
import { closeOverlay, openOverlay } from '../core/motion.js';

/**
 * The + button now asks what kind of entry to add: an income/shoot entry or a
 * simple expense. Both destinations are one tap away from the chooser.
 */
export class EntryChooser {
  constructor({ actions }) {
    this.actions = actions;
    this.modal = $('#choose-entry-modal');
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
    $$('#choose-entry-modal [data-close]').forEach((button) =>
      button.addEventListener('click', () => this.close())
    );
    this.modal?.addEventListener('click', (event) => {
      if (event.target.id === 'choose-entry-modal') this.close();
    });
  }

  open() {
    openOverlay(this.modal);
  }

  close() {
    closeOverlay(this.modal);
  }
}
