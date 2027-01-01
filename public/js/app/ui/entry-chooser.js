import { $, $$ } from '../core/dom.js';
import { closeOverlay, onOverlayClose, openOverlay } from '../core/motion.js';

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

/** What each error code means in words a person can act on. */
const SPEECH_ERRORS = {
  'not-allowed': 'Microphone access is blocked — allow it in the browser and try again.',
  'service-not-allowed': 'Microphone access is blocked — allow it in the browser and try again.',
  'audio-capture': 'No microphone was found on this device.',
  network: 'Dictation needs a connection — check the network and try again.',
  'no-speech': 'Nothing was heard — tap the mic and speak again.',
  aborted: ''
};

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
    this.recognition = null;
    this.dictating = null;
    this.dictationBase = '';
    this.dictationFinal = '';
  }

  /** The browser's recogniser, or null where speech is not offered. */
  static speechCtor() {
    if (typeof window === 'undefined') return null;
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  /** Does this browser let the user dictate? */
  static get canDictate() {
    return Boolean(EntryChooser.speechCtor());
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
    if (!EntryChooser.speechCtor()) {
      // no recogniser in this browser: the controls are simply not there
      for (const el of [...this.micButtons, ...this.languageButtons]) el.hidden = true;
      const row = $('#choose-entry-dictate');
      if (row) row.hidden = true;
      return;
    }
    this.speechLang = readSpeechLang();
    this.#syncLanguageButtons();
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
    // switch mid-sentence: restart the recogniser in the new language
    if (this.dictating) {
      const kind = this.dictating;
      this.stopDictation();
      this.toggleDictation(kind);
    }
  }

  #syncLanguageButtons() {
    for (const button of this.languageButtons) {
      const on = button.dataset.speechLang === this.speechLang;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', String(on));
    }
  }

  #syncMicButtons() {
    for (const button of this.micButtons) {
      const on = button.dataset.micKind === this.dictating;
      button.classList.toggle('is-listening', on);
      button.setAttribute('aria-pressed', String(on));
      button.title = on ? 'Stop dictating' : 'Speak instead of typing';
    }
  }

  /**
   * Tap to speak into one of the boxes: what is heard is added after whatever
   * is already typed there, so a spoken line never erases a pasted one.
   *
   * @param {'shoot'|'expense'} kind
   */
  toggleDictation(kind) {
    if (this.dictating === kind) {
      this.stopDictation();
      return;
    }
    if (this.dictating) this.stopDictation();
    const field = this.fields[kind];
    const Ctor = EntryChooser.speechCtor();
    if (!field || !Ctor) return;

    const recognition = new Ctor();
    recognition.lang = this.speechLang;
    recognition.continuous = true;
    recognition.interimResults = true;
    this.recognition = recognition;
    this.dictating = kind;
    this.dictationBase = String(field.value || '').trim();
    this.dictationFinal = '';
    this.#syncMicButtons();

    recognition.onresult = (event) => {
      let finals = '';
      let interim = '';
      const results = event && event.results ? event.results : [];
      for (let i = 0; i < results.length; i += 1) {
        const result = results[i];
        const chunk = result && result[0] ? String(result[0].transcript || '') : '';
        if (result && result.isFinal) finals += chunk;
        else interim += chunk;
      }
      this.dictationFinal = finals;
      const spoken = `${finals}${interim}`.trim();
      field.value = [this.dictationBase, spoken].filter(Boolean).join('\n');
    };
    recognition.onerror = (event) => {
      const message = SPEECH_ERRORS[event && event.error];
      if (message && this.actions && typeof this.actions.notifyError === 'function') {
        this.actions.notifyError(message);
      }
      this.stopDictation();
    };
    recognition.onend = () => {
      // the browser stopped on its own (silence, tab hidden): leave the text
      if (this.dictating === kind) this.stopDictation();
    };

    try {
      recognition.start();
    } catch {
      this.stopDictation();
    }
  }

  stopDictation() {
    const recognition = this.recognition;
    this.recognition = null;
    this.dictating = null;
    this.#syncMicButtons();
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    try {
      recognition.stop();
    } catch {
      /* already stopped */
    }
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
