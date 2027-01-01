import { $, $$ } from '../core/dom.js';
import { closeOverlay, onOverlayClose, openOverlay } from '../core/motion.js';
import { Dictation, canDictate } from '../core/speech.js';

const SPEECH_LANG_KEY = 'shootingtracker-speech-lang';
const SPEECH_LANGS = ['en-IN', 'bn-IN'];

/** The language the last dictation used, remembered across sessions. */
function readSpeechLang() {
  try {
    const saved = localStorage.getItem(SPEECH_LANG_KEY);
    return SPEECH_LANGS.includes(saved) ? saved : 'en-IN';
  } catch {
    return 'en-IN';
  }
}

function writeSpeechLang(lang) {
  try {
    localStorage.setItem(SPEECH_LANG_KEY, lang);
  } catch {
    /* private mode: the choice just does not persist */
  }
}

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
    // dictation: which box is listening, and what was in it beforehand
    this.speechLang = 'en-IN';
    this.micButtons = [];
    this.languageButtons = [];
    this.dictation = null;
    this.dictating = null;
    this.dictationBase = '';
    this.statusEl = null;
    this.dictationHint = '';
  }

  /** Does this browser let the user dictate? */
  static get canDictate() {
    return canDictate();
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
    this.#mountDictation();
  }

  #mountDictation() {
    this.micButtons = $$('#choose-entry-modal [data-mic-kind]');
    this.languageButtons = $$('#choose-entry-modal [data-speech-lang]');
    if (!canDictate()) {
      // no recogniser in this browser: the controls are simply not there
      for (const el of [...this.micButtons, ...this.languageButtons]) el.hidden = true;
      const row = $('#choose-entry-dictate');
      if (row) row.hidden = true;
      return;
    }
    this.statusEl = $('#choose-entry-dictate-status');
    this.speechLang = readSpeechLang();
    this.#syncLanguageButtons();
    this.dictation = new Dictation({
      onText: ({ finalText, interim }) => this.#showDictation(finalText, interim),
      onState: () => this.#syncMicButtons(),
      // a hint stays in the popup's top row: a refused restart is not an
      // error the user has to be interrupted for
      onHint: (text) => {
        this.dictationHint = String(text || '');
        this.#syncMicButtons();
      },
      // the phone has no Bengali engine, so the switch moves to English
      onLang: (lang) => {
        this.speechLang = SPEECH_LANGS.includes(lang) ? lang : 'en-IN';
        writeSpeechLang(this.speechLang);
        this.#syncLanguageButtons();
      },
      onError: (message) => {
        if (this.actions && typeof this.actions.notifyError === 'function') this.actions.notifyError(message);
      }
    });
    for (const button of this.languageButtons) {
      button.addEventListener('click', () => this.setSpeechLang(button.dataset.speechLang));
    }
    for (const button of this.micButtons) {
      button.addEventListener('click', () => this.toggleDictation(button.dataset.micKind));
    }
  }

  /** English or Bengali — remembered for next time. */
  setSpeechLang(lang) {
    const next = SPEECH_LANGS.includes(lang) ? lang : 'en-IN';
    if (next === this.speechLang) {
      this.#syncLanguageButtons();
      return;
    }
    this.speechLang = next;
    writeSpeechLang(next);
    this.#syncLanguageButtons();
    // switch mid-sentence: the microphone keeps running, hearing the new language
    if (this.dictating) this.dictation?.setLang(next);
  }

  #syncLanguageButtons() {
    for (const button of this.languageButtons) {
      const on = button.dataset.speechLang === this.speechLang;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', String(on));
    }
  }

  #syncMicButtons() {
    const listening = Boolean(this.dictating) && Boolean(this.dictation && this.dictation.listening);
    for (const button of this.micButtons) {
      const on = listening && button.dataset.micKind === this.dictating;
      button.classList.toggle('is-listening', on);
      button.setAttribute('aria-pressed', String(on));
      button.title = on ? 'Stop dictating' : 'Speak instead of typing';
    }
    this.#showStatus(listening);
  }

  /** One line of truth in the popup: listening, a hint, or nothing at all. */
  #showStatus(listening) {
    if (!this.statusEl) return;
    const text = listening ? 'Listening…' : this.dictationHint;
    this.statusEl.textContent = text || '';
    this.statusEl.classList.toggle('is-on', Boolean(listening));
    this.statusEl.classList.toggle('is-hint', !listening && Boolean(text));
  }

  /** Put what was heard under whatever is already typed in the box. */
  #showDictation(finalText, interim) {
    const field = this.fields[this.dictating];
    if (!field) return;
    const spoken = [finalText, interim].filter(Boolean).join(' ');
    field.value = [this.dictationBase, spoken].filter(Boolean).join('\n');
  }

  /**
   * Tap to speak into one of the boxes: what is heard is added after whatever
   * is already typed there, so a spoken line never erases a pasted one. The
   * browser stops listening on its own after a silence; Dictation starts it
   * again, so the mic stays on until it is tapped off.
   *
   * @param {'shoot'|'expense'} kind
   */
  toggleDictation(kind) {
    if (!this.dictation) return;
    // tapping a live mic stops it; tapping one that has gone quiet (the app
    // was in the background, the browser refused a restart) starts it again
    if (this.dictating === kind && this.dictation.active) {
      this.stopDictation();
      return;
    }
    this.stopDictation();
    const field = this.fields[kind];
    if (!field) return;
    this.dictating = kind;
    this.dictationBase = String(field.value || '').trim();
    this.dictationHint = '';
    this.dictation.begin(this.speechLang);
    this.#syncMicButtons();
  }

  /** Microphone off — tapping the mic, reading a box, or leaving the popup. */
  stopDictation() {
    this.dictation?.end();
    this.dictating = null;
    this.dictationHint = '';
    this.#syncMicButtons();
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
    this.stopDictation();
    closeOverlay(this.modal);
  }
}
