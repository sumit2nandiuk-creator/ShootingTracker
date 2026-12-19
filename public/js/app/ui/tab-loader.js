import { $ } from '../core/dom.js';

/**
 * Full-content loader shown while switching between async tabs (`dashboard`,
 * `calendar`, `shoots`), mirroring the launch splash mark. Tracks a sequence
 * number so a slower earlier tab never hides a newer tab's loader.
 */
export class TabLoader {
  constructor({ element = $('#tab-loader') } = {}) {
    this.element = element;
    this.seq = 0;
  }

  /** Begin a tab load and return its token (pass back to `end`). */
  begin() {
    const token = ++this.seq;
    if (this.element) {
      this.element.classList.add('is-active');
      this.element.setAttribute('aria-hidden', 'false');
    }
    return token;
  }

  /** Finish a tab load; hides only if no newer tab load started since. */
  end(token) {
    if (token !== this.seq) return;
    if (this.element) {
      this.element.classList.remove('is-active');
      this.element.setAttribute('aria-hidden', 'true');
    }
  }

  /** Dismiss any active loader immediately (e.g. switching to a local-only tab). */
  clear() {
    this.seq += 1;
    if (this.element) {
      this.element.classList.remove('is-active');
      this.element.setAttribute('aria-hidden', 'true');
    }
  }
}
