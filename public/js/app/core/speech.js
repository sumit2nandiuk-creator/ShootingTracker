/**
 * Dictation on top of the browser's own speech recogniser.
 *
 * The recogniser is a fussy thing: it stops after a silence, it stops when the
 * tab is hidden, it refuses `start()` while the previous session is still
 * letting go of the microphone, and Safari ends after every single phrase. Left
 * alone, that is the "it worked once and then stopped listening" behaviour.
 *
 * So this class owns one *intention* — "the microphone is on" — and as many
 * short sessions as it needs to keep that true. When a session ends on its own
 * another one is started, with a small growing delay if the endings come too
 * fast (so a broken browser cannot spin), and a hard stop after a few tries
 * with a message the user can act on.
 */

const SPEECH_ERRORS = {
  'not-allowed': 'Microphone access is blocked — allow it in the browser, then tap the mic again.',
  'service-not-allowed': 'Microphone access is blocked — allow it in the browser, then tap the mic again.',
  'audio-capture': 'No microphone was found on this device.',
  network: 'Dictation needs a connection — check the network and tap the mic again.',
  busy: 'The microphone is busy — wait a moment, then tap the mic again.',
  'no-speech': '',
  aborted: ''
};

/** The browser's recogniser, or null where speech is not offered at all. */
export function speechRecognitionCtor(win = typeof window === 'undefined' ? null : window) {
  if (!win) return null;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

/** Can this browser dictate? */
export const canDictate = (win) => Boolean(speechRecognitionCtor(win));

export class Dictation {
  /**
   * @param {object} options
   * @param {(payload: {finalText: string, interim: string}) => void} options.onText every word, as it lands
   * @param {(listening: boolean) => void} [options.onState] microphone on / off
   * @param {(message: string) => void} [options.onError] something the user must fix
   * @param {Window} [options.win] the window to take the recogniser from
   */
  constructor({ onText, onState, onError, win } = {}) {
    this.onText = onText || (() => {});
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.win = win || (typeof window === 'undefined' ? null : window);
    this.lang = 'en-IN';
    this.wanted = false;
    this.listening = false;
    this.session = null;
    this.committed = '';
    this.stalls = 0;
    this.startedAt = 0;
    this.timer = null;
    this.watching = false;
    this.onVisible = () => {
      const doc = this.win && this.win.document;
      if (doc && doc.hidden) {
        // in the background the microphone is let go; the intent stays on, so
        // coming back starts listening again instead of silently doing nothing
        clearTimeout(this.timer);
        this.timer = null;
        this.#absorb();
        this.#releaseSession();
        this.#setListening(false);
        return;
      }
      if (this.wanted && !this.session && !this.timer) this.#spawn();
    };
  }

  /** True while the microphone is meant to be on. */
  get active() {
    return this.wanted;
  }

  /**
   * Turn the microphone on. Speaking again with a new language restarts it.
   *
   * @param {string} [lang] BCP-47 tag, e.g. `en-IN` or `bn-IN`
   */
  begin(lang) {
    if (lang) this.lang = lang;
    if (!speechRecognitionCtor(this.win)) return false;
    if (!this.wanted) this.committed = '';
    this.wanted = true;
    this.#listenForReturn();
    this.#spawn();
    return true;
  }

  /** Change the language mid-sentence — the next session hears the new one. */
  setLang(lang) {
    if (!lang || lang === this.lang) return;
    this.lang = lang;
    if (this.wanted) this.#respawn();
  }

  /** Turn the microphone off and let go of it. */
  end() {
    this.wanted = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.#releaseSession();
    this.#setListening(false);
    this.#stopWatching();
  }

  /** Forget this popup: no session, no timers, nothing left holding the mic. */
  dispose() {
    this.end();
    this.committed = '';
  }

  #listenForReturn() {
    const doc = this.win && this.win.document;
    if (!doc || this.watching) return;
    doc.addEventListener('visibilitychange', this.onVisible);
    this.watching = true;
  }

  #stopWatching() {
    const doc = this.win && this.win.document;
    if (!doc || !this.watching) return;
    doc.removeEventListener('visibilitychange', this.onVisible);
    this.watching = false;
  }

  /** Drop the current session's handlers so a late event cannot reach us. */
  #detach() {
    const session = this.session;
    this.session = null;
    if (!session) return;
    for (const key of ['onresult', 'onerror', 'onend', 'onstart', 'onaudioend']) {
      try {
        session.recognition[key] = null;
      } catch {
        /* some browsers expose these read-only */
      }
    }
  }

  /** Let go of the live session without forgetting that the mic should be on. */
  #releaseSession() {
    const session = this.session;
    this.#detach();
    if (session) this.#release(session.recognition);
    return session;
  }

  /** Silence the old session and start a fresh one, keeping what was heard. */
  #respawn() {
    clearTimeout(this.timer);
    this.timer = null;
    this.#absorb();
    this.#detach();
    this.#spawn();
  }

  #spawn() {
    if (!this.wanted) return;
    const Ctor = speechRecognitionCtor(this.win);
    if (!Ctor) {
      this.#fail('busy');
      return;
    }
    const previous = this.session;
    if (previous) {
      // one session at a time: let the old one go first
      this.#detach();
      this.#release(previous.recognition);
    }
    let recognition;
    try {
      recognition = new Ctor();
    } catch {
      this.#fail('busy');
      return;
    }
    const session = { recognition, final: '', interim: '', heard: new Set() };
    this.session = session;
    recognition.lang = this.lang;
    recognition.continuous = true;
    recognition.interimResults = true;
    try {
      recognition.maxAlternatives = 1;
    } catch {
      /* not every implementation has it */
    }

    recognition.onstart = () => {
      if (this.session !== session) return;
      this.stalls = 0;
      this.startedAt = Date.now();
      this.#setListening(true);
    };
    recognition.onresult = (event) => {
      if (this.session !== session) return;
      let interim = '';
      const results = (event && event.results) || [];
      for (let i = 0; i < results.length; i += 1) {
        const result = results[i];
        const chunk = result && result[0] ? String(result[0].transcript || '') : '';
        if (result && result.isFinal) {
          // each finished phrase is taken once, however often the browser
          // sends the list back to us
          if (session.heard.has(i)) continue;
          session.heard.add(i);
          session.final = [session.final, chunk].filter(Boolean).join(' ').trim();
        } else {
          interim += chunk;
        }
      }
      session.interim = interim;
      this.#emit();
    };
    recognition.onerror = (event) => {
      if (this.session !== session) return;
      const code = event && event.error;
      const message = SPEECH_ERRORS[code];
      // silence is not an error: the next session simply starts listening again
      if (code === 'no-speech' || code === 'aborted') return;
      if (message === '') return;
      if (message) {
        this.#absorb();
        this.#detach();
        this.#release(recognition);
        this.wanted = false;
        this.#setListening(false);
        this.#stopWatching();
        this.onError(message);
        return;
      }
      // an unknown hiccup: let onend decide whether to try again
    };
    recognition.onend = () => {
      if (this.session !== session) return;
      this.#absorb();
      this.session = null;
      if (!this.wanted) {
        this.#setListening(false);
        return;
      }
      // the browser stopped on its own — hearing us out is not the same as
      // the user switching the mic off, so start listening again
      this.#scheduleRestart();
    };

    this.startedAt = Date.now();
    try {
      recognition.start();
      // some browsers are slow (or silent) about onstart, so the mic shows as
      // live straight away rather than looking dead after a tap
      this.#setListening(true);
    } catch {
      // "already started" right after the previous session ended: retry shortly
      this.session = null;
      this.#scheduleRestart();
    }
  }

  /**
   * A session is over: keep everything it heard (including a phrase that was
   * still interim when it ended) for the next session to build on. Without
   * this, restarting the recogniser would silently drop the earlier words.
   */
  #absorb() {
    const session = this.session;
    if (!session) return;
    const heard = [session.final, session.interim].filter(Boolean).join(' ').trim();
    session.final = '';
    session.interim = '';
    if (heard) this.committed = [this.committed, heard].filter(Boolean).join(' ');
    this.#emit();
  }

  #emit() {
    const session = this.session;
    if (!session) return;
    const finalText = [this.committed, session.final].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const interim = String(session.interim || '').replace(/\s+/g, ' ').trim();
    this.onText({ finalText, interim });
  }

  #scheduleRestart() {
    if (!this.wanted) return;
    const quick = Date.now() - this.startedAt < 900;
    this.stalls = quick ? this.stalls + 1 : 0;
    if (this.stalls > 6) {
      this.#fail('busy');
      return;
    }
    clearTimeout(this.timer);
    const delay = quick ? Math.min(180 * this.stalls, 2000) : 120;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.#spawn();
    }, delay);
  }

  #fail(code) {
    this.wanted = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.#releaseSession();
    this.#setListening(false);
    this.#stopWatching();
    const message = SPEECH_ERRORS[code] || '';
    if (message) this.onError(message);
  }

  #setListening(on) {
    if (this.listening === on) return;
    this.listening = on;
    this.onState(on);
  }

  #release(recognition) {
    try {
      if (typeof recognition.abort === 'function') recognition.abort();
      else recognition.stop();
    } catch {
      /* already gone */
    }
  }
}
