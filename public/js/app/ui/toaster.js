import { $ } from '../core/dom.js';

/** Transient messages. Owns one container element and keeps at most one toast visible. */
export class Toaster {
  constructor({ container = $('#toasts'), timeoutMs = 4200 } = {}) {
    this.container = container;
    this.timeoutMs = timeoutMs;
    this.current = null;
    this.hideTimer = null;
    this.removeTimer = null;
  }

  #clearActive() {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.removeTimer !== null) {
      clearTimeout(this.removeTimer);
      this.removeTimer = null;
    }
    if (this.current) {
      this.current.remove();
      this.current = null;
    }
    if (this.container && this.container.replaceChildren) {
      this.container.replaceChildren();
    }
  }

  show(message, kind = 'ok') {
    if (!this.container) return;
    this.#clearActive();

    const element = document.createElement('div');
    element.className = `toast ${kind}`;
    element.textContent = message;
    this.container.appendChild(element);
    this.current = element;

    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.current !== element) return;
      element.classList.add('leaving');
      this.removeTimer = setTimeout(() => {
        this.removeTimer = null;
        element.remove();
        if (this.current === element) this.current = null;
      }, 300);
    }, this.timeoutMs);
  }

  success(message) {
    this.show(message, 'ok');
  }

  /** Neutral notice (hints) — no good-news, bad-news tint. */
  info(message) {
    this.show(message, 'info');
  }

  error(message) {
    this.show(message, 'err');
  }
}
