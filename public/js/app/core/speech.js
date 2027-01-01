/**
 * Dictation on top of the browser's own speech recogniser.
 *
 * The recogniser is a fussy thing: it stops after a silence, it stops when the
 * tab is hidden, it refuses `start()` while the previous session is still
 * letting go of the microphone, and some browsers refuse a restart that comes
 * without a fresh tap. Left alone, that is the "it worked once and then
 * stopped listening" behaviour.
 *
 * So this class owns one *intention* — "the microphone is on" — and as many
 * short sessions as it needs to keep that true. Three rules keep it honest:
 *
 *   1. A session that heard something is always followed by another one,
 *      quickly, keeping what was heard.
 *   2. A session that heard nothing is followed by a slower, slower, then no
 *      restart — hammering a silent microphone is what gets refused.
 *   3. A refusal that arrives on an *automatic* restart is not the user's
 *      fault and is not "access blocked": the mic goes quiet with a one-line
 *      hint, and the next tap starts it again.
 */

const FALLBACK_LANG = 'en-IN';

/** Long enough to read, short enough to sit in the popup's top row. */
const HINTS = {
  restart: 'Tap the mic to speak again',
  silent: 'Tap the mic when you are ready',
  blockedAuto: 'The mic was refused — tap it to try again',
  offline: 'Dictation needs a connection — tap the mic to retry',
  serviceAuto: 'The speech service stopped — tap the mic to retry',
  language: 'Bengali is not on this device — using English'
};

const MESSAGES = {
  blocked: 'Microphone access is blocked for this site — allow the microphone in the browser settings, then tap the mic again.',
  refused: 'The browser did not take the microphone — check the site’s microphone permission, then tap the mic again.',
  stopped: 'The browser stopped listening — tap the mic to start again.',
  service: 'This browser has no speech service to call on — Chrome or Safari can dictate, or type instead.',
  noMic: 'No microphone was found on this device.',
  busy: 'Another app is using the microphone — close it and tap the mic again.',
  network: 'Dictation needs a connection — check the network and tap the mic again.',
  language: 'This device has no Bengali speech engine — switch to English, or type instead.',
  inApp: 'Open this page in Chrome or Safari — an app’s built-in browser cannot use the microphone.'
};

/** Built-in browsers (WhatsApp, Instagram, Facebook…) never get the microphone. */
const IN_APP_BROWSER = /FBAN|FBAV|FB_IAB|Instagram|Line\/|WhatsApp|Snapchat|MicroMessenger|GSA\/|; wv\)/i;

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
   * @param {(text: string) => void} [options.onHint] a quiet one-liner for the popup, no toast
   * @param {(lang: string) => void} [options.onLang] the language was changed for the user
   * @param {Window} [options.win] the window to take the recogniser from
   */
  constructor({ onText, onState, onError, onHint, onLang, win } = {}) {
    this.onText = onText || (() => {});
    this.onState = onState || (() => {});
    this.onError = onError || (() => {});
    this.onHint = onHint || (() => {});
    this.onLang = onLang || (() => {});
    this.win = win || (typeof window === 'undefined' ? null : window);
    this.lang = 'en-IN';
    this.wanted = false;
    this.listening = false;
    this.session = null;
    this.committed = '';
    this.silent = 0;
    this.retries = 0;
    this.probed = false;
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
      if (this.wanted && !this.session && !this.timer) this.#spawn(false);
    };
  }

  /** True while the microphone is meant to be on. */
  get active() {
    return this.wanted;
  }

  /**
   * Turn the microphone on. Always called from a tap, which is the gesture most
   * browsers insist on before they will listen at all.
   *
   * @param {string} [lang] BCP-47 tag, e.g. `en-IN` or `bn-IN`
   */
  begin(lang) {
    if (lang) this.lang = lang;
    if (!speechRecognitionCtor(this.win)) return false;
    if (!this.wanted) this.committed = '';
    this.wanted = true;
    this.silent = 0;
    this.retries = 0;
    this.probed = false;
    this.#listenForReturn();
    this.#spawn(true);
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
    this.silent = 0;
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
    this.#releaseSession();
    this.#spawn(false);
  }

  /**
   * @param {boolean} manual true when a tap asked for this session; browsers
   *   treat a gesture-initiated start very differently from an automatic one
   */
  #spawn(manual) {
    if (!this.wanted) return;
    const Ctor = speechRecognitionCtor(this.win);
    if (!Ctor) {
      this.#fail(MESSAGES.service);
      return;
    }
    this.#releaseSession();
    let recognition;
    try {
      recognition = new Ctor();
    } catch {
      this.#fail(MESSAGES.service);
      return;
    }
    const session = { recognition, final: '', interim: '', heard: new Set(), manual, heardSomething: false };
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
      this.startedAt = Date.now();
      this.retries = 0;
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
      if (session.final || interim) session.heardSomething = true;
      if (session.heardSomething) this.silent = 0;
      this.#emit();
    };
    recognition.onerror = (event) => {
      if (this.session !== session) return;
      this.#handleError((event && event.error) || '', session);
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
      this.#scheduleRestart(session);
    };

    this.startedAt = Date.now();
    try {
      recognition.start();
      // some browsers are slow (or silent) about onstart, so the mic shows as
      // live straight away rather than looking dead after a tap
      this.#setListening(true);
    } catch {
      // "already started" right after the previous session let go: retry shortly
      this.session = null;
      this.#retrySoon();
    }
  }

  #handleError(code, session) {
    // silence is not an error: the next session simply starts listening again
    if (code === 'no-speech' || code === 'aborted') return;

    if (code === 'language-not-supported') {
      if (this.lang !== FALLBACK_LANG) {
        this.lang = FALLBACK_LANG;
        this.onLang(FALLBACK_LANG);
        this.onHint(HINTS.language);
        this.#respawn();
        return;
      }
      this.#fail(MESSAGES.language);
      return;
    }

    if (code === 'audio-capture') {
      // there is no microphone to ask again for
      this.#fail(MESSAGES.noMic);
      return;
    }

    if (!session.manual) {
      // a refusal on an automatic restart says nothing about the permission —
      // it just means the browser wants another tap. Never call that "blocked".
      if (code === 'network') this.#pause(HINTS.offline);
      else if (code === 'service-not-allowed') this.#pause(HINTS.serviceAuto);
      else this.#pause(HINTS.blockedAuto);
      return;
    }

    if (code === 'network') {
      this.#fail(MESSAGES.network);
      return;
    }
    if (code === 'service-not-allowed') {
      this.#fail(MESSAGES.service);
      return;
    }
    if (code === 'audio-busy') {
      this.#fail(MESSAGES.busy);
      return;
    }
    if (code === 'not-allowed') {
      // inside another app's browser there is no permission to grant: the mic
      // is off for the whole panel, so say that instead of sending the user
      // hunting through settings that do not have it
      if (this.#inAppBrowser()) {
        this.#fail(MESSAGES.inApp);
        return;
      }
      // the recogniser's own permission check is unreliable on Android: ask
      // for the microphone properly, once, and listen again if it is given
      if (!this.probed) {
        this.probed = true;
        this.#askForMicrophone().then((outcome) => {
          if (outcome === 'ok') {
            this.wanted = true;
            this.retries = 0;
            this.silent = 0;
            this.#releaseSession();
            this.#spawn(false);
            return;
          }
          if (outcome === 'missing') this.#fail(MESSAGES.noMic);
          else if (outcome === 'denied') this.#fail(MESSAGES.blocked);
          else this.#refusedMessage().then((message) => this.#fail(message));
        });
        return;
      }
      this.#refusedMessage().then((message) => this.#fail(message));
      return;
    }
    // an unknown hiccup: let onend decide whether to try again
  }

  /** Is this page running inside another app's built-in browser? */
  #inAppBrowser() {
    const ua = (this.win && this.win.navigator && this.win.navigator.userAgent) || '';
    // an Android WebView is marked with "; wv" — and its UA also carries "GSA/"
    // only in the Google app, so match the WebView flag on its own there
    return IN_APP_BROWSER.test(ua);
  }

  /**
   * Ask the browser for the microphone the ordinary way. If that is allowed,
   * the recogniser was simply being precious and can be started again; if it
   * is refused, the user has a setting to change and we can say which.
   *
   * @returns {Promise<'ok'|'denied'|'missing'|'unknown'>}
   */
  async #askForMicrophone() {
    const media = this.win && this.win.navigator && this.win.navigator.mediaDevices;
    if (!media || typeof media.getUserMedia !== 'function') return 'unknown';
    try {
      const stream = await media.getUserMedia({ audio: true });
      if (stream && typeof stream.getTracks === 'function') {
        for (const track of stream.getTracks()) track.stop();
      }
      return 'ok';
    } catch (error) {
      const name = (error && error.name) || '';
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') return 'denied';
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing';
      return 'unknown';
    }
  }

  /**
   * Why was the microphone refused? Only the permission store can say whether
   * it is genuinely blocked or the browser simply wants another gesture.
   */
  async #refusedMessage() {
    const permissions = this.win && this.win.navigator && this.win.navigator.permissions;
    if (!permissions || typeof permissions.query !== 'function') return MESSAGES.refused;
    try {
      const status = await permissions.query({ name: 'microphone' });
      if (status && status.state === 'denied') return MESSAGES.blocked;
      if (status && status.state === 'granted') return MESSAGES.stopped;
    } catch {
      /* permission names are not queryable everywhere */
    }
    return MESSAGES.refused;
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

  /** A start() that was refused outright gets a couple of quick tries. */
  #retrySoon() {
    if (!this.wanted) return;
    this.retries += 1;
    if (this.retries > 3) {
      this.#pause(HINTS.restart);
      return;
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.#spawn(false);
    }, 250);
  }

  /**
   * Start listening again, slowly, and stop asking if the microphone keeps
   * coming back empty — repeated silent sessions are what browsers start
   * refusing.
   */
  #scheduleRestart(session) {
    if (!this.wanted) return;
    const heard = Boolean(session && session.heardSomething);
    this.silent = heard ? 0 : this.silent + 1;
    if (this.silent > 3) {
      this.#pause(HINTS.silent);
      return;
    }
    clearTimeout(this.timer);
    const delay = heard ? 120 : Math.min(400 + 350 * this.silent, 2000);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.#spawn(false);
    }, delay);
  }

  /** Nothing went wrong, but the microphone needs a tap: say so quietly. */
  #pause(hint) {
    this.wanted = false;
    this.silent = 0;
    clearTimeout(this.timer);
    this.timer = null;
    this.#releaseSession();
    this.#setListening(false);
    this.#stopWatching();
    this.onHint(hint || HINTS.restart);
  }

  /** Something only the user can fix: one clear message. */
  #fail(message) {
    this.wanted = false;
    this.silent = 0;
    clearTimeout(this.timer);
    this.timer = null;
    this.#releaseSession();
    this.#setListening(false);
    this.#stopWatching();
    if (!message) return;
    this.onError(message);
    // every phone keyboard can dictate into a text box, so a browser that
    // cannot is not the end of the story
    if (message === MESSAGES.blocked || message === MESSAGES.service || message === MESSAGES.inApp) {
      this.onHint('Or use the mic key on your keyboard');
    }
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
